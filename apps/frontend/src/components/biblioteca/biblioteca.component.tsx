'use client';

// CNS: Biblioteca de medios por cliente. Un solo "Editar" por video abre el editor completo: cortes, subtítulos
// (estilo, tipografía de la marca o sin subtítulos), borradores en las redes, clips para reels y datos. Todo en español.
import { CSSProperties, FC, PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { clienteActivo } from '@gitroom/frontend/components/new-layout/cliente.activo';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { PixabayBuscador } from '@gitroom/frontend/components/biblioteca/pixabay.component';

interface Medio {
  id: string;
  name: string;
  originalName?: string | null;
  alt?: string | null;
  thumbnail?: string | null;
  path: string;
  createdAt?: string;
  customerId?: string | null;
}

interface Marca {
  colorFondo: string;
  colorTexto: string;
  colorAcento: string;
  logoPath?: string | null;
  fuenteNombre?: string | null;
  fuentePath?: string | null;
  web?: string | null;
  tono?: string | null;
  video?: string | null;
}

/** Cómo se editan los videos de un cliente (se guarda en el kit de marca). */
interface VideoMarca {
  estilo: string;
  posicion: 'abajo' | 'centro' | 'arriba';
  karaoke: boolean;
  gancho: boolean;
  cierre: boolean;
  cierreTexto: string;
  subtitulos: boolean;
  /** '' = el color del estilo elegido */
  colorTexto: string;
  /** '' = el color de acento de la marca */
  resaltado: string;
  /** 'Automática', 'Sin música' o el nombre de la pista */
  musica: string;
  musicaVolumen: number;
}
const videoDeMarca = (m?: Marca | null): VideoMarca => {
  let v: any = {};
  try {
    v = JSON.parse(m?.video || '{}');
  } catch {
    v = {};
  }
  return {
    estilo: v.estilo || 'clasico',
    posicion: v.posicion || 'abajo',
    karaoke: v.karaoke !== false,
    gancho: v.gancho !== false,
    cierre: v.cierre !== false,
    cierreTexto: v.cierreTexto || 'Escribinos',
    subtitulos: v.subtitulos !== false,
    colorTexto: v.colorTexto || '',
    resaltado: v.resaltado || '',
    musica: v.musica || 'Automática',
    musicaVolumen: v.musicaVolumen ?? 40,
  };
};

/** Color del texto de los subtítulos y de la palabra que se resalta. Vacío = el del estilo / el acento de la marca. */
const ColoresSubtitulo: FC<{
  colorTexto: string;
  resaltado: string;
  porDefectoTexto: string;
  porDefectoResaltado: string;
  karaoke: boolean;
  onCambio: (c: { colorTexto?: string; resaltado?: string }) => void;
}> = ({ colorTexto, resaltado, porDefectoTexto, porDefectoResaltado, karaoke, onCambio }) => {
  const fila = (titulo: string, valor: string, defecto: string, clave: 'colorTexto' | 'resaltado', nota: string) => (
    <div className="flex items-center gap-[10px] text-[13px]">
      <input
        type="color"
        value={valor || defecto}
        onChange={(e) => onCambio({ [clave]: e.target.value })}
        className="h-[34px] w-[48px] bg-transparent cursor-pointer"
        aria-label={titulo}
      />
      <span className="flex-1">
        {titulo}
        <span className="opacity-60"> · {valor ? 'elegido' : nota}</span>
      </span>
      {valor && (
        <button type="button" className="text-[12px] underline opacity-70" onClick={() => onCambio({ [clave]: '' })}>
          Volver al original
        </button>
      )}
    </div>
  );
  return (
    <div className="flex flex-col gap-[8px]">
      {fila('Color del texto', colorTexto, porDefectoTexto, 'colorTexto', 'el del estilo')}
      {karaoke && fila('Color de la palabra resaltada', resaltado, porDefectoResaltado, 'resaltado', 'el acento de la marca')}
    </div>
  );
};

interface Cliente {
  id: string;
  nombre: string;
  marca?: Marca | null;
  medios: number;
  redes: number;
}

interface Cuenta {
  id: string;
  nombre: string;
  redes: { id: string; nombre: string; red: string; reconectar: boolean }[];
}

interface Estilo {
  id: string;
  nombre: string;
  texto: string;
  borde: string | null;
  caja: string | null;
  negrita: boolean;
}

interface Subtitulo {
  inicio: number;
  fin: number;
  texto: string;
  palabras?: { i: number; f: number; t: string }[];
}

type Tipo = 'subtitulos' | 'limpio' | 'automatico' | 'clips' | 'pieza';

interface EstadoTrabajo {
  tipo: Tipo;
  estado: 'procesando' | 'revisar' | 'listo' | 'error';
  etapa: string;
  progreso: number;
  error?: string;
  nombre: string;
  cues?: Subtitulo[];
  opciones?: any;
  borradores?: number;
  medios?: { id: string; path: string }[];
  detalle?: { duracion_original?: number; duracion_final?: number };
  id?: string;
  duracionBase?: number;
  cortes?: [number, number][];
  edicion?: any;
}

interface AlSubir {
  modo: 'nada' | 'automatico' | 'editar';
  cuenta: string;
}

const CLAVE_AL_SUBIR = 'cns-biblioteca-al-subir';
const CLAVE_CLIENTE = 'cns-biblioteca-cliente';
const esIdCliente = (c: string) => !!c && c !== 'todos' && c !== 'sin-cliente';

const leer = <T,>(clave: string, defecto: T): T => {
  try {
    const v = localStorage.getItem(clave);
    return v ? (JSON.parse(v) as T) : defecto;
  } catch {
    return defecto;
  }
};
const guardar = (clave: string, valor: unknown) => {
  try {
    localStorage.setItem(clave, JSON.stringify(valor));
  } catch {}
};

const esVideo = (path: string) => /\.(mp4|mov|webm|m4v)(\?|$)/i.test(path || '');
const nombreDe = (m: Medio) => m.originalName || m.name;
const fecha = (d?: string) =>
  d ? new Date(d).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
const TITULOS: Record<Tipo, string> = {
  subtitulos: 'Edición',
  limpio: 'Edición',
  automatico: 'Edición y borradores',
  clips: 'Clips',
  pieza: 'Video de una pieza',
};

const campo =
  'w-full bg-newBgColorInner border border-newTableBorder rounded-[8px] text-newTextColor px-[12px] py-[9px] outline-none focus:border-[#0E82EC]';
const boton =
  'h-[34px] px-[10px] rounded-[8px] text-[13px] flex items-center justify-center gap-[6px] border border-newTableBorder hover:border-[#0E82EC] hover:text-[#0E82EC] transition-colors disabled:opacity-50';
const botonPrincipal =
  'h-[38px] px-[16px] rounded-[8px] text-[14px] font-[600] text-white bg-[#0E82EC] hover:bg-[#0A67BD] flex items-center justify-center gap-[8px] transition-colors disabled:opacity-60';

/** Cómo se ve el estilo, en chiquito. */
const estiloCss = (e?: Estilo) => {
  if (!e) return {};
  return {
    color: e.texto,
    fontWeight: e.negrita ? 700 : 500,
    background: e.caja || 'transparent',
    padding: e.caja ? '2px 8px' : 0,
    borderRadius: 4,
    textShadow: e.borde
      ? `-1.5px -1.5px 0 ${e.borde}, 1.5px -1.5px 0 ${e.borde}, -1.5px 1.5px 0 ${e.borde}, 1.5px 1.5px 0 ${e.borde}`
      : 'none',
  } as CSSProperties;
};

const SelectorEstilo: FC<{
  estilos: Estilo[];
  estilo: string;
  posicion: string;
  onEstilo: (v: string) => void;
  onPosicion: (v: string) => void;
}> = ({ estilos, estilo, posicion, onEstilo, onPosicion }) => (
  <div className="flex flex-col gap-[8px]">
    <span className="text-[14px]">Estilo de los subtítulos</span>
    <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-[8px]">
      {estilos.map((e) => (
        <button
          type="button"
          key={e.id}
          onClick={() => onEstilo(e.id)}
          className={`rounded-[8px] border-2 p-[6px] flex flex-col items-center gap-[6px] transition-colors ${
            estilo === e.id ? 'border-[#0E82EC]' : 'border-newTableBorder hover:border-[#0E82EC]/50'
          }`}
        >
          <div className="w-full h-[54px] rounded-[6px] bg-gradient-to-br from-[#334155] to-[#0f172a] flex items-end justify-center pb-[6px]">
            <span className="text-[12px] leading-tight" style={estiloCss(e)}>
              Así se ve
            </span>
          </div>
          <span className="text-[12px]">{e.nombre}</span>
        </button>
      ))}
    </div>
    <div className="flex items-center gap-[8px] text-[13px]">
      <span>Posición:</span>
      {[
        ['abajo', 'Abajo'],
        ['centro', 'Centro'],
        ['arriba', 'Arriba'],
      ].map(([v, t]) => (
        <button
          type="button"
          key={v}
          onClick={() => onPosicion(v)}
          className={`px-[10px] h-[28px] rounded-full border ${
            posicion === v ? 'border-[#0E82EC] bg-[#0E82EC] text-white' : 'border-newTableBorder'
          }`}
        >
          {t}
        </button>
      ))}
    </div>
  </div>
);

const Vista: FC<{ medio: Medio }> = ({ medio }) => (
  <div className="w-full flex justify-center items-center">
    {esVideo(medio.path) ? (
      <video src={medio.path} controls autoPlay className="max-h-[72vh] max-w-full rounded-[8px] bg-black" />
    ) : (
      <img src={medio.path} alt={medio.alt || ''} className="max-h-[72vh] max-w-full rounded-[8px] object-contain" />
    )}
  </div>
);

/** Kit de marca de un cliente: logo, tipografía, colores, web y tono. Lo usan los videos y la IA. */
const KitMarca: FC<{
  cliente: Cliente;
  estilos: Estilo[];
  onGuardar: (m: Omit<Partial<Marca>, 'video'> & { video?: VideoMarca }) => Promise<void>;
  onCambio: () => void;
  cerrar: () => void;
}> = ({ cliente, estilos, onGuardar, onCambio, cerrar }) => {
  const fetch = useFetch();
  const toaster = useToaster();
  const m = cliente.marca;
  const [colorFondo, setColorFondo] = useState(m?.colorFondo || '#0f172a');
  const [colorTexto, setColorTexto] = useState(m?.colorTexto || '#ffffff');
  const [colorAcento, setColorAcento] = useState(m?.colorAcento || '#0e82ec');
  const [logoPath, setLogoPath] = useState(m?.logoPath || '');
  const [fuente, setFuente] = useState<{ nombre: string; path: string } | null>(
    m?.fuentePath ? { nombre: m.fuenteNombre || 'Tipografía', path: m.fuentePath } : null
  );
  const [familiaPrevia, setFamiliaPrevia] = useState('');
  const [web, setWeb] = useState(m?.web || '');
  const [tono, setTono] = useState(m?.tono || '');
  const [video, setVideo] = useState<VideoMarca>(videoDeMarca(m));
  const cambiarVideo = (c: Partial<VideoMarca>) => setVideo((v) => ({ ...v, ...c }));
  const [guardando, setGuardando] = useState(false);
  const [subiendo, setSubiendo] = useState<'' | 'logo' | 'fuente'>('');
  const inputLogo = useRef<HTMLInputElement>(null);
  const inputFuente = useRef<HTMLInputElement>(null);
  const { data, mutate } = useSWR<{ results: Medio[] }>(`kit-${cliente.id}`, async () =>
    (await fetch(`/media?page=1&cliente=${cliente.id}`)).json()
  );
  const imagenes = (data?.results || []).filter((x) => !esVideo(x.path));

  // Vista previa con la tipografía de la marca
  useEffect(() => {
    if (!fuente?.path) {
      setFamiliaPrevia('');
      return;
    }
    const familia = `kit-${cliente.id}-${Date.now()}`;
    new FontFace(familia, `url(${fuente.path})`)
      .load()
      .then((f) => {
        (document.fonts as any).add(f);
        setFamiliaPrevia(familia);
      })
      .catch(() => setFamiliaPrevia(''));
  }, [fuente?.path]);

  const subirLogo = async (archivo?: File) => {
    if (!archivo) return;
    setSubiendo('logo');
    const form = new FormData();
    form.append('file', archivo);
    const r = await fetch('/media/upload-simple', { method: 'POST', body: form });
    const medio = await r.json().catch(() => null);
    if (r.ok && medio?.id) {
      await fetch(`/media/${medio.id}/editar`, { method: 'POST', body: JSON.stringify({ customerId: cliente.id }) });
      setLogoPath(medio.path);
      mutate();
      onCambio();
    } else {
      toaster.show('No se pudo subir el logo (tiene que ser PNG, JPG o WEBP)', 'warning');
    }
    setSubiendo('');
    if (inputLogo.current) inputLogo.current.value = '';
  };

  const subirFuente = async (archivo?: File) => {
    if (!archivo) return;
    setSubiendo('fuente');
    const form = new FormData();
    form.append('file', archivo);
    const r = await fetch(`/cns/clientes/${cliente.id}/fuente`, { method: 'POST', body: form });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j?.fuentePath) {
      setFuente({ nombre: j.fuenteNombre || archivo.name, path: j.fuentePath });
      onCambio();
    } else {
      toaster.show(j?.message || 'No se pudo subir la tipografía (tiene que ser .ttf u .otf)', 'warning');
    }
    setSubiendo('');
    if (inputFuente.current) inputFuente.current.value = '';
  };

  const quitarFuente = async () => {
    const r = await fetch(`/cns/clientes/${cliente.id}/fuente`, { method: 'DELETE' });
    if (r.ok) {
      setFuente(null);
      onCambio();
    }
  };

  const letra = familiaPrevia ? `'${familiaPrevia}', sans-serif` : undefined;
  return (
    <div className="flex flex-col gap-[16px] w-[min(680px,88vw)]">
      <div className="text-[13px] opacity-70">
        Con esto se arman los videos de {cliente.nombre}: el logo y la tipografía van en los videos automáticos y en los
        subtítulos, y la IA escribe con su tono.
      </div>

      {/* Vista previa */}
      <div
        className="rounded-[12px] flex flex-col items-center justify-center gap-[8px] p-[18px] min-h-[150px]"
        style={{ background: colorFondo }}
      >
        {logoPath && <img src={logoPath} alt="" className="max-h-[56px] max-w-[160px] object-contain" />}
        <span style={{ color: colorTexto, fontWeight: 800, fontSize: 24, fontFamily: letra }}>{cliente.nombre}</span>
        <span style={{ color: colorTexto, opacity: 0.8, fontSize: 14, fontFamily: letra }}>
          Así se ven los textos de tus videos
        </span>
        <span className="text-[12px] px-[10px] py-[2px] rounded-full text-white" style={{ background: colorAcento }}>
          {web || 'tu web o usuario'}
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-[16px]">
        {/* Logo */}
        <div className="flex flex-col gap-[8px]">
          <span className="text-[14px] font-[600]">Logo</span>
          <input
            ref={inputLogo}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => subirLogo(e.target.files?.[0])}
          />
          <div className="flex gap-[8px] flex-wrap max-h-[150px] overflow-y-auto">
            <button
              type="button"
              onClick={() => inputLogo.current?.click()}
              disabled={subiendo === 'logo'}
              className="w-[64px] h-[64px] rounded-[8px] border-2 border-dashed border-[#0E82EC] text-[#0E82EC] text-[11px] leading-tight"
            >
              {subiendo === 'logo' ? 'Subiendo…' : '+ Subir logo'}
            </button>
            {imagenes.map((i) => (
              <button
                key={i.id}
                type="button"
                title="Usar este como logo"
                onClick={() => setLogoPath(i.path)}
                className={`w-[64px] h-[64px] rounded-[8px] border-2 bg-white p-[4px] ${
                  logoPath === i.path ? 'border-[#0E82EC]' : 'border-newTableBorder'
                }`}
              >
                <img src={i.path} alt="" className="w-full h-full object-contain" />
              </button>
            ))}
          </div>
          <span className="text-[12px] opacity-60">Mejor un PNG con fondo transparente.</span>
        </div>

        {/* Tipografía */}
        <div className="flex flex-col gap-[8px]">
          <span className="text-[14px] font-[600]">Tipografía</span>
          <input
            ref={inputFuente}
            type="file"
            accept=".ttf,.otf,font/ttf,font/otf"
            className="hidden"
            onChange={(e) => subirFuente(e.target.files?.[0])}
          />
          {fuente ? (
            <div className="flex items-center justify-between gap-[10px] p-[10px] rounded-[8px] border border-newTableBorder">
              <span className="text-[18px] truncate" style={{ fontFamily: letra }}>
                {fuente.nombre}
              </span>
              <span className="flex gap-[6px] shrink-0">
                <button className={`${boton} !h-[28px]`} onClick={() => inputFuente.current?.click()}>
                  Cambiar
                </button>
                <button className={`${boton} !h-[28px] !text-red-400`} onClick={quitarFuente}>
                  Quitar
                </button>
              </span>
            </div>
          ) : (
            <button
              type="button"
              className={`${boton} !h-[64px] border-dashed !border-[#0E82EC] !text-[#0E82EC]`}
              disabled={subiendo === 'fuente'}
              onClick={() => inputFuente.current?.click()}
            >
              {subiendo === 'fuente' ? 'Subiendo…' : '+ Subir tipografía (.ttf u .otf)'}
            </button>
          )}
          <span className="text-[12px] opacity-60">
            Se usa en los títulos y textos de los videos y en los subtítulos. Se guarda al subirla. Si no cargás ninguna, se
            usan las de CNS.
          </span>
        </div>
      </div>

      <div className="flex gap-[14px] flex-wrap">
        {[
          ['Fondo', colorFondo, setColorFondo],
          ['Texto', colorTexto, setColorTexto],
          ['Acento', colorAcento, setColorAcento],
        ].map(([n, v, s]: any) => (
          <label key={n} className="flex flex-col gap-[6px] items-start">
            <span className="text-[14px]">{n}</span>
            <div className="flex items-center gap-[8px]">
              <input type="color" value={v} onChange={(e) => s(e.target.value)} className="h-[38px] w-[54px] bg-transparent" />
              <span className="text-[12px] opacity-70">{v}</span>
            </div>
          </label>
        ))}
      </div>
      <div className="flex flex-col gap-[12px] p-[14px] rounded-[10px] border border-newTableBorder">
        <span className="text-[14px] font-[600]">Videos de {cliente.nombre}</span>
        <span className="text-[12px] opacity-60">
          Así salen los videos que se editan solos al subirlos (y los clips). En cada video lo podés cambiar.
        </span>
        <Interruptor activo={video.subtitulos} onCambio={(v) => cambiarVideo({ subtitulos: v })} texto="Subtítulos" />
        {video.subtitulos && (
          <>
            <SelectorEstilo
              estilos={estilos}
              estilo={video.estilo}
              posicion={video.posicion}
              onEstilo={(v) => cambiarVideo({ estilo: v })}
              onPosicion={(v) => cambiarVideo({ posicion: v as any })}
            />
            <Interruptor
              activo={video.karaoke}
              onCambio={(v) => cambiarVideo({ karaoke: v })}
              texto="Resaltar palabra por palabra"
            />
            <ColoresSubtitulo
              colorTexto={video.colorTexto}
              resaltado={video.resaltado}
              porDefectoTexto={estilos.find((e) => e.id === video.estilo)?.texto || '#ffffff'}
              porDefectoResaltado={colorAcento || '#ffd400'}
              karaoke={video.karaoke}
              onCambio={(c) => cambiarVideo(c)}
            />
          </>
        )}
        <Interruptor activo={video.gancho} onCambio={(v) => cambiarVideo({ gancho: v })} texto="Gancho escrito por la IA en los primeros 3 segundos" />
        <Interruptor activo={video.cierre} onCambio={(v) => cambiarVideo({ cierre: v })} texto="Cierre con el logo y la web" />
        {video.cierre && (
          <input
            className={`${campo} !w-full sm:!w-[260px]`}
            maxLength={60}
            value={video.cierreTexto}
            placeholder="Frase del cierre (ej: Escribinos)"
            onChange={(e) => cambiarVideo({ cierreTexto: e.target.value })}
          />
        )}
        <ControlMusica
          pista={video.musica}
          volumen={video.musicaVolumen}
          onCambio={(c) =>
            cambiarVideo({
              ...(c.pista !== undefined ? { musica: c.pista } : {}),
              ...(c.volumen !== undefined ? { musicaVolumen: c.volumen } : {}),
            })
          }
        />
      </div>
      <label className="flex flex-col gap-[6px]">
        <span className="text-[14px]">Web o usuario (aparece al final de los videos)</span>
        <input className={campo} value={web} onChange={(e) => setWeb(e.target.value)} placeholder="lamorochacafe.com o @lamorocha" />
      </label>
      <label className="flex flex-col gap-[6px]">
        <span className="text-[14px]">Tono de voz (cómo habla la marca)</span>
        <textarea
          className={campo}
          rows={3}
          value={tono}
          onChange={(e) => setTono(e.target.value)}
          placeholder="Ej: cercano, porteño, con humor; sin tecnicismos; tutea"
        />
      </label>
      <div className="flex justify-end gap-[8px]">
        <button className={boton} onClick={cerrar}>
          Cancelar
        </button>
        <button
          className={botonPrincipal}
          disabled={guardando}
          onClick={async () => {
            setGuardando(true);
            await onGuardar({ colorFondo, colorTexto, colorAcento, logoPath: logoPath || null, web, tono, video });
            setGuardando(false);
            cerrar();
          }}
        >
          Guardar
        </button>
      </div>
    </div>
  );
};

