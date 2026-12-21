import { COOKIE_CLIENTE } from '@gitroom/backend/api/routes/cns.cliente.activo';

/**
 * CNS: usuarios que solo ven a UN cliente (por ejemplo, la persona de un local que revisa sus publicaciones).
 * Se configuran con la variable CNS_ACCESO_CLIENTE, un JSON {"mail@dominio.com": "<id del cliente (Customer)>"}.
 * Para ellos el cliente elegido NO sale de la cookie (que se puede cambiar): el servidor lo fija siempre,
 * y se cierran las rutas de administración (equipo, facturación, webhooks, otros clientes, etc.).
 */
const mapa = (): Record<string, string> => {
  try {
    const j = JSON.parse(process.env.CNS_ACCESO_CLIENTE || '{}');
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(j)) {
      if (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)) out[k.trim().toLowerCase()] = v.toLowerCase();
    }
    return out;
  } catch {
    return {};
  }
};

export const clienteForzado = (email?: string | null): string | null =>
  (email && mapa()[String(email).trim().toLowerCase()]) || null;

/** Rutas que un usuario de un solo cliente nunca puede usar. */
const CERRADAS = [
  /^\/admin(\/|$)/,
  /^\/billing(\/|$)/,
  /^\/settings\/team(\/|$)/,
  /^\/webhooks(\/|$)/,
  /^\/third-party(\/|$)/,
  /^\/autopost(\/|$)/,
  /^\/enterprise(\/|$)/,
  /^\/payment(\/|$)/,
  /^\/stripe(\/|$)/,
  /^\/oauth(\/|$)/,
  /^\/ads-settings(\/|$)/,
  /^\/user\/(oauth-app|approved-apps|impersonate|api-key|delete-account|switch|change-org|join-org)(\/|$)/,
];

/** Devuelve true si la petición se puede atender; si no, el middleware responde 403. */
export const permitida = (path: string, method: string, forzado: string): boolean => {
  const p = path.replace(/^\/api(?=\/)/, '').replace(/\/+$/, '') || '/';
  if (CERRADAS.some((r) => r.test(p))) return false;
  // Clientes: no se crean otros y solo se toca el propio
  if (/^\/cns\/clientes$/.test(p) && method.toUpperCase() !== 'GET') return false;
  const m = p.match(/^\/cns\/clientes\/([^/]+)/);
  if (m && m[1].toLowerCase() !== forzado) return false;
  return true;
};

/**
 * Los filtros por cliente también llegan en la URL o en el cuerpo: se pisan con el del usuario.
 * En Express 5 req.query se vuelve a leer en cada acceso, así que hay que reemplazar la propiedad.
 */
const forzarParametros = (req: any, url: string, forzado: string) => {
  const query: any = { ...(req.query || {}) };
  delete query.todos; // el selector del logo pide ?todos=1
  for (const k of ['cliente', 'customer', 'customerId']) {
    if (k in query) query[k] = forzado;
    if (req.body && typeof req.body === 'object' && k in req.body) req.body[k] = forzado;
  }
  // el cerebro sin filtro mostraría también las notas generales de la agencia
  if (/\/cns\/cerebro\/?$/.test(url)) query.cliente = forzado;
  Object.defineProperty(req, 'query', { value: query, writable: true, configurable: true, enumerable: true });
};

export const aplicarAcceso = (req: any): boolean => {
  const forzado = clienteForzado(req.user?.email);
  if (!forzado) return true;
  const url = String(req.originalUrl || req.url || '').split('?')[0];
  if (!permitida(url, req.method, forzado)) return false;
  req.cookies = { ...(req.cookies || {}), [COOKIE_CLIENTE]: forzado };
  req.clienteForzado = forzado;
  forzarParametros(req, url, forzado);
  return true;
};
