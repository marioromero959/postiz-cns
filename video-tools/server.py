"""Servicio interno de herramientas de video para Postiz (CNS).

Corre solo dentro de la red de Docker de Postiz (no publica puertos).
  GET  /health                -> {"ok": true}
  GET  /estilos               -> estilos de subtítulos disponibles
  POST /jobs                  -> {"id"}      body: {"tool", "source", "options"}
  GET  /jobs/<id>             -> {"estado", "etapa", "progreso", "error", "archivos", "texto", "cues", ...}
  GET  /files/<id>/<nombre>   -> el video terminado (se borra a las 6 horas)
Todo salvo /health y /files pide el header x-tools-token (TOOLS_TOKEN). Los ids son aleatorios.

Herramientas:
  transcribir: prepara el video (1080p/30fps), lo transcribe con Whisper, opcionalmente corta silencios y
               muletillas, y corrige el texto con el LLM (VideoCaptioner). Devuelve los subtítulos para revisar.
  quemar:      pone los subtítulos (los revisados) con un estilo sobre el video preparado por "transcribir".
  subtitulos:  transcribir + quemar, sin revisar.
  limpio:      transcribir cortando silencios + quemar, sin revisar.
  clips:       la IA elige los mejores momentos sobre la transcripción y se cortan clips (subtítulos opcionales, sin efectos).

Cuidado con el VPS (2 CPU compartidas con otros sistemas): todo se pasa a 1080p/30fps antes de procesar,
los procesos corren con prioridad baja y con pocos hilos.
"""
import array
import json
import os
import queue
import re
import shutil
import struct
import subprocess
import threading
import time
import traceback
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

TOKEN = os.environ.get("TOOLS_TOKEN", "")
PORT = int(os.environ.get("PORT", "3000"))
WORK = Path(os.environ.get("WORK_DIR", "/data/jobs"))
LLM_KEY = os.environ.get("LLM_API_KEY", "")
LLM_BASE = os.environ.get("LLM_BASE_URL", "https://openrouter.ai/api/v1")
LLM_MODEL = os.environ.get("LLM_MODEL", "openai/gpt-4o-mini")
WHISPER_MODEL = os.environ.get("WHISPER_MODEL", "small")
WHISPER_DIR = os.environ.get("WHISPER_DIR", "/models")
HILOS = os.environ.get("HILOS", "2")
FUENTES = os.environ.get("FUENTES_DIR", "/usr/share/fonts/truetype/noto")
MAX_MB = int(os.environ.get("MAX_INPUT_MB", "1500"))
SEIS_HORAS = 6 * 3600
RETENCION = int(os.environ.get("RETENCION_DIAS", "7")) * 86400  # carpetas con video preparado o clips
PLATAFORMAS = {"youtube_shorts", "tiktok", "instagram_reels", "youtube_long"}
IDIOMAS = {"es", "en", "pt", "fr", "it", "de", "auto"}
MULETILLAS = {"eh", "ehh", "eeh", "em", "emm", "ehm", "mmm", "mm", "hmm", "ah", "am", "uh", "um"}
PAUSA = float(os.environ.get("LIMPIO_PAUSA", "0.6"))     # silencios más largos que esto se cortan
MARGEN = float(os.environ.get("LIMPIO_MARGEN", "0.15"))  # aire que se deja antes y después de hablar

# Estilos de subtítulos (ASS). Colores en hex RGB; "caja" = fondo detrás del texto.
ESTILOS = {
    "clasico": {"nombre": "Clásico", "texto": "#FFFFFF", "borde": "#000000", "caja": None, "negrita": True},
    "amarillo": {"nombre": "Amarillo", "texto": "#FFE14D", "borde": "#000000", "caja": None, "negrita": True},
    "caja_negra": {"nombre": "Caja negra", "texto": "#FFFFFF", "borde": None, "caja": "#000000B3", "negrita": True},
    "cns": {"nombre": "CNS (azul)", "texto": "#FFFFFF", "borde": None, "caja": "#0E82ECE6", "negrita": True},
    "minimal": {"nombre": "Minimal", "texto": "#FFFFFF", "borde": "#000000", "caja": None, "negrita": False},
}
POSICIONES = {"abajo", "centro", "arriba"}

if not TOKEN:
    raise SystemExit("Falta TOOLS_TOKEN")
WORK.mkdir(parents=True, exist_ok=True)
try:
    os.nice(10)  # prioridad baja: el VPS atiende primero a los sistemas en producción
except Exception:
    pass

trabajos: dict = {}
cola: "queue.Queue[tuple[str, dict]]" = queue.Queue()
_whisper = None


def log(*a):
    print("[video-tools]", *a, flush=True)


def run(cmd, cwd=None, env=None, timeout=3 * 3600):
    r = subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True, timeout=timeout)
    if r.returncode != 0:
        cola_err = (r.stderr or r.stdout or "").strip().splitlines()[-6:]
        raise RuntimeError(f"{Path(cmd[0]).name} falló: " + " | ".join(cola_err)[:600])
    return r.stdout


def duracion(video: Path) -> float:
    out = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(video)])
    try:
        return float(out.strip())
    except ValueError:
        return 0.0


def tiene_audio(video: Path) -> bool:
    out = run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", str(video)])
    return bool(out.strip())


