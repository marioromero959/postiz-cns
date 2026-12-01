import { timer } from '@gitroom/helpers/utils/timer';
import { conReintentos, estadoTolerante } from '@gitroom/nestjs-libraries/videos/reintentos';

// CNS: cliente del servicio interno video-tools (VideoCaptioner + AutoClip), en la red de Docker de Postiz.
const BASE = () => (process.env.VIDEO_TOOLS_URL || '').replace(/\/$/, '');
const HEADERS = () => ({
  'Content-Type': 'application/json',
  'x-tools-token': process.env.VIDEO_TOOLS_TOKEN || '',
});

export const videoToolsDisponible = () =>
  !!process.env.VIDEO_TOOLS_URL && !!process.env.VIDEO_TOOLS_TOKEN;

/** Los videos de la biblioteca de Postiz se piden por la red interna (más rápido y sin salir a internet). */
export const urlInterna = (url: string) => {
  const publico = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
  const interno = (process.env.REMOTION_MEDIA_BASE || 'http://postiz:5000').replace(/\/$/, '');
  return publico && url.startsWith(publico + '/uploads/')
    ? interno + url.slice(publico.length)
    : url;
};

export type HerramientaVideo = 'subtitulos' | 'clips' | 'limpio' | 'transcribir' | 'quemar';

export interface Subtitulo {
  inicio: number;
  fin: number;
  texto: string;
}

export interface ResultadoTrabajo {
  videos: string[];
  texto: string;
  detalle?: any;
  cues?: Subtitulo[];
  jobId: string;
}

/** Estilos de subtítulos que ofrece el servicio. */
export async function estilosDisponibles() {
  const r = await fetch(`${BASE()}/estilos`, { headers: HEADERS(), signal: AbortSignal.timeout(15000) });
  return r.json();
}

/** Como correrHerramienta, pero también devuelve lo que se dice en el video (transcripción). */
export async function correrTrabajo(
  tool: HerramientaVideo,
  source: string,
  options: Record<string, any>,
  onEtapa?: (etapa: string, progreso: number) => void
): Promise<ResultadoTrabajo> {
  return ejecutar(tool, source, options, onEtapa);
}

/** Manda el trabajo, espera hasta 3 horas y devuelve los videos como data URL (el servicio no es público). */
export async function correrHerramienta(
  tool: HerramientaVideo,
  source: string,
  options: Record<string, any>
): Promise<string[]> {
  return (await ejecutar(tool, source, options)).videos;
}

async function ejecutar(
  tool: HerramientaVideo,
  source: string,
  options: Record<string, any>,
  onEtapa?: (etapa: string, progreso: number) => void
): Promise<ResultadoTrabajo> {
  const inicio = await conReintentos(() =>
    fetch(`${BASE()}/jobs`, {
      method: 'POST',
      headers: HEADERS(),
      body: JSON.stringify({ tool, source: source ? urlInterna(source) : '', options }),
      signal: AbortSignal.timeout(30000),
    })
  );
  const { id, error } = await inicio.json().catch(() => ({} as any));
  if (!inicio.ok || !id) {
    throw new Error(error || `video-tools ${inicio.status}`);
  }

  const fallos = { n: 0 };
  for (let intento = 0; intento < 2160; intento++) {
    await timer(3000);
    const estado = await estadoTolerante(
      () => fetch(`${BASE()}/jobs/${id}`, { headers: HEADERS(), signal: AbortSignal.timeout(15000) }),
      fallos,
      20
    );
    if (!estado) continue;
    if (onEtapa && estado?.etapa) {
      onEtapa(estado.etapa, estado.progreso || 0);
    }
    if (estado?.estado === 'listo') {
      const videos: string[] = [];
      for (const nombre of estado.archivos || []) {
        const r = await conReintentos(() =>
          fetch(`${BASE()}/files/${id}/${nombre}`, {
            signal: AbortSignal.timeout(300000),
          })
        );
        if (!r.ok) {
          throw new Error(`No se pudo descargar ${nombre} (${r.status})`);
        }
        videos.push(
          `data:video/mp4;base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`
        );
      }
      if (!videos.length && tool !== 'transcribir') {
        throw new Error('La herramienta no devolvió ningún video');
      }
      return { videos, texto: estado.texto || '', detalle: estado.detalle, cues: estado.cues, jobId: id };
    }
    if (estado?.estado === 'error') {
      throw new Error(estado.error || 'La herramienta falló');
    }
  }
  throw new Error('El proceso tardó demasiado');
}