const NuevoCliente: FC<{ onCrear: (n: string) => Promise<void>; cerrar: () => void }> = ({ onCrear, cerrar }) => {
  const [nombre, setNombre] = useState('');
  return (
    <div className="flex flex-col gap-[14px] w-[min(420px,80vw)]">
      <input className={campo} autoFocus placeholder="Nombre del cliente" value={nombre} onChange={(e) => setNombre(e.target.value)} />
      <div className="flex justify-end gap-[8px]">
        <button className={boton} onClick={cerrar}>
          Cancelar
        </button>
        <button
          className={botonPrincipal}
          disabled={!nombre.trim()}
          onClick={async () => {
            await onCrear(nombre.trim());
            cerrar();
          }}
        >
          Crear
        </button>
      </div>
    </div>
  );
};

type Tramo = [number, number];
interface EstadoEditor {
  cues: Subtitulo[];
  cortes: Tramo[];
}

const fmtTiempo = (s: number) => {
  const m = Math.floor(Math.max(0, s) / 60);
  return `${m}:${(Math.max(0, s) - m * 60).toFixed(1).padStart(4, '0')}`;
};
const redondo = (s: number) => Math.round(s * 100) / 100;

/** Une y ordena los tramos cortados. */
const unirTramos = (lista: Tramo[]): Tramo[] => {
  const orden = [...lista].filter(([a, b]) => b - a >= 0.05).sort((x, y) => x[0] - y[0]);
  const res: Tramo[] = [];
  for (const [a, b] of orden) {
    const u = res[res.length - 1];
    if (u && a <= u[1] + 0.01) u[1] = Math.max(u[1], b);
    else res.push([a, b]);
  }
  return res;
};

/**
 * Línea de tiempo: onda del audio, subtítulos, tramos cortados y el cursor.
 * Clic = mover el cursor; arrastrar = elegir un tramo (con manijas para ajustarlo).
 */
