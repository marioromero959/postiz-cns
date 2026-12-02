/**
 * Pixabay (imágenes y videos libres) para los videos de CNS.
 * Reglas de su API: clave por parámetro, 100 consultas por minuto, resultados en caché 24 h,
 * y nada de enlazar sus URLs de forma permanente: lo que se usa se descarga a nuestro almacenamiento.
 * Hay que mostrar de dónde vienen las imágenes y videos (la Biblioteca lo indica).
 */
export type PixabayTipo = 'imagen' | 'video';

export interface PixabayItem {
  id: number;
  tipo: PixabayTipo;
  tags: string;
  autor: string;
  pagina: string;
  /** Miniatura para mostrar los resultados. */
  preview: string;
  /** Archivo a descargar (imagen de hasta 1280 px, o video Full HD / HD). */
  url: string;
  ancho: number;
  alto: number;
  /** Segundos (solo videos). */
  duracion?: number;
}

const CACHE_MS = 24 * 60 * 60 * 1000;
const cache = new Map<string, { hasta: number; datos: PixabayItem[] }>();

export const pixabayActivo = () => !!process.env.PIXABAY_API_KEY;

/** Solo se importan archivos que de verdad son de Pixabay. */
export const esUrlPixabay = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'pixabay.com' || u.hostname.endsWith('.pixabay.com'));
  } catch {
    return false;
  }
};

export async function buscarPixabay(
  tipo: PixabayTipo,
  q: string,
  opciones: { orientacion?: 'vertical' | 'horizontal'; pagina?: number; cantidad?: number } = {}
): Promise<PixabayItem[]> {
  const key = process.env.PIXABAY_API_KEY;
  if (!key) throw new Error('Falta la clave de Pixabay (PIXABAY_API_KEY)');
  const cantidad = Math.max(3, Math.min(40, opciones.cantidad || 20));
  const params = new URLSearchParams({
    key,
    q: q.trim().slice(0, 100),
    lang: 'es',
    safesearch: 'true',
    per_page: String(cantidad),
    page: String(opciones.pagina || 1),
  });
  if (tipo === 'imagen') {
    params.set('image_type', 'photo');
    if (opciones.orientacion) params.set('orientation', opciones.orientacion);
  }
  const clave = `${tipo}|${params.toString().replace(/key=[^&]*&?/, '')}`;
  const guardado = cache.get(clave);
  if (guardado && guardado.hasta > Date.now()) return guardado.datos;

  const r = await fetch(`https://pixabay.com/api/${tipo === 'video' ? 'videos/' : ''}?${params}`, {
    signal: AbortSignal.timeout(15000),
  });
  if (r.status === 429) throw new Error('Pixabay: demasiadas búsquedas seguidas, esperá un minuto');
  if (!r.ok) throw new Error(`Pixabay ${r.status}`);
  const json: any = await r.json();
  const datos: PixabayItem[] = (json.hits || []).flatMap((h: any): PixabayItem[] => {
    if (tipo === 'imagen') {
      if (!h.largeImageURL) return [];
      return [
        {
          id: h.id,
          tipo,
          tags: h.tags,
          autor: h.user,
          pagina: h.pageURL,
          preview: h.webformatURL,
          url: h.largeImageURL,
          ancho: h.imageWidth || h.webformatWidth,
          alto: h.imageHeight || h.webformatHeight,
        },
      ];
    }
    // video: HD (1280x720, unos 5 MB); el Full HD pesa 4 veces más y el render tarda mucho más, y de fondo no se nota
    const v = h.videos?.small?.url ? h.videos.small : h.videos?.medium;
    if (!v?.url) return [];
    return [
      {
        id: h.id,
        tipo,
        tags: h.tags,
        autor: h.user,
        pagina: h.pageURL,
        preview: v.thumbnail || h.videos?.tiny?.thumbnail || '',
        url: v.url,
        ancho: v.width,
        alto: v.height,
        duracion: h.duration,
      },
    ];
  });
  cache.set(clave, { hasta: Date.now() + CACHE_MS, datos });
  if (cache.size > 300) cache.delete(cache.keys().next().value as string);
  return datos;
}
