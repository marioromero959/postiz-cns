'use client';

import { FC, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useToaster } from '@gitroom/react/toaster/toaster';

/** CNS: buscar imágenes y videos libres de Pixabay y traerlos a la Biblioteca. */

interface Item {
  id: number;
  tipo: 'imagen' | 'video';
  tags: string;
  autor: string;
  pagina: string;
  preview: string;
  url: string;
  ancho: number;
  alto: number;
  duracion?: number;
}

const campo =
  'h-[38px] px-[12px] rounded-[8px] text-[14px] bg-newBgColorInner border border-newTableBorder outline-none focus:border-[#0E82EC]';

export const PixabayBuscador: FC<{ onImportado: () => void; onCerrar: () => void }> = ({ onImportado, onCerrar }) => {
  const fetch = useFetch();
  const toaster = useToaster();
  const [tipo, setTipo] = useState<'imagen' | 'video'>('imagen');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Item[] | null>(null);
  const [cargando, setCargando] = useState(false);
  const [importando, setImportando] = useState<number | null>(null);
  const [hechos, setHechos] = useState<number[]>([]);

  const buscar = async (nuevoTipo = tipo) => {
    if (!q.trim()) return;
    setCargando(true);
    try {
      const r = await fetch(`/cns/pixabay/buscar?tipo=${nuevoTipo}&q=${encodeURIComponent(q.trim())}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.message || 'No se pudo buscar');
      setItems(j.resultados || []);
    } catch (e: any) {
      toaster.show(String(e?.message || e), 'warning');
    } finally {
      setCargando(false);
    }
  };

  const importar = async (it: Item) => {
    setImportando(it.id);
    try {
      const r = await fetch('/cns/pixabay/importar', {
        method: 'POST',
        body: JSON.stringify({ tipo: it.tipo, url: it.url, id: it.id, tags: it.tags, autor: it.autor }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.message || 'No se pudo importar');
      setHechos((h) => [...h, it.id]);
      toaster.show('Agregado a la biblioteca', 'success');
      onImportado();
    } catch (e: any) {
      toaster.show(String(e?.message || e), 'warning');
    } finally {
      setImportando(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[500] bg-black/60 flex items-center justify-center p-[16px]" onClick={onCerrar}>
      <div
        className="bg-newBgColorInner border border-newTableBorder rounded-[14px] w-full max-w-[980px] max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-[12px] px-[18px] py-[14px] border-b border-newTableBorder">
          <div>
            <div className="text-[17px] font-semibold">Pixabay</div>
            <div className="text-[12px] opacity-60">Imágenes y videos libres de derechos, de pixabay.com</div>
          </div>
          <button className="text-[22px] leading-none opacity-70 hover:opacity-100" onClick={onCerrar} aria-label="Cerrar">
            ×
          </button>
        </div>
        <form
          className="flex flex-wrap items-center gap-[8px] px-[18px] py-[12px]"
          onSubmit={(e) => {
            e.preventDefault();
            buscar();
          }}
        >
          <div className="flex rounded-full border border-newTableBorder overflow-hidden">
            {(['imagen', 'video'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setTipo(t);
                  setItems(null);
                  if (q.trim()) buscar(t);
                }}
                className={`h-[34px] px-[16px] text-[13px] ${tipo === t ? 'bg-[#0E82EC] text-white' : ''}`}
              >
                {t === 'imagen' ? 'Imágenes' : 'Videos'}
              </button>
            ))}
          </div>
          <input
            className={`${campo} flex-1 min-w-[200px]`}
            placeholder="Ej: café, tiramisú, oficina, ciudad de noche"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoFocus
          />
          <button
            type="submit"
            disabled={cargando || !q.trim()}
            className="h-[38px] px-[18px] rounded-[8px] text-[14px] font-[600] text-white bg-[#0E82EC] hover:bg-[#0A67BD] disabled:opacity-60"
          >
            {cargando ? 'Buscando...' : 'Buscar'}
          </button>
        </form>
        <div className="overflow-y-auto px-[18px] pb-[16px]">
          {items && !items.length && <div className="py-[40px] text-center text-[14px] opacity-60">Sin resultados, probá con otra palabra.</div>}
          {!items && !cargando && <div className="py-[40px] text-center text-[14px] opacity-60">Buscá en español y elegí lo que quieras sumar a la biblioteca.</div>}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-[12px]">
            {(items || []).map((it) => (
              <div key={`${it.tipo}-${it.id}`} className="rounded-[10px] overflow-hidden border border-newTableBorder bg-newTableHeader flex flex-col">
                <div className="relative aspect-[4/3] bg-black/20">
                  {it.preview && <img src={it.preview} alt={it.tags} loading="lazy" className="w-full h-full object-cover" />}
                  {it.tipo === 'video' && (
                    <span className="absolute bottom-[6px] right-[6px] text-[11px] px-[6px] py-[2px] rounded bg-black/70 text-white">
                      ▶ {it.duracion ? `${it.duracion} s` : 'video'}
                    </span>
                  )}
                </div>
                <div className="p-[8px] flex flex-col gap-[6px]">
                  <div className="text-[11px] opacity-60 truncate" title={it.tags}>
                    {it.tags}
                  </div>
                  <a href={it.pagina} target="_blank" rel="noreferrer" className="text-[11px] opacity-60 underline truncate">
                    {it.autor} en Pixabay
                  </a>
                  <button
                    disabled={importando === it.id || hechos.includes(it.id)}
                    onClick={() => importar(it)}
                    className="h-[30px] rounded-[8px] text-[13px] font-[600] text-white bg-[#0E82EC] hover:bg-[#0A67BD] disabled:opacity-60"
                  >
                    {hechos.includes(it.id) ? 'Agregado ✓' : importando === it.id ? 'Importando...' : 'Usar'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
