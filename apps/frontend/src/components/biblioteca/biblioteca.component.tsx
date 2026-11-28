'use client';

// CNS: Biblioteca de medios como sección propia: ver, subir, editar y eliminar, y pasar los videos
// por las herramientas (subtítulos con VideoCaptioner, clips con subtítulos con AutoClip) en segundo plano.
import { FC, useCallback, useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';

interface Medio {
  id: string;
  name: string;
  originalName?: string | null;
  alt?: string | null;
  thumbnail?: string | null;
  path: string;
  createdAt?: string;
  fileSize?: number;
}

interface Trabajo {
  jobId: string;
  tipo: 'subtitulos' | 'autoclip' | 'automatico';
  nombre: string;
  inicio: number;
}

const CLAVE_TRABAJOS = 'cns-biblioteca-trabajos';
const CLAVE_AL_SUBIR = 'cns-biblioteca-al-subir';

interface Cuenta {
  id: string;
  nombre: string;
  redes: { id: string; nombre: string; red: string; reconectar: boolean }[];
}
interface AlSubir {
  modo: 'nada' | 'clips' | 'automatico';
  cuenta: string;
}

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
const tamano = (b?: number) =>
  !b ? '' : b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
const fecha = (d?: string) =>
  d ? new Date(d).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';

const claseCampo =
  'w-full bg-newBgColorInner border border-newTableBorder rounded-[8px] text-newTextColor px-[12px] py-[10px] outline-none focus:border-[#612BD3]';
const boton =
  'h-[36px] px-[12px] rounded-[8px] text-[13px] flex items-center justify-center gap-[6px] border border-newTableBorder hover:bg-newBgColorInner transition-colors disabled:opacity-50';
const botonPrincipal =
  'h-[40px] px-[18px] rounded-[8px] text-[14px] text-white bg-[#612BD3] hover:opacity-90 flex items-center gap-[8px] disabled:opacity-60';

/** Vista previa que entra en la pantalla. */
const Vista: FC<{ medio: Medio }> = ({ medio }) => (
  <div className="w-full flex justify-center items-center">
    {esVideo(medio.path) ? (
      <video src={medio.path} controls autoPlay className="max-h-[72vh] max-w-full rounded-[8px] bg-black" />
    ) : (
      <img src={medio.path} alt={medio.alt || ''} className="max-h-[72vh] max-w-full rounded-[8px] object-contain" />
    )}
  </div>
);

const Editar: FC<{ medio: Medio; onGuardar: (n: string, a: string) => Promise<void>; cerrar: () => void }> = ({
  medio,
  onGuardar,
  cerrar,
}) => {
  const [nombre, setNombre] = useState(nombreDe(medio));
  const [alt, setAlt] = useState(medio.alt || '');
  const [guardando, setGuardando] = useState(false);
  return (
    <div className="flex flex-col gap-[14px] min-w-[min(480px,80vw)]">
      <label className="flex flex-col gap-[6px]">
        <span className="text-[14px]">Nombre</span>
        <input className={claseCampo} value={nombre} onChange={(e) => setNombre(e.target.value)} />
      </label>
      <label className="flex flex-col gap-[6px]">
        <span className="text-[14px]">Descripción (texto alternativo)</span>
        <textarea className={claseCampo} rows={3} value={alt} onChange={(e) => setAlt(e.target.value)} />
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
            await onGuardar(nombre.trim(), alt.trim());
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

const OpcionesHerramienta: FC<{
  tipo: 'subtitulos' | 'autoclip';
  onEmpezar: (opciones: Record<string, string>) => void;
  cerrar: () => void;
}> = ({ tipo, onEmpezar, cerrar }) => {
  const [idioma, setIdioma] = useState('es');
  const [traducir, setTraducir] = useState('');
  const [plataforma, setPlataforma] = useState('instagram_reels');
  const [maximo, setMaximo] = useState('3');
  const [instruccion, setInstruccion] = useState('');
  return (
    <div className="flex flex-col gap-[14px] min-w-[min(480px,80vw)]">
      <div className="text-[13px] opacity-70">
        {tipo === 'autoclip'
          ? 'Busca los mejores momentos y arma clips verticales con subtítulos. Un video de 5 minutos tarda unos 10.'
          : 'Transcribe el audio, corrige el texto con IA y le pone los subtítulos. Un video de 5 minutos tarda unos 4.'}
      </div>
      <label className="flex flex-col gap-[6px]">
        <span className="text-[14px]">Idioma en el que se habla</span>
        <select className={claseCampo} value={idioma} onChange={(e) => setIdioma(e.target.value)}>
          <option value="es">Español</option>
          <option value="en">Inglés</option>
          <option value="pt">Portugués</option>
          <option value="auto">Detectar solo</option>
        </select>
      </label>
      {tipo === 'subtitulos' ? (
        <label className="flex flex-col gap-[6px]">
          <span className="text-[14px]">Traducir los subtítulos a</span>
          <select className={claseCampo} value={traducir} onChange={(e) => setTraducir(e.target.value)}>
            <option value="">No traducir</option>
            <option value="en">Inglés</option>
            <option value="pt">Portugués</option>
            <option value="es">Español</option>
          </select>
        </label>
      ) : (
        <>
          <div className="flex gap-[12px]">
            <label className="flex flex-col gap-[6px] flex-1">
              <span className="text-[14px]">Para</span>
              <select className={claseCampo} value={plataforma} onChange={(e) => setPlataforma(e.target.value)}>
                <option value="instagram_reels">Instagram Reels</option>
                <option value="tiktok">TikTok</option>
                <option value="youtube_shorts">YouTube Shorts</option>
              </select>
            </label>
            <label className="flex flex-col gap-[6px] w-[110px]">
              <span className="text-[14px]">Cantidad</span>
              <select className={claseCampo} value={maximo} onChange={(e) => setMaximo(e.target.value)}>
                {['1', '2', '3', '4', '5'].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="flex flex-col gap-[6px]">
            <span className="text-[14px]">¿Qué momentos buscar? (opcional)</span>
            <textarea
              className={claseCampo}
              rows={2}
              placeholder="Ej: los consejos prácticos, las frases más fuertes"
              value={instruccion}
              onChange={(e) => setInstruccion(e.target.value)}
            />
          </label>
        </>
      )}
      <div className="flex justify-end gap-[8px]">
        <button className={boton} onClick={cerrar}>
          Cancelar
        </button>
        <button
          className={botonPrincipal}
          onClick={() => {
            onEmpezar(
              tipo === 'autoclip'
                ? { idioma, plataforma, maximo, instruccion }
                : { idioma, traducir_a: traducir }
            );
            cerrar();
          }}
        >
          Empezar
        </button>
      </div>
    </div>
  );
};

const EditarYPublicar: FC<{
  cuentas: Cuenta[];
  onEmpezar: (op: { cuenta: string; idioma: string; cortarSilencios: boolean; indicaciones: string }) => void;
  cerrar: () => void;
}> = ({ cuentas, onEmpezar, cerrar }) => {
  const [cuenta, setCuenta] = useState(cuentas[0]?.id || '');
  const [idioma, setIdioma] = useState('es');
  const [cortar, setCortar] = useState(true);
  const [indicaciones, setIndicaciones] = useState('');
  const elegida = cuentas.find((c) => c.id === cuenta);
  return (
    <div className="flex flex-col gap-[14px] min-w-[min(520px,82vw)]">
      <div className="text-[13px] opacity-70">
        Le saca los silencios y las muletillas, le pone subtítulos y deja un borrador por cada red de la cuenta,
        con un texto escrito para esa red. Vos revisás y aprobás en el calendario: nada se publica solo.
        Un video de 5 minutos tarda unos 5.
      </div>
      <label className="flex flex-col gap-[6px]">
        <span className="text-[14px]">Cuenta</span>
        <select className={claseCampo} value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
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
      <label className="flex flex-col gap-[6px]">
        <span className="text-[14px]">Idioma en el que se habla</span>
        <select className={claseCampo} value={idioma} onChange={(e) => setIdioma(e.target.value)}>
          <option value="es">Español</option>
          <option value="en">Inglés</option>
          <option value="pt">Portugués</option>
          <option value="auto">Detectar solo</option>
        </select>
      </label>
      <label className="flex items-center gap-[10px] text-[14px] cursor-pointer">
        <input type="checkbox" checked={cortar} onChange={(e) => setCortar(e.target.checked)} />
        Cortar silencios, pausas largas y muletillas (eh, em, mmm)
      </label>
      <label className="flex flex-col gap-[6px]">
        <span className="text-[14px]">Indicaciones para los textos (opcional)</span>
        <textarea
          className={claseCampo}
          rows={2}
          placeholder="Ej: invitar a escribir por WhatsApp, mencionar la promo de diciembre"
          value={indicaciones}
          onChange={(e) => setIndicaciones(e.target.value)}
        />
      </label>
      <div className="flex justify-end gap-[8px]">
        <button className={boton} onClick={cerrar}>
          Cancelar
        </button>
        <button
          className={botonPrincipal}
          disabled={!cuenta}
          onClick={() => {
            onEmpezar({ cuenta, idioma, cortarSilencios: cortar, indicaciones });
            cerrar();
          }}
        >
          Empezar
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
  const [trabajos, setTrabajos] = useState<Trabajo[]>([]);
  const archivo = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setAlSubir(leer(CLAVE_AL_SUBIR, { modo: 'nada', cuenta: '' } as AlSubir));
    setTrabajos(leer(CLAVE_TRABAJOS, [] as Trabajo[]));
  }, []);

  const cargar = useCallback(async () => {
    const q = new URLSearchParams({ page: String(page) });
    if (busquedaActiva) q.set('search', busquedaActiva);
    return (await fetch(`/media?${q.toString()}`)).json();
  }, [page, busquedaActiva]);
  const { data, isLoading, mutate } = useSWR<{ pages: number; results: Medio[] }>(
    `biblioteca-${page}-${busquedaActiva}`,
    cargar
  );

  const { data: datosCuentas } = useSWR<{ disponible: boolean; cuentas: Cuenta[] }>(
    'cns-cuentas',
    async () => (await fetch('/cns/cuentas')).json()
  );
  const cuentas = datosCuentas?.cuentas || [];

  const cambiarAlSubir = (v: AlSubir) => {
    setAlSubir(v);
    guardar(CLAVE_AL_SUBIR, v);
  };

  const actualizarTrabajos = useCallback((lista: Trabajo[]) => {
    setTrabajos(lista);
    guardar(CLAVE_TRABAJOS, lista);
  }, []);

  const empezar = useCallback(
    async (tipo: 'subtitulos' | 'autoclip', medio: Medio, opciones: Record<string, string>) => {
      const r = await fetch('/media/generate-video/start', {
        method: 'POST',
        body: JSON.stringify({
          type: tipo,
          output: 'vertical',
          customParams: { video: medio.path, ...opciones },
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j?.jobId) {
        toaster.show(j?.message || 'No se pudo empezar', 'warning');
        return;
      }
      const nuevo: Trabajo = { jobId: j.jobId, tipo, nombre: nombreDe(medio), inicio: Date.now() };
      actualizarTrabajos([...leer(CLAVE_TRABAJOS, [] as Trabajo[]), nuevo]);
      toaster.show(
        tipo === 'autoclip' ? 'Recortando en clips. Te aviso cuando esté.' : 'Poniendo subtítulos. Te aviso cuando esté.',
        'success'
      );
    },
    []
  );

  const empezarAutomatico = useCallback(
    async (
      medio: Medio,
      op: { cuenta: string; idioma: string; cortarSilencios: boolean; indicaciones: string }
    ) => {
      const r = await fetch('/cns/automatico', {
        method: 'POST',
        body: JSON.stringify({ video: medio.path, nombre: nombreDe(medio), ...op }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j?.id) {
        toaster.show(j?.message || 'No se pudo empezar', 'warning');
        return;
      }
      const nuevo: Trabajo = { jobId: j.id, tipo: 'automatico', nombre: nombreDe(medio), inicio: Date.now() };
      actualizarTrabajos([...leer(CLAVE_TRABAJOS, [] as Trabajo[]), nuevo]);
      toaster.show('Editando el video. Cuando esté, vas a tener los borradores en el calendario.', 'success');
    },
    []
  );

  // Seguimiento de los trabajos en curso (sigue aunque se cierre y se vuelva a abrir la página)
  useEffect(() => {
    if (!trabajos.length) return;
    const id = setInterval(async () => {
      const lista = leer(CLAVE_TRABAJOS, [] as Trabajo[]);
      const quedan: Trabajo[] = [];
      let hubo = false;
      for (const t of lista) {
        try {
          if (t.tipo === 'automatico') {
            const r = await fetch(`/cns/automatico/${encodeURIComponent(t.jobId)}`);
            const s = await r.json().catch(() => ({}));
            if (s?.estado === 'listo') {
              hubo = true;
              toaster.show(
                s.borradores
                  ? `"${t.nombre}" listo: ${s.borradores} borradores en el calendario para revisar`
                  : `"${t.nombre}" listo: el video quedó en la biblioteca (la cuenta no tiene redes)`,
                'success'
              );
            } else if (s?.estado === 'error' || r.status === 404) {
              toaster.show(`No se pudo procesar "${t.nombre}": ${s?.error || 'se reinició el servidor'}`, 'warning');
            } else {
              quedan.push({ ...t, etapa: s?.etapa } as any);
            }
            continue;
          }
          const r = await fetch(`/media/generate-video/job/${encodeURIComponent(t.jobId)}`);
          const s = await r.json();
          if (s?.status === 'completed') {
            hubo = true;
            toaster.show(
              t.tipo === 'autoclip' ? `Listos los clips de "${t.nombre}"` : `Listos los subtítulos de "${t.nombre}"`,
              'success'
            );
          } else if (s?.status === 'failed' || r.status === 404) {
            toaster.show(`No se pudo procesar "${t.nombre}": ${s?.error || 'error'}`, 'warning');
          } else {
            quedan.push(t);
          }
        } catch {
          quedan.push(t);
        }
      }
      actualizarTrabajos(quedan);
      if (hubo) mutate();
    }, 10000);
    return () => clearInterval(id);
  }, [trabajos.length]);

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
        if (esVideo(medio.path) && alSubir.modo === 'clips') {
          await empezar('autoclip', medio, { idioma: 'es', plataforma: 'instagram_reels', maximo: '3' });
        }
        if (esVideo(medio.path) && alSubir.modo === 'automatico' && alSubir.cuenta) {
          await empezarAutomatico(medio, { cuenta: alSubir.cuenta, idioma: 'es', cortarSilencios: true, indicaciones: '' });
        }
      }
      setSubiendo(false);
      if (archivo.current) archivo.current.value = '';
      setPage(1);
      mutate();
    },
    [alSubir, empezar, empezarAutomatico]
  );

  const eliminar = useCallback(async (m: Medio) => {
    if (!(await deleteDialog(`¿Eliminar "${nombreDe(m)}"? No se puede deshacer.`, 'Sí, eliminar', 'Eliminar', 'Cancelar'))) return;
    const r = await fetch(`/media/${m.id}`, { method: 'DELETE' });
    toaster.show(r.ok ? 'Eliminado' : 'No se pudo eliminar', r.ok ? 'success' : 'warning');
    mutate();
  }, []);

  const abrirVista = (m: Medio) =>
    modals.openModal({ title: nombreDe(m), closeOnClickOutside: true, children: <Vista medio={m} /> });

  const abrirEditar = (m: Medio) =>
    modals.openModal({
      title: 'Editar',
      children: (close: () => void) => (
        <Editar
          medio={m}
          cerrar={close}
          onGuardar={async (originalName, alt) => {
            const r = await fetch(`/media/${m.id}/editar`, {
              method: 'POST',
              body: JSON.stringify({ originalName, alt }),
            });
            toaster.show(r.ok ? 'Guardado' : 'No se pudo guardar', r.ok ? 'success' : 'warning');
            mutate();
          }}
        />
      ),
    });

  const abrirHerramienta = (tipo: 'subtitulos' | 'autoclip', m: Medio) =>
    modals.openModal({
      title: tipo === 'autoclip' ? 'Recortar en clips con subtítulos' : 'Poner subtítulos',
      children: (close: () => void) => (
        <OpcionesHerramienta tipo={tipo} cerrar={close} onEmpezar={(op) => empezar(tipo, m, op)} />
      ),
    });

  const abrirAutomatico = (m: Medio) =>
    cuentas.length
      ? modals.openModal({
          title: 'Editar y publicar',
          children: (close: () => void) => (
            <EditarYPublicar cuentas={cuentas} cerrar={close} onEmpezar={(op) => empezarAutomatico(m, op)} />
          ),
        })
      : toaster.show('Conectá al menos una red para poder dejar borradores', 'warning');

  const medios = data?.results || [];

  return (
    <div className="flex flex-col gap-[20px] p-[24px] flex-1 bg-newBgColorInner rounded-[12px] overflow-auto">
      <div className="flex flex-wrap items-center gap-[12px] justify-between">
        <div className="text-[24px] font-[600]">Biblioteca</div>
        <div className="flex flex-wrap items-center gap-[10px]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setBusquedaActiva(busqueda.trim());
            }}
          >
            <input
              className={`${claseCampo} w-[240px]`}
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

      <div className="flex flex-wrap items-center gap-[10px] text-[14px]">
        <span>Al subir un video:</span>
        <select
          className={`${claseCampo} w-auto`}
          value={alSubir.modo}
          onChange={(e) =>
            cambiarAlSubir({ ...alSubir, modo: e.target.value as AlSubir['modo'], cuenta: alSubir.cuenta || cuentas[0]?.id || '' })
          }
        >
          <option value="nada">No hacer nada</option>
          <option value="automatico">Editarlo (silencios y subtítulos) y dejar borradores en las redes</option>
          <option value="clips">Recortarlo en 3 clips para Reels con subtítulos</option>
        </select>
        {alSubir.modo === 'automatico' && (
          <>
            <span>de</span>
            <select
              className={`${claseCampo} w-auto`}
              value={alSubir.cuenta}
              onChange={(e) => cambiarAlSubir({ ...alSubir, cuenta: e.target.value })}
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

      {!!trabajos.length && (
        <div className="flex flex-col gap-[6px] p-[14px] rounded-[10px] border border-[#612BD3]/40 bg-[#612BD3]/10">
          <div className="text-[14px] font-[600]">Procesando ({trabajos.length})</div>
          {trabajos.map((t) => (
            <div key={t.jobId} className="text-[13px] flex items-center gap-[8px]">
              <div className="animate-spin h-[14px] w-[14px] border-2 border-[#612BD3] border-t-transparent rounded-full" />
              {t.tipo === 'autoclip' ? 'Clips' : t.tipo === 'automatico' ? 'Edición y borradores' : 'Subtítulos'} de &quot;{t.nombre}&quot;
              {(t as any).etapa ? ` (${(t as any).etapa})` : ''} · hace{' '}
              {Math.max(1, Math.round((Date.now() - t.inicio) / 60000))} min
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
        <div className="grid gap-[16px] grid-cols-[repeat(auto-fill,minmax(220px,1fr))]">
          {medios.map((m) => (
            <div key={m.id} className="flex flex-col rounded-[10px] border border-newTableBorder overflow-hidden bg-newBgColor">
              <div className="relative aspect-square bg-black cursor-pointer" onClick={() => abrirVista(m)}>
                {esVideo(m.path) ? (
                  <>
                    <video src={`${m.path}#t=0.5`} preload="metadata" muted className="w-full h-full object-cover" />
                    <div className="absolute top-[8px] start-[8px] text-[11px] px-[8px] py-[2px] rounded-full bg-black/70 text-white">
                      Video
                    </div>
                  </>
                ) : (
                  <img src={m.thumbnail || m.path} alt={m.alt || ''} className="w-full h-full object-cover" />
                )}
              </div>
              <div className="p-[10px] flex flex-col gap-[8px]">
                <div className="text-[14px] truncate" title={nombreDe(m)}>
                  {nombreDe(m)}
                </div>
                <div className="text-[12px] opacity-60">
                  {[fecha(m.createdAt), tamano(m.fileSize)].filter(Boolean).join(' · ')}
                </div>
                {esVideo(m.path) && (
                  <button className={`${botonPrincipal} w-full justify-center h-[36px] text-[13px]`} onClick={() => abrirAutomatico(m)}>
                    Editar y publicar
                  </button>
                )}
                {esVideo(m.path) && (
                  <div className="grid grid-cols-2 gap-[6px]">
                    <button className={boton} onClick={() => abrirHerramienta('subtitulos', m)}>
                      Subtítulos
                    </button>
                    <button className={boton} onClick={() => abrirHerramienta('autoclip', m)}>
                      Clips
                    </button>
                  </div>
                )}
                <div className="grid grid-cols-3 gap-[6px]">
                  <button className={boton} onClick={() => abrirEditar(m)}>
                    Editar
                  </button>
                  <a className={boton} href={m.path} download target="_blank" rel="noreferrer">
                    Bajar
                  </a>
                  <button className={`${boton} text-red-400`} onClick={() => eliminar(m)}>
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
