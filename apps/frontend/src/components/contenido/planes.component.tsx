'use client';

// CNS: generar planes de contenido por cliente, ver las piezas y subir el video de las que hay que grabar.
import React, { FC, useEffect, useMemo, useRef, useState } from 'react';
import useSWR from 'swr';
import { EditorCapas } from '@gitroom/frontend/components/contenido/editor.capas';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';

interface Cuenta {
  id: string;
  nombre: string;
  redes: { id: string; nombre: string; red: string; reconectar: boolean }[];
}
interface Cliente {
  id: string;
  nombre: string;
  medios: number;
  marca?: any;
}
interface Pieza {
  id: string;
  customerId: string;
  fecha: string;
  formato: string;
  estado: string;
  titulo: string;
  objetivo?: string | null;
  guion: string;
  leyenda: string;
  mediaPath?: string | null;
  error?: string | null;
  grupos: string;
  datos?: string | null;
  /** cómo están sus publicaciones en el calendario (DRAFT borrador, QUEUE programada, PUBLISHED, ERROR) */
  publicacion?: { estado: string | null; fecha: string | null; redes: number } | null;
}

const aLocal = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

const copiarTexto = async (texto: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    try {
      const t = document.createElement('textarea');
      t.value = texto;
      t.style.position = 'fixed';
      t.style.opacity = '0';
      document.body.appendChild(t);
      t.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(t);
      return ok;
    } catch {
      return false;
    }
  }
};

/** Imágenes de un carrusel (se guardan en `datos.medios` al generarlo). */
const paginasCarrusel = (p: Pieza): string[] => {
  try {
    const m = JSON.parse(p.datos || '{}').medios;
    return Array.isArray(m) && m.length ? m : p.mediaPath ? [p.mediaPath] : [];
  } catch {
    return p.mediaPath ? [p.mediaPath] : [];
  }
};

/** Video de la pieza: grande y con botón de pantalla completa. */
const VideoGrande: FC<{ src: string }> = ({ src }) => {
  const ref = useRef<HTMLVideoElement>(null);
  const pantallaCompleta = () => {
    const v = ref.current as any;
    (v?.requestFullscreen || v?.webkitRequestFullscreen)?.call(v);
  };
  return (
    <div className="flex flex-col gap-[6px] items-center">
      <video ref={ref} src={src} controls className="w-full max-h-[620px] rounded-[8px] bg-black" />
      <button type="button" onClick={pantallaCompleta} className="text-[13px] underline opacity-80 hover:opacity-100">
        Ver en pantalla completa
      </button>
    </div>
  );
};

export const campo =
  'w-full bg-newBgColorInner border border-newTableBorder rounded-[8px] text-newTextColor px-[12px] py-[9px] outline-none focus:border-[#0E82EC]';
export const boton =
  'h-[34px] px-[12px] rounded-[8px] text-[13px] flex items-center justify-center gap-[6px] border border-newTableBorder hover:border-[#0E82EC] hover:text-[#0E82EC] transition-colors disabled:opacity-50';
export const botonPrincipal =
  'h-[38px] px-[16px] rounded-[8px] text-[14px] font-[600] text-white bg-[#0E82EC] hover:bg-[#0A67BD] flex items-center justify-center gap-[8px] transition-colors disabled:opacity-60';

const BARRA: FC<{ progreso: number; error?: boolean }> = ({ progreso, error }) => (
  <div className="h-[6px] w-full rounded-full bg-newTableBorder overflow-hidden">
    <div
      className={`h-full rounded-full transition-all duration-700 ${error ? 'bg-red-400' : 'bg-[#0E82EC]'}`}
      style={{ width: `${error ? 100 : Math.max(3, progreso)}%` }}
    />
  </div>
);

const esVideoRuta = (r?: string | null) => !!r && /\.(mp4|mov|webm|m4v)(\?|$)/i.test(r);

/** Vista en miniatura de una pieza (imagen, video o un recuadro con el tipo). */
const Miniatura: FC<{ pieza: Pieza; className?: string }> = ({ pieza, className = '' }) => {
  const base = `${className} shrink-0 overflow-hidden bg-black/20 border border-newTableBorder flex items-center justify-center`;
  const src = paginasCarrusel(pieza)[0] || pieza.mediaPath;
  if (src && esVideoRuta(src)) return <div className={base}><video src={`${src}#t=0.5`} preload="metadata" muted playsInline className="w-full h-full object-cover" /></div>;
  if (src) return <div className={base}><img src={src} alt="" loading="lazy" className="w-full h-full object-cover" /></div>;
  return <div className={`${base} text-[10px] opacity-60 text-center p-[4px]`}>{pieza.estado === 'generando' ? 'Generando…' : pieza.estado === 'para-grabar' ? 'Para grabar' : 'Sin imagen'}</div>;
};

const ESTADOS: Record<string, [string, string]> = {
  'para-grabar': ['Para grabar', 'bg-amber-500'],
  generando: ['Generando', 'bg-[#0E82EC]'],
  lista: ['Con video', 'bg-emerald-500'],
  error: ['Error', 'bg-red-500'],
};