def ffmpeg_con_progreso(args, total: float, t: dict, desde: int, hasta: int, cwd=None):
    """Corre ffmpeg leyendo su avance real (-progress) y lo lleva al rango [desde, hasta] del trabajo."""
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-nostats", "-progress", "pipe:1", "-threads", HILOS] + args
    p = subprocess.Popen(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    for linea in p.stdout:
        if linea.startswith("out_time_us=") and total > 0:
            try:
                seg = int(linea.split("=")[1]) / 1_000_000
                t["progreso"] = desde + int(min(1.0, seg / total) * (hasta - desde))
            except ValueError:
                pass
    err = p.stderr.read()
    if p.wait() != 0:
        raise RuntimeError("ffmpeg falló: " + " | ".join(err.strip().splitlines()[-4:])[:600])
    t["progreso"] = hasta


def descargar(url: str, destino: Path, t: dict) -> Path:
    """Descarga un video de la biblioteca de Postiz (red interna) a disco."""
    if not re.match(r"^https?://", url):
        raise ValueError("La fuente tiene que ser una URL")
    t["etapa"] = "descargando el video"
    req = urllib.request.Request(url, headers={"User-Agent": "cns-video-tools"})
    total = 0
    with urllib.request.urlopen(req, timeout=120) as r, open(destino, "wb") as f:
        largo = int(r.headers.get("Content-Length") or 0)
        while True:
            bloque = r.read(1 << 20)
            if not bloque:
                break
            total += len(bloque)
            if total > MAX_MB * 1024 * 1024:
                raise ValueError(f"El video supera {MAX_MB} MB")
            f.write(bloque)
            if largo:
                t["progreso"] = int(total / largo * 5)
    return destino


def preparar(fuente: str, carpeta: Path, t: dict, hasta: int = 20) -> Path:
    """Baja el video y lo pasa a 1080p, 30 fps, H.264: los videos de celular (4K, HEVC, 60 fps) son muy pesados."""
    if es_link_de_plataforma(fuente):
        t["etapa"] = "descargando el video"
        entrada = carpeta / "entrada.mp4"
        run(["yt-dlp", "-f", "bv*[height<=1080]+ba/b[height<=1080]/b", "--merge-output-format", "mp4",
             "--no-playlist", "--max-filesize", f"{MAX_MB}M", "-o", str(entrada), fuente], timeout=3600)
    else:
        entrada = descargar(fuente, carpeta / "entrada.mp4", t)
    if not tiene_audio(entrada):
        raise RuntimeError("El video no tiene sonido: no hay nada para transcribir")
    t["etapa"] = "preparando el video"
    total = duracion(entrada)
    t["duracion"] = round(total, 1)
    base = carpeta / "preparado.mp4"
    ffmpeg_con_progreso(
        ["-i", str(entrada),
         # todo vertical: si viene horizontal se recorta al centro a 9:16; y el audio con volumen parejo
         "-vf", "crop='if(gt(iw,ih),trunc(ih*9/16/2)*2,iw)':ih,scale=-2:'min(1920,ih)',fps=30,format=yuv420p",
         "-af", "loudnorm=I=-14:TP=-1.5:LRA=11",
         "-c:v", "libx264", "-preset", "veryfast", "-crf", "21",
         "-c:a", "aac", "-b:a", "160k", "-ac", "2", "-movflags", "+faststart", str(base)],
        total, t, 5, hasta,
    )
    entrada.unlink(missing_ok=True)
    return base


def es_link_de_plataforma(url: str) -> bool:
    return bool(re.match(r"^https://(www\.|m\.)?(youtube\.com|youtu\.be|bilibili\.com)/", url))


def srt_tiempo(s: float) -> str:
    ms = int(round(max(0.0, s) * 1000))
    h, ms = divmod(ms, 3600_000)
    m, ms = divmod(ms, 60_000)
    seg, ms = divmod(ms, 1000)
    return f"{h:02}:{m:02}:{seg:02},{ms:03}"


def srt_a_segundos(s: str) -> float:
    h, m, rest = s.strip().replace(".", ",").split(":")
    seg, ms = rest.split(",")
    return int(h) * 3600 + int(m) * 60 + int(seg) + int(ms) / 1000


def escribir_srt(cues: list, destino: Path):
    destino.write_text(
        "\n".join(f"{i}\n{srt_tiempo(c['inicio'])} --> {srt_tiempo(c['fin'])}\n{c['texto']}\n"
                  for i, c in enumerate(cues, 1)),
        encoding="utf-8",
    )


def leer_srt(archivo: Path) -> list:
    cues = []
    for bloque in re.split(r"\n\s*\n", archivo.read_text(encoding="utf-8").replace("\r\n", "\n").strip()):
        lineas = [l for l in bloque.split("\n") if l.strip()]
        tiempos = next((l for l in lineas if "-->" in l), None)
        if not tiempos:
            continue
        a, b = tiempos.split("-->")
        texto = " ".join(lineas[lineas.index(tiempos) + 1:]).strip()
        if texto:
            cues.append({"inicio": round(srt_a_segundos(a), 3), "fin": round(srt_a_segundos(b), 3), "texto": texto})
    return cues


def palabras_whisper(video: Path, idioma: str, t: dict, desde: int, hasta: int):
    global _whisper
    from faster_whisper import WhisperModel

    if _whisper is None:
        t["etapa"] = "cargando Whisper"
        _whisper = WhisperModel(WHISPER_MODEL, device="cpu", compute_type="int8",
                                cpu_threads=int(HILOS), download_root=WHISPER_DIR)
    t["etapa"] = "transcribiendo el audio"
    segmentos, info = _whisper.transcribe(
        str(video), language=None if idioma == "auto" else idioma, word_timestamps=True,
        vad_filter=True, beam_size=1,
    )
    palabras = []
    for s in segmentos:
        for w in s.words or []:
            palabras.append((float(w.start), float(w.end), w.word.strip()))
        if info.duration:
            t["progreso"] = desde + int(min(1.0, s.end / info.duration) * (hasta - desde))
    if not palabras:
        raise RuntimeError("No se detectó voz en el video")
    return palabras, float(info.duration or 0)


def tramos_sin_silencios(palabras, total):
    """Tramos del video que se conservan: donde se habla, sin pausas largas ni muletillas."""
    utiles = [p for p in palabras if re.sub(r"[^\wáéíóúñü]", "", p[2].lower()) not in MULETILLAS]
    tramos = []
    for ini, fin, _ in utiles:
        a, b = max(0.0, ini - MARGEN), min(total or fin + MARGEN, fin + MARGEN)
        if tramos and a - tramos[-1][1] <= PAUSA - 2 * MARGEN:
            tramos[-1][1] = max(tramos[-1][1], b)
        else:
            tramos.append([a, b])
    return utiles, [(a, b) for a, b in tramos if b - a > 0.05]


def cues_desde_palabras(utiles, tramos):
    """Subtítulos en la línea de tiempo del video (ya cortado si corresponde): bloques de hasta 7 palabras."""
    inicios, acumulado = [], 0.0
    for a, b in tramos:
        inicios.append(acumulado)
        acumulado += b - a

    def nuevo(tiempo):
        for (a, b), base in zip(tramos, inicios):
            if a <= tiempo <= b:
                return base + (tiempo - a)
        return None

    bloques, actual = [], []
    for ini, fin, texto in utiles:
        n_ini, n_fin = nuevo(ini), nuevo(fin)
        if n_ini is None or n_fin is None:
            continue
        actual.append((n_ini, n_fin, texto))
        corta = texto.endswith((".", "?", "!", ",")) and len(actual) >= 3
        if len(actual) >= 7 or corta or n_fin - actual[0][0] > 3:
            bloques.append(actual)
            actual = []
    if actual:
        bloques.append(actual)
    return [{"inicio": round(b[0][0], 3), "fin": round(b[-1][1], 3), "texto": " ".join(p[2] for p in b),
             "palabras": [{"i": round(p[0], 3), "f": round(p[1], 3), "t": p[2]} for p in b]} for b in bloques]


def corregir_con_ia(cues: list, carpeta: Path, traducir: str, t: dict) -> list:
    """VideoCaptioner corrige (y traduce si se pide) el texto con el LLM, sin cambiar los cortes."""
    t["etapa"] = "corrigiendo los subtítulos con IA"
    entrada, salida = carpeta / "crudo.srt", carpeta / "corregido.srt"
    escribir_srt(cues, entrada)
    cmd = ["videocaptioner", "subtitle", str(entrada), "-o", str(salida), "--format", "srt", "--no-split",
           "--api-key", LLM_KEY, "--api-base", LLM_BASE, "--model", LLM_MODEL]
    if traducir:
        cmd += ["--translator", "llm", "--target-language", traducir, "--layout", "target-only"]
    try:
        run(["nice", "-n", "5"] + cmd, timeout=1800)
        nuevos = leer_srt(salida)
        if nuevos:
            for n in nuevos:
                o = next((c for c in cues if abs(c["inicio"] - n["inicio"]) < 0.06), None)
                textos = n["texto"].split()
                if o and o.get("palabras") and len(o["palabras"]) == len(textos):
                    n["palabras"] = [{**p, "t": w} for p, w in zip(o["palabras"], textos)]
            return nuevos
    except Exception as e:  # si la IA falla, quedan los subtítulos de Whisper
        log("corrección con IA falló, uso la transcripción:", e)
    return cues


def ass_color(hexa: str) -> str:
    """#RRGGBB[AA] -> &HAABBGGRR (en ASS el alfa va invertido: 00 = opaco)."""
    h = hexa.lstrip("#")
    r, g, b = h[0:2], h[2:4], h[4:6]
    alfa = 255 - int(h[6:8], 16) if len(h) == 8 else 0
    return f"&H{alfa:02X}{b}{g}{r}".upper()


def escribir_ass(cues: list, estilo: str, posicion: str, ancho: int, alto: int, destino: Path,
                 familia: str = "Noto Sans"):
    e = ESTILOS.get(estilo) or ESTILOS["clasico"]
    vertical = alto >= ancho
    tam = round(alto * (0.042 if vertical else 0.062))
    margen_v = round(alto * (0.16 if vertical else 0.08))
    alineacion = {"abajo": 2, "centro": 5, "arriba": 8}.get(posicion, 2)
    if e["caja"]:
        borde_estilo, borde, sombra = 3, max(6, round(tam * 0.28)), 0
        color_borde = ass_color(e["caja"])
        color_fondo = ass_color(e["caja"])
    else:
        borde_estilo, borde, sombra = 1, max(2, round(tam * 0.09)), 0
        color_borde = ass_color(e["borde"] or "#000000")
        color_fondo = "&H80000000"

    def tiempo(s):
        cs = int(round(max(0.0, s) * 100))
        h, cs = divmod(cs, 360000)
        m, cs = divmod(cs, 6000)
        seg, cs = divmod(cs, 100)
        return f"{h}:{m:02}:{seg:02}.{cs:02}"

    def limpiar(texto):
        return texto.replace("\\", "").replace("{", "(").replace("}", ")").replace("\n", " ")

    lineas = [
        "[Script Info]", "ScriptType: v4.00+", f"PlayResX: {ancho}", f"PlayResY: {alto}", "WrapStyle: 0",
        "ScaledBorderAndShadow: yes", "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, "
        "Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, "
        "MarginR, MarginV, Encoding",
        f"Style: CNS,{familia.replace(',', ' ')},{tam},{ass_color(e['texto'])},{ass_color(e['texto'])},{color_borde},{color_fondo},"
        f"{-1 if e['negrita'] else 0},0,0,0,100,100,0,0,{borde_estilo},{borde},{sombra},{alineacion},"
        f"{round(ancho * 0.08)},{round(ancho * 0.08)},{margen_v},1",
        "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    for c in cues:
        if c.get("texto", "").strip() and c["fin"] > c["inicio"]:
            lineas.append(f"Dialogue: 0,{tiempo(c['inicio'])},{tiempo(c['fin'])},CNS,,0,0,0,,{limpiar(c['texto'].strip())}")
    destino.write_text("\n".join(lineas) + "\n", encoding="utf-8")


def dimensiones(video: Path):
    out = run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
               "-of", "csv=p=0:s=x", str(video)]).strip()
    a, b = out.split("x")[:2]
    return int(a), int(b)