const LineaDeTiempo: FC<{
  duracion: number;
  tiempo: number;
  picos: number[];
  cues: Subtitulo[];
  cortes: Tramo[];
  elegido: number | null;
  seleccion: Tramo | null;
  corteElegido: number | null;
  onIr: (s: number) => void;
  onSeleccion: (t: Tramo | null) => void;
  onElegirCue: (i: number) => void;
  onElegirCorte: (i: number | null) => void;
}> = ({ duracion, tiempo, picos, cues, cortes, elegido, seleccion, corteElegido, onIr, onSeleccion, onElegirCue, onElegirCorte }) => {
  const [zoom, setZoom] = useState(1);
  const barra = useRef<HTMLDivElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  const arrastre = useRef<{ modo: 'nuevo' | 'inicio' | 'fin' | 'cursor'; x0: number; t0: number; movio: boolean } | null>(null);
  const dur = duracion || 1;
  const pct = (s: number) => `${(Math.min(dur, Math.max(0, s)) / dur) * 100}%`;
  const tiempoEn = (clientX: number) => {
    const r = barra.current!.getBoundingClientRect();
    return redondo(Math.min(dur, Math.max(0, ((clientX - r.left) / r.width) * dur)));
  };

  // Que el cursor no se salga de la vista cuando hay zoom
  useEffect(() => {
    const c = caja.current;
    const b = barra.current;
    if (!c || !b || zoom === 1) return;
    const x = (tiempo / dur) * b.scrollWidth;
    if (x < c.scrollLeft + 20 || x > c.scrollLeft + c.clientWidth - 20) c.scrollLeft = x - c.clientWidth / 3;
  }, [tiempo, zoom]);

  const bajar = (e: ReactPointerEvent, modo: 'nuevo' | 'inicio' | 'fin' | 'cursor') => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    arrastre.current = { modo, x0: e.clientX, t0: tiempoEn(e.clientX), movio: false };
  };
  const mover = (e: ReactPointerEvent) => {
    const a = arrastre.current;
    if (!a) return;
    if (Math.abs(e.clientX - a.x0) > 4) a.movio = true;
    if (!a.movio) return;
    const t = tiempoEn(e.clientX);
    if (a.modo === 'cursor') onIr(t);
    else if (a.modo === 'nuevo') onSeleccion([Math.min(a.t0, t), Math.max(a.t0, t)]);
    else if (a.modo === 'inicio' && seleccion) onSeleccion([Math.min(t, seleccion[1] - 0.05), seleccion[1]]);
    else if (a.modo === 'fin' && seleccion) onSeleccion([seleccion[0], Math.max(t, seleccion[0] + 0.05)]);
  };
  const soltar = (e: ReactPointerEvent) => {
    const a = arrastre.current;
    arrastre.current = null;
    if (!a) return;
    if (!a.movio && a.modo === 'nuevo') {
      // clic suelto: mover el cursor; si cae en un corte, elegirlo
      const t = tiempoEn(e.clientX);
      const ic = cortes.findIndex(([x, y]) => t >= x && t <= y);
      onSeleccion(null);
      onElegirCorte(ic >= 0 ? ic : null);
      onIr(t);
    }
  };

  const ancho = picos.length || 1;
  return (
    <div className="flex flex-col gap-[6px]">
      <div ref={caja} className="w-full overflow-x-auto rounded-[8px] bg-newBgColor border border-newTableBorder">
        <div
          ref={barra}
          className="relative h-[86px] select-none touch-none cursor-crosshair"
          style={{ width: `${zoom * 100}%` }}
          onPointerDown={(e) => bajar(e, 'nuevo')}
          onPointerMove={mover}
          onPointerUp={soltar}
        >
          {/* onda del audio */}
          <svg className="absolute inset-x-0 top-[4px] h-[56px] w-full" viewBox={`0 0 ${ancho} 100`} preserveAspectRatio="none">
            {picos.map((p, i) => {
              const h = Math.max(2, p * 96);
              return <rect key={i} x={i} y={50 - h / 2} width={0.8} height={h} fill="#38BDF8" opacity={0.75} />;
            })}
          </svg>
          {!picos.length && (
            <div className="absolute inset-x-0 top-[24px] text-center text-[11px] opacity-50">Cargando la onda del audio…</div>
          )}
          {/* subtítulos */}
          {cues.map((c, i) => (
            <div
              key={i}
              title={c.texto}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onElegirCue(i)}
              className={`absolute bottom-[4px] h-[14px] rounded-[3px] cursor-pointer text-[9px] leading-[14px] px-[3px] overflow-hidden whitespace-nowrap text-white ${
                elegido === i ? 'bg-[#0A67BD] ring-1 ring-white' : 'bg-[#0E82EC]/70 hover:bg-[#0E82EC]'
              }`}
              style={{ left: pct(c.inicio), width: `calc(${pct(c.fin)} - ${pct(c.inicio)})` }}
            >
              {c.texto}
            </div>
          ))}
          {/* tramos cortados */}
          {cortes.map(([a, b], i) => (
            <div
              key={`c${i}`}
              className={`absolute top-0 bottom-0 pointer-events-none border-x ${
                corteElegido === i ? 'border-red-500 bg-red-500/45' : 'border-red-500/60 bg-red-500/25'
              }`}
              style={{
                left: pct(a),
                width: `calc(${pct(b)} - ${pct(a)})`,
                backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 6px, rgba(0,0,0,.25) 6px 8px)',
              }}
            />
          ))}
          {/* selección */}
          {seleccion && (
            <div
              className="absolute top-0 bottom-0 bg-[#0E82EC]/25 border-x-2 border-[#0E82EC]"
              style={{ left: pct(seleccion[0]), width: `calc(${pct(seleccion[1])} - ${pct(seleccion[0])})` }}
            >
              <div
                className="absolute -left-[7px] top-1/2 -translate-y-1/2 w-[12px] h-[34px] rounded-[4px] bg-[#0E82EC] cursor-ew-resize"
                onPointerDown={(e) => bajar(e, 'inicio')}
                onPointerMove={mover}
                onPointerUp={soltar}
              />
              <div
                className="absolute -right-[7px] top-1/2 -translate-y-1/2 w-[12px] h-[34px] rounded-[4px] bg-[#0E82EC] cursor-ew-resize"
                onPointerDown={(e) => bajar(e, 'fin')}
                onPointerMove={mover}
                onPointerUp={soltar}
              />
            </div>
          )}
          {/* cursor (se arrastra desde la cabeza) */}
          <div className="absolute top-0 bottom-0 w-[2px] bg-white shadow-[0_0_0_1px_rgba(0,0,0,.4)] pointer-events-none" style={{ left: pct(tiempo) }}>
            <div
              className="absolute -top-[1px] -left-[7px] w-[16px] h-[14px] rounded-b-[6px] bg-white shadow pointer-events-auto cursor-grab"
              onPointerDown={(e) => bajar(e, 'cursor')}
              onPointerMove={mover}
              onPointerUp={soltar}
              title="Arrastrá para moverte por el video"
            />
          </div>
        </div>
      </div>
      <div className="flex items-center justify-between text-[11px] opacity-70">
        <span>Clic: ir a ese momento · Arrastrar: elegir un tramo para cortar</span>
        <span className="flex items-center gap-[4px]">
          Zoom
          {[1, 2, 4, 8].map((z) => (
            <button
              key={z}
              onClick={() => setZoom(z)}
              className={`px-[6px] rounded-[4px] ${zoom === z ? 'bg-[#0E82EC] text-white' : 'hover:text-[#0E82EC]'}`}
            >
              {z}x
            </button>
          ))}
        </span>
      </div>
    </div>
  );
};

// ---------- Línea de tiempo del video final (igual que la composición "edicion" de Remotion) ----------
const FPS_ED = 30;
const CIERRE_SEG_ED = 2.5;

const tramosFinal = (duracionBase: number, cortes: Tramo[]) => {
  const total = Math.max(0, duracionBase || 0);
  const orden = [...cortes]
    .map(([a, b]) => [Math.max(0, a), Math.min(total, b)] as Tramo)
    .filter(([a, b]) => b - a > 0.01)
    .sort((x, y) => x[0] - y[0]);
  const quedan: Tramo[] = [];
  let previo = 0;
  for (const [a, b] of orden) {
    if (a > previo) quedan.push([previo, a]);
    previo = Math.max(previo, b);
  }
  if (total > previo) quedan.push([previo, total]);
  let desde = 0;
  return quedan
    .map(([a, b]) => {
      const frames = Math.round(b * FPS_ED) - Math.round(a * FPS_ED);
      const t = { a, b, desde, frames };
      desde += frames;
      return t;
    })
    .filter((t) => t.frames > 0);
};
const frameABaseEd = (duracionBase: number, cortes: Tramo[], frame: number) => {
  for (const t of tramosFinal(duracionBase, cortes)) {
    if (frame >= t.desde && frame < t.desde + t.frames) return t.a + (frame - t.desde) / FPS_ED;
  }
  return null;
};
const baseAFrameEd = (duracionBase: number, cortes: Tramo[], s: number) => {
  const tramos = tramosFinal(duracionBase, cortes);
  for (const t of tramos) {
    if (s < t.a) return t.desde;
    if (s < t.b) return t.desde + Math.floor((s - t.a) * FPS_ED);
  }
  const u = tramos[tramos.length - 1];
  return u ? u.desde + u.frames - 1 : 0;
};
/** Palabras con su tiempo (las de la transcripción si coinciden con el texto; si no, repartidas). */
const palabrasDeCue = (c: Subtitulo) => {
  const textos = c.texto.trim().split(/\s+/).filter(Boolean);
  if (c.palabras && c.palabras.length === textos.length) return c.palabras.map((p, k) => ({ ...p, t: textos[k] }));
  const largo = textos.reduce((s, w) => s + w.length + 1, 0) || 1;
  let t = c.inicio;
  return textos.map((w) => {
    const d = ((c.fin - c.inicio) * (w.length + 1)) / largo;
    const p = { i: t, f: t + d, t: w };
    t += d;
    return p;
  });
};

/** Pistas libres de derechos que hay en remotion-render (mismos nombres que remotion-render/src/templates/musica.tsx). */
const PISTAS_MUSICA = [
  'Lounge nu jazz',
  'Chill house (Aurec)',
  'Chill house (Kulakovka)',
  'Deep chill lounge',
  'Lamp light',
  'Chillhop',
  'Chill R&B (con voz)',
  'Chill R&B instrumental',
  'Lounge chill',
  'Lofi chill',
  'Chill hop positivo',
];

/** Música de fondo: sale sola (Automática) y baja cuando alguien habla; se puede elegir otra, apagarla o cambiar el volumen. */
const ControlMusica: FC<{ pista: string; volumen: number; onCambio: (c: { pista?: string; volumen?: number }) => void }> = ({
  pista,
  volumen,
  onCambio,
}) => (
  <div className="flex flex-col gap-[6px]">
    <span className="text-[14px]">Música de fondo (libre de derechos)</span>
    <select className={`${campo} !w-full sm:!w-[260px]`} value={pista || 'Automática'} onChange={(e) => onCambio({ pista: e.target.value })}>
      <option value="Automática">Automática (elige una para el video)</option>
      <option value="Sin música">Sin música</option>
      {PISTAS_MUSICA.map((p) => (
        <option key={p} value={p}>
          {p}
        </option>
      ))}
    </select>
    {pista !== 'Sin música' && (
      <label className="flex items-center gap-[10px] text-[13px]">
        Volumen
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={volumen}
          onChange={(e) => onCambio({ volumen: Number(e.target.value) })}
          className="w-full sm:w-[180px] accent-[#0E82EC]"
        />
        <span className="tabular-nums w-[40px]">{volumen}%</span>
      </label>
    )}
    <span className="text-[12px] opacity-60">Baja sola mientras alguien habla y vuelve a subir en las pausas.</span>
  </div>
);

interface EdicionEd {
  subtitulos: boolean;
  estilo: string;
  posicion: 'abajo' | 'centro' | 'arriba';
  karaoke: boolean;
  colorTexto: string;
  resaltado: string;
  gancho: string;
  cierre: { activo: boolean; texto: string; web: string };
  musica: { pista: string; volumen: number };
}

const Interruptor: FC<{ activo: boolean; onCambio: (v: boolean) => void; texto: string }> = ({ activo, onCambio, texto }) => (
  <label className="flex items-center gap-[10px] text-[14px] cursor-pointer w-fit select-none">
    <button
      type="button"
      onClick={() => onCambio(!activo)}
      className={`w-[38px] h-[22px] rounded-full relative transition-colors ${activo ? 'bg-[#0E82EC]' : 'bg-newTableBorder'}`}
    >
      <span
        className={`absolute top-[3px] w-[16px] h-[16px] rounded-full bg-white transition-all ${activo ? 'start-[19px]' : 'start-[3px]'}`}
      />
    </button>
    {texto}
  </label>
);

/**
 * Editor de video. La vista previa es la MISMA composición de Remotion con la que se genera el video final
 * (va en un iframe), así lo que se ve es exactamente lo que sale. Cortes en la línea de tiempo o desde el texto,
 * subtítulos (se tocan para corregirlos), diseño, y todo se guarda solo.
 */
