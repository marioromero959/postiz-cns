'use client';

// CNS: Biblioteca de medios: ver, subir, editar y eliminar; subtítulos (con estilos y revisión), clips y
// "Editar y publicar" (video sin silencios + subtítulos + un borrador por red). Todo con avance real.
import { CSSProperties, FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';
import { useVariables } from '@gitroom/react/helpers/variable.context';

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
  web?: string | null;
  tono?: string | null;
}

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
}

interface AlSubir {
  modo: 'nada' | 'automatico' | 'clips';
  cuenta: string;
}

const CLAVE_TRABAJOS = 'cns-biblioteca-trabajos-v2';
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
  subtitulos: 'Subtítulos',
  limpio: 'Video limpio',
  automatico: 'Editar y publicar',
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

const Editar: FC<{
  medio: Medio;
  clientes: Cliente[];
  onGuardar: (n: string, a: string, cliente: string) => Promise<void>;
  cerrar: () => void;
}> = ({ medio, clientes, onGuardar, cerrar }) => {
  const [nombre, setNombre] = useState(nombreDe(medio));
  const [alt, setAlt] = useState(medio.alt || '');
  const [cliente, setCliente] = useState(medio.customerId || '');
  const [guardando, setGuardando] = useState(false);
  return (
    <div className="flex flex-col gap-[14px] min-w-[min(480px,80vw)]">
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
      <div className="flex justify-end gap-[8px]">
        <button className={boton} onClick={cerrar}>
          Cancelar
        </button>
        <button
          className={botonPrincipal}
          disabled={guardando}
          onClick={async () => {
            setGuardando(true);
            await onGuardar(nombre.trim(), alt.trim(), cliente);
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

/** Kit de marca de un cliente: lo usan los videos de Remotion y la IA. */
const KitMarca: FC<{
  cliente: Cliente;
  onGuardar: (m: Partial<Marca>) => Promise<void>;
  cerrar: () => void;
}> = ({ cliente, onGuardar, cerrar }) => {
  const fetch = useFetch();
  const m = cliente.marca;
  const [colorFondo, setColorFondo] = useState(m?.colorFondo || '#0f172a');
  const [colorTexto, setColorTexto] = useState(m?.colorTexto || '#ffffff');
  const [colorAcento, setColorAcento] = useState(m?.colorAcento || '#0e82ec');
  const [logoPath, setLogoPath] = useState(m?.logoPath || '');
  const [web, setWeb] = useState(m?.web || '');
  const [tono, setTono] = useState(m?.tono || '');
  const [guardando, setGuardando] = useState(false);
  const { data } = useSWR<{ results: Medio[] }>(`kit-${cliente.id}`, async () =>
    (await fetch(`/media?page=1&cliente=${cliente.id}`)).json()
  );
  const imagenes = (data?.results || []).filter((x) => !esVideo(x.path));
  return (
    <div className="flex flex-col gap-[14px] w-[min(640px,86vw)]">
      <div className="text-[13px] opacity-70">
        Con esto se arman los videos automáticos de {cliente.nombre} y la IA escribe con su tono.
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
        <div
          className="flex-1 min-w-[160px] rounded-[10px] flex flex-col items-center justify-center gap-[6px] p-[10px]"
          style={{ background: colorFondo }}
        >
          {logoPath && <img src={logoPath} alt="" className="max-h-[40px] max-w-[120px] object-contain" />}
          <span style={{ color: colorTexto, fontWeight: 800 }}>{cliente.nombre}</span>
          <span className="text-[12px] px-[10px] py-[2px] rounded-full text-white" style={{ background: colorAcento }}>
            {web || 'tu web o usuario'}
          </span>
        </div>
      </div>
      <div className="flex flex-col gap-[6px]">
        <span className="text-[14px]">Logo (elegilo de las imágenes de {cliente.nombre})</span>
        {imagenes.length ? (
          <div className="flex gap-[8px] flex-wrap max-h-[150px] overflow-y-auto">
            {imagenes.map((i) => (
              <button
                key={i.id}
                type="button"
                onClick={() => setLogoPath(i.path)}
                className={`w-[64px] h-[64px] rounded-[8px] border-2 bg-white p-[4px] ${
                  logoPath === i.path ? 'border-[#0E82EC]' : 'border-newTableBorder'
                }`}
              >
                <img src={i.path} alt="" className="w-full h-full object-contain" />
              </button>
            ))}
          </div>
        ) : (
          <span className="text-[12px] opacity-70">Subí el logo a la biblioteca de este cliente y aparece acá.</span>
        )}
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
            await onGuardar({ colorFondo, colorTexto, colorAcento, logoPath: logoPath || null, web, tono });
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

/** Opciones de Subtítulos y de Editar y publicar. */
const OpcionesSubtitulos: FC<{
  tipo: 'subtitulos' | 'automatico';
  cuentas: Cuenta[];
  estilos: Estilo[];
  onEmpezar: (op: any) => void;
  cerrar: () => void;
}> = ({ tipo, cuentas, estilos, onEmpezar, cerrar }) => {
  const [cuenta, setCuenta] = useState(cuentas[0]?.id || '');
  const [idioma, setIdioma] = useState('es');
  const [traducirA, setTraducirA] = useState('');
  const [cortar, setCortar] = useState(true);
  const [estilo, setEstilo] = useState('clasico');
  const [posicion, setPosicion] = useState('abajo');
  const [revisar, setRevisar] = useState(tipo === 'subtitulos');
  const [indicaciones, setIndicaciones] = useState('');
  const elegida = cuentas.find((c) => c.id === cuenta);
  return (
    <div className="flex flex-col gap-[14px] w-[min(640px,86vw)]">
      <div className="text-[13px] opacity-70">
        {tipo === 'automatico'
          ? 'Saca silencios y muletillas, pone los subtítulos y deja un borrador por cada red de la cuenta, con un texto escrito para esa red. Vos revisás y aprobás en el calendario: nada se publica solo.'
          : 'Transcribe el audio, corrige el texto con IA y pone los subtítulos con el estilo que elijas.'}
      </div>
      {tipo === 'automatico' && (
        <label className="flex flex-col gap-[6px]">
          <span className="text-[14px]">Cuenta</span>
          <select className={campo} value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
            {cuentas.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre} ({c.redes.length} {c.redes.length === 1 ? 'red' : 'redes'})
              </option>
            ))}
          </select>
          {elegida && (
            <span className="text-[12px] opacity-70">
              {elegida.redes.map((r) => r.nombre + (r.reconectar ? ' (hay que reconectarla)' : '')).join(' · ')}
            </span>
          )}
        </label>
      )}
      <div className="flex gap-[12px]">
        <label className="flex flex-col gap-[6px] flex-1">
          <span className="text-[14px]">Idioma en el que se habla</span>
          <select className={campo} value={idioma} onChange={(e) => setIdioma(e.target.value)}>
            <option value="es">Español</option>
            <option value="en">Inglés</option>
            <option value="pt">Portugués</option>
            <option value="auto">Detectar solo</option>
          </select>
        </label>
        {tipo === 'subtitulos' && (
          <label className="flex flex-col gap-[6px] flex-1">
            <span className="text-[14px]">Traducir a</span>
            <select className={campo} value={traducirA} onChange={(e) => setTraducirA(e.target.value)}>
              <option value="">No traducir</option>
              <option value="en">Inglés</option>
              <option value="pt">Portugués</option>
              <option value="es">Español</option>
            </select>
          </label>
        )}
      </div>
      {tipo === 'automatico' && (
        <label className="flex items-center gap-[10px] text-[14px] cursor-pointer">
          <input type="checkbox" checked={cortar} onChange={(e) => setCortar(e.target.checked)} />
          Cortar silencios, pausas largas y muletillas (eh, em, mmm)
        </label>
      )}
      <SelectorEstilo estilos={estilos} estilo={estilo} posicion={posicion} onEstilo={setEstilo} onPosicion={setPosicion} />
      <label className="flex items-center gap-[10px] text-[14px] cursor-pointer">
        <input type="checkbox" checked={revisar} onChange={(e) => setRevisar(e.target.checked)} />
        Revisar y corregir los subtítulos antes de ponerlos en el video
      </label>
      {tipo === 'automatico' && (
        <label className="flex flex-col gap-[6px]">
          <span className="text-[14px]">Indicaciones para los textos de las redes (opcional)</span>
          <textarea
            className={campo}
            rows={2}
            placeholder="Ej: invitar a escribir por WhatsApp, mencionar la promo de diciembre"
            value={indicaciones}
            onChange={(e) => setIndicaciones(e.target.value)}
          />
        </label>
      )}
      <div className="flex justify-end gap-[8px]">
        <button className={boton} onClick={cerrar}>
          Cancelar
        </button>
        <button
          className={botonPrincipal}
          disabled={tipo === 'automatico' && !cuenta}
          onClick={() => {
            onEmpezar({ idioma, traducirA, cortarSilencios: cortar, estilo, posicion, revisar, cuenta, indicaciones });
            cerrar();
          }}
        >
          Empezar
        </button>
      </div>
    </div>
  );
};

const OpcionesClips: FC<{ onEmpezar: (op: any) => void; cerrar: () => void }> = ({ onEmpezar, cerrar }) => {
  const [idioma, setIdioma] = useState('es');
  const [plataforma, setPlataforma] = useState('instagram_reels');
  const [maximo, setMaximo] = useState('3');
  const [instruccion, setInstruccion] = useState('');
  return (
    <div className="flex flex-col gap-[14px] w-[min(520px,86vw)]">
      <div className="text-[13px] opacity-70">
        Busca los mejores momentos y arma clips verticales con subtítulos. Un video de 5 minutos tarda unos 10.
      </div>
      <div className="flex gap-[12px]">
        <label className="flex flex-col gap-[6px] flex-1">
          <span className="text-[14px]">Para</span>
          <select className={campo} value={plataforma} onChange={(e) => setPlataforma(e.target.value)}>
            <option value="instagram_reels">Instagram Reels</option>
            <option value="tiktok">TikTok</option>
            <option value="youtube_shorts">YouTube Shorts</option>
          </select>
        </label>
        <label className="flex flex-col gap-[6px] w-[110px]">
          <span className="text-[14px]">Cantidad</span>
          <select className={campo} value={maximo} onChange={(e) => setMaximo(e.target.value)}>
            {['1', '2', '3', '4', '5'].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-[6px] w-[140px]">
          <span className="text-[14px]">Idioma</span>
          <select className={campo} value={idioma} onChange={(e) => setIdioma(e.target.value)}>
            <option value="es">Español</option>
            <option value="en">Inglés</option>
            <option value="pt">Portugués</option>
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-[6px]">
        <span className="text-[14px]">¿Qué momentos buscar? (opcional)</span>
        <textarea
          className={campo}
          rows={2}
          placeholder="Ej: los consejos prácticos, las frases más fuertes"
          value={instruccion}
          onChange={(e) => setInstruccion(e.target.value)}
        />
      </label>
      <div className="flex justify-end gap-[8px]">
        <button className={boton} onClick={cerrar}>
          Cancelar
        </button>
        <button
          className={botonPrincipal}
          onClick={() => {
            onEmpezar({ idioma, plataforma, maximo, instruccion });
            cerrar();
          }}
        >
          Empezar
        </button>
      </div>
    </div>
  );
};

/**
 * Editor de subtítulos sobre el video: se reproduce con los subtítulos encima, se toca una línea
 * (en el video o en la lista) para editarla, se ajustan los tiempos con el video y todo se puede deshacer.
 */
const EditorSubtitulos: FC<{
  trabajoId: string;
  trabajo: EstadoTrabajo;
  estilos: Estilo[];
  onGenerar: (cues: Subtitulo[], estilo: string, posicion: string) => Promise<void>;
  cerrar: () => void;
}> = ({ trabajoId, trabajo, estilos, onGenerar, cerrar }) => {
  const { backendUrl } = useVariables();
  const [cues, setCuesCrudo] = useState<Subtitulo[]>(trabajo.cues || []);
  const [historial, setHistorial] = useState<Subtitulo[][]>([]);
  const [estilo, setEstilo] = useState(trabajo.opciones?.estilo || 'clasico');
  const [posicion, setPosicion] = useState(trabajo.opciones?.posicion || 'abajo');
  const [elegido, setElegido] = useState<number | null>(null);
  const [editandoEnVideo, setEditandoEnVideo] = useState(false);
  const [tiempo, setTiempo] = useState(0);
  const [duracion, setDuracion] = useState(trabajo.detalle?.duracion_final || 0);
  const [reproduciendo, setReproduciendo] = useState(false);
  const [errorVideo, setErrorVideo] = useState(false);
  const [aviso, setAviso] = useState('');
  const [enviando, setEnviando] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const lista = useRef<HTMLDivElement>(null);
  const textoAntes = useRef<Subtitulo[] | null>(null);
  const est = estilos.find((e) => e.id === estilo);
  const src = `${backendUrl}/cns/trabajos/${encodeURIComponent(trabajoId)}/video`;

  // Cada cambio guarda cómo estaba antes, para poder deshacer
  const setCues = (nuevo: Subtitulo[], antes: Subtitulo[] = cues) => {
    setHistorial((h) => [...h.slice(-99), antes]);
    setCuesCrudo(nuevo);
  };
  const deshacer = () => {
    if (!historial.length) return;
    setCuesCrudo(historial[historial.length - 1]);
    setHistorial(historial.slice(0, -1));
    setAviso("");
  };

  const actual = cues.findIndex((c) => tiempo >= c.inicio && tiempo < c.fin);
  const enPantalla = editandoEnVideo && elegido !== null ? elegido : actual;

  const fmt = (s: number) => {
    const m = Math.floor(s / 60);
    return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
  };
  const ir = (s: number) => {
    if (video.current) video.current.currentTime = Math.max(0, s);
    setTiempo(Math.max(0, s));
  };
  const elegir = (i: number, saltar = true) => {
    setElegido(i);
    if (saltar && cues[i]) ir(cues[i].inicio + 0.01);
  };
  const reproducir = () => {
    const v = video.current;
    if (!v) return;
    setEditandoEnVideo(false);
    if (v.paused) v.play().catch(() => null);
    else v.pause();
  };
  const escucharLinea = (i: number) => {
    const v = video.current;
    const c = cues[i];
    if (!v || !c) return;
    setEditandoEnVideo(false);
    v.currentTime = c.inicio;
    v.play().catch(() => null);
    const parar = () => {
      if (v.currentTime >= c.fin) {
        v.pause();
        v.removeEventListener('timeupdate', parar);
      }
    };
    v.addEventListener('timeupdate', parar);
    v.addEventListener('pause', () => v.removeEventListener('timeupdate', parar), { once: true });
  };

  const cambiarTiempo = (i: number, cambio: Partial<Subtitulo>) =>
    setCues(cues.map((c, j) => (j === i ? { ...c, ...cambio } : c)));
  const redondo = (s: number) => Math.round(s * 100) / 100;
  const borrar = (i: number) => {
    setCues(cues.filter((_, j) => j !== i));
    setAviso(`Borraste "${(cues[i]?.texto || '').slice(0, 40)}"`);
    setElegido(null);
    setEditandoEnVideo(false);
  };
  const agregarAca = () => {
    const t = redondo(tiempo);
    const sig = cues.find((c) => c.inicio > t);
    const nuevo = { inicio: t, fin: redondo(Math.min(t + 1.5, sig?.inicio ?? t + 1.5, duracion || t + 1.5)), texto: '' };
    const lista2 = [...cues, nuevo].sort((a, b) => a.inicio - b.inicio);
    setCues(lista2);
    const i = lista2.indexOf(nuevo);
    video.current?.pause();
    setElegido(i);
    setEditandoEnVideo(true);
  };
  const partir = (i: number) => {
    const c = cues[i];
    const t = redondo(tiempo);
    if (!c || t <= c.inicio || t >= c.fin) {
      setAviso('Para partir una línea, poné el video dentro de esa línea');
      return;
    }
    const palabras = c.texto.split(/\s+/);
    const corte = Math.max(1, Math.round(palabras.length * ((t - c.inicio) / (c.fin - c.inicio))));
    setCues([
      ...cues.slice(0, i),
      { inicio: c.inicio, fin: t, texto: palabras.slice(0, corte).join(' ') },
      { inicio: t, fin: c.fin, texto: palabras.slice(corte).join(' ') },
      ...cues.slice(i + 1),
    ]);
  };

  // Seguir el video con la lista
  useEffect(() => {
    if (actual < 0 || !reproduciendo) return;
    lista.current?.querySelector(`[data-linea="${actual}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [actual, reproduciendo]);

  // Atajos: espacio reproduce/pausa, Ctrl+Z deshace (fuera de los campos de texto)
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      const escribiendo = ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement)?.tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !escribiendo) {
        e.preventDefault();
        deshacer();
      } else if (e.code === 'Space' && !escribiendo) {
        e.preventDefault();
        reproducir();
      }
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [cues, historial]);

  const sel = elegido !== null ? cues[elegido] : undefined;
  const lugar =
    posicion === 'arriba' ? 'top-[10%]' : posicion === 'centro' ? 'top-1/2 -translate-y-1/2' : 'bottom-[12%]';

  return (
    <div className="flex flex-col gap-[14px] w-[min(1000px,92vw)]">
      <div className="text-[13px] opacity-70">
        Dale play y mirá si los subtítulos van con lo que se escucha. Tocá un subtítulo (en el video o en la lista) para
        corregirlo.
        {trabajo.detalle?.duracion_final
          ? ` El video quedó en ${trabajo.detalle.duracion_final} s (antes ${trabajo.detalle.duracion_original} s).`
          : ''}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-[minmax(240px,340px)_1fr] gap-[18px]">
        {/* Video con los subtítulos encima */}
        <div className="flex flex-col gap-[8px]">
          <div className="relative w-full aspect-[9/16] max-h-[62vh] mx-auto rounded-[10px] overflow-hidden bg-black">
            {errorVideo ? (
              <div className="absolute inset-0 flex items-center justify-center text-center p-[20px] text-[13px] text-white/70">
                No se pudo cargar el video. Si pasaron más de 6 horas, hay que volver a generarlo.
              </div>
            ) : (
              <video
                ref={video}
                src={src}
                playsInline
                preload="auto"
                className="absolute inset-0 w-full h-full object-contain cursor-pointer"
                onClick={reproducir}
                onTimeUpdate={(e) => setTiempo(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => setDuracion(e.currentTarget.duration || duracion)}
                onPlay={() => setReproduciendo(true)}
                onPause={() => setReproduciendo(false)}
                onError={() => setErrorVideo(true)}
              />
            )}
            {enPantalla >= 0 && cues[enPantalla] && (
              <div className={`absolute inset-x-[6%] ${lugar} flex justify-center`}>
                {editandoEnVideo && elegido === enPantalla ? (
                  <textarea
                    autoFocus
                    rows={2}
                    className="w-full text-center text-[16px] leading-snug rounded-[6px] p-[6px] bg-black/70 text-white outline outline-2 outline-[#0E82EC] resize-none"
                    value={cues[enPantalla].texto}
                    onFocus={() => (textoAntes.current = cues)}
                    onChange={(e) =>
                      setCuesCrudo((l) => l.map((c, j) => (j === enPantalla ? { ...c, texto: e.target.value } : c)))
                    }
                    onBlur={() => {
                      if (textoAntes.current && textoAntes.current !== cues) setHistorial((h) => [...h.slice(-99), textoAntes.current!]);
                      textoAntes.current = null;
                      setEditandoEnVideo(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        (e.target as HTMLTextAreaElement).blur();
                      }
                    }}
                  />
                ) : (
                  <span
                    title="Tocá para corregir"
                    onClick={() => {
                      video.current?.pause();
                      setElegido(enPantalla);
                      setEditandoEnVideo(true);
                    }}
                    className="text-center text-[16px] leading-snug cursor-text hover:outline hover:outline-2 hover:outline-[#0E82EC] rounded-[4px]"
                    style={estiloCss(est)}
                  >
                    {cues[enPantalla].texto || '(vacío)'}
                  </span>
                )}
              </div>
            )}
          </div>
          {/* Controles */}
          <div className="flex items-center gap-[8px]">
            <button className={`${boton} !w-[40px]`} onClick={reproducir} title="Reproducir o pausar (espacio)">
              {reproduciendo ? '❚❚' : '▶'}
            </button>
            <input
              type="range"
              min={0}
              max={duracion || 1}
              step={0.05}
              value={tiempo}
              onChange={(e) => ir(Number(e.target.value))}
              className="flex-1 accent-[#0E82EC]"
            />
            <span className="text-[12px] tabular-nums opacity-70 w-[86px] text-end">
              {fmt(tiempo)} / {fmt(duracion)}
            </span>
          </div>
          <div className="flex gap-[8px]">
            <button className={`${boton} flex-1`} onClick={agregarAca} title="Agrega un subtítulo en este momento del video">
              + Subtítulo acá
            </button>
            <button className={`${boton} flex-1`} onClick={deshacer} disabled={!historial.length} title="Deshacer (Ctrl+Z)">
              ↶ Deshacer
            </button>
          </div>
        </div>

        {/* Lista de subtítulos */}
        <div className="flex flex-col gap-[8px] min-w-0">
          {aviso && (
            <div className="flex items-center justify-between gap-[10px] px-[12px] py-[8px] rounded-[8px] bg-[#0E82EC]/10 text-[13px]">
              <span className="truncate">{aviso}</span>
              {historial.length > 0 && aviso.startsWith('Borraste') && (
                <button className="font-[600] text-[#0E82EC] shrink-0" onClick={deshacer}>
                  Deshacer
                </button>
              )}
              <button className="opacity-60 shrink-0" onClick={() => setAviso('')}>
                ×
              </button>
            </div>
          )}
          <div ref={lista} className="flex flex-col gap-[4px] max-h-[44vh] overflow-y-auto pe-[6px]">
            {cues.map((c, i) => (
              <div
                key={i}
                data-linea={i}
                onClick={() => elegir(i)}
                className={`flex gap-[10px] items-start px-[10px] py-[8px] rounded-[8px] border cursor-pointer transition-colors ${
                  elegido === i
                    ? 'border-[#0E82EC] bg-[#0E82EC]/10'
                    : actual === i
                    ? 'border-[#38BDF8]/60 bg-[#38BDF8]/5'
                    : 'border-transparent hover:border-newTableBorder'
                }`}
              >
                <span className="text-[11px] tabular-nums opacity-50 pt-[3px] w-[38px] shrink-0">{fmt(c.inicio)}</span>
                {elegido === i ? (
                  <textarea
                    rows={2}
                    className={`${campo} !py-[4px] text-[14px] flex-1`}
                    value={c.texto}
                    onClick={(e) => e.stopPropagation()}
                    onFocus={() => (textoAntes.current = cues)}
                    onChange={(e) =>
                      setCuesCrudo((l) => l.map((x, j) => (j === i ? { ...x, texto: e.target.value } : x)))
                    }
                    onBlur={() => {
                      if (textoAntes.current && textoAntes.current !== cues) setHistorial((h) => [...h.slice(-99), textoAntes.current!]);
                      textoAntes.current = null;
                    }}
                  />
                ) : (
                  <span className={`text-[14px] flex-1 ${c.texto.trim() ? '' : 'opacity-40 italic'}`}>
                    {c.texto || '(vacío)'}
                  </span>
                )}
              </div>
            ))}
            {!cues.length && <div className="text-[13px] opacity-60 p-[10px]">No quedan subtítulos. Usá "Deshacer" o "+ Subtítulo acá".</div>}
          </div>

          {/* Herramientas de la línea elegida */}
          {sel && elegido !== null && (
            <div className="flex flex-col gap-[8px] p-[10px] rounded-[8px] border border-newTableBorder">
              <div className="flex flex-wrap items-center gap-[6px] text-[12px]">
                <span className="opacity-70 w-[52px]">Empieza</span>
                <button className={`${boton} !h-[28px]`} onClick={() => cambiarTiempo(elegido, { inicio: redondo(Math.max(0, sel.inicio - 0.1)) })}>−0,1</button>
                <span className="tabular-nums w-[46px] text-center">{fmt(sel.inicio)}</span>
                <button className={`${boton} !h-[28px]`} onClick={() => cambiarTiempo(elegido, { inicio: redondo(Math.min(sel.fin - 0.1, sel.inicio + 0.1)) })}>+0,1</button>
                <button
                  className={`${boton} !h-[28px]`}
                  title="Usar el momento actual del video"
                  onClick={() => cambiarTiempo(elegido, { inicio: redondo(Math.min(tiempo, sel.fin - 0.1)) })}
                >
                  Acá
                </button>
                <span className="opacity-70 w-[52px] ms-[10px]">Termina</span>
                <button className={`${boton} !h-[28px]`} onClick={() => cambiarTiempo(elegido, { fin: redondo(Math.max(sel.inicio + 0.1, sel.fin - 0.1)) })}>−0,1</button>
                <span className="tabular-nums w-[46px] text-center">{fmt(sel.fin)}</span>
                <button className={`${boton} !h-[28px]`} onClick={() => cambiarTiempo(elegido, { fin: redondo(sel.fin + 0.1) })}>+0,1</button>
                <button
                  className={`${boton} !h-[28px]`}
                  title="Usar el momento actual del video"
                  onClick={() => cambiarTiempo(elegido, { fin: redondo(Math.max(tiempo, sel.inicio + 0.1)) })}
                >
                  Acá
                </button>
              </div>
              <div className="flex flex-wrap gap-[6px]">
                <button className={`${boton} !h-[30px]`} onClick={() => escucharLinea(elegido)}>
                  ▶ Escuchar esta línea
                </button>
                <button className={`${boton} !h-[30px]`} onClick={() => partir(elegido)} title="Divide la línea en el momento actual del video">
                  Partir acá
                </button>
                <button className={`${boton} !h-[30px] text-red-400`} onClick={() => borrar(elegido)}>
                  Borrar línea
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
      <SelectorEstilo estilos={estilos} estilo={estilo} posicion={posicion} onEstilo={setEstilo} onPosicion={setPosicion} />
      <div className="flex justify-end gap-[8px]">
        <button className={boton} onClick={cerrar}>
          Después
        </button>
        <button
          className={botonPrincipal}
          disabled={enviando || !cues.some((c) => c.texto.trim())}
          onClick={async () => {
            setEnviando(true);
            await onGenerar(cues, estilo, posicion);
            setEnviando(false);
            cerrar();
          }}
        >
          {trabajo.tipo === 'automatico' ? 'Generar video y borradores' : 'Generar video'}
        </button>
      </div>
    </div>
  );
};

export const BibliotecaComponent: FC = () => {
  const fetch = useFetch();
  const toaster = useToaster();
  const modals = useModals();
  const [page, setPage] = useState(1);
  const [busqueda, setBusqueda] = useState('');
  const [busquedaActiva, setBusquedaActiva] = useState('');
  const [subiendo, setSubiendo] = useState(false);
  const [alSubir, setAlSubir] = useState<AlSubir>({ modo: 'nada', cuenta: '' });
  const [cliente, setCliente] = useState('todos');
  const [ids, setIds] = useState<string[]>([]);
  const [estados, setEstados] = useState<Record<string, EstadoTrabajo>>({});
  const archivo = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setAlSubir(leer(CLAVE_AL_SUBIR, { modo: 'nada', cuenta: '' } as AlSubir));
    setIds(leer(CLAVE_TRABAJOS, [] as string[]));
    setCliente(leer(CLAVE_CLIENTE, 'todos'));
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

  const guardarIds = useCallback((lista: string[]) => {
    setIds(lista);
    guardar(CLAVE_TRABAJOS, lista);
  }, []);

  const empezar = useCallback(
    async (tipo: Tipo, medio: Medio, opciones: any) => {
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
      guardarIds([...leer(CLAVE_TRABAJOS, [] as string[]), j.id]);
      toaster.show(`${TITULOS[tipo]}: empezó. Podés seguir el avance arriba.`, 'success');
    },
    []
  );

  // Avance de los trabajos (sigue aunque se cierre y se vuelva a abrir la página)
  useEffect(() => {
    if (!ids.length) return;
    let vivo = true;
    const consultar = async () => {
      const quedan: string[] = [];
      const nuevos: Record<string, EstadoTrabajo> = {};
      let hubo = false;
      for (const id of leer(CLAVE_TRABAJOS, [] as string[])) {
        try {
          const r = await fetch(`/cns/trabajos/${encodeURIComponent(id)}`);
          if (r.status === 404) {
            continue; // se reinició el servidor o ya pasaron 6 horas
          }
          const s: EstadoTrabajo = await r.json();
          if (s.estado === 'listo') {
            hubo = true;
            toaster.show(
              s.tipo === 'automatico'
                ? `"${s.nombre}" listo: ${s.borradores || 0} borradores en el calendario para revisar`
                : `${TITULOS[s.tipo]} de "${s.nombre}": listo, ya está en la biblioteca`,
              'success'
            );
            continue;
          }
          nuevos[id] = s;
          quedan.push(id);
        } catch {
          quedan.push(id);
        }
      }
      if (!vivo) return;
      setEstados(nuevos);
      guardarIds(quedan);
      if (hubo) mutate();
    };
    consultar();
    const timer = setInterval(consultar, 3000);
    return () => {
      vivo = false;
      clearInterval(timer);
    };
  }, [ids.length]);

  const subir = useCallback(
    async (files: FileList | null) => {
      if (!files?.length) return;
      setSubiendo(true);
      for (const f of Array.from(files)) {
        const form = new FormData();
        form.append('file', f);
        const r = await fetch('/media/upload-simple', { method: 'POST', body: form });
        const medio = await r.json().catch(() => null);
        if (!r.ok || !medio?.id) {
          toaster.show(`No se pudo subir "${f.name}"`, 'warning');
          continue;
        }
        if (esIdCliente(cliente)) {
          // lo subido queda en el cliente elegido
          await fetch(`/media/${medio.id}/editar`, { method: 'POST', body: JSON.stringify({ customerId: cliente }) });
          medio.customerId = cliente;
        }
        if (esVideo(medio.path) && alSubir.modo === 'clips') {
          await empezar('clips', medio, { idioma: 'es', plataforma: 'instagram_reels', maximo: 3 });
        }
        if (esVideo(medio.path) && alSubir.modo === 'automatico' && alSubir.cuenta) {
          await empezar('automatico', medio, { cuenta: alSubir.cuenta, idioma: 'es', cortarSilencios: true, estilo: 'clasico' });
        }
      }
      setSubiendo(false);
      if (archivo.current) archivo.current.value = '';
      setPage(1);
      mutate();
    },
    [alSubir, empezar, cliente]
  );

  const eliminar = useCallback(async (m: Medio) => {
    if (!(await deleteDialog(`¿Eliminar "${nombreDe(m)}"? No se puede deshacer.`, 'Sí, eliminar', 'Eliminar', 'Cancelar'))) return;
    const r = await fetch(`/media/${m.id}`, { method: 'DELETE' });
    toaster.show(r.ok ? 'Eliminado' : 'No se pudo eliminar', r.ok ? 'success' : 'warning');
    mutate();
  }, []);

  const descartar = (id: string) => guardarIds(leer(CLAVE_TRABAJOS, [] as string[]).filter((x) => x !== id));

  const abrirVista = (m: Medio) =>
    modals.openModal({ title: nombreDe(m), closeOnClickOutside: true, children: <Vista medio={m} /> });

  const abrirEditar = (m: Medio) =>
    modals.openModal({
      title: 'Editar',
      children: (close: () => void) => (
        <Editar
          medio={m}
          clientes={clientes}
          cerrar={close}
          onGuardar={async (originalName, alt, customerId) => {
            const r = await fetch(`/media/${m.id}/editar`, {
              method: 'POST',
              body: JSON.stringify({ originalName, alt, customerId: customerId || null }),
            });
            toaster.show(r.ok ? 'Guardado' : 'No se pudo guardar', r.ok ? 'success' : 'warning');
            mutate();
          }}
        />
      ),
    });

  const abrirSubtitulos = (tipo: 'subtitulos' | 'automatico', m: Medio) => {
    if (tipo === 'automatico' && !cuentas.length) {
      toaster.show('Conectá al menos una red para poder dejar borradores', 'warning');
      return;
    }
    modals.openModal({
      title: tipo === 'automatico' ? 'Editar y publicar' : 'Poner subtítulos',
      children: (close: () => void) => (
        <OpcionesSubtitulos
          tipo={tipo}
          cuentas={cuentas}
          estilos={estilos}
          cerrar={close}
          onEmpezar={(op) => empezar(tipo, m, op)}
        />
      ),
    });
  };

  const abrirClips = (m: Medio) =>
    modals.openModal({
      title: 'Recortar en clips con subtítulos',
      children: (close: () => void) => <OpcionesClips cerrar={close} onEmpezar={(op) => empezar('clips', m, op)} />,
    });

  const abrirEditor = (id: string, t: EstadoTrabajo) =>
    modals.openModal({
      title: `Revisar subtítulos · ${t.nombre}`,
      children: (close: () => void) => (
        <EditorSubtitulos
          trabajoId={id}
          trabajo={t}
          estilos={estilos}
          cerrar={close}
          onGenerar={async (cues, estilo, posicion) => {
            const r = await fetch(`/cns/trabajos/${encodeURIComponent(id)}/continuar`, {
              method: 'POST',
              body: JSON.stringify({ cues, estilo, posicion }),
            });
            const j = await r.json().catch(() => ({}));
            toaster.show(r.ok ? 'Generando el video con tus subtítulos' : j?.message || 'No se pudo seguir', r.ok ? 'success' : 'warning');
          }}
        />
      ),
    });

  const abrirKit = (c: Cliente) =>
    modals.openModal({
      title: `Kit de marca · ${c.nombre}`,
      children: (close: () => void) => (
        <KitMarca
          cliente={c}
          cerrar={close}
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
  const enCurso = useMemo(() => ids.filter((id) => estados[id]).map((id) => [id, estados[id]] as const), [ids, estados]);

  return (
    <div className="flex flex-col gap-[20px] p-[24px] flex-1 bg-newBgColorInner overflow-auto">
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
              className={`${campo} !w-[240px]`}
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
          <button className={botonPrincipal} disabled={subiendo} onClick={() => archivo.current?.click()}>
            {subiendo ? 'Subiendo...' : '+ Subir'}
          </button>
        </div>
      </div>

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
          <option value="nada">No hacer nada</option>
          <option value="automatico">Editarlo (silencios y subtítulos) y dejar borradores en las redes</option>
          <option value="clips">Recortarlo en 3 clips para Reels con subtítulos</option>
        </select>
        {alSubir.modo === 'automatico' && (
          <>
            <span>de</span>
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
        )}
      </div>

      {!!enCurso.length && (
        <div className="flex flex-col gap-[10px] p-[14px] rounded-[10px] border border-[#0E82EC]/30">
          <div className="text-[14px] font-[700]">En proceso ({enCurso.length})</div>
          {enCurso.map(([id, t]) => (
            <div key={id} className="flex flex-col gap-[6px]">
              <div className="flex items-center justify-between gap-[10px] text-[13px]">
                <span className="truncate">
                  <b>{TITULOS[t.tipo]}</b> · {t.nombre} · <span className="opacity-70">{t.etapa}</span>
                </span>
                <span className="shrink-0 flex items-center gap-[8px]">
                  {t.estado === 'revisar' ? (
                    <button className={`${botonPrincipal} !h-[30px] !text-[13px]`} onClick={() => abrirEditor(id, t)}>
                      Revisar subtítulos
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
        <div className="grid gap-[16px] grid-cols-[repeat(auto-fill,minmax(210px,1fr))]">
          {medios.map((m) => (
            <div
              key={m.id}
              className="flex flex-col rounded-[12px] border border-newTableBorder overflow-hidden bg-newBgColor hover:border-[#0E82EC]/60 transition-colors"
            >
              <div className="relative aspect-[4/5] bg-black cursor-pointer" onClick={() => abrirVista(m)}>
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
                {esVideo(m.path) && (
                  <>
                    <button className={`${botonPrincipal} !h-[34px] !text-[13px] w-full`} onClick={() => abrirSubtitulos('automatico', m)}>
                      Editar y publicar
                    </button>
                    <div className="grid grid-cols-2 gap-[6px]">
                      <button className={boton} onClick={() => abrirSubtitulos('subtitulos', m)}>
                        Subtítulos
                      </button>
                      <button className={boton} onClick={() => abrirClips(m)}>
                        Clips
                      </button>
                    </div>
                  </>
                )}
                <div className="grid grid-cols-3 gap-[6px]">
                  <button className={boton} onClick={() => abrirEditar(m)}>
                    Editar
                  </button>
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