const fechaLarga = (d: string) =>
  new Date(d).toLocaleString('es-AR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

const CLAVE_PLAN = 'cns-plan-en-curso';

/** Generar un plan. */
const ESTILOS_PLAN: [string, string][] = [
  ['clasica', 'Clásica'],
  ['centrada', 'Centrada'],
  ['tarjeta', 'Tarjeta'],
  ['banda', 'Banda de color'],
  ['minimal', 'Minimal'],
  ['cartel', 'Cartel'],
];

/** Dibujito de cómo queda cada estilo (9:16). */
const MiniEstilo: FC<{ id: string }> = ({ id }) => {
  const a = '#0E82EC';
  const caja = (x: any) => <div style={{ position: 'absolute', borderRadius: 2, ...x }} />;
  return (
    <div style={{ position: 'relative', width: 54, height: 96, borderRadius: 6, overflow: 'hidden', background: id === 'minimal' ? '#0b1020' : 'linear-gradient(160deg,#64748b,#334155)' }}>
      {id === 'clasica' && (<>{caja({ left: 5, right: 5, bottom: 26, height: 10, background: '#fff' })}{caja({ left: 5, width: 20, bottom: 20, height: 3, background: a })}{caja({ left: 5, width: 30, bottom: 8, height: 8, borderRadius: 8, background: a })}</>)}
      {id === 'centrada' && (<>{caja({ left: 8, right: 8, top: 36, height: 10, background: '#fff' })}{caja({ left: 14, right: 14, top: 50, height: 4, background: '#cbd5e1' })}{caja({ left: 16, right: 16, top: 60, height: 8, borderRadius: 8, background: a })}</>)}
      {id === 'tarjeta' && (<>{caja({ left: 4, right: 4, bottom: 6, height: 40, borderRadius: 6, background: '#fff' })}{caja({ left: 9, right: 12, bottom: 34, height: 6, background: '#111827' })}{caja({ left: 9, width: 24, bottom: 14, height: 7, borderRadius: 7, background: a })}</>)}
      {id === 'banda' && (<>{caja({ left: 0, right: 0, bottom: 0, height: 46, background: a, borderRadius: 0 })}{caja({ left: 6, right: 8, bottom: 30, height: 8, background: '#fff' })}{caja({ left: 6, width: 26, bottom: 10, height: 7, borderRadius: 7, background: '#fff' })}</>)}
      {id === 'minimal' && (<>{caja({ left: 6, width: 18, bottom: 50, height: 3, background: a })}{caja({ left: 6, right: 6, bottom: 36, height: 11, background: '#fff' })}{caja({ left: 6, width: 30, bottom: 28, height: 3, background: '#9ca3af' })}{caja({ left: 6, width: 24, bottom: 12, height: 7, borderRadius: 7, background: a })}</>)}
      {id === 'cartel' && (<>{caja({ left: 5, right: 5, top: 12, height: 22, background: '#fff' })}{caja({ left: 5, width: 34, bottom: 22, height: 3, background: '#e2e8f0' })}{caja({ left: 5, width: 26, bottom: 8, height: 7, borderRadius: 7, background: a })}</>)}
    </div>
  );
};

export const GenerarPlan: FC<{ onListo: () => void }> = ({ onListo }) => {
  const fetch = useFetch();
  const toaster = useToaster();
  const { data: clientes } = useSWR<Cliente[]>('cns-clientes', async () => (await fetch('/cns/clientes')).json());
  const { data: cuentas } = useSWR<{ cuentas: Cuenta[] }>('cns-cuentas', async () => (await fetch('/cns/cuentas')).json());
  const [cliente, setCliente] = useState('');
  const [redes, setRedes] = useState<string[]>([]);
  const manana = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const [desde, setDesde] = useState(manana);
  const [semanas, setSemanas] = useState(1);
  const [porSemana, setPorSemana] = useState(1);
  const [videos, setVideos] = useState(false);
  const [duracion, setDuracion] = useState(15);
  const [velocidad, setVelocidad] = useState(1.25);
  const [indicaciones, setIndicaciones] = useState('');
  const [elegidas, setElegidas] = useState<string[]>([]);
  const [tipos, setTipos] = useState<string[]>(['reels']);
  const [estiloHistoria, setEstiloHistoria] = useState('clasica');
  const [fuenteHistoria, setFuenteHistoria] = useState('marca');
  const [tamHistoria, setTamHistoria] = useState(1);
  const { data: biblioteca } = useSWR<{ id: string; path: string; name: string; alt?: string | null; originalName?: string | null }[]>(
    cliente ? `plan-imagenes-${cliente}` : null,
    async () => {
      const todas: any[] = [];
      for (let pagina = 1; pagina <= 6; pagina++) {
        const j = await (await fetch(`/media?page=${pagina}&cliente=${cliente}`)).json().catch(() => ({}));
        todas.push(...(j?.results || []));
        if (!j?.pages || pagina >= j.pages) break;
      }
      return todas.filter((m) => !/\.(mp4|mov|webm|m4v)(\?|$)/i.test(m.path));
    }
  );
  useEffect(() => setElegidas([]), [cliente]);
  // los videos de Remotion llegan hasta 60 s; los guiones solos pueden ser más largos
  useEffect(() => {
    if (videos && duracion > 60) setDuracion(60);
  }, [videos]);
  const [plan, setPlan] = useState<{ id: string; estado?: string; etapa?: string; progreso?: number; error?: string; piezas?: number; videos?: number } | null>(null);
  const listaClientes = Array.isArray(clientes) ? clientes : [];
  const redesCliente = useMemo(() => (cuentas?.cuentas || []).find((c) => c.id === cliente)?.redes || [], [cuentas, cliente]);

  useEffect(() => {
    if (!cliente && listaClientes.length) setCliente(listaClientes[0].id);
  }, [listaClientes.length]);
  useEffect(() => setRedes(redesCliente.map((r) => r.id)), [cliente, redesCliente.length]);

  // CNS: el plan sigue generándose en el servidor aunque se salga de la pantalla; se recuerda para retomarlo al volver
  useEffect(() => {
    try {
      const id = localStorage.getItem(CLAVE_PLAN);
      if (id) setPlan((p) => p || { id, estado: 'procesando', etapa: 'retomando', progreso: 1 });
    } catch {}
  }, []);
  useEffect(() => {
    try {
      if (plan?.id && plan.estado !== 'listo' && plan.estado !== 'error') localStorage.setItem(CLAVE_PLAN, plan.id);
      else localStorage.removeItem(CLAVE_PLAN);
    } catch {}
  }, [plan?.id, plan?.estado]);

  useEffect(() => {
    if (!plan?.id || plan.estado === 'listo' || plan.estado === 'error') return;
    const t = setInterval(async () => {
      const r = await fetch(`/cns/planes/${plan.id}`);
      if (r.status === 404) {
        // el servidor se reinició y el plan se perdió
        setPlan({ id: plan.id, estado: 'error', error: 'Se interrumpió (se reinició el servidor). Generalo de nuevo.' });
        return;
      }
      if (!r.ok) return;
      const s = await r.json();
      setPlan({ id: plan.id, ...s });
      if (s.estado === 'listo') {
        toaster.show(`Plan listo: ${s.piezas} piezas, ${s.videos} con video. Los borradores están en el calendario.`, 'success');
        onListo();
      }
    }, 3000);
    return () => clearInterval(t);
  }, [plan?.id, plan?.estado]);

  const empezar = async () => {
    const r = await fetch('/cns/planes', {
      method: 'POST',
      body: JSON.stringify({ cliente, redes, desde, semanas, porSemana, generarVideos: videos, duracion, velocidad, indicaciones, imagenes: elegidas, tipos, estiloHistoria, fuenteHistoria, tamHistoria }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j?.id) {
      toaster.show(j?.message || 'No se pudo empezar', 'warning');
      return;
    }
    setPlan({ id: j.id, estado: 'procesando', etapa: 'empezando', progreso: 1 });
  };

  const enCurso = plan && plan.estado !== 'listo' && plan.estado !== 'error';
  // las piezas del plan a medida que se van generando (las últimas, arriba)
  const { data: generadas } = useSWR<Pieza[]>(
    plan?.id ? `plan-piezas-${plan.id}-${plan.estado}-${plan.piezas || 0}-${Math.round((plan.progreso || 0) / 5)}` : null,
    async () => (await fetch(`/cns/piezas?${new URLSearchParams({ plan: plan!.id, ...(cliente ? { cliente } : {}) })}`)).json(),
    { refreshInterval: enCurso ? 4000 : 0 }
  );
  const piezasPlan = Array.isArray(generadas) ? generadas : [];
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-[32px] gap-y-[16px] w-full items-start">
    <div className="flex flex-col gap-[16px] min-w-0">
      <div className="text-[13px] opacity-70">
        La IA arma el plan con tu método y el material del cliente. Lo que se puede hacer sin persona en cámara lo
        genera con Remotion (con la marca del cliente); lo demás queda <b>para grabar</b> con su guion. Todo entra al
        calendario como borrador, una publicación por red: nada se publica solo.
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-[14px]">
        <label className="flex flex-col gap-[6px]">
          <span className="text-[14px]">Cliente</span>
          <select className={campo} value={cliente} onChange={(e) => setCliente(e.target.value)} disabled={!!enCurso}>
            {listaClientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
          </select>
          {cliente && !listaClientes.find((c) => c.id === cliente)?.marca && (
            <span className="text-[12px] text-amber-500">Este cliente no tiene kit de marca: cargalo en Biblioteca para que los videos salgan con su marca.</span>
          )}
        </label>
        <label className="flex flex-col gap-[6px]">
          <span className="text-[14px]">Desde</span>
          <input type="date" className={campo} value={desde} onChange={(e) => setDesde(e.target.value)} disabled={!!enCurso} />
        </label>
        <label className="flex flex-col gap-[6px]">
          <span className="text-[14px]">Semanas</span>
          <select className={campo} value={semanas} onChange={(e) => setSemanas(Number(e.target.value))} disabled={!!enCurso}>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-[6px]">
          <span className="text-[14px]">Piezas por semana</span>
          <select className={campo} value={porSemana} onChange={(e) => setPorSemana(Number(e.target.value))} disabled={!!enCurso}>
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex flex-col gap-[6px]">
        <span className="text-[14px]">¿Qué querés generar?</span>
        <div className="flex flex-wrap gap-[8px]">
          {[
            { id: 'reels', nombre: 'Reels', ayuda: 'videos de 15 a 60 s' },
            { id: 'carruseles', nombre: 'Carruseles', ayuda: 'varias imágenes para deslizar' },
            { id: 'historias', nombre: 'Historias', ayuda: 'videos cortos de ~10 s (Instagram y Facebook)' },
            { id: 'publicaciones', nombre: 'Publicaciones', ayuda: 'tus fotos tal cual, con la descripción escrita por la IA' },
          ].map((t) => (
            <label
              key={t.id}
              title={t.ayuda}
              className={`flex items-center gap-[6px] px-[12px] h-[34px] rounded-full border text-[13px] cursor-pointer ${
                tipos.includes(t.id) ? 'border-[#0E82EC] bg-[#0E82EC]/10' : 'border-newTableBorder'
              }`}
            >
              <input
                type="radio"
                name="tipo-plan"
                checked={tipos.includes(t.id)}
                disabled={!!enCurso}
                onChange={() => setTipos([t.id])}
              />
              {t.nombre}
            </label>
          ))}
        </div>
        <span className="text-[12px] opacity-70">Todas las piezas del plan van a ser de este tipo.</span>
      </div>
      {tipos.includes('historias') && (
        <div className="flex flex-col gap-[10px] rounded-[10px] border border-newTableBorder p-[12px]">
          <span className="text-[14px] font-[600]">Diseño de las historias</span>
          <div className="flex flex-wrap gap-[10px]">
            {ESTILOS_PLAN.map(([id, nombre]) => (
              <button
                key={id}
                type="button"
                disabled={!!enCurso}
                onClick={() => setEstiloHistoria(id)}
                className={`flex flex-col items-center gap-[6px] p-[6px] rounded-[8px] border-2 text-[12px] ${estiloHistoria === id ? 'border-[#0E82EC] bg-[#0E82EC]/10' : 'border-transparent'}`}
              >
                <MiniEstilo id={id} />
                {nombre}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-[12px]">
            <label className="flex flex-col gap-[6px]">
              <span className="text-[13px]">Tipo de letra</span>
              <select className={campo} value={fuenteHistoria} onChange={(e) => setFuenteHistoria(e.target.value)} disabled={!!enCurso}>
                <option value="marca">La de la marca del cliente</option>
                <option value="bebas">Bebas (condensada, para títulos)</option>
                <option value="manrope">Manrope (moderna y redonda)</option>
              </select>
            </label>
            <label className="flex flex-col gap-[6px]">
              <span className="text-[13px]">Tamaño de las letras</span>
              <select className={campo} value={tamHistoria} onChange={(e) => setTamHistoria(Number(e.target.value))} disabled={!!enCurso}>
                <option value={0.8}>Chico</option>
                <option value={1}>Normal</option>
                <option value={1.2}>Grande</option>
                <option value={1.4}>Extra grande</option>
              </select>
            </label>
          </div>
          <span className="text-[12px] opacity-70">
            Las historias salen ya con este diseño, listas para publicar. Se arman sobre las imágenes de la biblioteca; después se pueden retocar en el editor.
          </span>
        </div>
      )}
      <label className="flex items-center gap-[10px] text-[14px] cursor-pointer">
        <input type="checkbox" checked={videos} onChange={(e) => setVideos(e.target.checked)} disabled={!!enCurso} />
        Generar con Remotion los videos que se puedan (si no, todo queda para grabar)
      </label>
      {!(tipos.length === 1 && tipos[0] === 'historias') && (
      <label className="flex flex-col gap-[6px] max-w-[260px]">
        <span className="text-[14px]">{videos ? 'Duración de los videos y guiones' : 'Duración del guion'}</span>
        <select className={campo} value={duracion} onChange={(e) => setDuracion(Number(e.target.value))} disabled={!!enCurso}>
          <option value={0}>Automática (según el texto)</option>
          {(videos ? [15, 20, 30, 45, 60] : [15, 20, 30, 45, 60, 90, 120, 180]).map((s) => (
            <option key={s} value={s}>
              {s >= 90 ? `${s / 60} minutos` : `${s} segundos`}
            </option>
          ))}
        </select>
        {duracion > 0 && (
          <span className="text-[12px] opacity-70">
            El guion se escribe para hablarlo en unos {duracion >= 90 ? `${duracion / 60} minutos` : `${duracion} segundos`} (alrededor de {Math.round(duracion * 2.5)} palabras).
          </span>
        )}
      </label>
      )}
      {videos && (
        <label className="flex flex-col gap-[6px] max-w-[260px]">
          <span className="text-[14px]">Velocidad de la voz</span>
          <select className={campo} value={velocidad} onChange={(e) => setVelocidad(Number(e.target.value))} disabled={!!enCurso}>
            {[1, 1.1, 1.25, 1.4, 1.5, 1.75, 2].map((v) => (
              <option key={v} value={v}>
                {v === 1 ? 'Normal (1x)' : v === 1.25 ? '1.25x (recomendada)' : `${v}x`}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="flex flex-col gap-[6px]">
        <span className="text-[14px]">Indicaciones para este plan (opcional)</span>
        <textarea
          className={campo}
          rows={3}
          value={indicaciones}
          onChange={(e) => setIndicaciones(e.target.value)}
          disabled={!!enCurso}
        />
      </label>
      <div>
        <button className={botonPrincipal} disabled={!!enCurso || !cliente} onClick={empezar}>
          {enCurso ? 'Generando...' : 'Generar plan'}
        </button>
      </div>
    </div>
    <div className="flex flex-col gap-[16px] min-w-0">
      <div className="flex flex-col gap-[8px]">
        <div className="flex items-center justify-between gap-[10px] flex-wrap">
          <span className="text-[14px]">Imágenes de la biblioteca para los videos</span>
          {elegidas.length > 0 && (
            <button type="button" className="text-[12px] underline opacity-80" onClick={() => setElegidas([])} disabled={!!enCurso}>
              Quitar selección ({elegidas.length})
            </button>
          )}
        </div>
        {biblioteca && biblioteca.length > 0 ? (
          <div className="grid grid-cols-4 sm:grid-cols-6 gap-[6px] max-h-[320px] overflow-y-auto pe-[4px]">
            {biblioteca.map((m) => {
              const orden = elegidas.indexOf(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={!!enCurso}
                  title={m.originalName || m.name}
                  onClick={() => setElegidas(orden >= 0 ? elegidas.filter((x) => x !== m.id) : elegidas.length < 30 ? [...elegidas, m.id] : elegidas)}
                  className={`relative aspect-square rounded-[6px] overflow-hidden border-2 ${orden >= 0 ? 'border-[#0E82EC]' : 'border-transparent'}`}
                >
                  <img src={m.path} alt={m.alt || ''} className="w-full h-full object-cover" loading="lazy" />
                  {orden >= 0 && (
                    <span className="absolute top-[3px] start-[3px] min-w-[18px] h-[18px] px-[4px] rounded-full bg-[#0E82EC] text-white text-[11px] flex items-center justify-center">
                      {orden + 1}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <span className="text-[12px] opacity-70">Este cliente no tiene imágenes en la biblioteca todavía.</span>
        )}
        <span className="text-[12px] opacity-70">
          {elegidas.length
            ? `Los videos usan solo estas ${elegidas.length} imágenes, en el orden en que las marcaste.`
            : 'Sin elegir, la IA usa las últimas imágenes del cliente (y fotos de stock si faltan).'}
        </span>
      </div>
      <div className="flex flex-col gap-[6px]">
        <span className="text-[14px]">Redes</span>
        {redesCliente.length ? (
          <div className="flex flex-wrap gap-[8px]">
            {redesCliente.map((r) => (
              <label
                key={r.id}
                className={`flex items-center gap-[6px] px-[10px] h-[32px] rounded-full border text-[13px] cursor-pointer ${
                  redes.includes(r.id) ? 'border-[#0E82EC] bg-[#0E82EC]/10' : 'border-newTableBorder'
                }`}
              >
                <input
                  type="checkbox"
                  checked={redes.includes(r.id)}
                  onChange={(e) => setRedes(e.target.checked ? [...redes, r.id] : redes.filter((x) => x !== r.id))}
                />
                {r.nombre} <span className="opacity-60">({r.red})</span>
                {r.reconectar && <span className="text-amber-500">· reconectar</span>}
              </label>
            ))}
          </div>
        ) : (
          <span className="text-[12px] opacity-70">
            Este cliente no tiene redes conectadas: el plan se genera igual, sin borradores en el calendario. Cuando las conectes vas a poder publicar las piezas.
          </span>
        )}
      </div>
      {plan && (
        <div className="flex flex-col gap-[6px] p-[12px] rounded-[10px] border border-[#0E82EC]/30">
          <div className="flex justify-between text-[13px]">
            <span>{plan.estado === 'error' ? plan.error : plan.etapa}</span>
            <b className="text-[#0E82EC]">{plan.estado === 'error' ? '' : `${plan.progreso || 0}%`}</b>
          </div>
          <BARRA progreso={plan.progreso || 0} error={plan.estado === 'error'} />
          {plan.estado === 'listo' && (
            <span className="text-[13px]">
              Listo: {plan.piezas} piezas ({plan.videos} con video). Mirá la pestaña <b>Piezas</b> y el calendario.
            </span>
          )}
        </div>
      )}
      {piezasPlan.length > 0 && (
        <div className="flex flex-col gap-[8px]">
          <span className="text-[14px]">Piezas generadas ({piezasPlan.length}) · las últimas, arriba</span>
          <div className="flex flex-col gap-[6px] max-h-[420px] overflow-y-auto pe-[4px]">
            {piezasPlan.map((pz) => {
              const [et, col] = ESTADOS[pz.estado] || [pz.estado, 'bg-gray-500'];
              return (
                <div key={pz.id} className="flex items-center gap-[10px] p-[8px] rounded-[8px] border border-newTableBorder">
                  <Miniatura pieza={pz} className="w-[44px] h-[56px] rounded-[6px]" />
                  <div className="flex flex-col min-w-0 flex-1">
                    <span className="text-[13px] font-[600] truncate">{pz.titulo}</span>
                    <span className="text-[11px] opacity-60">{fechaLarga(pz.fecha)}</span>
                  </div>
                  <span className={`text-[11px] px-[8px] py-[2px] rounded-full text-white ${col}`}>{et}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
    </div>
  );
};

/** Subir el video crudo de una pieza: se corta, se subtitula y queda en sus borradores. */
const SubirVideoPieza: FC<{ pieza: Pieza; onListo: () => void }> = ({ pieza, onListo }) => {
  const fetch = useFetch();
  const toaster = useToaster();
  const archivo = useRef<HTMLInputElement>(null);
  const [trabajo, setTrabajo] = useState<string | null>(null);
  const [estado, setEstado] = useState<{ etapa?: string; progreso?: number; estado?: string; error?: string } | null>(null);

  useEffect(() => {
    if (!trabajo) return;
    const t = setInterval(async () => {
      const r = await fetch(`/cns/trabajos/${trabajo}`);
      if (!r.ok) return;
      const s = await r.json();
      setEstado(s);
      if (s.estado === 'listo') {
        clearInterval(t);
        toaster.show(`"${pieza.titulo}": el video ya está en sus borradores`, 'success');
        onListo();
      }
      if (s.estado === 'error') clearInterval(t);
    }, 3000);
    return () => clearInterval(t);
  }, [trabajo]);

  const subir = async (f?: File) => {
    if (!f) return;
    setEstado({ etapa: 'subiendo el video', progreso: 1 });
    const form = new FormData();
    form.append('file', f);
    const r = await fetch('/media/upload-simple', { method: 'POST', body: form });
    const medio = await r.json().catch(() => null);
    if (!r.ok || !medio?.id) {
      setEstado(null);
      toaster.show('No se pudo subir el video', 'warning');
      return;
    }
    await fetch(`/media/${medio.id}/editar`, { method: 'POST', body: JSON.stringify({ customerId: pieza.customerId }) });
    const j = await (
      await fetch('/cns/trabajos', {
        method: 'POST',
        body: JSON.stringify({
          tipo: 'pieza',
          video: medio.path,
          nombre: pieza.titulo,
          opciones: { pieza: pieza.id, cliente: pieza.customerId, cortarSilencios: true, estilo: 'clasico', posicion: 'abajo' },
        }),
      })
    ).json();
    setTrabajo(j.id);
  };

  if (estado) {
    return (
      <div className="flex flex-col gap-[4px] min-w-[220px]">
        <span className="text-[12px] opacity-80">{estado.estado === 'error' ? estado.error : estado.etapa}</span>
        <BARRA progreso={estado.progreso || 0} error={estado.estado === 'error'} />
      </div>
    );
  }
  return (
    <>
      <input ref={archivo} type="file" accept="video/*" className="hidden" onChange={(e) => subir(e.target.files?.[0])} />
      <button className={botonPrincipal} onClick={() => archivo.current?.click()}>
        Subir video crudo
      </button>
    </>
  );
};

const ETIQUETA_GUION: Record<string, string> = {
  grabar: 'GUION PARA GRABAR',
  'remotion-carrusel': 'TEXTO DEL CARRUSEL',
  'remotion-historia': 'TEXTO DE LA HISTORIA',
  publicacion: 'IDEA DE LA PUBLICACIÓN',
};

/** Detalle de una pieza: guion y leyenda editables a todo el ancho, con copiar, y programación de la subida. */
const PiezaDetalle: FC<{ pieza: Pieza; onCambio: () => void }> = ({ pieza: p, onCambio }) => {
  const fetch = useFetch();
  const toaster = useToaster();
  const [guion, setGuion] = useState(p.guion || '');
  const [leyenda, setLeyenda] = useState(p.leyenda || '');
  const [guardando, setGuardando] = useState(false);
  const [programando, setProgramando] = useState(false);
  const [regenerando, setRegenerando] = useState(false);
  const [editando, setEditando] = useState(false);
  const inicial = () => {
    const f = new Date(p.publicacion?.estado === 'QUEUE' && p.publicacion.fecha ? p.publicacion.fecha : p.fecha);
    if (f.getTime() > Date.now() + 5 * 60000) return aLocal(f);
    const m = new Date(Date.now() + 86400000);
    m.setHours(19, 0, 0, 0);
    return aLocal(m);
  };
  const [cuando, setCuando] = useState(inicial);
  const sucio = guion !== (p.guion || '') || leyenda !== (p.leyenda || '');
  const pub = p.publicacion;
  const esVideo = !!p.mediaPath && /\.(mp4|mov|webm|m4v)(\?|$)/i.test(p.mediaPath);

  const copiar = async (texto: string, que: string) => {
    const ok = await copiarTexto(texto);
    toaster.show(ok ? `${que} copiado` : 'No se pudo copiar', ok ? 'success' : 'warning');
  };

  const guardar = async (): Promise<boolean> => {
    setGuardando(true);
    const r = await fetch(`/cns/piezas/${p.id}`, { method: 'PUT', body: JSON.stringify({ guion, leyenda }) });
    setGuardando(false);
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      toaster.show(j?.message || 'No se pudo guardar', 'warning');
      return false;
    }
    toaster.show('Cambios guardados', 'success');
    onCambio();
    return true;
  };

  const programar = async (ahora = false) => {
    if (ahora && !window.confirm('¿Publicar ahora en todas las redes de esta pieza? Sale en cuanto se procese.')) return;
    if (sucio && !(await guardar())) return;
    setProgramando(true);
    const r = await fetch(`/cns/piezas/${p.id}/programar`, { method: 'POST', body: JSON.stringify(ahora ? { ahora: true } : { fecha: new Date(cuando).toISOString() }) });
    setProgramando(false);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      toaster.show(j?.message || 'No se pudo programar', 'warning');
      return;
    }
    toaster.show(ahora ? `Publicándose ahora en ${j.programadas} red${j.programadas === 1 ? '' : 'es'}` : `Programada en ${j.programadas} red${j.programadas === 1 ? '' : 'es'}: sale sola el ${fechaLarga(j.fecha)}`, 'success');
    onCambio();
  };

  const regenerar = async () => {
    setRegenerando(true);
    const r = await fetch(`/cns/piezas/${p.id}/regenerar`, { method: 'POST', body: JSON.stringify({ guion }) });
    setRegenerando(false);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      toaster.show(j?.message || 'No se pudo regenerar la imagen', 'warning');
      return;
    }
    toaster.show('Imagen actualizada con el texto nuevo', 'success');
    onCambio();
  };

  const crearBorradores = async () => {
    setProgramando(true);
    const r = await fetch(`/cns/piezas/${p.id}/redes`, { method: 'POST' });
    setProgramando(false);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      toaster.show(j?.message || 'No se pudieron crear los borradores', 'warning');
      return;
    }
    toaster.show(`Listo: borrador en ${j.redes} red${j.redes === 1 ? '' : 'es'} (mirá el calendario)`, 'success');
    onCambio();
  };

  const aBorrador = async () => {
    setProgramando(true);
    const r = await fetch(`/cns/piezas/${p.id}/borrador`, { method: 'POST' });
    setProgramando(false);
    if (!r.ok) {
      toaster.show('No se pudo cancelar la programación', 'warning');
      return;
    }
    toaster.show('Volvió a borrador: ya no sale sola', 'success');
    onCambio();
  };

  const estadoPub =
    pub?.estado === 'PUBLISHED'
      ? ['Publicada', 'text-emerald-500']
      : pub?.estado === 'QUEUE'
        ? [`Programada para el ${pub.fecha ? fechaLarga(pub.fecha) : ''}: sale sola`, 'text-emerald-500']
        : pub?.estado === 'ERROR'
          ? ['Falló al publicar: mirá el calendario', 'text-red-400']
          : pub?.estado === 'DRAFT'
            ? ['Borrador en el calendario (no sale hasta que la programes)', 'text-amber-500']
            : ['Todavía no está en el calendario: se crea al programarla', 'text-amber-500'];

  const editor = editando ? <EditorCapas pieza={p} onCerrar={() => setEditando(false)} onGuardado={onCambio} /> : null;
  const puedeRegenerar = p.formato === 'remotion-historia' || p.formato === 'remotion-carrusel';
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(300px,440px)_minmax(0,1fr)] gap-x-[28px] gap-y-[14px] items-start">
      {editor}
      <div className="flex flex-col gap-[10px] lg:sticky lg:top-0 min-w-0">
      {p.formato === 'remotion-carrusel' || (p.formato === 'publicacion' && paginasCarrusel(p).length > 1) ? (
        <div className="flex flex-col gap-[6px]">
          <span className="text-[12px] font-[700] opacity-70">CARRUSEL ({paginasCarrusel(p).length} páginas)</span>
          <div className="flex gap-[10px] overflow-x-auto pb-[6px]">
            {paginasCarrusel(p).map((src, i) => (
              <a key={src} href={src} target="_blank" rel="noreferrer" className="shrink-0">
                <img src={src} alt={`Página ${i + 1}`} className="h-[170px] w-auto rounded-[8px] border border-newTableBorder" />
              </a>
            ))}
          </div>
        </div>
      ) : (
        p.mediaPath &&
        (esVideo ? (
          <VideoGrande src={p.mediaPath} />
        ) : (
          <div className="flex flex-col gap-[6px] items-center">
            <a href={p.mediaPath} target="_blank" rel="noreferrer">
              <img src={p.mediaPath} alt={p.titulo} className="max-h-[560px] w-auto max-w-full rounded-[8px] border border-newTableBorder" />
            </a>
          </div>
        ))
      )}

      </div>
      <div className="flex flex-col gap-[14px] min-w-0">
      <div className="flex flex-col gap-[4px]">
        <div className="flex items-center justify-between gap-[10px]">
          <span className="text-[12px] font-[700] opacity-70">{ETIQUETA_GUION[p.formato] || 'TEXTO DEL VIDEO'}</span>
          <button type="button" className={boton} onClick={() => copiar(guion, 'Guion')}>
            Copiar guion
          </button>
        </div>
        <textarea
          className={`${campo} text-[14px] leading-[1.5] resize-y`}
          value={guion}
          rows={Math.min(18, Math.max(5, guion.split('\n').length + 2))}
          onChange={(e) => setGuion(e.target.value)}
        />
      </div>

      {puedeRegenerar && (
        <div className="flex items-center gap-[10px] flex-wrap">
          <button type="button" className={botonPrincipal} onClick={regenerar} disabled={regenerando || !guion.trim()}>
            {regenerando ? 'Generando la imagen...' : 'Regenerar imagen con este texto'}
          </button>
          <button type="button" className={boton} onClick={() => setEditando(true)}>
            Editar por capas
          </button>
          <span className="text-[12px] opacity-70">Cambia el texto de la imagen y la actualiza también en sus borradores.</span>
        </div>
      )}
      <div className="flex flex-col gap-[4px]">
        <div className="flex items-center justify-between gap-[10px]">
          <span className="text-[12px] font-[700] opacity-70">LEYENDA (el texto que se publica con la pieza)</span>
          <button type="button" className={boton} onClick={() => copiar(leyenda, 'Texto de la leyenda')}>
            Copiar leyenda
          </button>
        </div>
        <textarea
          className={`${campo} text-[14px] leading-[1.5] resize-y`}
          value={leyenda}
          rows={Math.min(14, Math.max(4, leyenda.split('\n').length + 2))}
          onChange={(e) => setLeyenda(e.target.value)}
        />
      </div>

      {sucio && (
        <div className="flex items-center gap-[10px] flex-wrap">
          <button className={botonPrincipal} onClick={guardar} disabled={guardando}>
            {guardando ? 'Guardando...' : 'Guardar cambios'}
          </button>
          <button
            className={boton}
            onClick={() => {
              setGuion(p.guion || '');
              setLeyenda(p.leyenda || '');
            }}
          >
            Descartar
          </button>
          <span className="text-[12px] opacity-70">La leyenda editada también se actualiza en el calendario.</span>
        </div>
      )}

      <div className="flex flex-col gap-[8px] p-[12px] rounded-[10px] border border-newTableBorder">
        <div className="flex items-center justify-between gap-[10px] flex-wrap">
          <span className="text-[12px] font-[700] opacity-70">PUBLICACIÓN</span>
          <span className={`text-[13px] ${estadoPub[1]}`}>{estadoPub[0]}</span>
        </div>
        {p.estado !== 'lista' ? (
          <span className="text-[13px] opacity-70">
            {p.estado === 'para-grabar' ? 'Subí el video grabado y después la podés programar.' : 'Cuando la pieza esté lista la podés programar.'}
          </span>
        ) : pub?.estado === 'PUBLISHED' ? null : (
          <div className="flex items-end gap-[10px] flex-wrap">
            <label className="flex flex-col gap-[4px]">
              <span className="text-[13px]">{pub?.estado === 'QUEUE' ? 'Cambiar fecha y hora' : 'Día y hora de subida'}</span>
              <input type="datetime-local" className={`${campo} !w-auto`} value={cuando} onChange={(e) => setCuando(e.target.value)} />
            </label>
            <button className={botonPrincipal} onClick={() => programar(false)} disabled={programando || guardando || !cuando}>
              {programando ? 'Programando...' : pub?.estado === 'QUEUE' ? 'Cambiar horario' : 'Programar subida'}
            </button>
            <button className={boton} onClick={() => programar(true)} disabled={programando || guardando}>
              Publicar ahora
            </button>
            {!pub && (
              <button className={boton} onClick={crearBorradores} disabled={programando}>
                Crear borradores en sus redes
              </button>
            )}
            {pub?.estado === 'QUEUE' && (
              <button className={boton} onClick={aBorrador} disabled={programando}>
                Cancelar programación
              </button>
            )}
          </div>
        )}
        {p.estado === 'lista' && pub && pub.estado !== 'PUBLISHED' && (
          <span className="text-[12px] opacity-70">
            Al programarla se publica sola, en las {pub.redes} red{pub.redes === 1 ? '' : 'es'} elegidas, a esa hora (hora de tu computadora).
          </span>
        )}
        {p.estado === 'lista' && !pub && (
          <span className="text-[12px] opacity-70">
            Se publica en las redes que el cliente tiene conectadas ahora (esta pieza se generó antes de conectarlas).
          </span>
        )}
      </div>
      </div>
    </div>
  );
};

/** Lista de piezas (todas o solo las de grabar), en tarjetas en miniatura o en lista. */
export const ListaPiezas: FC<{ soloGrabar?: boolean; version: number }> = ({ soloGrabar, version }) => {
  const fetch = useFetch();
  const { data: clientes } = useSWR<Cliente[]>('cns-clientes', async () => (await fetch('/cns/clientes')).json());
  const [cliente, setCliente] = useState('');
  const { data, mutate } = useSWR<Pieza[]>(`cns-piezas-${cliente}-${soloGrabar}-${version}`, async () =>
    (await fetch(`/cns/piezas?${new URLSearchParams({ ...(cliente ? { cliente } : {}), ...(soloGrabar ? { estado: 'para-grabar' } : {}) })}`)).json()
  );
  const [abierta, setAbierta] = useState<string | null>(null);
  const [vista, setVista] = useState<'tarjetas' | 'lista'>('tarjetas');
  const [porBorrar, setPorBorrar] = useState<Pieza | null>(null);
  useEffect(() => {
    try {
      const v = localStorage.getItem('cns-vista-piezas');
      if (v === 'lista' || v === 'tarjetas') setVista(v);
    } catch {}
  }, []);
  const cambiarVista = (v: 'tarjetas' | 'lista') => {
    setVista(v);
    setAbierta(null);
    try {
      localStorage.setItem('cns-vista-piezas', v);
    } catch {}
  };
  const lista = Array.isArray(data) ? data : [];
  const nombreCliente = (id: string) => (Array.isArray(clientes) ? clientes : []).find((c) => c.id === id)?.nombre || '';
  const infoEstado = (p: Pieza): [string, string] => {
    const esImagen = p.estado === 'lista' && !!p.mediaPath && !esVideoRuta(p.mediaPath);
    return esImagen ? ['Con imagen', 'bg-emerald-500'] : ESTADOS[p.estado] || [p.estado, 'bg-gray-500'];
  };

  const borrar = async (p: Pieza) => {
    if (!(await deleteDialog(`¿Borrar "${p.titulo}" y sus borradores del calendario?`, 'Sí, borrar', 'Borrar pieza', 'Cancelar'))) return;
    await fetch(`/cns/piezas/${p.id}`, { method: 'DELETE' });
    setAbierta(null);
    mutate();
  };
  // desde la ventana de la pieza se confirma ahí mismo (el diálogo general deformaba la ventana)
  const borrarConfirmado = async (p: Pieza) => {
    await fetch(`/cns/piezas/${p.id}`, { method: 'DELETE' });
    setPorBorrar(null);
    setAbierta(null);
    mutate();
  };
  const seleccionada = lista.find((p) => p.id === abierta) || null;
  const alto = (e: React.MouseEvent) => e.stopPropagation();

  return (
    <div className="flex flex-col gap-[12px]">
      <div className="flex items-center gap-[10px] flex-wrap">
        <select className={`${campo} !w-auto`} value={cliente} onChange={(e) => setCliente(e.target.value)}>
          <option value="">Todos los clientes</option>
          {(Array.isArray(clientes) ? clientes : []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.nombre}
            </option>
          ))}
        </select>
        <span className="text-[13px] opacity-60">{lista.length} piezas</span>
        {!soloGrabar && (
          <div className="ms-auto flex gap-[4px] p-[3px] rounded-[8px] bg-newBgColor border border-newTableBorder">
            {(
              [
                ['tarjetas', 'Tarjetas'],
                ['lista', 'Lista'],
              ] as const
            ).map(([id, nombre]) => (
              <button
                key={id}
                onClick={() => cambiarVista(id)}
                className={`h-[28px] px-[12px] rounded-[6px] text-[12px] font-[600] ${vista === id ? 'bg-[#0E82EC] text-white' : 'hover:text-[#0E82EC]'}`}
              >
                {nombre}
              </button>
            ))}
          </div>
        )}
      </div>
      {!lista.length && (
        <div className="opacity-60 text-[14px] py-[30px] text-center">
          {soloGrabar ? 'No hay nada pendiente de grabar.' : 'Todavía no hay piezas. Generá un plan.'}
        </div>
      )}

      {vista === 'tarjetas' && !soloGrabar ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6 gap-[12px]">
          {lista.map((p) => {
            const [etiqueta, color] = infoEstado(p);
            return (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                onClick={() => setAbierta(p.id)}
                onKeyDown={(e) => e.key === 'Enter' && setAbierta(p.id)}
                className="flex flex-col rounded-[12px] border border-newTableBorder bg-newBgColor overflow-hidden cursor-pointer hover:border-[#0E82EC] transition-colors"
              >
                <div className="relative">
                  <Miniatura pieza={p} className="w-full aspect-[9/12] !border-0" />
                  <span className={`absolute top-[6px] start-[6px] text-[11px] px-[8px] py-[2px] rounded-full text-white ${color}`}>{etiqueta}</span>
                </div>
                <div className="flex flex-col gap-[2px] p-[10px]">
                  <span className="text-[13px] font-[600] line-clamp-2">{p.titulo}</span>
                  <span className="text-[11px] opacity-60">
                    {fechaLarga(p.fecha)}
                    {!cliente && nombreCliente(p.customerId) ? ` · ${nombreCliente(p.customerId)}` : ''}
                  </span>
                  {p.error && <span className="text-[11px] text-amber-500 line-clamp-2">{p.error}</span>}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        lista.map((p) => {
          const [etiqueta, color] = infoEstado(p);
          const abiertaEsta = abierta === p.id || soloGrabar;
          return (
            <div key={p.id} className="flex flex-col gap-[10px] p-[14px] rounded-[12px] border border-newTableBorder bg-newBgColor">
              <div
                className="flex flex-wrap items-center gap-[10px] justify-between cursor-pointer"
                onClick={() => !soloGrabar && setAbierta(abierta === p.id ? null : p.id)}
              >
                <div className="flex items-center gap-[10px] min-w-0">
                  <Miniatura pieza={p} className="w-[40px] h-[52px] rounded-[6px]" />
                  <span className={`text-[11px] px-[8px] py-[2px] rounded-full text-white ${color}`}>{etiqueta}</span>
                  <span className="text-[12px] opacity-60 shrink-0">{fechaLarga(p.fecha)}</span>
                  {!cliente && <span className="text-[12px] opacity-60 shrink-0">· {nombreCliente(p.customerId)}</span>}
                  <span className="text-[14px] font-[600] truncate text-start">{p.titulo}</span>
                </div>
                <div className="flex items-center gap-[8px]" onClick={alto}>
                  {p.estado === 'para-grabar' && <SubirVideoPieza pieza={p} onListo={() => mutate()} />}
                  <button className={`${boton} !text-red-400`} onClick={() => borrar(p)}>
                    Borrar
                  </button>
                </div>
              </div>
              {p.error && <span className="text-[12px] text-amber-500">{p.error}</span>}
              {abiertaEsta && <PiezaDetalle key={p.id} pieza={p} onCambio={() => mutate()} />}
            </div>
          );
        })
      )}

      {seleccionada && vista === 'tarjetas' && !soloGrabar && (
        <div className="fixed inset-0 z-[500] bg-black/60 flex items-start justify-center p-[12px] md:p-[32px] overflow-y-auto" onClick={() => setAbierta(null)}>
          <div className="w-full max-w-[1280px] rounded-[14px] bg-newBgColorInner border border-newTableBorder p-[18px] md:p-[24px] flex flex-col gap-[14px]" onClick={alto}>
            <div className="flex items-start justify-between gap-[10px]">
              <div className="flex flex-col min-w-0">
                <span className="text-[18px] font-[700]">{seleccionada.titulo}</span>
                <span className="text-[12px] opacity-60">
                  {fechaLarga(seleccionada.fecha)}
                  {nombreCliente(seleccionada.customerId) ? ` · ${nombreCliente(seleccionada.customerId)}` : ''} · {infoEstado(seleccionada)[0]}
                </span>
              </div>
              <div className="flex items-center gap-[8px] shrink-0">
                {seleccionada.estado === 'para-grabar' && <SubirVideoPieza pieza={seleccionada} onListo={() => mutate()} />}
                <button className={`${boton} !text-red-400`} onClick={() => setPorBorrar(seleccionada)}>
                  Borrar
                </button>
                <button className={boton} onClick={() => setAbierta(null)}>
                  Cerrar
                </button>
              </div>
            </div>
            {porBorrar?.id === seleccionada.id && (
              <div className="flex items-center gap-[10px] flex-wrap p-[12px] rounded-[10px] border border-red-400/60 bg-red-400/10">
                <span className="text-[14px]">¿Borrar "{seleccionada.titulo}" y sus borradores del calendario?</span>
                <button className={`${boton} !text-red-400`} onClick={() => borrarConfirmado(seleccionada)}>
                  Sí, borrar
                </button>
                <button className={boton} onClick={() => setPorBorrar(null)}>
                  Cancelar
                </button>
              </div>
            )}
            {seleccionada.error && <span className="text-[12px] text-amber-500">{seleccionada.error}</span>}
            <PiezaDetalle key={seleccionada.id} pieza={seleccionada} onCambio={() => mutate()} />
          </div>
        </div>
      )}
    </div>
  );
};