const EditorSubtitulos: FC<{
  trabajoId: string;
  trabajo: EstadoTrabajo;
  estilos: Estilo[];
  cuentas: Cuenta[];
  marca?: Marca | null;
  clienteNombre?: string;
  clienteInicial?: string | null;
  onGenerar: (datos: {
    cues: Subtitulo[];
    cortes: Tramo[];
    edicion: EdicionEd;
    publicar: { cuenta: string; indicaciones: string } | null;
  }) => Promise<boolean>;
  cerrar: () => void;
}> = ({ trabajoId, trabajo, estilos, cuentas, marca, clienteNombre, clienteInicial, onGenerar, cerrar }) => {
  const { backendUrl } = useVariables();
  const fetch = useFetch();
  const duracionBase = Number(trabajo.duracionBase || trabajo.detalle?.duracion_final || 0);
  const [ed, setEdCrudo] = useState<EstadoEditor>({ cues: trabajo.cues || [], cortes: (trabajo.cortes as Tramo[]) || [] });
  const [historial, setHistorial] = useState<EstadoEditor[]>([]);
  const [edicion, setEdicion] = useState<EdicionEd>({
    subtitulos: trabajo.edicion?.subtitulos ?? true,
    estilo: trabajo.edicion?.estilo || 'clasico',
    posicion: trabajo.edicion?.posicion || 'abajo',
    karaoke: trabajo.edicion?.karaoke ?? true,
    colorTexto: trabajo.edicion?.colorTexto || '',
    resaltado: trabajo.edicion?.resaltado || '',
    gancho: trabajo.edicion?.gancho || '',
    cierre: {
      activo: trabajo.edicion?.cierre?.activo ?? true,
      texto: trabajo.edicion?.cierre?.texto ?? 'Escribinos',
      web: trabajo.edicion?.cierre?.web ?? marca?.web ?? '',
    },
    musica: {
      pista: trabajo.edicion?.musica?.pista || 'Automática',
      volumen: trabajo.edicion?.musica?.volumen ?? 40,
    },
  });
  const [publicar, setPublicar] = useState(trabajo.tipo === 'automatico' || !!trabajo.opciones?.cuenta);
  const [cuenta, setCuenta] = useState(
    trabajo.opciones?.cuenta ||
      (cuentas.some((c) => c.id === clienteInicial) ? (clienteInicial as string) : cuentas[0]?.id || '')
  );
  const [indicaciones, setIndicaciones] = useState(trabajo.opciones?.indicaciones || '');
  const [panel, setPanel] = useState<'texto' | 'diseno'>('texto');
  const [elegido, setElegido] = useState<number | null>(null);
  const [editandoEnVideo, setEditandoEnVideo] = useState(false);
  const [seleccion, setSeleccion] = useState<Tramo | null>(null);
  const [selPalabras, setSelPalabras] = useState<{ a: [number, number]; b: [number, number] } | null>(null);
  const arrastrando = useRef(false);
  const [corteElegido, setCorteElegido] = useState<number | null>(null);
  const [frame, setFrame] = useState(0);
  const [picos, setPicos] = useState<number[]>([]);
  const [reproduciendo, setReproduciendo] = useState(false);
  const [listo, setListo] = useState(false);
  const [aviso, setAviso] = useState('');
  const [guardado, setGuardado] = useState<'' | 'guardando' | 'guardado'>('');
  const [enviando, setEnviando] = useState(false);
  const iframe = useRef<HTMLIFrameElement>(null);
  const lista = useRef<HTMLDivElement>(null);
  const antesDeEscribir = useRef<EstadoEditor | null>(null);
  const primeraVez = useRef(true);
  const { cues, cortes } = ed;
  const est = estilos.find((e) => e.id === edicion.estilo) || estilos[0];
  const tiempo = frameABaseEd(duracionBase, cortes, frame) ?? duracionBase;
  const cuerpoFrames = tramosFinal(duracionBase, cortes).reduce((s, t) => s + t.frames, 0);
  const totalFrames = cuerpoFrames + (edicion.cierre.activo ? Math.round(CIERRE_SEG_ED * FPS_ED) : 0);
  const cortado = cortes.reduce((t, [a, b]) => t + (b - a), 0);

  const enviar = (m: any) => iframe.current?.contentWindow?.postMessage({ cns: 'editor', ...m }, window.location.origin);

  // Props de la composición: lo mismo que usa el render final
  const props = useMemo(
    () => ({
      video: `${backendUrl}/cns/trabajos/${encodeURIComponent(trabajoId)}/video`,
      duracionBase,
      cortes,
      cues,
      subtitulos: edicion.subtitulos,
      estilo: est
        ? { texto: edicion.colorTexto || est.texto, borde: est.borde, caja: est.caja, negrita: est.negrita }
        : { texto: edicion.colorTexto || '#ffffff', borde: '#000000', caja: null, negrita: true },
      posicion: edicion.posicion,
      karaoke: edicion.karaoke,
      resaltado: edicion.resaltado || undefined,
      gancho: edicion.gancho,
      cierre: edicion.cierre,
      musica: edicion.musica,
      marca: marca
        ? {
            colorFondo: marca.colorFondo,
            colorTexto: marca.colorTexto,
            colorAcento: marca.colorAcento,
            logo: marca.logoPath || undefined,
            fuente: marca.fuentePath || undefined,
            nombre: clienteNombre,
          }
        : undefined,
    }),
    [cues, cortes, edicion, est, marca, duracionBase]
  );

  useEffect(() => {
    if (listo) enviar({ tipo: 'props', props });
  }, [props, listo]);

  // Mensajes del reproductor
  useEffect(() => {
    const recibir = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin || ev.data?.cns !== 'editor') return;
      const m = ev.data;
      if (m.tipo === 'listo') {
        setListo(true);
        enviar({ tipo: 'props', props });
      }
      if (m.tipo === 'frame') setFrame(m.frame);
      if (m.tipo === 'estado') setReproduciendo(!!m.reproduciendo);
      if (m.tipo === 'subtitulo' && typeof m.i === 'number') {
        setElegido(m.i);
        setEditandoEnVideo(true);
      }
    };
    window.addEventListener('message', recibir);
    return () => window.removeEventListener('message', recibir);
  }, [props]);

  useEffect(() => {
    fetch(`/cns/trabajos/${encodeURIComponent(trabajoId)}/ondas`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.picos && setPicos(d.picos))
      .catch(() => null);
  }, [trabajoId]);

  // Se guarda solo
  useEffect(() => {
    if (primeraVez.current) {
      primeraVez.current = false;
      return;
    }
    setGuardado('guardando');
    const t = setTimeout(async () => {
      const r = await fetch(`/cns/trabajos/${encodeURIComponent(trabajoId)}/borrador`, {
        method: 'PUT',
        body: JSON.stringify({ cues, cortes, edicion }),
      }).catch(() => null);
      setGuardado(r?.ok ? 'guardado' : '');
    }, 1200);
    return () => clearTimeout(t);
  }, [cues, cortes, edicion]);

  // Historial para deshacer
  const setEd = (nuevo: Partial<EstadoEditor>) => {
    setHistorial((h) => [...h.slice(-99), ed]);
    setEdCrudo({ ...ed, ...nuevo });
  };
  const setCues = (c: Subtitulo[]) => setEd({ cues: c });
  const escribir = (i: number, texto: string) =>
    setEdCrudo((e) => ({ ...e, cues: e.cues.map((c, j) => (j === i ? { ...c, texto } : c)) }));
  const empezarAEscribir = () => (antesDeEscribir.current = ed);
  const terminarDeEscribir = () => {
    const antes = antesDeEscribir.current;
    antesDeEscribir.current = null;
    if (antes && antes.cues !== ed.cues) setHistorial((h) => [...h.slice(-99), antes]);
  };
  const deshacer = () => {
    if (!historial.length) return;
    setEdCrudo(historial[historial.length - 1]);
    setHistorial(historial.slice(0, -1));
    setAviso('');
    setCorteElegido(null);
  };

  const ir = (s: number) => {
    const f = baseAFrameEd(duracionBase, cortes, Math.max(0, s));
    setFrame(f);
    enviar({ tipo: 'ir', frame: f });
  };
  const elegir = (i: number) => {
    setElegido(i);
    setCorteElegido(null);
    if (cues[i]) ir(cues[i].inicio + 0.01);
  };
  const reproducir = () => {
    setEditandoEnVideo(false);
    enviar({ tipo: 'alternar' });
  };
  const reproducirTramo = (a: number, b: number) => {
    setEditandoEnVideo(false);
    enviar({ tipo: 'tramo', desde: baseAFrameEd(duracionBase, cortes, a), hasta: baseAFrameEd(duracionBase, cortes, b) });
  };

  const actual = cues.findIndex((c) => tiempo >= c.inicio && tiempo < c.fin);

  const cambiarTiempo = (i: number, cambio: Partial<Subtitulo>) =>
    setCues(cues.map((c, j) => (j === i ? { ...c, ...cambio } : c)));
  const borrar = (i: number) => {
    setCues(cues.filter((_, j) => j !== i));
    setAviso(`Borraste "${(cues[i]?.texto || '').slice(0, 40)}"`);
    setElegido(null);
    setEditandoEnVideo(false);
  };
  const agregarAca = () => {
    const t = redondo(tiempo);
    const sig = cues.find((c) => c.inicio > t);
    const nuevo = { inicio: t, fin: redondo(Math.min(t + 1.5, sig?.inicio ?? t + 1.5, duracionBase || t + 1.5)), texto: '' };
    const l = [...cues, nuevo].sort((a, b) => a.inicio - b.inicio);
    setCues(l);
    enviar({ tipo: 'pausa' });
    setElegido(l.indexOf(nuevo));
    setEditandoEnVideo(true);
  };
  const partir = (i: number) => {
    const c = cues[i];
    const t = redondo(tiempo);
    if (!c || t <= c.inicio || t >= c.fin) {
      setAviso('Para partir una línea, poné el cursor dentro de esa línea');
      return;
    }
    const pal = palabrasDeCue(c);
    const corte = Math.max(1, pal.findIndex((w) => w.i >= t) === -1 ? pal.length - 1 : pal.findIndex((w) => w.i >= t));
    setCues([
      ...cues.slice(0, i),
      { inicio: c.inicio, fin: t, texto: pal.slice(0, corte).map((w) => w.t).join(' '), palabras: pal.slice(0, corte) },
      { inicio: t, fin: c.fin, texto: pal.slice(corte).map((w) => w.t).join(' '), palabras: pal.slice(corte) },
      ...cues.slice(i + 1),
    ]);
  };

  // Cortes
  const cortar = (a: number, b: number, texto?: string) => {
    const nuevos = unirTramos([...cortes, [redondo(a), redondo(b)]]);
    const quedan = duracionBase - nuevos.reduce((t, [x, y]) => t + (y - x), 0);
    if (quedan < 0.5) {
      setAviso('No podés cortar todo el video');
      return;
    }
    setEd({ cortes: nuevos });
    setAviso(texto ? `Cortaste "${texto.slice(0, 40)}"` : `Cortaste ${(b - a).toFixed(1)} s`);
  };
  const quitarSeleccion = () => {
    if (!seleccion) return;
    cortar(seleccion[0], seleccion[1]);
    setSeleccion(null);
    ir(seleccion[1]);
  };
  const recuperarCorte = (i: number) => {
    setEd({ cortes: cortes.filter((_, j) => j !== i) });
    setCorteElegido(null);
  };
  const marcar = (lado: 'desde' | 'hasta') => {
    const t = redondo(tiempo);
    const [a, b] = seleccion || [t, Math.min(duracionBase || t + 1, t + 1)];
    setSeleccion(lado === 'desde' ? [Math.min(t, b - 0.05), b] : [Math.min(a, t - 0.05), Math.max(t, a + 0.05)]);
  };

  // Cortar desde el texto: palabras elegidas arrastrando
  const ordenPal = (x: [number, number], y: [number, number]) =>
    x[0] < y[0] || (x[0] === y[0] && x[1] <= y[1]) ? [x, y] : [y, x];
  const palabrasElegidas = () => {
    if (!selPalabras) return [];
    const [a, b] = ordenPal(selPalabras.a, selPalabras.b);
    const res: { i: number; f: number; t: string }[] = [];
    for (let ci = a[0]; ci <= b[0]; ci++) {
      const pal = cues[ci] ? palabrasDeCue(cues[ci]) : [];
      pal.forEach((w, k) => {
        if ((ci > a[0] || k >= a[1]) && (ci < b[0] || k <= b[1])) res.push(w);
      });
    }
    return res;
  };
  const enSel = (ci: number, k: number) => {
    if (!selPalabras) return false;
    const [a, b] = ordenPal(selPalabras.a, selPalabras.b);
    return (ci > a[0] || (ci === a[0] && k >= a[1])) && (ci < b[0] || (ci === b[0] && k <= b[1]));
  };
  const cortarPalabras = () => {
    const pal = palabrasElegidas();
    if (!pal.length) return;
    cortar(Math.max(0, pal[0].i - 0.04), pal[pal.length - 1].f + 0.04, pal.map((w) => w.t).join(' '));
    setSelPalabras(null);
  };
  useEffect(() => {
    const soltar = () => (arrastrando.current = false);
    window.addEventListener('mouseup', soltar);
    return () => window.removeEventListener('mouseup', soltar);
  }, []);

  // Seguir el video con la lista
  useEffect(() => {
    if (actual < 0 || !reproduciendo) return;
    lista.current?.querySelector(`[data-linea="${actual}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [actual, reproduciendo]);

  // Atajos: espacio, Ctrl+Z, Supr (fuera de los campos de texto)
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      const escribiendo = ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName);
      if (escribiendo) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        deshacer();
      } else if (e.code === 'Space') {
        e.preventDefault();
        reproducir();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (seleccion) {
          e.preventDefault();
          quitarSeleccion();
        } else if (selPalabras) {
          e.preventDefault();
          cortarPalabras();
        }
      }
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [ed, historial, seleccion, selPalabras, duracionBase]);

  const sel = elegido !== null ? cues[elegido] : undefined;
  const lugarEdicion =
    edicion.posicion === 'arriba' ? 'top-[14%]' : edicion.posicion === 'centro' ? 'top-[42%]' : 'bottom-[20%]';
  const elegidas = palabrasElegidas();
  const cambiarEdicion = (c: Partial<EdicionEd>) => setEdicion((e) => ({ ...e, ...c }));

  return (
    <div className="flex flex-col gap-[14px] w-full">
      <div className="flex flex-wrap items-center justify-between gap-[8px] text-[13px]">
        <span className="opacity-70">
          La vista previa es exactamente el video que sale. Tocá un subtítulo para corregirlo; para cortar, arrastrá sobre
          las palabras o sobre la línea de tiempo.
        </span>
        <span className="opacity-60">{guardado === 'guardando' ? 'Guardando…' : guardado === 'guardado' ? 'Guardado ✓' : ''}</span>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(240px,330px)_1fr] gap-[18px]">
        {/* Reproductor (misma composición que el render) */}
        <div className="flex flex-col gap-[8px]">
          <div className="relative w-full aspect-[9/16] max-h-[64vh] mx-auto rounded-[10px] overflow-hidden bg-black">
            <iframe
              ref={iframe}
              src={`${backendUrl}/cns/player/index.html`}
              title="Vista previa"
              className="absolute inset-0 w-full h-full border-0"
            />
            {!listo && (
              <div className="absolute inset-0 flex items-center justify-center text-white/70 text-[13px]">Cargando la vista previa…</div>
            )}
            {editandoEnVideo && elegido !== null && cues[elegido] && (
              <div className={`absolute inset-x-[6%] ${lugarEdicion} flex justify-center`}>
                <textarea
                  autoFocus
                  rows={2}
                  className="w-full text-center text-[15px] leading-snug rounded-[6px] p-[6px] bg-black/80 text-white outline outline-2 outline-[#0E82EC] resize-none"
                  value={cues[elegido].texto}
                  onFocus={empezarAEscribir}
                  onChange={(e) => escribir(elegido, e.target.value)}
                  onBlur={() => {
                    terminarDeEscribir();
                    setEditandoEnVideo(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      (e.target as HTMLTextAreaElement).blur();
                    }
                  }}
                />
              </div>
            )}
          </div>
          <div className="flex gap-[8px]">
            <button className={`${boton} !w-[44px]`} onClick={reproducir} title="Reproducir o pausar (espacio)">
              {reproduciendo ? '❚❚' : '▶'}
            </button>
            <button className={`${boton} flex-1`} onClick={agregarAca} title="Agrega un subtítulo en este momento">
              + Subtítulo acá
            </button>
            <button className={`${boton} flex-1`} onClick={deshacer} disabled={!historial.length} title="Deshacer (Ctrl+Z)">
              ↶ Deshacer
            </button>
          </div>
        </div>

        {/* Texto y diseño */}
        <div className="flex flex-col gap-[8px] min-w-0">
          <div className="flex gap-[6px] p-[4px] rounded-[10px] bg-newBgColor border border-newTableBorder w-fit max-w-full overflow-x-auto">
            {[
              ['texto', 'Texto y cortes'],
              ['diseno', 'Diseño'],
            ].map(([id, t]) => (
              <button
                key={id}
                onClick={() => setPanel(id as any)}
                className={`h-[30px] px-[12px] rounded-[8px] text-[13px] font-[600] ${
                  panel === id ? 'bg-[#0E82EC] text-white' : 'hover:text-[#0E82EC]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          {aviso && (
            <div className="flex items-center justify-between gap-[10px] px-[12px] py-[8px] rounded-[8px] bg-[#0E82EC]/10 text-[13px]">
              <span className="truncate">{aviso}</span>
              {historial.length > 0 && /^(Borraste|Cortaste)/.test(aviso) && (
                <button className="font-[600] text-[#0E82EC] shrink-0" onClick={deshacer}>
                  Deshacer
                </button>
              )}
              <button className="opacity-60 shrink-0" onClick={() => setAviso('')}>
                ×
              </button>
            </div>
          )}

          {panel === 'texto' ? (
            <>
              {elegidas.length > 0 && (
                <div className="flex flex-wrap items-center gap-[8px] px-[12px] py-[8px] rounded-[8px] border border-red-400/50 text-[13px]">
                  <span className="truncate max-w-[280px]">“{elegidas.map((w) => w.t).join(' ')}”</span>
                  <button className={`${boton} !h-[28px]`} onClick={() => reproducirTramo(elegidas[0].i, elegidas[elegidas.length - 1].f)}>
                    ▶ Escuchar
                  </button>
                  <button className={`${boton} !h-[28px] !border-red-400 text-red-400`} onClick={cortarPalabras} title="También con Supr">
                    ✂ Cortar estas palabras
                  </button>
                  <button className={`${boton} !h-[28px]`} onClick={() => setSelPalabras(null)}>
                    Cancelar
                  </button>
                </div>
              )}
              <div ref={lista} className="flex flex-col gap-[4px] max-h-[40vh] overflow-y-auto pe-[6px] select-none">
                {cues.map((c, i) => {
                  const pal = palabrasDeCue(c);
                  return (
                    <div
                      key={i}
                      data-linea={i}
                      className={`flex gap-[10px] items-start px-[10px] py-[7px] rounded-[8px] border transition-colors ${
                        elegido === i
                          ? 'border-[#0E82EC] bg-[#0E82EC]/10'
                          : actual === i
                          ? 'border-[#38BDF8]/60 bg-[#38BDF8]/5'
                          : 'border-transparent hover:border-newTableBorder'
                      }`}
                    >
                      <button
                        className="text-[11px] tabular-nums opacity-50 pt-[3px] w-[38px] shrink-0 text-start hover:opacity-100 hover:text-[#0E82EC]"
                        title="Editar esta línea"
                        onClick={() => elegir(i)}
                      >
                        {fmtTiempo(c.inicio)}
                      </button>
                      {elegido === i ? (
                        <textarea
                          rows={2}
                          className={`${campo} !py-[4px] text-[14px] flex-1 select-text`}
                          value={c.texto}
                          onFocus={empezarAEscribir}
                          onChange={(e) => escribir(i, e.target.value)}
                          onBlur={terminarDeEscribir}
                        />
                      ) : (
                        <span className="text-[14px] flex-1 leading-[1.7]">
                          {pal.map((w, k) => {
                            const cortada = cortes.some(([a, b]) => w.i >= a - 0.01 && w.f <= b + 0.01);
                            return (
                              <span
                                key={k}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  arrastrando.current = true;
                                  setSelPalabras({ a: [i, k], b: [i, k] });
                                }}
                                onMouseEnter={() => {
                                  if (arrastrando.current) setSelPalabras((s) => (s ? { ...s, b: [i, k] } : s));
                                }}
                                onMouseUp={() => {
                                  if (selPalabras && selPalabras.a[0] === i && selPalabras.a[1] === k) {
                                    // clic sin arrastrar: ir a esa palabra
                                    setSelPalabras(null);
                                    ir(w.i + 0.01);
                                  }
                                }}
                                className={`cursor-pointer rounded-[3px] px-[1px] ${
                                  enSel(i, k) ? 'bg-red-400/30' : cortada ? 'line-through opacity-35' : 'hover:bg-[#0E82EC]/15'
                                } ${actual === i && tiempo >= w.i && tiempo < w.f ? 'text-[#0E82EC] font-[600]' : ''}`}
                              >
                                {w.t}{' '}
                              </span>
                            );
                          })}
                          {!pal.length && <span className="opacity-40 italic">(vacío)</span>}
                        </span>
                      )}
                    </div>
                  );
                })}
                {!cues.length && (
                  <div className="text-[13px] opacity-60 p-[10px]">No hay subtítulos. Usá «Deshacer» o «+ Subtítulo acá».</div>
                )}
              </div>

              {sel && elegido !== null && (
                <div className="flex flex-col gap-[8px] p-[10px] rounded-[8px] border border-newTableBorder">
                  <div className="flex flex-wrap items-center gap-[6px] text-[12px]">
                    <span className="opacity-70 w-[52px]">Empieza</span>
                    <button className={`${boton} !h-[28px]`} onClick={() => cambiarTiempo(elegido, { inicio: redondo(Math.max(0, sel.inicio - 0.1)) })}>−0,1</button>
                    <span className="tabular-nums w-[46px] text-center">{fmtTiempo(sel.inicio)}</span>
                    <button className={`${boton} !h-[28px]`} onClick={() => cambiarTiempo(elegido, { inicio: redondo(Math.min(sel.fin - 0.1, sel.inicio + 0.1)) })}>+0,1</button>
                    <button className={`${boton} !h-[28px]`} title="Usar el momento del cursor" onClick={() => cambiarTiempo(elegido, { inicio: redondo(Math.min(tiempo, sel.fin - 0.1)) })}>
                      Acá
                    </button>
                    <span className="opacity-70 w-[52px] ms-[10px]">Termina</span>
                    <button className={`${boton} !h-[28px]`} onClick={() => cambiarTiempo(elegido, { fin: redondo(Math.max(sel.inicio + 0.1, sel.fin - 0.1)) })}>−0,1</button>
                    <span className="tabular-nums w-[46px] text-center">{fmtTiempo(sel.fin)}</span>
                    <button className={`${boton} !h-[28px]`} onClick={() => cambiarTiempo(elegido, { fin: redondo(sel.fin + 0.1) })}>+0,1</button>
                    <button className={`${boton} !h-[28px]`} title="Usar el momento del cursor" onClick={() => cambiarTiempo(elegido, { fin: redondo(Math.max(tiempo, sel.inicio + 0.1)) })}>
                      Acá
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-[6px]">
                    <button className={`${boton} !h-[30px]`} onClick={() => reproducirTramo(sel.inicio, sel.fin)}>
                      ▶ Escuchar esta línea
                    </button>
                    <button className={`${boton} !h-[30px]`} onClick={() => partir(elegido)}>
                      Partir acá
                    </button>
                    <button className={`${boton} !h-[30px]`} onClick={() => setElegido(null)}>
                      Listo
                    </button>
                    <button className={`${boton} !h-[30px] text-red-400`} onClick={() => borrar(elegido)}>
                      Borrar línea
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-col gap-[14px] max-h-[52vh] overflow-y-auto pe-[6px]">
              <Interruptor activo={edicion.subtitulos} onCambio={(v) => cambiarEdicion({ subtitulos: v })} texto="Subtítulos" />
              {edicion.subtitulos && (
                <>
                  <SelectorEstilo
                    estilos={estilos}
                    estilo={edicion.estilo}
                    posicion={edicion.posicion}
                    onEstilo={(v) => cambiarEdicion({ estilo: v })}
                    onPosicion={(v) => cambiarEdicion({ posicion: v as any })}
                  />
                  <Interruptor
                    activo={edicion.karaoke}
                    onCambio={(v) => cambiarEdicion({ karaoke: v })}
                    texto="Resaltar palabra por palabra"
                  />
                  <ColoresSubtitulo
                    colorTexto={edicion.colorTexto}
                    resaltado={edicion.resaltado}
                    porDefectoTexto={est?.texto || '#ffffff'}
                    porDefectoResaltado={marca?.colorAcento || '#ffd400'}
                    karaoke={edicion.karaoke}
                    onCambio={(c) => cambiarEdicion(c)}
                  />
                </>
              )}
              <label className="flex flex-col gap-[6px]">
                <span className="text-[14px]">Gancho (texto grande de los primeros 3 segundos; vacío = sin gancho)</span>
                <input
                  className={campo}
                  maxLength={60}
                  value={edicion.gancho}
                  placeholder="Ej: El café que no te podés perder"
                  onChange={(e) => cambiarEdicion({ gancho: e.target.value })}
                />
              </label>
              <Interruptor
                activo={edicion.cierre.activo}
                onCambio={(v) => cambiarEdicion({ cierre: { ...edicion.cierre, activo: v } })}
                texto="Cierre con la marca (logo, frase y web, 2,5 s al final)"
              />
              {edicion.cierre.activo && (
                <div className="flex gap-[10px] flex-wrap">
                  <input
                    className={`${campo} !w-full sm:!w-[200px]`}
                    maxLength={60}
                    value={edicion.cierre.texto}
                    placeholder="Frase del cierre"
                    onChange={(e) => cambiarEdicion({ cierre: { ...edicion.cierre, texto: e.target.value } })}
                  />
                  <input
                    className={`${campo} !w-full sm:!w-[220px]`}
                    maxLength={60}
                    value={edicion.cierre.web}
                    placeholder="Web o usuario"
                    onChange={(e) => cambiarEdicion({ cierre: { ...edicion.cierre, web: e.target.value } })}
                  />
                </div>
              )}
              <ControlMusica
                pista={edicion.musica.pista}
                volumen={edicion.musica.volumen}
                onCambio={(c) => cambiarEdicion({ musica: { ...edicion.musica, ...c } })}
              />
              {!marca && (
                <div className="text-[12px] opacity-60">
                  Este video no tiene cliente: usa los colores y el logo de CNS. Asignale un cliente en «Datos» para usar su
                  marca.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Línea de tiempo */}
      <div className="flex flex-col gap-[8px]">
        <div className="flex flex-wrap items-center justify-between gap-[8px] text-[12px]">
          <span className="tabular-nums">
            <b>{fmtTiempo(frame / FPS_ED)}</b> / {fmtTiempo(totalFrames / FPS_ED)}
            {cortado > 0 && <span className="opacity-70"> · cortaste {cortado.toFixed(1)} s</span>}
          </span>
          <span className="flex flex-wrap gap-[6px]">
            <button className={`${boton} !h-[28px]`} onClick={() => marcar('desde')}>
              [ Desde acá
            </button>
            <button className={`${boton} !h-[28px]`} onClick={() => marcar('hasta')}>
              Hasta acá ]
            </button>
            {seleccion && (
              <>
                <button className={`${boton} !h-[28px]`} onClick={() => reproducirTramo(seleccion[0], seleccion[1])}>
                  ▶ Escuchar tramo
                </button>
                <button className={`${boton} !h-[28px] !border-red-400 text-red-400`} onClick={quitarSeleccion}>
                  ✂ Quitar tramo ({(seleccion[1] - seleccion[0]).toFixed(1)} s)
                </button>
                <button className={`${boton} !h-[28px]`} onClick={() => setSeleccion(null)}>
                  Cancelar
                </button>
              </>
            )}
            {corteElegido !== null && cortes[corteElegido] && (
              <button className={`${boton} !h-[28px]`} onClick={() => recuperarCorte(corteElegido)}>
                Recuperar tramo cortado
              </button>
            )}
          </span>
        </div>
        <LineaDeTiempo
          duracion={duracionBase}
          tiempo={tiempo}
          picos={picos}
          cues={cues}
          cortes={cortes}
          elegido={elegido}
          seleccion={seleccion}
          corteElegido={corteElegido}
          onIr={ir}
          onSeleccion={setSeleccion}
          onElegirCue={(i) => elegir(i)}
          onElegirCorte={setCorteElegido}
        />
      </div>

      <div className="flex flex-col gap-[10px] p-[14px] rounded-[10px] border border-newTableBorder">
        <span className="text-[14px] font-[600]">Al terminar</span>
        <label className="flex items-center gap-[10px] text-[14px] cursor-pointer w-fit">
          <input type="radio" checked={!publicar} onChange={() => setPublicar(false)} />
          Guardar el video en la biblioteca
        </label>
        <label className={`flex flex-wrap items-center gap-[10px] text-[14px] w-fit ${cuentas.length ? 'cursor-pointer' : 'opacity-50'}`}>
          <input type="radio" disabled={!cuentas.length} checked={publicar} onChange={() => setPublicar(true)} />
          Guardarlo y dejar un borrador en cada red de
          <select
            className={`${campo} !w-auto !py-[4px]`}
            value={cuenta}
            disabled={!cuentas.length}
            onChange={(e) => {
              setCuenta(e.target.value);
              setPublicar(true);
            }}
          >
            {cuentas.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre} ({c.redes.length} {c.redes.length === 1 ? 'red' : 'redes'})
              </option>
            ))}
          </select>
        </label>
        {publicar && (
          <>
            <textarea
              className={campo}
              rows={2}
              placeholder="Indicaciones para los textos de las redes (opcional). Ej: invitar a escribir por WhatsApp"
              value={indicaciones}
              onChange={(e) => setIndicaciones(e.target.value)}
            />
            <span className="text-[12px] opacity-60">
              Quedan como borradores para mañana a las 19 en el calendario: los revisás y los programás. Nada se publica solo.
              Si volvés a generar, se reemplazan.
            </span>
          </>
        )}
      </div>

      <div className="flex justify-end gap-[8px]">
        <button className={boton} onClick={cerrar} title="Lo que hiciste queda guardado">
          Cerrar
        </button>
        <button
          className={botonPrincipal}
          disabled={enviando || (publicar && !cuenta)}
          onClick={async () => {
            setEnviando(true);
            const ok = await onGenerar({
              cues,
              cortes,
              edicion,
              publicar: publicar && cuenta ? { cuenta, indicaciones } : null,
            });
            setEnviando(false);
            if (ok) cerrar();
          }}
        >
          {enviando ? 'Enviando…' : publicar ? 'Generar video y borradores' : 'Generar video'}
        </button>
      </div>
    </div>
  );
};

