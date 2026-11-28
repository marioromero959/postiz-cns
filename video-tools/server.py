"""Servicio interno de herramientas de video para Postiz (CNS).

Corre solo dentro de la red de Docker de Postiz (no publica puertos).
  GET  /health                -> {"ok": true}
  POST /jobs                  -> {"id"}      body: {"tool": "subtitulos"|"clips", "source": URL, "options": {...}}
  GET  /jobs/<id>             -> {"estado": "en_cola"|"procesando"|"listo"|"error", "etapa", "error", "archivos": [...]}
  GET  /files/<id>/<nombre>   -> el video terminado (se borra a las 6 horas)
Todo salvo /health y /files pide el header x-tools-token (TOOLS_TOKEN). Los ids son aleatorios.

Herramientas:
  limpio:     Whisper (por palabra) -> corta silencios y muletillas -> subtítulos quemados.
  subtitulos: Whisper local (faster-whisper) -> VideoCaptioner corrige/traduce con el LLM -> subtítulos quemados.
  clips:      AutoClip (Whisper + LLM) elige los mejores momentos y arma clips verticales para redes.
"""
import json
import os
import queue
import re
import shutil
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
FUENTE = os.environ.get("SUBTITLE_FONT", "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf")
MAX_MB = int(os.environ.get("MAX_INPUT_MB", "1500"))
SEIS_HORAS = 6 * 3600
PLATAFORMAS = {"youtube_shorts", "tiktok", "instagram_reels", "youtube_long"}
IDIOMAS = {"es", "en", "pt", "fr", "it", "de", "auto"}

if not TOKEN:
    raise SystemExit("Falta TOOLS_TOKEN")
WORK.mkdir(parents=True, exist_ok=True)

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


def descargar(url: str, destino: Path) -> Path:
    """Descarga un video de la biblioteca de Postiz (red interna) a disco."""
    if not re.match(r"^https?://", url):
        raise ValueError("La fuente tiene que ser una URL")
    req = urllib.request.Request(url, headers={"User-Agent": "cns-video-tools"})
    total = 0
    with urllib.request.urlopen(req, timeout=120) as r, open(destino, "wb") as f:
        while True:
            bloque = r.read(1 << 20)
            if not bloque:
                break
            total += len(bloque)
            if total > MAX_MB * 1024 * 1024:
                raise ValueError(f"El video supera {MAX_MB} MB")
            f.write(bloque)
    return destino


def es_link_de_plataforma(url: str) -> bool:
    return bool(re.match(r"^https://(www\.|m\.)?(youtube\.com|youtu\.be|bilibili\.com)/", url))


def srt_tiempo(s: float) -> str:
    ms = int(round(s * 1000))
    h, ms = divmod(ms, 3600_000)
    m, ms = divmod(ms, 60_000)
    seg, ms = divmod(ms, 1000)
    return f"{h:02}:{m:02}:{seg:02},{ms:03}"


def transcribir(video: Path, srt: Path, idioma: str, t: dict):
    global _whisper
    from faster_whisper import WhisperModel

    if _whisper is None:
        t["etapa"] = "cargando Whisper"
        _whisper = WhisperModel(WHISPER_MODEL, device="cpu", compute_type="int8", download_root=WHISPER_DIR)
    t["etapa"] = "transcribiendo el audio"
    segmentos, info = _whisper.transcribe(
        str(video), language=None if idioma == "auto" else idioma, vad_filter=True, beam_size=1
    )
    lineas = []
    for i, s in enumerate(segmentos, 1):
        texto = s.text.strip()
        if texto:
            lineas.append(f"{i}\n{srt_tiempo(s.start)} --> {srt_tiempo(s.end)}\n{texto}\n")
        if info.duration:
            t["progreso"] = min(60, int(s.end / info.duration * 60))
    if not lineas:
        raise RuntimeError("No se detectó voz en el video")
    srt.write_text("\n".join(lineas), encoding="utf-8")


