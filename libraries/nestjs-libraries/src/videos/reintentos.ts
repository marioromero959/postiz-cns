/**
 * CNS: consulta de estado tolerante a cortes. Si el VPS está cargado, una consulta puede fallar
 * ("fetch failed" o timeout) sin que el trabajo se haya caído: se reintenta hasta ~1 minuto seguido.
 */
export async function estadoTolerante<T = any>(pedir: () => Promise<Response>, fallos: { n: number }, maxFallos = 15): Promise<T | null> {
  try {
    const r = await pedir();
    if (r.status >= 500) throw new Error(`estado ${r.status}`);
    const j = await r.json();
    fallos.n = 0;
    return j as T;
  } catch (e) {
    fallos.n++;
    if (fallos.n >= maxFallos) throw e;
    return null;
  }
}

/** Reintenta un pedido que falló por red (no por un error de la herramienta). */
export async function conReintentos(pedir: () => Promise<Response>, veces = 3): Promise<Response> {
  let ultimo: unknown;
  for (let i = 0; i < veces; i++) {
    try {
      return await pedir();
    } catch (e) {
      ultimo = e;
      await new Promise((r) => setTimeout(r, 4000 * (i + 1)));
    }
  }
  throw ultimo;
}
