'use client';

// CNS: sección Contenido. Por ahora: el cerebro (método + clientes). Después: planes, generación y "para grabar".
import { FC } from 'react';
import { CerebroComponent } from '@gitroom/frontend/components/contenido/cerebro.component';

export const ContenidoComponent: FC = () => {
  return (
    <div className="flex flex-col gap-[16px] p-[24px] flex-1 bg-newBgColorInner overflow-hidden">
      <div className="flex flex-col">
        <div className="text-[24px] font-[700]">Contenido</div>
        <div className="text-[13px] opacity-60">
          El cerebro con el que la IA arma planes y guiones: el método vale para todos; las fichas, para cada cliente.
        </div>
      </div>
      <CerebroComponent />
    </div>
  );
};
