'use client';

// CNS: editor del cerebro de contenido (método general + ficha y material de cada cliente).
import { FC, useEffect, useMemo, useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';

interface NotaResumen {
  id: string;
  titulo: string;
  tipo: string;
  usarEnIa: boolean;
  orden: number;
  customerId: string | null;
  largo: number;
}
interface Cliente {
  id: string;
  nombre: string;
}

const campo =
  'w-full bg-newBgColorInner border border-newTableBorder rounded-[8px] text-newTextColor px-[12px] py-[9px] outline-none focus:border-[#0E82EC]';
const boton =
  'h-[34px] px-[12px] rounded-[8px] text-[13px] flex items-center justify-center gap-[6px] border border-newTableBorder hover:border-[#0E82EC] hover:text-[#0E82EC] transition-colors disabled:opacity-50';
const botonPrincipal =
  'h-[36px] px-[16px] rounded-[8px] text-[14px] font-[600] text-white bg-[#0E82EC] hover:bg-[#0A67BD] flex items-center justify-center gap-[8px] transition-colors disabled:opacity-60';
const TIPOS: Record<string, string> = { metodo: 'Método', ficha: 'Ficha del cliente', ejemplo: 'Ejemplo / material' };

export const CerebroComponent: FC = () => {
  const fetch = useFetch();
  const toaster = useToaster();
  const { data: notas, mutate } = useSWR<NotaResumen[]>('cns-cerebro', async () => (await fetch('/cns/cerebro')).json());
  const { data: clientes } = useSWR<Cliente[]>('cns-clientes', async () => (await fetch('/cns/clientes')).json());
  const [elegida, setElegida] = useState<string | null>(null);
  const [nota, setNota] = useState<any>(null);
  const [guardando, setGuardando] = useState(false);

  const grupos = useMemo(() => {
    const lista = Array.isArray(notas) ? notas : [];
    const cl = Array.isArray(clientes) ? clientes : [];
    return [
      { id: null as string | null, nombre: 'Método (para todos los clientes)', notas: lista.filter((n) => !n.customerId) },
      ...cl.map((c) => ({ id: c.id as string | null, nombre: c.nombre, notas: lista.filter((n) => n.customerId === c.id) })),
    ];
  }, [notas, clientes]);

  useEffect(() => {
    if (!elegida) {
      setNota(null);
      return;
    }
    (async () => setNota(await (await fetch(`/cns/cerebro/${elegida}`)).json()))();
  }, [elegida]);

  const crear = async (customerId: string | null) => {
    const r = await fetch('/cns/cerebro', {
      method: 'POST',
      body: JSON.stringify({ titulo: 'Nota nueva', tipo: customerId ? 'ficha' : 'metodo', contenido: '', customerId }),
    });
    const n = await r.json();
    await mutate();
    setElegida(n.id);
  };

  const guardar = async () => {
    setGuardando(true);
    const r = await fetch(`/cns/cerebro/${nota.id}`, {
      method: 'PUT',
      body: JSON.stringify({ titulo: nota.titulo, tipo: nota.tipo, contenido: nota.contenido, usarEnIa: nota.usarEnIa }),
    });
    setGuardando(false);
    toaster.show(r.ok ? 'Guardado' : 'No se pudo guardar', r.ok ? 'success' : 'warning');
    mutate();
  };

  const borrar = async () => {
    if (!(await deleteDialog(`¿Borrar "${nota.titulo}"?`, 'Sí, borrar', 'Borrar nota', 'Cancelar'))) return;
    await fetch(`/cns/cerebro/${nota.id}`, { method: 'DELETE' });
    setElegida(null);
    mutate();
  };

  return (
    <div className="flex flex-col md:flex-row gap-[16px] flex-1 min-h-0">
      <div className="w-full md:w-[300px] md:shrink-0 flex flex-col gap-[14px] md:overflow-y-auto pe-[4px]">
        {grupos.map((g) => (
          <div key={g.id || 'general'} className="flex flex-col gap-[4px]">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-[700] uppercase tracking-wide opacity-80">{g.nombre}</span>
              <button className="text-[12px] text-[#0E82EC] hover:underline" onClick={() => crear(g.id)}>
                + nota
              </button>
            </div>
            {!g.notas.length && <span className="text-[12px] opacity-50">Sin notas todavía</span>}
            {g.notas.map((n) => (
              <button
                key={n.id}
                onClick={() => setElegida(n.id)}
                className={`text-start text-[13px] px-[10px] py-[6px] rounded-[8px] border flex items-center justify-between gap-[6px] ${
                  elegida === n.id ? 'border-[#0E82EC] bg-[#0E82EC]/10' : 'border-transparent hover:bg-newBgColorInner'
                }`}
              >
                <span className={`truncate ${n.usarEnIa ? '' : 'opacity-50 line-through'}`}>{n.titulo}</span>
                <span className="text-[10px] opacity-50 shrink-0">{TIPOS[n.tipo]?.split(' ')[0]}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="flex-1 flex flex-col gap-[10px] min-w-0">
        {!nota ? (
          <div className="opacity-60 text-[14px] p-[20px]">
            Elegí una nota para leerla o editarla. Las notas con <b>usar en la IA</b> son las que la IA tiene en cuenta al
            generar planes y guiones: el método vale para todos los clientes; las fichas y ejemplos, solo para su cliente.
          </div>
        ) : (
          <>
            <div className="flex gap-[10px] flex-wrap items-center">
              <input
                className={`${campo} flex-1 min-w-[200px] !text-[16px] font-[600]`}
                value={nota.titulo}
                onChange={(e) => setNota({ ...nota, titulo: e.target.value })}
              />
              <select className={`${campo} !w-auto`} value={nota.tipo} onChange={(e) => setNota({ ...nota, tipo: e.target.value })}>
                {Object.entries(TIPOS).map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-[6px] text-[13px] cursor-pointer">
                <input type="checkbox" checked={nota.usarEnIa} onChange={(e) => setNota({ ...nota, usarEnIa: e.target.checked })} />
                Usar en la IA
              </label>
            </div>
            <textarea
              className={`${campo} flex-1 min-h-[50vh] font-mono !text-[13px] leading-relaxed`}
              value={nota.contenido}
              onChange={(e) => setNota({ ...nota, contenido: e.target.value })}
            />
            <div className="flex justify-between">
              <button className={`${boton} !text-red-400`} onClick={borrar}>
                Borrar nota
              </button>
              <button className={botonPrincipal} disabled={guardando} onClick={guardar}>
                {guardando ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