def quemar_subtitulos(video: Path, crudo: Path, carpeta: Path, traducir: str, t: dict, nombre: str) -> Path:
    """Corrige (y traduce si se pide) los subtítulos con el LLM y los quema en el video."""
    t["etapa"] = "corrigiendo los subtítulos con IA"
    t["progreso"] = max(t.get("progreso") or 0, 65)
    final = carpeta / "final.srt"
    cmd = ["videocaptioner", "subtitle", str(crudo), "-o", str(final), "--format", "srt",
           "--api-key", LLM_KEY, "--api-base", LLM_BASE, "--model", LLM_MODEL]
    if traducir:
        cmd += ["--translator", "llm", "--target-language", traducir, "--layout", "target-only"]
    try:
        run(cmd, timeout=1800)
    except Exception as e:  # si la IA falla, seguimos con lo que transcribió Whisper
        log("optimización falló, uso la transcripción cruda:", e)
        shutil.copy(crudo, final)

    t["etapa"] = "quemando los subtítulos en el video"
    t["progreso"] = max(t.get("progreso") or 0, 80)
    salida = carpeta / nombre
    run(["videocaptioner", "synthesize", str(video), "-s", str(final), "--subtitle-mode", "hard",
         "--quality", "high", "--render-mode", "ass", "--style", "cns", "--font-file", FUENTE,
         "-o", str(salida)], timeout=3 * 3600)
    if not salida.exists():
        raise RuntimeError("VideoCaptioner no generó el video")
    return salida


def tool_subtitulos(carpeta: Path, fuente: str, op: dict, t: dict) -> list:
    idioma = op.get("idioma") if op.get("idioma") in IDIOMAS else "es"
    traducir = str(op.get("traducir_a") or "").strip()
    t["etapa"] = "descargando el video"
    video = descargar(fuente, carpeta / "entrada.mp4")
    crudo = carpeta / "crudo.srt"
    transcribir(video, crudo, idioma, t)
    return [quemar_subtitulos(video, crudo, carpeta, traducir, t, "subtitulado.mp4").name]


# --- Video limpio: sacar silencios y muletillas, y subtitular ---------------------------------
MULETILLAS = {"eh", "ehh", "eeh", "em", "emm", "ehm", "mmm", "mm", "hmm", "ah", "am", "uh", "um"}
PAUSA = float(os.environ.get("LIMPIO_PAUSA", "0.6"))     # silencios más largos que esto se cortan
MARGEN = float(os.environ.get("LIMPIO_MARGEN", "0.15"))  # aire que se deja antes y después de hablar


def _palabras(video: Path, idioma: str, t: dict):
    global _whisper
    from faster_whisper import WhisperModel

    if _whisper is None:
        t["etapa"] = "cargando Whisper"
        _whisper = WhisperModel(WHISPER_MODEL, device="cpu", compute_type="int8", download_root=WHISPER_DIR)
    t["etapa"] = "transcribiendo el audio"
    segmentos, info = _whisper.transcribe(
        str(video), language=None if idioma == "auto" else idioma, word_timestamps=True, beam_size=1
    )
    palabras = []
    for s in segmentos:
        for w in s.words or []:
            palabras.append((float(w.start), float(w.end), w.word.strip()))
        if info.duration:
            t["progreso"] = min(45, int(s.end / info.duration * 45))
    return palabras, float(info.duration or 0)


def _tramos(palabras, duracion):
    """Tramos del video original que se conservan: donde se habla, sin pausas largas ni muletillas."""
    utiles = [p for p in palabras if re.sub(r"[^\wáéíóúñü]", "", p[2].lower()) not in MULETILLAS]
    tramos = []
    for ini, fin, _ in utiles:
        a, b = max(0.0, ini - MARGEN), min(duracion or fin + MARGEN, fin + MARGEN)
        if tramos and a - tramos[-1][1] <= PAUSA - 2 * MARGEN:
            tramos[-1][1] = max(tramos[-1][1], b)
        else:
            tramos.append([a, b])
    return utiles, [(a, b) for a, b in tramos if b - a > 0.05]


def _srt_desde_palabras(utiles, tramos, destino: Path):
    """Subtítulos en la línea de tiempo del video ya cortado (bloques cortos, de hasta 7 palabras)."""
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
    lineas = []
    for i, b in enumerate(bloques, 1):
        lineas.append(f"{i}\n{srt_tiempo(b[0][0])} --> {srt_tiempo(b[-1][1])}\n{' '.join(p[2] for p in b)}\n")
    destino.write_text("\n".join(lineas), encoding="utf-8")
    return acumulado