def normalizar_cortes(cortes, total: float) -> list:
    """Tramos a quitar [(a, b)], ordenados, unidos y dentro del video."""
    lista = []
    for c in cortes or []:
        try:
            a, b = max(0.0, float(c[0])), min(total, float(c[1]))
        except (TypeError, ValueError, IndexError):
            continue
        if b - a >= 0.05:
            lista.append((a, b))
    lista.sort()
    unidos = []
    for a, b in lista:
        if unidos and a <= unidos[-1][1] + 0.01:
            unidos[-1] = (unidos[-1][0], max(unidos[-1][1], b))
        else:
            unidos.append((a, b))
    return unidos


def aplicar_cortes_a_cues(cues: list, cortes: list) -> list:
    """Pasa los subtítulos al tiempo del video ya cortado (los que caen en un corte se recortan o se van)."""
    def mover(s):
        quitado = 0.0
        for a, b in cortes:
            if s >= b:
                quitado += b - a
            elif s > a:
                return a - quitado
        return s - quitado

    nuevos = []
    for c in cues:
        i, f = mover(c["inicio"]), mover(c["fin"])
        if f - i >= 0.15:
            nuevo = {**c, "inicio": round(i, 3), "fin": round(f, 3)}
            if c.get("palabras"):
                nuevo["palabras"] = [{**p, "i": round(mover(p["i"]), 3), "f": round(mover(p["f"]), 3)}
                                     for p in c["palabras"] if mover(p["f"]) - mover(p["i"]) > 0.01]
            nuevos.append(nuevo)
    return nuevos