/** Datos de un medio: nombre, descripción y cliente. */
const DatosMedio: FC<{
  medio: Medio;
  clientes: Cliente[];
  onGuardar: (n: string, a: string, cliente: string) => Promise<void>;
}> = ({ medio, clientes, onGuardar }) => {
  const [nombre, setNombre] = useState(nombreDe(medio));
  const [alt, setAlt] = useState(medio.alt || '');
  const [cliente, setCliente] = useState(medio.customerId || '');
  const [guardando, setGuardando] = useState(false);
  return (
    <div className="flex flex-col gap-[14px] max-w-[560px]">
      <label className="flex flex-col gap-[6px]">
        <span className="text-[14px]">Nombre</span>
        <input className={campo} value={nombre} onChange={(e) => setNombre(e.target.value)} />
      </label>
      <label className="flex flex-col gap-[6px]">
        <span className="text-[14px]">Descripción (texto alternativo)</span>
        <textarea className={campo} rows={3} value={alt} onChange={(e) => setAlt(e.target.value)} />
      </label>
      <label className="flex flex-col gap-[6px]">
        <span className="text-[14px]">Cliente</span>
        <select className={campo} value={cliente} onChange={(e) => setCliente(e.target.value)}>
          <option value="">Sin cliente</option>
          {clientes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nombre}
            </option>
          ))}
        </select>
      </label>
      <div className="flex justify-end">
        <button
          className={botonPrincipal}
          disabled={guardando}
          onClick={async () => {
            setGuardando(true);
            await onGuardar(nombre.trim(), alt.trim(), cliente);
            setGuardando(false);
          }}
        >
          Guardar
        </button>
      </div>
    </div>
  );
};