def tool_limpio(carpeta: Path, fuente: str, op: dict, t: dict) -> list:
    idioma = op.get("idioma") if op.get("idioma") in IDIOMAS else "es"
    t["etapa"] = "descargando el video"
    video = descargar(fuente, carpeta / "entrada.mp4")
    palabras, duracion = _palabras(video, idioma, t)
    if not palabras:
        raise RuntimeError("No se detectó voz en el video")
    t["texto"] = " ".join(p[2] for p in palabras)[:8000]

    cortar = str(op.get("cortar_silencios", "true")).lower() not in ("false", "0", "no")
    if cortar:
        utiles, tramos = _tramos(palabras, duracion)
    else:
        utiles, tramos = palabras, [(0.0, duracion)]
    if not tramos:
        raise RuntimeError("No quedó nada después de sacar los silencios")
    crudo = carpeta / "crudo.srt"
    final_dur = _srt_desde_palabras(utiles, tramos, crudo)

    recortado = video
    sobra_borde = tramos[0][0] > 0.3 or duracion - tramos[-1][1] > 0.3
    if cortar and (len(tramos) > 1 or sobra_borde):
        t["etapa"] = "cortando silencios y pausas"
        t["progreso"] = 50
        expr = "+".join(f"between(t,{a:.3f},{b:.3f})" for a, b in tramos)
        (carpeta / "filtro.txt").write_text(
            f"[0:v]select='{expr}',setpts=N/FRAME_RATE/TB[v];[0:a]aselect='{expr}',asetpts=N/SR/TB[a]",
            encoding="utf-8",
        )
        recortado = carpeta / "recortado.mp4"
        run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(video), "-filter_complex_script",
             str(carpeta / "filtro.txt"), "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "veryfast",
             "-crf", "21", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", str(recortado)],
            timeout=3 * 3600)

    t["detalle"] = {"duracion_original": round(duracion, 1), "duracion_final": round(final_dur, 1)}
    return [quemar_subtitulos(recortado, crudo, carpeta, "", t, "limpio.mp4").name]


def tool_clips(carpeta: Path, fuente: str, op: dict, t: dict) -> list:
    plataforma = op.get("plataforma") if op.get("plataforma") in PLATAFORMAS else "youtube_shorts"
    maximo = max(1, min(int(op.get("maximo") or 3), 5))
    t["etapa"] = "descargando el video"
    video = carpeta / "entrada.mp4"
    if es_link_de_plataforma(fuente):
        run(["yt-dlp", "-f", "bv*[height<=1080]+ba/b[height<=1080]/b", "--merge-output-format", "mp4",
             "--no-playlist", "--max-filesize", f"{MAX_MB}M", "-o", str(video), fuente], timeout=3600)
    else:
        descargar(fuente, video)
    origen = str(video)

    # Subtítulos con nuestro Whisper: AutoClip los usa en vez de bajar su propio modelo
    idioma = op.get("idioma") if op.get("idioma") in IDIOMAS else "es"
    srt = carpeta / "entrada.srt"
    transcribir(video, srt, idioma, t)

    t["etapa"] = "buscando los mejores momentos (puede tardar)"
    t["progreso"] = 65
    env = dict(os.environ)
    env.update({
        "AUTOCLIP_DATA_DIR": str(carpeta / "autoclip"),
        "LLM_PROVIDER": "openai",
        "API_OPENAI_API_KEY": LLM_KEY,
        "AUTOCLIP_API_KEY": LLM_KEY,
        "OPENAI_BASE_URL": LLM_BASE,
        "API_MODEL_NAME": LLM_MODEL,
        "PROCESSING_MAX_CLIPS_PER_COLLECTION": str(maximo),
        # temporales en el mismo disco que el proyecto (AutoClip mueve archivos con os.replace)
        "TMPDIR": str(carpeta / "tmp"),
    })
    (carpeta / "tmp").mkdir(exist_ok=True)
    cmd = ["autoclip", "produce", origen, "--srt", str(srt), "--platform", plataforma, "--json",
           "--timeout", str(3 * 3600)]
    # Sin indicación, AutoClip a veces toma una charla con poca imagen como si fuera un video de juegos
    instruccion = str(op.get("instruccion") or "").strip() or (
        "Es una charla, entrevista o contenido de un negocio (no es un video de juegos). "
        "Buscá los momentos más útiles, claros o llamativos para redes."
    )
    cmd += ["--instruction", instruccion[:500]]
    r = subprocess.run(cmd, cwd=str(carpeta), env=env, capture_output=True, text=True, timeout=4 * 3600)
    try:
        datos = json.loads(r.stdout[r.stdout.index("{"):])
    except Exception:
        raise RuntimeError("AutoClip no respondió: " + " | ".join((r.stderr or r.stdout or "").strip().splitlines()[-4:])[:600])
    if not datos.get("ok"):
        detalle = datos.get("error") or (datos.get("analysis") or {}).get("error") or datos.get("stage")
        raise RuntimeError(f"AutoClip falló: {detalle}")

    # Buscar los videos generados (rutas en el JSON o, si no, los .mp4 del proyecto)
    rutas = []
    def juntar(x):
        if isinstance(x, dict):
            for v in x.values():
                juntar(v)
        elif isinstance(x, list):
            for v in x:
                juntar(v)
        elif isinstance(x, str) and x.lower().endswith(".mp4") and Path(x).exists():
            rutas.append(Path(x))
    juntar(datos)
    if not rutas:
        rutas = sorted((carpeta / "autoclip").rglob("*.mp4"), key=lambda p: p.stat().st_mtime)
        rutas = [r for r in rutas if r.name != "entrada.mp4"]
    vistos, archivos = set(), []
    for i, r in enumerate(rutas):
        if r.resolve() in vistos or len(archivos) >= maximo:
            continue
        vistos.add(r.resolve())
        nombre = f"clip-{len(archivos) + 1}.mp4"
        shutil.copy(r, carpeta / nombre)
        archivos.append(nombre)
    if not archivos:
        raise RuntimeError("AutoClip no encontró momentos para recortar (probá con un video más largo o con charla)")
    t["resumen"] = {k: datos.get(k) for k in ("project_id", "status", "template") if isinstance(datos, dict)}
    return archivos


