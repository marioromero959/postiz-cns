/** CNS: cliente elegido al tocar el logo. Va en una cookie para que el backend filtre todo el panel con él. */
const COOKIE = 'cns_cliente';

export const clienteActivo = (): string | null => {
  if (typeof document === 'undefined') return null;
  const m = document.cookie.match(/(?:^|;\s*)cns_cliente=([0-9a-f-]{36})/i);
  return m ? m[1] : null;
};

export const elegirClienteActivo = (id: string | null) => {
  document.cookie = id
    ? `${COOKIE}=${id}; path=/; max-age=31536000; SameSite=Lax`
    : `${COOKIE}=; path=/; max-age=0; SameSite=Lax`;
};