/** Opciones de los clips para reels. */
const OpcionesClips: FC<{ estilos: Estilo[]; onEmpezar: (op: any) => Promise<void> }> = ({ estilos, onEmpezar }) => {
  const [maximo, setMaximo] = useState('3');
  const [largo, setLargo] = useState('corto');
  const [subtitulos, setSubtitulos] = useState(true);
  const [estilo, setEstilo] = useState('clasico');
  const [posicion, setPosicion] = useState('abajo');
  const [cortar, setCortar] = useState(true);
  const [instruccion, setInstruccion] = useState('');
  const [enviando, setEnviando] = useState(false);
  return (
    <div className="flex flex-col gap-[16px]">
      <div className="text-[13px] opacity-70">
        La IA lee lo que se dice y elige los mejores momentos, distintos entre sí, para que cada clip se entienda solo. Cada
        clip sale vertical, con los subtítulos, el gancho y el cierre de la marca del cliente. Si el video no da para
        tantos clips, arma menos.
      </div>
      <div className="flex flex-wrap gap-[12px]">
        <label className="flex flex-col gap-[6px] w-full sm:w-[120px]">
          <span className="text-[14px]">Cantidad</span>
          <select className={campo} value={maximo} onChange={(e) => setMaximo(e.target.value)}>
            {['1', '2', '3', '4', '5'].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-[6px] w-full sm:w-[220px]">
          <span className="text-[14px]">Duración de cada clip</span>
          <select className={campo} value={largo} onChange={(e) => setLargo(e.target.value)}>
            <option value="corto">Corto (15 a 30 s)</option>
            <option value="medio">Medio (30 a 60 s)</option>
            <option value="largo">Largo (60 a 90 s)</option>
          </select>
        </label>
      </div>
      <div className="flex flex-col gap-[8px]">
        <label className="flex items-center gap-[10px] text-[14px] cursor-pointer">
          <input type="checkbox" checked={cortar} onChange={(e) => setCortar(e.target.checked)} />
          Sacar silencios y muletillas (eh, em, mmm) dentro de cada clip
        </label>
        <label className="flex items-center gap-[10px] text-[14px] cursor-pointer">
          <input type="checkbox" checked={subtitulos} onChange={(e) => setSubtitulos(e.target.checked)} />
          Poner subtítulos
        </label>
      </div>
      {subtitulos && (
        <SelectorEstilo estilos={estilos} estilo={estilo} posicion={posicion} onEstilo={setEstilo} onPosicion={setPosicion} />
      )}
      <label className="flex flex-col gap-[6px]">
        <span className="text-[14px]">¿Qué momentos buscar? (opcional)</span>
        <textarea
          className={campo}
          rows={2}
          placeholder="Ej: los consejos prácticos, cuando habla de los precios, las frases más fuertes"
          value={instruccion}
          onChange={(e) => setInstruccion(e.target.value)}
        />
      </label>
      <div className="flex justify-end">
        <button
          className={botonPrincipal}
          disabled={enviando}
          onClick={async () => {
            setEnviando(true);
            await onEmpezar({ maximo, largo, subtitulos, estilo, posicion, cortarSilencios: cortar, instruccion });
            setEnviando(false);
          }}
        >
          Sacar clips
        </button>
      </div>
    </div>
  );
};

type Pestana = 'editar' | 'clips' | 'datos';

/**
 * Editor de video: un solo lugar para editar (cortes, subtítulos, estilo y publicar), sacar clips y cambiar los datos.
 * Siempre en español.
 */
const EditorVideo: FC<{
  medio?: Medio;
  nombre: string;
  clientes: Cliente[];
  cuentas: Cuenta[];
  estilos: Estilo[];
  trabajoInicial?: string | null;
  onTrabajo: (id: string) => void;
  onGuardado: () => void;
  cerrar: () => void;
}> = ({ medio, nombre, clientes, cuentas, estilos, trabajoInicial, onTrabajo, onGuardado, cerrar }) => {
  const fetch = useFetch();
  const toaster = useToaster();
  const esVid = !medio || esVideo(medio.path);
  const [pestana, setPestana] = useState<Pestana>(esVid ? 'editar' : 'datos');
  const [trabajoId, setTrabajoId] = useState<string | null>(trabajoInicial || null);
  const [estado, setEstado] = useState<EstadoTrabajo | null>(null);
  const [buscando, setBuscando] = useState(!trabajoInicial && !!medio && esVid);
  const [cortar, setCortar] = useState(true);
  const [empezando, setEmpezando] = useState(false);
  const estadoRef = useRef<EstadoTrabajo | null>(null);
  const cliente = medio?.customerId || estado?.opciones?.cliente || null;
  const clienteDatos = clientes.find((c) => c.id === cliente);

  useEffect(() => {
    if (trabajoInicial || !medio || !esVid) return;
    (async () => {
      try {
        const r = await fetch(`/cns/medios/${encodeURIComponent(medio.id)}/trabajo`);
        if (r.ok) {
          const j = await r.json();
          if (j?.id) {
            if (j.estado !== 'procesando') {
              await fetch(`/cns/trabajos/${encodeURIComponent(j.id)}/reabrir`, { method: 'POST' });
            }
            setTrabajoId(j.id);
          }
        }
      } catch {
        // si falla, se puede empezar de cero
      }
      setBuscando(false);
    })();
  }, []);

  // Avance del trabajo de edición, hasta que queda listo para editar
  useEffect(() => {
    if (!trabajoId) return;
    let vivo = true;
    const consultar = async () => {
      const e = estadoRef.current?.estado;
      if (e === 'revisar' || e === 'error' || e === 'listo') return;
      try {
        const r = await fetch(`/cns/trabajos/${encodeURIComponent(trabajoId)}`);
        if (!vivo) return;
        if (r.status === 404) {
          setTrabajoId(null);
          setEstado(null);
          return;
        }
        const s: EstadoTrabajo = await r.json();
        estadoRef.current = s;
        setEstado(s);
      } catch {
        // se reintenta
      }
    };
    estadoRef.current = null;
    consultar();
    const timer = setInterval(consultar, 2000);
    return () => {
      vivo = false;
      clearInterval(timer);
    };
  }, [trabajoId]);

  const empezarEdicion = async () => {
    if (!medio) return;
    setEmpezando(true);
    const r = await fetch('/cns/trabajos', {
      method: 'POST',
      body: JSON.stringify({
        tipo: cortar ? 'limpio' : 'subtitulos',
        video: medio.path,
        nombre: nombreDe(medio),
        opciones: { revisar: true, cortarSilencios: cortar, cliente, medioId: medio.id },
      }),
    });
    const j = await r.json().catch(() => ({}));
    setEmpezando(false);
    if (!r.ok || !j?.id) {
      toaster.show(j?.message || 'No se pudo empezar', 'warning');
      return;
    }
    onTrabajo(j.id);
    setTrabajoId(j.id);
  };

  const sacarClips = async (op: any) => {
    if (!medio) return;
    const r = await fetch('/cns/trabajos', {
      method: 'POST',
      body: JSON.stringify({
        tipo: 'clips',
        video: medio.path,
        nombre: nombreDe(medio),
        opciones: { ...op, maximo: Number(op.maximo), cliente, medioId: medio.id },
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j?.id) {
      toaster.show(j?.message || 'No se pudo empezar', 'warning');
      return;
    }
    onTrabajo(j.id);
    toaster.show('Armando los clips: van a aparecer en la biblioteca. Podés seguir el avance arriba.', 'success');
    cerrar();
  };

  const pestanas: [Pestana, string][] = esVid
    ? medio
      ? [
          ['editar', 'Editar video'],
          ['clips', 'Clips para reels'],
          ['datos', 'Datos'],
        ]
      : [['editar', 'Editar video']]
    : [['datos', 'Datos']];

  return (
    <div className="flex flex-col gap-[18px] w-full">
      {pestanas.length > 1 && (
        <div className="flex gap-[6px] p-[4px] rounded-[10px] bg-newBgColor border border-newTableBorder w-fit max-w-full overflow-x-auto">
          {pestanas.map(([id, texto]) => (
            <button
              key={id}
              onClick={() => setPestana(id)}
              className={`h-[32px] px-[14px] rounded-[8px] text-[13px] font-[600] transition-colors ${
                pestana === id ? 'bg-[#0E82EC] text-white' : 'hover:text-[#0E82EC]'
              }`}
            >
              {texto}
            </button>
          ))}
        </div>
      )}

      {pestana === 'editar' &&
        (estado?.estado === 'revisar' && trabajoId ? (
          <EditorSubtitulos
            trabajoId={trabajoId}
            trabajo={estado}
            estilos={estilos}
            cuentas={cuentas}
            marca={clienteDatos?.marca || null}
            clienteNombre={clienteDatos?.nombre}
            clienteInicial={cliente}
            cerrar={cerrar}
            onGenerar={async (datos) => {
              const r = await fetch(`/cns/trabajos/${encodeURIComponent(trabajoId)}/continuar`, {
                method: 'POST',
                body: JSON.stringify(datos),
              });
              const j = await r.json().catch(() => ({}));
              toaster.show(
                r.ok
                  ? datos.publicar
                    ? 'Generando el video y los borradores. Podés seguir el avance arriba.'
                    : 'Generando el video. Va a aparecer en la biblioteca.'
                  : j?.message || 'No se pudo seguir',
                r.ok ? 'success' : 'warning'
              );
              if (r.ok) onTrabajo(trabajoId);
              return r.ok;
            }}
          />
        ) : buscando ? (
          <div className="opacity-70 text-[14px]">Buscando si este video ya tiene una edición…</div>
        ) : trabajoId && estado?.estado === 'error' ? (
          <div className="flex flex-col gap-[12px] items-start">
            <div className="text-red-400 text-[14px]">No se pudo preparar el video: {estado.error}</div>
            <button
              className={boton}
              onClick={() => {
                setTrabajoId(null);
                setEstado(null);
              }}
            >
              Volver a intentar
            </button>
          </div>
        ) : trabajoId ? (
          <div className="grid grid-cols-1 md:grid-cols-[minmax(200px,280px)_1fr] gap-[20px] items-center">
            {medio && <video src={medio.path} controls className="w-full max-h-[50vh] rounded-[10px] bg-black" />}
            <div className="flex flex-col gap-[10px]">
              <div className="text-[16px] font-[600]">
                {estado?.edicion ? 'Generando el video…' : 'Preparando el video para editar…'}
              </div>
              <div className="text-[13px] opacity-70">{estado?.etapa || 'en cola'}</div>
              <div className="h-[8px] w-full rounded-full bg-newTableBorder overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#0E82EC] transition-all duration-700"
                  style={{ width: `${Math.max(3, estado?.progreso || 0)}%` }}
                />
              </div>
              <div className="text-[12px] opacity-60">
                Podés cerrar esta ventana: sigue en segundo plano. Cuando termine lo abrís desde «En proceso» o tocando
                «Editar» en el video.
              </div>
            </div>
          </div>
        ) : medio ? (
          <div className="grid grid-cols-1 md:grid-cols-[minmax(200px,280px)_1fr] gap-[24px]">
            <video src={medio.path} controls className="w-full max-h-[56vh] rounded-[10px] bg-black" />
            <div className="flex flex-col gap-[14px]">
              <div className="text-[15px] font-[600]">Así funciona</div>
              <ol className="text-[14px] opacity-80 list-decimal ps-[18px] flex flex-col gap-[4px]">
                <li>Se pasa a vertical, se emparejan el volumen y se sacan los silencios.</li>
                <li>Se transcribe lo que se dice (en español), la IA corrige el texto y propone un gancho.</li>
                <li>
                  Se abre el editor con la marca de {clienteDatos?.nombre || 'CNS'}: lo que ves es exactamente lo que sale.
                  Corregís, cortás y generás; si querés, deja un borrador en cada red.
                </li>
              </ol>
              <label className="flex items-center gap-[10px] text-[14px] cursor-pointer">
                <input type="checkbox" checked={cortar} onChange={(e) => setCortar(e.target.checked)} />
                Sacar silencios, pausas largas y muletillas automáticamente (después lo podés ajustar)
              </label>
              <div className="text-[12px] opacity-60">Un video de 1 minuto tarda alrededor de 1 minuto en prepararse.</div>
              <div>
                <button className={botonPrincipal} disabled={empezando} onClick={empezarEdicion}>
                  {empezando ? 'Empezando…' : 'Empezar a editar'}
                </button>
              </div>
            </div>
          </div>
        ) : null)}

      {pestana === 'clips' && medio && <OpcionesClips estilos={estilos} onEmpezar={sacarClips} />}

      {pestana === 'datos' && medio && (
        <DatosMedio
          medio={medio}
          clientes={clientes}
          onGuardar={async (originalName, alt, customerId) => {
            const r = await fetch(`/media/${medio.id}/editar`, {
              method: 'POST',
              body: JSON.stringify({ originalName, alt, customerId: customerId || null }),
            });
            toaster.show(r.ok ? 'Guardado' : 'No se pudo guardar', r.ok ? 'success' : 'warning');
            if (r.ok) {
              onGuardado();
              cerrar();
            }
          }}
        />
      )}
    </div>
  );
};

/** Confirmación para borrar, con la marca de CNS. */
const ConfirmarBorrar: FC<{ nombre: string; onSi: () => Promise<void>; cerrar: () => void }> = ({ nombre, onSi, cerrar }) => {
  const [borrando, setBorrando] = useState(false);
  return (
    <div className="flex flex-col gap-[18px]">
      <div className="text-[14px]">
        Vas a borrar <b className="break-all">{nombre}</b>. No se puede deshacer.
      </div>
      <div className="flex justify-end gap-[8px]">
        <button className={boton} onClick={cerrar}>
          Cancelar
        </button>
        <button
          className={`${botonPrincipal} !bg-red-500 hover:!bg-red-600`}
          disabled={borrando}
          onClick={async () => {
            setBorrando(true);
            await onSi();
            cerrar();
          }}
        >
          {borrando ? 'Borrando…' : 'Sí, borrar'}
        </button>
      </div>
    </div>
  );
};

type ResultadoSubida = { ok: boolean; status: number; datos: any; fallo?: string };

// Sube un archivo con XMLHttpRequest para poder informar el avance (fetch no lo permite)
const subirConAvance = (
  baseUrl: string,
  archivo: File,
  alAvanzar: (pct: number) => void,
  alTerminarDeEnviar: () => void
): Promise<ResultadoSubida> =>
  new Promise((resolver) => {
    const cookie = (n: string) =>
      document.cookie
        .split(';')
        .map((p) => p.trim())
        .find((p) => p.startsWith(n + '='))
        ?.split('=')[1];
    const form = new FormData();
    form.append('file', archivo);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', baseUrl + '/media/upload-simple');
    xhr.withCredentials = true;
    xhr.setRequestHeader('Accept', 'application/json');
    const auth = cookie('auth');
    const showorg = cookie('showorg');
    if (auth) xhr.setRequestHeader('auth', auth);
    if (showorg) xhr.setRequestHeader('showorg', showorg);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) alAvanzar(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.upload.onload = () => {
      alAvanzar(100);
      alTerminarDeEnviar();
    };
    xhr.onload = () => {
      let datos: any = null;
      try {
        datos = JSON.parse(xhr.responseText);
      } catch {}
      resolver({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, datos });
    };
    xhr.onerror = () => resolver({ ok: false, status: 0, datos: null, fallo: 'se cortó la conexión mientras se subía' });
    xhr.ontimeout = () => resolver({ ok: false, status: 0, datos: null, fallo: 'el servidor tardó demasiado en responder' });
    xhr.onabort = () => resolver({ ok: false, status: 0, datos: null, fallo: 'la subida se canceló' });
    xhr.send(form);
  });

export const BibliotecaComponent: FC = () => {
  const fetch = useFetch();
  const { backendUrl } = useVariables();
  const toaster = useToaster();
  const modals = useModals();
  const [page, setPage] = useState(1);
  const [busqueda, setBusqueda] = useState('');
  const [busquedaActiva, setBusquedaActiva] = useState('');
  const [subiendo, setSubiendo] = useState(false);
  const [avance, setAvance] = useState<{ nombre: string; pct: number; n: number; total: number; procesando: boolean } | null>(null);
  const [errorSubida, setErrorSubida] = useState('');
  const [alSubir, setAlSubir] = useState<AlSubir>({ modo: 'automatico', cuenta: '' });
  const [cliente, setCliente] = useState('todos');
  const [estados, setEstados] = useState<Record<string, EstadoTrabajo>>({});
  const vistos = useRef<Record<string, string>>({});
  const archivo = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const guardado = leer(CLAVE_AL_SUBIR, { modo: 'automatico', cuenta: '' } as AlSubir);
    setAlSubir(['nada', 'automatico', 'editar'].includes(guardado.modo) ? guardado : { modo: 'automatico', cuenta: '' });
    // con un cliente elegido en el logo de CNS, la biblioteca arranca en ese cliente
    setCliente(clienteActivo() || leer(CLAVE_CLIENTE, 'todos'));
  }, []);

  const elegirCliente = (c: string) => {
    setCliente(c);
    setPage(1);
    guardar(CLAVE_CLIENTE, c);
  };

  const cargar = useCallback(async () => {
    const q = new URLSearchParams({ page: String(page) });
    if (busquedaActiva) q.set('search', busquedaActiva);
    q.set('cliente', cliente);
    return (await fetch(`/media?${q.toString()}`)).json();
  }, [page, busquedaActiva, cliente]);
  const { data, isLoading, mutate } = useSWR<{ pages: number; results: Medio[] }>(
    `biblioteca-${page}-${busquedaActiva}-${cliente}`,
    cargar
  );
  const { data: datosClientes, mutate: recargarClientes } = useSWR<Cliente[]>('cns-clientes', async () =>
    (await fetch('/cns/clientes')).json()
  );
  const clientes = Array.isArray(datosClientes) ? datosClientes : [];
  const clienteActual = clientes.find((c) => c.id === cliente);
  const { data: datosCuentas } = useSWR<{ cuentas: Cuenta[] }>('cns-cuentas', async () =>
    (await fetch('/cns/cuentas')).json()
  );
  const { data: datosEstilos } = useSWR<{ estilos: Estilo[] }>('cns-estilos', async () =>
    (await fetch('/cns/estilos')).json()
  );
  const cuentas = datosCuentas?.cuentas || [];
  const estilos = datosEstilos?.estilos || [];

  /** Cuenta donde dejar los borradores: la del cliente elegido si tiene redes; si no, la elegida abajo. */
  const cuentaParaSubir = () =>
    (esIdCliente(cliente) && cuentas.some((c) => c.id === cliente) ? cliente : alSubir.cuenta) || cuentas[0]?.id || '';

  const empezar = async (tipo: Tipo, medio: Medio, opciones: any) => {
    const r = await fetch('/cns/trabajos', {
      method: 'POST',
      body: JSON.stringify({
        tipo,
        video: medio.path,
        nombre: nombreDe(medio),
        opciones: { ...opciones, cliente: medio.customerId || (esIdCliente(cliente) ? cliente : null) },
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j?.id) {
      toaster.show(j?.message || 'No se pudo empezar', 'warning');
      return;
    }
    vistos.current[j.id] = 'procesando';
    toaster.show('Editando el video: queda listo solo. Podés seguir el avance arriba.', 'success');
  };

  // Trabajos de video (se guardan en el servidor: siguen aunque cierres la página o se reinicie)
  useEffect(() => {
    let vivo = true;
    const consultar = async () => {
      try {
        const r = await fetch('/cns/trabajos');
        if (!r.ok || !vivo) return;
        const lista: EstadoTrabajo[] = await r.json();
        const nuevos: Record<string, EstadoTrabajo> = {};
        let hubo = false;
        for (const t of lista) {
          if (!t.id) continue;
          const antes = vistos.current[t.id];
          if (t.estado === 'listo') {
            if (antes && antes !== 'listo') {
              hubo = true;
              toaster.show(
                t.borradores
                  ? `"${t.nombre}" listo: ${t.borradores} borradores en el calendario para revisar`
                  : `"${t.nombre}" listo: ya está en la biblioteca`,
                'success'
              );
            }
          } else {
            nuevos[t.id] = t;
          }
          vistos.current[t.id] = t.estado;
        }
        setEstados(nuevos);
        if (hubo) {
          mutate();
          recargarClientes();
        }
      } catch {
        // se reintenta
      }
    };
    consultar();
    const timer = setInterval(consultar, 3000);
    return () => {
      vivo = false;
      clearInterval(timer);
    };
  }, []);

  const [pixabay, setPixabay] = useState(false);
  const subir = useCallback(
    async (files: FileList | null) => {
      if (!files?.length) return;
      setSubiendo(true);
      setErrorSubida('');
      const lista = Array.from(files);
      const fallos: string[] = [];
      for (const [i, f] of lista.entries()) {
        setAvance({ nombre: f.name, pct: 0, n: i + 1, total: lista.length, procesando: false });
        const r = await subirConAvance(
          backendUrl,
          f,
          (pct) => setAvance((a) => (a ? { ...a, pct } : a)),
          () => setAvance((a) => (a ? { ...a, pct: 100, procesando: true } : a))
        );
        const medio = r.datos;
        if (!r.ok || !medio?.id) {
          const motivo = String(medio?.message || '');
          const porQue = /type/i.test(motivo)
            ? 'formato no admitido: videos solo en MP4; imágenes JPG, PNG, WEBP, GIF'
            : /large/i.test(motivo)
            ? 'es muy pesado: imágenes hasta 10 MB y videos hasta 1 GB'
            : r.status === 413
            ? 'es muy pesado para el servidor'
            : r.fallo || motivo || `error ${r.status}`;
          toaster.show(`No se pudo subir "${f.name}": ${porQue}`, 'warning');
          fallos.push(`"${f.name}": ${porQue}`);
          continue;
        }
        setAvance((a) => (a ? { ...a, pct: 100, procesando: true } : a));
        try {
          if (esIdCliente(cliente)) {
            // lo subido queda en el cliente elegido
            await fetch(`/media/${medio.id}/editar`, { method: 'POST', body: JSON.stringify({ customerId: cliente }) });
            medio.customerId = cliente;
          }
          const cuentaBorradores = cuentaParaSubir();
          if (esVideo(medio.path) && alSubir.modo === 'automatico' && cuentaBorradores) {
            // el crudo queda editado con la marca del cliente y con un borrador por red en el calendario
            await empezar('automatico', medio, { cuenta: cuentaBorradores, cortarSilencios: true, medioId: medio.id });
          } else if (esVideo(medio.path) && alSubir.modo !== 'nada') {
            await empezar('limpio', medio, { cortarSilencios: true, medioId: medio.id });
          }
        } catch (e) {
          fallos.push(`"${f.name}" se subió, pero no se pudo empezar la edición automática`);
        }
      }
      setSubiendo(false);
      setAvance(null);
      if (fallos.length) setErrorSubida(`No se pudo subir ${fallos.join(' · ')}`);
      if (archivo.current) archivo.current.value = '';
      setPage(1);
      mutate();
      recargarClientes();
    },
    [alSubir, cliente, cuentas, backendUrl]
  );

  const recargarTodo = () => {
    mutate();
    recargarClientes();
  };

  const eliminar = (m: Medio) =>
    modals.openModal({
      title: 'Borrar',
      size: 'min(440px, 92vw)',
      top: '18vh',
      children: (close: () => void) => (
        <ConfirmarBorrar
          nombre={nombreDe(m)}
          cerrar={close}
          onSi={async () => {
            const r = await fetch(`/media/${m.id}`, { method: 'DELETE' });
            toaster.show(r.ok ? 'Borrado' : 'No se pudo borrar', r.ok ? 'success' : 'warning');
            recargarTodo();
          }}
        />
      ),
    });

  // selección múltiple para borrar varios archivos de una vez
  const [marcados, setMarcados] = useState<string[]>([]);
  useEffect(() => setMarcados([]), [cliente, page, busquedaActiva]);
  const alternar = (id: string) => setMarcados((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));
  const eliminarVarios = () =>
    modals.openModal({
      title: 'Borrar',
      size: 'min(440px, 92vw)',
      top: '18vh',
      children: (close: () => void) => (
        <ConfirmarBorrar
          nombre={`${marcados.length} archivo${marcados.length === 1 ? '' : 's'}`}
          cerrar={close}
          onSi={async () => {
            let mal = 0;
            for (const id of marcados) {
              const r = await fetch(`/media/${id}`, { method: 'DELETE' }).catch(() => null);
              if (!r || !r.ok) mal++;
            }
            toaster.show(mal ? `No se pudieron borrar ${mal}` : 'Borrados', mal ? 'warning' : 'success');
            setMarcados([]);
            recargarTodo();
          }}
        />
      ),
    });

  const descartar = async (id: string) => {
    await fetch(`/cns/trabajos/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null);
    setEstados((e) => {
      const { [id]: _quitado, ...resto } = e;
      return resto;
    });
  };
  const registrarTrabajo = (id: string) => {
    vistos.current[id] = 'procesando';
  };

  const abrirVista = (m: Medio) =>
    modals.openModal({ title: nombreDe(m), closeOnClickOutside: true, children: <Vista medio={m} /> });

  /** Un solo editor para todo: editar el video, sacar clips y cambiar los datos. */
  const abrirEditor = (m: Medio | undefined, trabajo?: string | null, nombre?: string) => {
    // si ese video ya tiene una edición en curso, se retoma
    const enCursoDelMedio =
      trabajo ||
      (m &&
        Object.entries(estados).find(
          ([, t]) => t.opciones?.medioId === m.id && t.tipo !== 'clips' && (t.estado === 'revisar' || t.estado === 'procesando')
        )?.[0]) ||
      null;
    modals.openModal({
      title: m ? nombreDe(m) : nombre || 'Editar video',
      size: 'min(1200px, 96vw)',
      top: '24px',
      children: (close: () => void) => (
        <EditorVideo
          medio={m}
          nombre={m ? nombreDe(m) : nombre || ''}
          clientes={clientes}
          cuentas={cuentas}
          estilos={estilos}
          trabajoInicial={enCursoDelMedio}
          onTrabajo={registrarTrabajo}
          onGuardado={recargarTodo}
          cerrar={close}
        />
      ),
    });
  };

  const abrirKit = (c: Cliente) =>
    modals.openModal({
      title: `Kit de marca · ${c.nombre}`,
      size: 'min(760px, 96vw)',
      children: (close: () => void) => (
        <KitMarca
          cliente={c}
          estilos={estilos}
          cerrar={close}
          onCambio={recargarTodo}
          onGuardar={async (marca) => {
            const r = await fetch(`/cns/clientes/${c.id}/marca`, { method: 'PUT', body: JSON.stringify(marca) });
            toaster.show(r.ok ? 'Marca guardada' : 'No se pudo guardar', r.ok ? 'success' : 'warning');
            recargarClientes();
          }}
        />
      ),
    });

  const abrirNuevoCliente = () =>
    modals.openModal({
      title: 'Nuevo cliente',
      children: (close: () => void) => (
        <NuevoCliente
          cerrar={close}
          onCrear={async (nombre) => {
            const r = await fetch('/cns/clientes', { method: 'POST', body: JSON.stringify({ nombre }) });
            const j = await r.json().catch(() => ({}));
            await recargarClientes();
            if (j?.id) elegirCliente(j.id);
          }}
        />
      ),
    });

  const medios = data?.results || [];
  const enCurso = useMemo(() => Object.entries(estados), [estados]);

  return (
    <div className="flex flex-col gap-[20px] p-[12px] md:p-[24px] flex-1 min-w-0 bg-newBgColorInner overflow-auto">
      <div className="flex flex-wrap items-center gap-[12px] justify-between">
        <div className="flex flex-col">
          <div className="text-[24px] font-[700]">Biblioteca</div>
          <div className="text-[13px] opacity-60">Fotos y videos de tus publicaciones</div>
        </div>
        <div className="flex flex-wrap items-center gap-[10px]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setBusquedaActiva(busqueda.trim());
            }}
          >
            <input
              className={`${campo} !w-full sm:!w-[240px]`}
              placeholder="Buscar por nombre"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />
          </form>
          <input
            ref={archivo}
            type="file"
            multiple
            accept="image/*,video/mp4,video/quicktime,video/webm"
            className="hidden"
            onChange={(e) => subir(e.target.files)}
          />
          <button className={boton} onClick={() => setPixabay(true)}>
            Pixabay
          </button>
          <button className={botonPrincipal} disabled={subiendo} onClick={() => archivo.current?.click()}>
            {subiendo ? 'Subiendo...' : '+ Subir'}
          </button>
          {pixabay && <PixabayBuscador onCerrar={() => setPixabay(false)} onImportado={() => { mutate(); recargarClientes(); }} />}
        </div>
      </div>

      {avance && (
        <div className="rounded-[10px] border border-[#0E82EC]/40 bg-[#0E82EC]/10 p-[12px] flex flex-col gap-[8px]">
          <div className="flex items-center gap-[8px] text-[13px]">
            <div className="flex-1 truncate">
              {avance.total > 1 ? `(${avance.n} de ${avance.total}) ` : ''}
              {avance.procesando ? 'Procesando en el servidor' : 'Subiendo'}: {avance.nombre}
            </div>
            <div className="font-[600]">{avance.procesando ? '…' : `${avance.pct}%`}</div>
          </div>
          <div className="h-[8px] w-full rounded-full bg-black/20 overflow-hidden">
            <div
              className={`h-full rounded-full bg-[#0E82EC] transition-all ${avance.procesando ? 'animate-pulse' : ''}`}
              style={{ width: `${avance.pct}%` }}
            />
          </div>
        </div>
      )}
      {errorSubida && (
        <div className="rounded-[10px] border border-[#FF3F3F]/50 bg-[#FF3F3F]/10 p-[12px] flex items-start gap-[8px] text-[13px]">
          <div className="flex-1">{errorSubida}</div>
          <button className="font-[600]" onClick={() => setErrorSubida('')}>
            Cerrar
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-[8px]">
        {[
          { id: 'todos', nombre: 'Todos' },
          ...clientes.map((c) => ({ id: c.id, nombre: `${c.nombre} (${c.medios})` })),
          { id: 'sin-cliente', nombre: 'Sin cliente' },
        ].map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => elegirCliente(c.id)}
            className={`h-[32px] px-[14px] rounded-full text-[13px] border transition-colors ${
              cliente === c.id ? 'bg-[#0E82EC] border-[#0E82EC] text-white' : 'border-newTableBorder hover:border-[#0E82EC]'
            }`}
          >
            {c.nombre}
          </button>
        ))}
        <button type="button" className={`${boton} !h-[32px] !rounded-full`} onClick={abrirNuevoCliente}>
          + Cliente
        </button>
        {clienteActual && (
          <button
            type="button"
            className={`${boton} !h-[32px] !rounded-full ms-auto`}
            onClick={() => abrirKit(clienteActual)}
          >
            <span
              className="inline-block w-[14px] h-[14px] rounded-full border border-white/40"
              style={{ background: clienteActual.marca?.colorAcento || '#0E82EC' }}
            />
            Kit de marca
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-[10px] text-[14px] p-[12px] rounded-[10px] bg-[#0E82EC]/5 border border-[#0E82EC]/20">
        <span className="font-[600]">Al subir un video:</span>
        <select
          className={`${campo} !w-auto`}
          value={alSubir.modo}
          onChange={(e) => {
            const v = { ...alSubir, modo: e.target.value as AlSubir['modo'], cuenta: alSubir.cuenta || cuentas[0]?.id || '' };
            setAlSubir(v);
            guardar(CLAVE_AL_SUBIR, v);
          }}
        >
          <option value="automatico">Editarlo solo y dejarlo listo en el calendario</option>
          <option value="editar">Editarlo solo (sin borradores)</option>
          <option value="nada">Solo guardarlo</option>
        </select>
        {alSubir.modo === 'automatico' &&
          (esIdCliente(cliente) && cuentas.some((c) => c.id === cliente) ? (
            <span className="opacity-80">
              en las redes de <b>{clienteActual?.nombre}</b>
            </span>
          ) : (
            <>
              <span>en las redes de</span>
              <select
                className={`${campo} !w-auto`}
                value={alSubir.cuenta}
                onChange={(e) => {
                  const v = { ...alSubir, cuenta: e.target.value };
                  setAlSubir(v);
                  guardar(CLAVE_AL_SUBIR, v);
                }}
              >
                {cuentas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
            </>
          ))}
        <span className="text-[12px] opacity-60 basis-full">
          Vertical, sin silencios, con subtítulos, gancho y cierre de la marca. Vos solo revisás: tocá «Editar» en el video
          para cambiar lo que quieras.
        </span>
      </div>

      {!!enCurso.length && (
        <div className="flex flex-col gap-[10px] p-[14px] rounded-[10px] border border-[#0E82EC]/30">
          <div className="text-[14px] font-[700]">En proceso ({enCurso.length})</div>
          {enCurso.map(([id, t]) => (
            <div key={id} className="flex flex-col gap-[6px]">
              <div className="flex items-center justify-between gap-[10px] text-[13px]">
                <span className="truncate">
                  <b>{TITULOS[t.tipo]}</b> · {t.nombre} · <span className="opacity-70">{t.etapa}</span>
                  {t.estado === 'revisar' && t.error && <span className="text-red-400"> · {t.error}</span>}
                </span>
                <span className="shrink-0 flex items-center gap-[8px]">
                  {t.estado === 'revisar' ? (
                    <button
                      className={`${botonPrincipal} !h-[30px] !text-[13px]`}
                      onClick={() =>
                        abrirEditor(
                          medios.find((x) => x.id === t.opciones?.medioId),
                          id,
                          t.nombre
                        )
                      }
                    >
                      Seguir editando
                    </button>
                  ) : null}
                  {t.estado === 'revisar' ? (
                    <button className={`${boton} !h-[28px]`} title="Sacar de la lista" onClick={() => descartar(id)}>
                      ×
                    </button>
                  ) : t.estado === 'error' ? (
                    <>
                      <span className="text-red-400 max-w-[360px] truncate" title={t.error}>
                        {t.error}
                      </span>
                      <button className={`${boton} !h-[28px]`} onClick={() => descartar(id)}>
                        Quitar
                      </button>
                    </>
                  ) : (
                    <b className="text-[#0E82EC]">{t.progreso}%</b>
                  )}
                </span>
              </div>
              <div className="h-[6px] w-full rounded-full bg-newTableBorder overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-700 ${t.estado === 'error' ? 'bg-red-400' : 'bg-[#0E82EC]'}`}
                  style={{ width: `${t.estado === 'error' ? 100 : Math.max(3, t.progreso)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {isLoading ? (
        <div className="opacity-70">Cargando...</div>
      ) : !medios.length ? (
        <div className="opacity-70 py-[40px] text-center">
          {busquedaActiva ? 'No hay resultados.' : 'Todavía no hay nada. Subí una foto o un video.'}
        </div>
      ) : (
        <>
        <div className="flex items-center gap-[10px] flex-wrap text-[13px]">
          <button
            className={boton}
            onClick={() => setMarcados(marcados.length === medios.length ? [] : medios.map((x) => x.id))}
          >
            {marcados.length === medios.length ? 'Quitar selección' : 'Seleccionar todo'}
          </button>
          {marcados.length > 0 && (
            <>
              <span>{marcados.length} seleccionado{marcados.length === 1 ? '' : 's'}</span>
              <button className={`${boton} !text-red-400 hover:!border-red-400`} onClick={eliminarVarios}>
                Borrar seleccionados
              </button>
            </>
          )}
        </div>
        <div className="grid gap-[16px] grid-cols-[repeat(auto-fill,minmax(210px,1fr))]">
          {medios.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col rounded-[12px] border overflow-hidden bg-newBgColor transition-colors ${
                marcados.includes(m.id) ? 'border-[#0E82EC] ring-2 ring-[#0E82EC]/40' : 'border-newTableBorder hover:border-[#0E82EC]/60'
              }`}
            >
              <div className="relative aspect-[4/5] bg-black cursor-pointer" onClick={() => abrirVista(m)}>
                <label
                  className="absolute top-[8px] end-[8px] z-10 w-[26px] h-[26px] rounded-[6px] bg-black/60 flex items-center justify-center cursor-pointer"
                  onClick={(e) => e.stopPropagation()}
                  title="Seleccionar"
                >
                  <input type="checkbox" className="w-[16px] h-[16px]" checked={marcados.includes(m.id)} onChange={() => alternar(m.id)} />
                </label>
                {esVideo(m.path) ? (
                  <>
                    <video src={`${m.path}#t=0.5`} preload="metadata" muted className="w-full h-full object-cover" />
                    <div className="absolute top-[8px] start-[8px] text-[11px] px-[8px] py-[2px] rounded-full bg-[#0E82EC] text-white">
                      Video
                    </div>
                  </>
                ) : (
                  <img src={m.thumbnail || m.path} alt={m.alt || ''} className="w-full h-full object-cover" />
                )}
              </div>
              <div className="p-[10px] flex flex-col gap-[8px]">
                <div className="text-[14px] font-[600] truncate" title={nombreDe(m)}>
                  {nombreDe(m)}
                </div>
                <div className="text-[12px] opacity-60">
                  {fecha(m.createdAt)}
                  {cliente === 'todos' && m.customerId
                    ? ` · ${clientes.find((c) => c.id === m.customerId)?.nombre || ''}`
                    : ''}
                </div>
                <button className={`${botonPrincipal} !h-[34px] !text-[13px] w-full`} onClick={() => abrirEditor(m)}>
                  Editar
                </button>
                <div className="grid grid-cols-2 gap-[6px]">
                  <a className={boton} href={m.path} download target="_blank" rel="noreferrer">
                    Bajar
                  </a>
                  <button className={`${boton} !text-red-400 hover:!border-red-400`} onClick={() => eliminar(m)}>
                    Borrar
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
        </>
      )}

      {(data?.pages || 0) > 1 && (
        <div className="flex justify-center items-center gap-[12px]">
          <button className={boton} disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Anterior
          </button>
          <span className="text-[14px]">
            {page} de {data?.pages}
          </span>
          <button className={boton} disabled={page >= (data?.pages || 1)} onClick={() => setPage(page + 1)}>
            Siguiente
          </button>
        </div>
      )}
    </div>
  );
};
