import { COOKIE_CLIENTE } from '@gitroom/backend/api/routes/cns.cliente.activo';

/**
 * CNS: usuarios que solo ven a UN cliente (por ejemplo, la persona de un local que revisa sus publicaciones).
 * Se configuran con la variable CNS_ACCESO_CLIENTE, un JSON {"mail@dominio.com": "<id del cliente (Customer)>"}.
 * Para ellos el cliente elegido NO sale de la cookie (que se puede cambiar): el servidor lo fija siempre,
 * y se cierran las rutas de administración (equipo, facturación, webhooks, otros clientes, etc.).
 */
const mapa = (): Record<string, string[]> => {
  try {
    const j = JSON.parse(process.env.CNS_ACCESO_CLIENTE || '{}');
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(j)) {
      // un id o una lista de ids
      const ids = (Array.isArray(v) ? v : [v])
        .filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x))
        .map((x) => x.toLowerCase());
      if (ids.length) out[k.trim().toLowerCase()] = ids;
    }
    return out;
  } catch {
    return {};
  }
};

export const clientesPermitidos = (email?: string | null): string[] | null =>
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
export const permitida = (path: string, method: string, ids: string[]): boolean => {
  const p = path.replace(/^\/api(?=\/)/, '').replace(/\/+$/, '') || '/';
  if (CERRADAS.some((r) => r.test(p))) return false;
  // Clientes: no se crean otros y solo se toca el propio
  if (/^\/cns\/clientes$/.test(p) && method.toUpperCase() !== 'GET') return false;
  const m = p.match(/^\/cns\/clientes\/([^/]+)/);
  if (m && !ids.includes(m[1].toLowerCase())) return false;
  return true;
};

/**
 * Los filtros por cliente también llegan en la URL o en el cuerpo: se pisan con el del usuario.
 * En Express 5 req.query se vuelve a leer en cada acceso, así que hay que reemplazar la propiedad.
 */
const forzarParametros = (req: any, url: string, ids: string[], elegido: string) => {
  const query: any = { ...(req.query || {}) };
  // el selector del logo pide ?todos=1: solo sirve para listar SUS clientes
  if (!/\/cns\/clientes\/?$/.test(url)) delete query.todos;
  for (const k of ['cliente', 'customer', 'customerId']) {
    if (k in query && !ids.includes(String(query[k]))) query[k] = elegido;
    if (req.body && typeof req.body === 'object' && k in req.body && !ids.includes(String(req.body[k]))) req.body[k] = elegido;
  }
  // el cerebro sin filtro mostraría también las notas generales de la agencia
  if (/\/cns\/cerebro\/?$/.test(url) && !ids.includes(String(query.cliente))) query.cliente = elegido;
  Object.defineProperty(req, 'query', { value: query, writable: true, configurable: true, enumerable: true });
};

export const aplicarAcceso = (req: any): boolean => {
  const ids = clientesPermitidos(req.user?.email);
  if (!ids) return true;
  const url = String(req.originalUrl || req.url || '').split('?')[0];
  if (!permitida(url, req.method, ids)) return false;
  // el elegido en el logo vale solo si es uno de los suyos
  const pedido = String(req.cookies?.[COOKIE_CLIENTE] || '').toLowerCase();
  const elegido = ids.includes(pedido) ? pedido : ids[0];
  req.cookies = { ...(req.cookies || {}), [COOKIE_CLIENTE]: elegido };
  req.clientesPermitidos = ids;
  forzarParametros(req, url, ids, elegido);
  return true;
};