HERRAMIENTAS = {"subtitulos": tool_subtitulos, "clips": tool_clips, "limpio": tool_limpio}


def trabajador():
    while True:
        jid, pedido = cola.get()
        t = trabajos[jid]
        t["estado"] = "procesando"
        inicio = time.time()
        try:
            carpeta = WORK / jid
            carpeta.mkdir(parents=True, exist_ok=True)
            t["archivos"] = HERRAMIENTAS[pedido["tool"]](carpeta, pedido["source"], pedido.get("options") or {}, t)
            t["estado"], t["progreso"], t["etapa"] = "listo", 100, "listo"
            log(jid, pedido["tool"], "listo en", int(time.time() - inicio), "s")
        except Exception as e:
            t["estado"], t["error"] = "error", str(e)[:800]
            log(jid, pedido["tool"], "error:", e)
            traceback.print_exc()
        finally:
            # liberar espacio: dejar solo los resultados
            carpeta = WORK / jid
            for p in carpeta.iterdir() if carpeta.exists() else []:
                if p.name not in (t.get("archivos") or []):
                    shutil.rmtree(p, ignore_errors=True) if p.is_dir() else p.unlink(missing_ok=True)
            cola.task_done()


def limpiador():
    while True:
        time.sleep(600)
        ahora = time.time()
        for jid, t in list(trabajos.items()):
            if ahora - t["creado"] > SEIS_HORAS:
                shutil.rmtree(WORK / jid, ignore_errors=True)
                trabajos.pop(jid, None)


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
            self.send_response(200)
            self.send_header("Content-Type", "video/mp4")
            self.send_header("Content-Length", str(p.stat().st_size))
            self.end_headers()
            with open(p, "rb") as f:
                shutil.copyfileobj(f, self.wfile)
            return
        if self.headers.get("x-tools-token") != TOKEN:
            return self._json(401, {"error": "No autorizado"})
        m = re.match(r"^/jobs/([0-9a-f-]{36})$", self.path)
        if m and m.group(1) in trabajos:
            t = trabajos[m.group(1)]
            return self._json(200, {k: t.get(k) for k in ("estado", "etapa", "progreso", "error", "archivos", "resumen", "texto", "detalle")})
        return self._json(404, {"error": "No existe"})

    def do_POST(self):
        if self.headers.get("x-tools-token") != TOKEN:
            return self._json(401, {"error": "No autorizado"})
        if self.path != "/jobs":
            return self._json(404, {"error": "No existe"})
        try:
            largo = int(self.headers.get("Content-Length") or 0)
            if largo > 100_000:
                return self._json(413, {"error": "Pedido demasiado grande"})
            pedido = json.loads(self.rfile.read(largo) or b"{}")
        except Exception:
            return self._json(400, {"error": "JSON inválido"})
        if pedido.get("tool") not in HERRAMIENTAS:
            return self._json(400, {"error": "Herramienta desconocida"})
        if not re.match(r"^https?://", str(pedido.get("source") or "")):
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
    log(f"escuchando en :{PORT} (whisper {WHISPER_MODEL}, modelo {LLM_MODEL})")
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
