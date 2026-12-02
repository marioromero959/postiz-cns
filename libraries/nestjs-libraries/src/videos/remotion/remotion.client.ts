import { timer } from '@gitroom/helpers/utils/timer';
import { conReintentos, estadoTolerante } from '@gitroom/nestjs-libraries/videos/reintentos';

// CNS: cliente del servicio interno remotion-render (para generar videos desde los planes de contenido).
const BASE = () => (process.env.REMOTION_RENDER_URL || '').replace(/\/$/, '');
const HEADERS = () => ({
  'Content-Type': 'application/json',
  'x-render-token': process.env.REMOTION_RENDER_TOKEN || '',
});

export const remotionDisponible = () => !!process.env.REMOTION_RENDER_URL && !!process.env.REMOTION_RENDER_TOKEN;

/** Las URLs públicas de la biblioteca se piden por la red interna de Docker. */
export const urlInternaMedio = (url?: string | null) => {
  if (!url) return url || undefined;
  const publico = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
  const interno = (process.env.REMOTION_MEDIA_BASE || 'http://postiz:5000').replace(/\/$/, '');
  return publico && url.startsWith(publico + '/uploads/') ? interno + url.slice(publico.length) : url;
};

/** Renderiza un carrusel y devuelve una imagen (data URL) por página. */
export async function renderCarrusel(props: Record<string, any>, maxMinutos = 6): Promise<string[]> {
  const inicio = await conReintentos(() =>
    fetch(`${BASE()}/render`, {
      method: 'POST',
      headers: HEADERS(),
      body: JSON.stringify({ template: 'carrusel', formato: 'horizontal', props }),
      signal: AbortSignal.timeout(30000),
    })
  );
  const { id, error } = await inicio.json().catch(() => ({} as any));
  if (!inicio.ok || !id) throw new Error(error || `remotion-render ${inicio.status}`);
  const fallos = { n: 0 };
  for (let intento = 0; intento < maxMinutos * 15; intento++) {
    await timer(4000);
    const estado = await estadoTolerante(
      () => fetch(`${BASE()}/render/${id}`, { headers: HEADERS(), signal: AbortSignal.timeout(15000) }),
      fallos
    );
    if (!estado) continue;
    if (estado?.estado === 'error') throw new Error(`El render falló: ${estado.error || 'sin detalle'}`);
    if (estado?.estado === 'listo') {
      const paginas: string[] = [];
      for (const nombre of (estado.archivos || []) as string[]) {
        const img = await conReintentos(() => fetch(`${BASE()}/files/${nombre}`, { signal: AbortSignal.timeout(60000) }));
        if (!img.ok) throw new Error(`No se pudo descargar la página (${img.status})`);
        paginas.push(`data:image/png;base64,${Buffer.from(await img.arrayBuffer()).toString('base64')}`);
      }
      if (!paginas.length) throw new Error('El carrusel salió vacío');
      return paginas;
    }
  }
  throw new Error('El render del carrusel tardó demasiado');
}

/** Renderiza una plantilla y devuelve el video como data URL (el servicio no es público). */
export async function renderRemotion(
  template: string,
  formato: 'vertical' | 'horizontal',
  props: Record<string, any>,
  onProgreso?: (progreso: number) => void,
  maxMinutos = 16
): Promise<string> {
  const inicio = await conReintentos(() =>
    fetch(`${BASE()}/render`, {
      method: 'POST',
      headers: HEADERS(),
      body: JSON.stringify({ template, formato, props }),
      signal: AbortSignal.timeout(30000),
    })
  );
  const { id, error } = await inicio.json().catch(() => ({} as any));
  if (!inicio.ok || !id) {
    throw new Error(error || `remotion-render ${inicio.status}`);
  }
  const fallos = { n: 0 };
  for (let intento = 0; intento < maxMinutos * 15; intento++) {
    await timer(4000);
    const estado = await estadoTolerante(
      () => fetch(`${BASE()}/render/${id}`, { headers: HEADERS(), signal: AbortSignal.timeout(15000) }),
      fallos
    );
    if (!estado) continue;
    if (onProgreso && typeof estado?.progreso === 'number') onProgreso(estado.progreso);
    if (estado?.estado === 'listo') {
      const video = await conReintentos(() => fetch(`${BASE()}/files/${id}.mp4`, { signal: AbortSignal.timeout(600000) }));
      if (!video.ok) throw new Error(`No se pudo descargar el video (${video.status})`);
      return `data:video/mp4;base64,${Buffer.from(await video.arrayBuffer()).toString('base64')}`;
    }
    if (estado?.estado === 'error') {
      throw new Error(`El render falló: ${estado.error || 'sin detalle'}`);
    }
  }
  throw new Error('El render tardó demasiado');
}
