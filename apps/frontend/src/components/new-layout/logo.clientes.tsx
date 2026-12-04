'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { clienteActivo, elegirClienteActivo } from '@gitroom/frontend/components/new-layout/cliente.activo';

interface ClienteLogo {
  id: string;
  nombre: string;
  marca?: { logoPath?: string | null; colorFondo?: string; colorTexto?: string } | null;
}

const iniciales = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

const Imagen = ({ c }: { c?: ClienteLogo | null }) =>
  !c ? (
    <img src="/cns-logo.png" alt="CNS" className="w-[44px] h-auto object-contain" />
  ) : c.marca?.logoPath ? (
    <img src={c.marca.logoPath} alt={c.nombre} className="w-[44px] h-[44px] object-contain" />
  ) : (
    <span
      className="w-[44px] h-[44px] rounded-[10px] flex items-center justify-center text-[16px] font-[800]"
      style={{ background: c.marca?.colorFondo || '#0f172a', color: c.marca?.colorTexto || '#ffffff' }}
    >
      {iniciales(c.nombre)}
    </span>
  );

/**
 * CNS: logo del menú. Al tocarlo se elige un cliente y todo el panel
 * (redes, calendario, biblioteca, contenido, cerebro) muestra solo lo de ese cliente.
 */
export const LogoClientes = ({ compacto = false }: { compacto?: boolean }) => {
  const fetch = useFetch();
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState<string | null>(null);
  const caja = useRef<HTMLDivElement>(null);
  const lista = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const [nuevo, setNuevo] = useState(false); // mostrando el campo para crear un cliente
  const [nombreNuevo, setNombreNuevo] = useState('');
  const [creando, setCreando] = useState(false);
  const [errorNuevo, setErrorNuevo] = useState('');
  const { data, mutate } = useSWR<ClienteLogo[]>('cns-clientes-logo', async () => (await fetch('/cns/clientes?todos=1')).json());
  const clientes = Array.isArray(data) ? data : [];
  const actual = activo ? clientes.find((c) => c.id === activo) : null;

  useEffect(() => setActivo(clienteActivo()), []);
  // si el cliente elegido ya no existe, se vuelve a ver todo
  useEffect(() => {
    if (activo && Array.isArray(data) && !data.some((c) => c.id === activo)) {
      elegirClienteActivo(null);
      window.location.reload();
    }
  }, [activo, data]);
  useEffect(() => {
    if (!abierto) {
      setNuevo(false);
      setNombreNuevo('');
      setErrorNuevo('');
      return;
    }
    const cerrar = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!caja.current?.contains(t) && !lista.current?.contains(t)) setAbierto(false);
    };
    document.addEventListener('mousedown', cerrar);
    document.addEventListener('touchstart', cerrar as any);
    return () => {
      document.removeEventListener('mousedown', cerrar);
      document.removeEventListener('touchstart', cerrar as any);
    };
  }, [abierto]);

  const elegir = (id: string | null) => {
    setAbierto(false);
    if (id === activo) return;
    elegirClienteActivo(id);
    // se recarga para que todas las pantallas pidan de nuevo sus datos con el cliente elegido
    window.location.reload();
  };

  const crear = async () => {
    const nombre = nombreNuevo.trim();
    if (!nombre || creando) return;
    setCreando(true);
    setErrorNuevo('');
    try {
      const r = await fetch('/cns/clientes', { method: 'POST', body: JSON.stringify({ nombre }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j?.id) {
        setErrorNuevo('No se pudo crear el cliente');
        return;
      }
      await mutate();
      // el cliente nuevo queda elegido para conectarle redes y cargarle contenido
      elegir(j.id);
    } catch {
      setErrorNuevo('No se pudo crear el cliente');
    } finally {
      setCreando(false);
    }
  };

  const opcion = (c: ClienteLogo | null) => {
    const elegido = (c?.id || null) === activo;
    return (
      <button
        key={c?.id || 'todos'}
        type="button"
        onClick={() => elegir(c?.id || null)}
        className={`flex items-center gap-[10px] w-full text-start px-[10px] py-[8px] rounded-[8px] hover:bg-newBgColor ${
          elegido ? 'bg-newBgColor ring-1 ring-[#0E82EC]' : ''
        }`}
      >
        <span className="w-[44px] h-[44px] min-w-[44px] rounded-[10px] bg-white flex items-center justify-center overflow-hidden border border-newTableBorder">
          <Imagen c={c} />
        </span>
        <span className="flex flex-col min-w-0">
          <span className="text-[14px] font-[600] truncate">{c ? c.nombre : 'Todos los clientes'}</span>
          <span className="text-[12px] opacity-60">{c ? 'Ver solo este cliente' : 'Código Norte Soluciones'}</span>
        </span>
      </button>
    );
  };

  return (
    <div className={compacto ? 'relative flex items-center' : 'relative mx-auto mt-[8px] flex flex-col items-center gap-[4px]'} ref={caja}>
      <button
        type="button"
        onClick={() => {
          const r = caja.current?.getBoundingClientRect();
          if (r) {
            // en el celular la lista se abre debajo del botón y siempre queda dentro de la pantalla
            const ancho = Math.min(290, window.innerWidth - 16);
            const left = compacto ? r.left : r.right + 10;
            setPos({ top: compacto ? r.bottom + 8 : r.top, left: Math.max(8, Math.min(left, window.innerWidth - ancho - 8)) });
          }
          setAbierto(!abierto);
        }}
        className={`flex items-center justify-center rounded-[14px] bg-white shadow-[0_2px_10px_rgba(14,130,236,0.25)] overflow-hidden ${
          compacto
            ? 'h-[40px] w-[40px] min-h-[40px] min-w-[40px] [&_img]:max-h-[30px] [&_img]:max-w-[30px] [&>span]:!h-[30px] [&>span]:!w-[30px] [&>span]:!text-[12px]'
            : 'h-[56px] w-[56px] min-h-[56px] min-w-[56px]'
        } ${
          activo ? 'border-2 border-[#0E82EC]' : 'border border-[#0E82EC]/20'
        }`}
        title={actual ? `Viendo solo: ${actual.nombre} (tocá para cambiar)` : 'Código Norte Soluciones · elegir cliente'}
        aria-label="Elegir cliente"
      >
        <Imagen c={actual} />
      </button>
      {actual && !compacto && (
        <span
          className="text-[10px] leading-[12px] font-[600] text-[#0E82EC] max-w-[72px] truncate text-center"
          title={actual.nombre}
        >
          {actual.nombre}
        </span>
      )}
      {abierto &&
        createPortal(
        <div ref={lista} style={{ top: pos.top, left: pos.left }} className="fixed z-[10000] text-newTextColor w-[290px] max-w-[calc(100vw-16px)] max-h-[70vh] overflow-auto bg-newBgColorInner menu-shadow rounded-[12px] p-[8px] flex flex-col gap-[2px] border border-newTableBorder">
          <div className="text-[13px] font-[600] px-[10px] py-[6px] opacity-70">Ver el panel de</div>
          {opcion(null)}
          {clientes.map((c) => opcion(c))}
          {!clientes.length && <div className="text-[13px] px-[10px] py-[8px] opacity-60">Todavía no hay clientes.</div>}
          <div className="border-t border-newTableBorder mt-[6px] pt-[6px]">
            {!nuevo ? (
              <button
                type="button"
                onClick={() => setNuevo(true)}
                className="flex items-center gap-[10px] w-full text-start px-[10px] py-[8px] rounded-[8px] hover:bg-newBgColor text-[14px] font-[600] text-[#0E82EC]"
              >
                <span className="w-[44px] h-[44px] min-w-[44px] rounded-[10px] border border-dashed border-[#0E82EC] flex items-center justify-center text-[22px] leading-none">+</span>
                Agregar cliente
              </button>
            ) : (
              <form
                className="flex flex-col gap-[8px] px-[10px] py-[6px]"
                onSubmit={(e) => {
                  e.preventDefault();
                  crear();
                }}
              >
                <input
                  autoFocus
                  value={nombreNuevo}
                  onChange={(e) => setNombreNuevo(e.target.value)}
                  maxLength={80}
                  placeholder="Nombre del cliente"
                  className="h-[36px] rounded-[8px] border border-newTableBorder bg-newBgColor px-[10px] text-[14px] outline-none"
                />
                {errorNuevo && <div className="text-[12px] text-red-500">{errorNuevo}</div>}
                <div className="flex justify-end gap-[8px]">
                  <button type="button" onClick={() => setNuevo(false)} className="h-[32px] px-[12px] rounded-[8px] text-[13px] hover:bg-newBgColor">
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={!nombreNuevo.trim() || creando}
                    className="h-[32px] px-[14px] rounded-[8px] text-[13px] font-[600] bg-[#0E82EC] text-white disabled:opacity-50"
                  >
                    {creando ? 'Creando…' : 'Crear'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>,
          document.body
        )}
    </div>
  );
};
