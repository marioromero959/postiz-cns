'use client';

// CNS: sección Contenido: generar planes, ver piezas, lo que hay que grabar y el cerebro.
import { FC, useState } from 'react';
import { CerebroComponent } from '@gitroom/frontend/components/contenido/cerebro.component';
import { GenerarPlan, ListaPiezas } from '@gitroom/frontend/components/contenido/planes.component';

const PESTANAS = [
  ['generar', 'Generar plan'],
  ['piezas', 'Piezas'],
  ['grabar', 'Para grabar'],
  ['cerebro', 'Cerebro'],
] as const;

export const ContenidoComponent: FC = () => {
  const [pestana, setPestana] = useState<(typeof PESTANAS)[number][0]>('generar');
  const [version, setVersion] = useState(0);
  return (
    <div className="flex flex-col gap-[16px] p-[12px] md:p-[24px] flex-1 min-w-0 bg-newBgColorInner overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-[12px]">
        <div className="flex flex-col">
          <div className="text-[24px] font-[700]">Contenido</div>
          <div className="text-[13px] opacity-60">Planes, guiones y videos por cliente, con tu método.</div>
        </div>
        <div className="flex gap-[6px] p-[4px] rounded-[10px] bg-newBgColor border border-newTableBorder max-w-full overflow-x-auto">
          {PESTANAS.map(([id, nombre]) => (
            <button
              key={id}
              onClick={() => setPestana(id)}
              className={`h-[32px] px-[14px] shrink-0 whitespace-nowrap rounded-[8px] text-[13px] font-[600] transition-colors ${
                pestana === id ? 'bg-[#0E82EC] text-white' : 'hover:text-[#0E82EC]'
              }`}
            >
              {nombre}
            </button>
          ))}
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
        {pestana === 'generar' && <GenerarPlan onListo={() => setVersion((v) => v + 1)} />}
        {pestana === 'piezas' && <ListaPiezas version={version} />}
        {pestana === 'grabar' && <ListaPiezas soloGrabar version={version} />}
        {pestana === 'cerebro' && <CerebroComponent />}
      </div>
    </div>
  );
};
