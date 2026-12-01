import { createParamDecorator, ExecutionContext } from '@nestjs/common';

/** Nombre de la cookie con el cliente elegido al tocar el logo de CNS (la pone el frontend). */
export const COOKIE_CLIENTE = 'cns_cliente';

/** Cliente activo del panel (id de Customer) o null si se ven todos. */
export const clienteDe = (req: any): string | null => {
  const v = String(req?.cookies?.[COOKIE_CLIENTE] || '');
  return /^[0-9a-f-]{36}$/i.test(v) ? v : null;
};

/** @ClienteActivo(): cliente elegido en el logo de CNS; todo el panel se filtra con él. */
export const ClienteActivo = createParamDecorator((_d: unknown, ctx: ExecutionContext) =>
  clienteDe(ctx.switchToHttp().getRequest())
);