def quemar(base: Path, cues: list, estilo: str, posicion: str, carpeta: Path, t: dict, nombre: str,
           desde: int, hasta: int, cortes: list = None, fuente=None) -> str:
    t["etapa"] = "poniendo los subtítulos en el video"
    ancho, alto = dimensiones(base)
    total = duracion(base)
    cortes = normalizar_cortes(cortes, total)
    if cortes:
        cues = aplicar_cortes_a_cues(cues, cortes)
    familia, dir_fuentes = fuente if fuente else ("Noto Sans", FUENTES)
    escribir_ass(cues, estilo, posicion, ancho, alto, carpeta / "subs.ass", familia)
    if not cortes:
        ffmpeg_con_progreso(
            ["-i", str(base), "-vf", f"ass=subs.ass:fontsdir={dir_fuentes}", "-c:v", "libx264", "-preset", "veryfast",
             "-crf", "21", "-c:a", "copy", "-movflags", "+faststart", nombre],
            total, t, desde, hasta, cwd=str(carpeta),
        )
        return nombre
    # Cortes hechos a mano en el editor: se quitan esos tramos y se ponen los subtítulos en una sola pasada
    t["etapa"] = "cortando y poniendo los subtítulos"
    quedan, previo = [], 0.0
    for a, b in cortes:
        if a > previo:
            quedan.append((previo, a))
        previo = b
    if total > previo:
        quedan.append((previo, total))
    if not quedan:
        raise RuntimeError("Cortaste todo el video")
    expr = "+".join(f"between(t,{a:.3f},{b:.3f})" for a, b in quedan)
    (carpeta / "filtro.txt").write_text(
        f"[0:v]select='{expr}',setpts=N/FRAME_RATE/TB,ass=subs.ass:fontsdir={dir_fuentes}[v];"
        f"[0:a]aselect='{expr}',asetpts=N/SR/TB[a]",
        encoding="utf-8",
    )
    ffmpeg_con_progreso(
        ["-i", str(base), "-filter_complex_script", "filtro.txt", "-map", "[v]", "-map", "[a]", "-c:v", "libx264",
         "-preset", "veryfast", "-crf", "21", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", nombre],
        sum(b - a for a, b in quedan), t, desde, hasta, cwd=str(carpeta),
    )
    t["detalle"] = {**(t.get("detalle") or {}), "duracion_final": round(sum(b - a for a, b in quedan), 1)}
    return nombre


def ondas(video: Path, puntos: int = 1200) -> dict:
    """Volumen del audio en 'puntos' tramos (0 a 1), para dibujar la onda en el editor. Se guarda en la carpeta."""
    cache = video.with_name("ondas.json")
    if cache.exists():
        return json.loads(cache.read_text())
    total = duracion(video)
    if not tiene_audio(video):
        datos = {"duracion": total, "picos": [0] * puntos}
    else:
        crudo = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", str(video), "-ac", "1", "-ar", "4000", "-f", "s16le", "-"],
            stdout=subprocess.PIPE, timeout=300,
        ).stdout
        muestras = array.array("h", crudo[: len(crudo) // 2 * 2])
        n = max(1, len(muestras) // puntos)
        picos = [max((abs(x) for x in muestras[i:i + n]), default=0) for i in range(0, n * puntos, n)][:puntos]
        tope = max(picos) or 1
        datos = {"duracion": total, "picos": [round(p / tope, 3) for p in picos]}
    cache.write_text(json.dumps(datos))
    return datos


def preparar_y_transcribir(carpeta: Path, fuente: str, op: dict, t: dict, cortar: bool, hasta: int) -> list:
    """Deja en la carpeta 'base.mp4' (preparado y, si corresponde, sin silencios) y devuelve los subtítulos."""
    idioma = op.get("idioma") if op.get("idioma") in IDIOMAS else "es"
    traducir = str(op.get("traducir_a") or "").strip()
    tramo = hasta / 100
    preparado = preparar(fuente, carpeta, t, hasta=int(20 * tramo))
    palabras, total = palabras_whisper(preparado, idioma, t, int(20 * tramo), int(60 * tramo))
    t["texto"] = " ".join(p[2] for p in palabras)[:8000]
    if cortar:
        utiles, tramos = tramos_sin_silencios(palabras, total)
        if not tramos:
            raise RuntimeError("No quedó nada después de sacar los silencios")
    else:
        utiles, tramos = palabras, [(0.0, total)]
    cues = cues_desde_palabras(utiles, tramos)

    base = carpeta / "base.mp4"
    sobra = tramos[0][0] > 0.3 or total - tramos[-1][1] > 0.3
    if cortar and (len(tramos) > 1 or sobra):
        t["etapa"] = "cortando silencios y pausas"
        expr = "+".join(f"between(t,{a:.3f},{b:.3f})" for a, b in tramos)
        (carpeta / "filtro.txt").write_text(
            f"[0:v]select='{expr}',setpts=N/FRAME_RATE/TB[v];[0:a]aselect='{expr}',asetpts=N/SR/TB[a]",
            encoding="utf-8",
        )
        ffmpeg_con_progreso(
            ["-i", str(preparado), "-filter_complex_script", str(carpeta / "filtro.txt"), "-map", "[v]",
             "-map", "[a]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-c:a", "aac", "-b:a", "160k",
             "-movflags", "+faststart", str(base)],
            total, t, int(60 * tramo), int(80 * tramo),
        )
        preparado.unlink(missing_ok=True)
        t["detalle"] = {"duracion_original": round(total, 1), "duracion_final": round(sum(b - a for a, b in tramos), 1)}
    else:
        preparado.rename(base)
    cues = corregir_con_ia(cues, carpeta, traducir, t)
    t["progreso"] = hasta
    return cues


def tool_transcribir(carpeta: Path, fuente: str, op: dict, t: dict) -> list:
    cortar = str(op.get("cortar_silencios", "false")).lower() in ("true", "1", "si", "sí")
    t["cues"] = preparar_y_transcribir(carpeta, fuente, op, t, cortar, 100)
    t["conservar"] = ["base.mp4"]
    t["detalle"] = {**(t.get("detalle") or {}), "duracion_final": round(duracion(carpeta / "base.mp4"), 3)}
    return []


def tool_quemar(carpeta: Path, fuente: str, op: dict, t: dict) -> list:
    base_job = str(op.get("base_job") or "")
    if not re.match(r"^[0-9a-f-]{36}$", base_job) or not (WORK / base_job / "base.mp4").exists():
        raise RuntimeError("El video preparado ya no está (pasaron más de 6 horas): volvé a generarlo")
    cues = [c for c in (op.get("cues") or []) if isinstance(c, dict)]
    cues = [{"inicio": float(c.get("inicio", 0)), "fin": float(c.get("fin", 0)), "texto": str(c.get("texto", ""))[:300]}
            for c in cues][:2000]
    base = carpeta / "base.mp4"
    shutil.copy(WORK / base_job / "base.mp4", base)
    return [quemar(base, cues, op.get("estilo") or "clasico", op.get("posicion") or "abajo", carpeta, t,
                   "subtitulado.mp4", 0, 100, op.get("cortes") or [],
                   fuente=preparar_fuente(op, carpeta))]


def tool_subtitulos(carpeta: Path, fuente: str, op: dict, t: dict) -> list:
    cues = preparar_y_transcribir(carpeta, fuente, op, t, False, 70)
    return [quemar(carpeta / "base.mp4", cues, op.get("estilo") or "clasico", op.get("posicion") or "abajo",
                   carpeta, t, "subtitulado.mp4", 70, 100, fuente=preparar_fuente(op, carpeta))]


def tool_limpio(carpeta: Path, fuente: str, op: dict, t: dict) -> list:
    cortar = str(op.get("cortar_silencios", "true")).lower() not in ("false", "0", "no")
    cues = preparar_y_transcribir(carpeta, fuente, op, t, cortar, 70)
    return [quemar(carpeta / "base.mp4", cues, op.get("estilo") or "clasico", op.get("posicion") or "abajo",
                   carpeta, t, "limpio.mp4", 70, 100, fuente=preparar_fuente(op, carpeta))]


def familia_de_fuente(archivo: Path) -> str:
    """Nombre de la familia de una fuente TTF/OTF (tabla 'name'), para usarla en los subtítulos."""
    datos = archivo.read_bytes()
    tablas = struct.unpack(">H", datos[4:6])[0]
    for i in range(tablas):
        etiqueta, _, inicio, _ = struct.unpack(">4sIII", datos[12 + 16 * i: 28 + 16 * i])
        if etiqueta != b"name":
            continue
        _, cantidad, textos = struct.unpack(">HHH", datos[inicio:inicio + 6])
        encontrados = {}
        for j in range(cantidad):
            plat, _, _, nid, largo, desp = struct.unpack(">HHHHHH", datos[inicio + 6 + 12 * j: inicio + 18 + 12 * j])
            if nid not in (1, 16):
                continue
            crudo = datos[inicio + textos + desp: inicio + textos + desp + largo]
            try:
                texto = crudo.decode("utf-16-be") if plat in (0, 3) else crudo.decode("latin-1")
            except UnicodeDecodeError:
                continue
            if texto.strip():
                encontrados.setdefault(nid, texto.strip())
        if encontrados:
            return encontrados.get(1) or encontrados.get(16)
    raise ValueError("No se pudo leer el nombre de la fuente")


def preparar_fuente(op: dict, carpeta: Path):
    """Si el cliente tiene tipografía en su kit de marca, la baja y devuelve (familia, carpeta)."""
    url = str(op.get("fuente_url") or "")
    if not re.match(r"^https?://", url):
        return None
    try:
        ext = ".otf" if url.lower().split("?")[0].endswith(".otf") else ".ttf"
        dir_fuentes = carpeta / "fuentes"
        dir_fuentes.mkdir(exist_ok=True)
        destino = dir_fuentes / f"marca{ext}"
        req = urllib.request.Request(url, headers={"User-Agent": "cns-video-tools"})
        with urllib.request.urlopen(req, timeout=60) as r:
            datos = r.read(4 * 1024 * 1024 + 1)
        if len(datos) > 4 * 1024 * 1024 or datos[:4] not in (b"\x00\x01\x00\x00", b"OTTO", b"true"):
            raise ValueError("no es una fuente TTF/OTF")
        destino.write_bytes(datos)
        return familia_de_fuente(destino), dir_fuentes
    except Exception as e:  # sin la fuente de la marca se usa la de siempre
        log("no se pudo usar la fuente de la marca:", e)
        return None


def llm_json(sistema: str, usuario: str) -> dict:
    """Pide una respuesta JSON al LLM (OpenRouter)."""
    cuerpo = json.dumps({
        "model": LLM_MODEL,
        "temperature": 0.3,
        "response_format": {"type": "json_object"},
        "messages": [{"role": "system", "content": sistema}, {"role": "user", "content": usuario}],
    }).encode()
    req = urllib.request.Request(
        LLM_BASE.rstrip("/") + "/chat/completions", data=cuerpo,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {LLM_KEY}"},
    )
    with urllib.request.urlopen(req, timeout=180) as r:
        respuesta = json.loads(r.read())
    texto = respuesta["choices"][0]["message"]["content"]
    texto = texto[texto.index("{"): texto.rindex("}") + 1]
    return json.loads(texto)


LARGOS = {"corto": (15, 30), "medio": (30, 60), "largo": (60, 90)}


def elegir_momentos(cues: list, total: float, maximo: int, minimo: float, tope: float, instruccion: str) -> list:
    """La IA elige momentos distintos y que no se pisan; devuelve [(inicio, fin, titulo)]."""
    lista = "\n".join(f"[{i}] {c['inicio']:.1f}-{c['fin']:.1f}s {c['texto']}" for i, c in enumerate(cues))
    sistema = (
        "Sos editor de video para redes sociales (Reels, TikTok, Shorts) de negocios argentinos. "
        "Elegís los fragmentos de un video que funcionan solos como clips: arrancan con algo que engancha "
        "y terminan cuando la idea cierra. Respondés solo JSON."
    )
    usuario = (
        f"Elegí hasta {maximo} momentos DISTINTOS para clips de entre {minimo:.0f} y {tope:.0f} segundos. "
        "No pueden superponerse ni repetir la misma idea. Si el video no da para tantos, devolvé menos. "
        "Cada clip va desde el inicio de una línea hasta el final de otra (usá los números entre corchetes). "
        + (f"Qué buscar: {instruccion}. " if instruccion else "")
        + 'Formato: {"clips":[{"desde":0,"hasta":5,"titulo":"título corto del clip"}]}\n\n'
        f"Transcripción ({total:.0f} s):\n{lista}"
    )
    datos = llm_json(sistema, usuario)
    elegidos = []
    for c in datos.get("clips") or []:
        try:
            i, j = int(c.get("desde")), int(c.get("hasta"))
        except (TypeError, ValueError):
            continue
        if not (0 <= i <= j < len(cues)):
            continue
        # si se pasa del máximo, se acorta por líneas
        while j > i and cues[j]["fin"] - cues[i]["inicio"] > tope * 1.15:
            j -= 1
        a = max(0.0, cues[i]["inicio"] - 0.2)
        b = min(total, cues[j]["fin"] + 0.35)
        if b - a < min(5.0, minimo * 0.5):
            continue
        # descartar los que se pisan con uno ya elegido
        if any(min(b, y) - max(a, x) > 0.25 * min(b - a, y - x) for x, y, _ in elegidos):
            continue
        elegidos.append((a, b, str(c.get("titulo") or "").strip()[:80]))
        if len(elegidos) >= maximo:
            break
    return sorted(elegidos)


def tool_clips(carpeta: Path, fuente: str, op: dict, t: dict) -> list:
    """Clips para Reels: la IA elige los momentos y nosotros cortamos. Sin efectos; subtítulos solo si se piden."""
    maximo = max(1, min(int(op.get("maximo") or 3), 5))
    minimo, tope = LARGOS.get(str(op.get("largo") or "corto"), LARGOS["corto"])
    sub = str(op.get("subtitulos", "true")).lower() not in ("false", "0", "no")
    cortar = str(op.get("cortar_silencios", "true")).lower() not in ("false", "0", "no")
    vertical = str(op.get("vertical", "true")).lower() not in ("false", "0", "no")
    estilo, posicion = op.get("estilo") or "clasico", op.get("posicion") or "abajo"
    instruccion = str(op.get("instruccion") or "").strip()[:500]

    video = preparar(fuente, carpeta, t, hasta=10)
    palabras, total = palabras_whisper(video, "es", t, 10, 35)
    cues = corregir_con_ia(cues_desde_palabras(palabras, [(0.0, total)]), carpeta, "", t)
    t["texto"] = " ".join(c["texto"] for c in cues)[:8000]
    t["progreso"] = 45

    t["etapa"] = "buscando los mejores momentos"
    if total < minimo + 4:
        if total < 6:
            raise RuntimeError("El video es muy corto para sacar clips")
        momentos = [(0.0, total, "")]  # no da para más de uno: se usa entero
    else:
        momentos = elegir_momentos(cues, total, maximo, minimo, tope, instruccion)
    if not momentos:
        raise RuntimeError("La IA no encontró momentos que funcionen solos: probá con otra indicación")
    t["detalle"] = {"pedidos": maximo, "encontrados": len(momentos), "titulos": [m[2] for m in momentos]}
    t["progreso"] = 50

    ancho, alto = dimensiones(video)
    recorte = ["-vf", "crop='min(iw,ih*9/16)':ih"] if vertical and ancho > alto else []
    solo_cortar = str(op.get("solo_cortar", "false")).lower() in ("true", "1", "si", "sí")
    fuente_marca = preparar_fuente(op, carpeta) if sub and not solo_cortar else None
    archivos, n, cues_clips = [], len(momentos), []
    for k, (a, b, _) in enumerate(momentos):
        desde = 50 + int(50 * k / n)
        mitad = desde + int(25 / n)
        hasta = 50 + int(50 * (k + 1) / n)
        t["etapa"] = f"armando el clip {k + 1} de {n}"
        base = carpeta / f"base-{k}.mp4"
        ffmpeg_con_progreso(
            ["-ss", f"{a:.3f}", "-to", f"{b:.3f}", "-i", str(video), *recorte, "-c:v", "libx264", "-preset",
             "veryfast", "-crf", "21", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", str(base)],
            b - a, t, desde, mitad,
        )
        dur = duracion(base)
        cues_k = []
        for c in cues:
            if c["fin"] > a + 0.1 and c["inicio"] < b - 0.1:
                nuevo = {"inicio": round(max(0.0, c["inicio"] - a), 3), "fin": round(min(dur, c["fin"] - a), 3),
                         "texto": c["texto"]}
                if c.get("palabras"):
                    dentro = [{"i": round(max(0.0, p["i"] - a), 3), "f": round(min(dur, p["f"] - a), 3), "t": p["t"]}
                              for p in c["palabras"] if p["f"] > a + 0.05 and p["i"] < b - 0.05]
                    if not dentro:
                        continue
                    if len(dentro) != len(c["palabras"]):
                        # el clip corta este subtítulo: queda solo lo que se dice adentro
                        nuevo.update(inicio=dentro[0]["i"], fin=dentro[-1]["f"], texto=" ".join(p["t"] for p in dentro))
                    nuevo["palabras"] = dentro
                if nuevo["fin"] - nuevo["inicio"] >= 0.3:
                    cues_k.append(nuevo)
        cortes = []
        if cortar:
            dentro = [(max(0.0, x - a), min(dur, y - a), w) for x, y, w in palabras if y > a and x < b]
            _, tramos = tramos_sin_silencios(dentro, dur)
            previo = 0.0
            for x, y in tramos:
                if x - previo > 0.05:
                    cortes.append((previo, x))
                previo = y
            if dur - previo > 0.05:
                cortes.append((previo, dur))
        nombre = f"clip-{k + 1}.mp4"
        if solo_cortar:
            normales = normalizar_cortes(cortes, dur)
            cues_clips.append({"cues": aplicar_cortes_a_cues(cues_k, normales) if normales else cues_k,
                               "duracion": round(dur - sum(b2 - a2 for a2, b2 in normales), 3)})
        quemar(base, [] if solo_cortar or not sub else cues_k, estilo, posicion, carpeta, t, nombre, mitad, hasta,
               cortes, fuente=None if solo_cortar else fuente_marca)
        base.unlink(missing_ok=True)
        archivos.append(nombre)
    if solo_cortar:
        t["detalle"] = {**(t.get("detalle") or {}), "clips": cues_clips}
    t["etapa"] = "listo"
    return archivos


HERRAMIENTAS = {
    "transcribir": tool_transcribir,
    "quemar": tool_quemar,
    "subtitulos": tool_subtitulos,
    "limpio": tool_limpio,
    "clips": tool_clips,
}


def trabajador():
    while True:
        jid, pedido = cola.get()
        t = trabajos[jid]
        t["estado"] = "procesando"
        inicio = time.time()
        try:
            carpeta = WORK / jid
            carpeta.mkdir(parents=True, exist_ok=True)
            t["archivos"] = HERRAMIENTAS[pedido["tool"]](carpeta, pedido.get("source") or "", pedido.get("options") or {}, t)
            t["estado"], t["progreso"], t["etapa"] = "listo", 100, "listo"
            log(jid, pedido["tool"], "listo en", int(time.time() - inicio), "s")
        except Exception as e:
            t["estado"], t["error"] = "error", str(e)[:800]
            log(jid, pedido["tool"], "error:", e)
            traceback.print_exc()
        finally:
            # liberar espacio: dejar solo los resultados (y el video preparado si hay que revisar)
            carpeta = WORK / jid
            dejar = set(t.get("archivos") or []) | set(t.get("conservar") or [])
            for p in carpeta.iterdir() if carpeta.exists() else []:
                if p.name not in dejar:
                    shutil.rmtree(p, ignore_errors=True) if p.is_dir() else p.unlink(missing_ok=True)
            cola.task_done()


def limpiador():
    while True:
        time.sleep(600)
        ahora = time.time()
        for jid, t in list(trabajos.items()):
            if ahora - t["creado"] > SEIS_HORAS:
                trabajos.pop(jid, None)  # el estado se olvida; los archivos siguen la regla de abajo
        for d in WORK.iterdir():
            if not d.is_dir() or d.name in trabajos:
                continue
            guarda = (d / "base.mp4").exists() or any(d.glob("clip-*.mp4"))
            if ahora - d.stat().st_mtime > (RETENCION if guarda else SEIS_HORAS):
                shutil.rmtree(d, ignore_errors=True)


CAMPOS = ("estado", "etapa", "progreso", "error", "archivos", "texto", "detalle", "cues", "duracion")


class Handler(BaseHTTPRequestHandler):
    def _json(self, status, cuerpo):
        data = json.dumps(cuerpo, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path == "/health":
            return self._json(200, {"ok": True})
        m = re.match(r"^/files/([0-9a-f-]{36})/([a-z0-9-]+\.mp4)$", self.path)
        if m:
            p = WORK / m.group(1) / m.group(2)
            if not p.exists():
                return self._json(404, {"error": "No existe"})
            # Soporta Range para que el editor pueda adelantar y retroceder el video
            total = p.stat().st_size
            desde, hasta = 0, total - 1
            rango = re.match(r"^bytes=(\d*)-(\d*)$", self.headers.get("Range") or "")
            if rango and (rango.group(1) or rango.group(2)):
                if rango.group(1):
                    desde = int(rango.group(1))
                    hasta = min(int(rango.group(2)), total - 1) if rango.group(2) else total - 1
                else:
                    desde = max(0, total - int(rango.group(2)))
                if desde > hasta or desde >= total:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{total}")
                    self.end_headers()
                    return
                self.send_response(206)
                self.send_header("Content-Range", f"bytes {desde}-{hasta}/{total}")
            else:
                self.send_response(200)
            self.send_header("Content-Type", "video/mp4")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(hasta - desde + 1))
            self.end_headers()
            try:
                with open(p, "rb") as f:
                    f.seek(desde)
                    queda = hasta - desde + 1
                    while queda > 0:
                        bloque = f.read(min(1 << 20, queda))
                        if not bloque:
                            break
                        self.wfile.write(bloque)
                        queda -= len(bloque)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        if self.headers.get("x-tools-token") != TOKEN:
            return self._json(401, {"error": "No autorizado"})
        if self.path == "/estilos":
            return self._json(200, {"estilos": [{"id": k, **v} for k, v in ESTILOS.items()],
                                    "posiciones": sorted(POSICIONES)})
        m = re.match(r"^/ondas/([0-9a-f-]{36})$", self.path)
        if m:
            p = WORK / m.group(1) / "base.mp4"
            if not p.exists():
                return self._json(404, {"error": "No existe"})
            try:
                return self._json(200, ondas(p))
            except Exception as e:
                return self._json(500, {"error": str(e)[:300]})
        m = re.match(r"^/jobs/([0-9a-f-]{36})$", self.path)
        if m and m.group(1) in trabajos:
            t = trabajos[m.group(1)]
            return self._json(200, {k: t.get(k) for k in CAMPOS})
        return self._json(404, {"error": "No existe"})

    def do_POST(self):
        if self.headers.get("x-tools-token") != TOKEN:
            return self._json(401, {"error": "No autorizado"})
        if self.path != "/jobs":
            return self._json(404, {"error": "No existe"})
        try:
            largo = int(self.headers.get("Content-Length") or 0)
            if largo > 2_000_000:
                return self._json(413, {"error": "Pedido demasiado grande"})
            pedido = json.loads(self.rfile.read(largo) or b"{}")
        except Exception:
            return self._json(400, {"error": "JSON inválido"})
        if pedido.get("tool") not in HERRAMIENTAS:
            return self._json(400, {"error": "Herramienta desconocida"})
        if pedido["tool"] != "quemar" and not re.match(r"^https?://", str(pedido.get("source") or "")):
            return self._json(400, {"error": "Falta el video"})
        if cola.qsize() >= 5:
            return self._json(429, {"error": "Hay muchos videos en cola, probá en unos minutos"})
        jid = str(uuid.uuid4())
        trabajos[jid] = {"estado": "en_cola", "etapa": "en cola", "progreso": 0, "creado": time.time()}
        cola.put((jid, pedido))
        return self._json(202, {"id": jid})


if __name__ == "__main__":
    threading.Thread(target=trabajador, daemon=True).start()
    threading.Thread(target=limpiador, daemon=True).start()
    log(f"escuchando en :{PORT} (whisper {WHISPER_MODEL}, {HILOS} hilos, modelo {LLM_MODEL})")
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
