'use client';

import { FC } from 'react';
import clsx from 'clsx';
import { useShallow } from 'zustand/react/shallow';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';

export type TipoPub = '' | 'post' | 'carousel' | 'reel' | 'story';

const REDES_IG = ['instagram', 'instagram-standalone'];
const REDES_FB = ['facebook'];

const OPCIONES: { id: TipoPub; titulo: string; ayuda: string }[] = [
  { id: '', titulo: 'Según cada red', ayuda: 'Usa lo que tenga cada canal en sus ajustes.' },
  { id: 'post', titulo: 'Publicación', ayuda: 'Una foto o un video en el feed.' },
  { id: 'carousel', titulo: 'Carrusel', ayuda: 'De 2 a 10 fotos o videos que se deslizan.' },
  { id: 'reel', titulo: 'Reel', ayuda: 'Un solo video vertical (Instagram). En Facebook sale como publicación con video.' },
  { id: 'story', titulo: 'Historia', ayuda: 'Una foto o video vertical que dura 24 horas.' },
];

// Aplica el tipo elegido a los ajustes de Instagram y Facebook.
export const ajustarTipo = (
  settings: any,
  identifier: string | undefined,
  tipo: TipoPub
) => {
  if (!tipo || !identifier) return settings;
  if (REDES_IG.includes(identifier)) {
    return { ...settings, post_type: tipo };
  }
  if (REDES_FB.includes(identifier)) {
    return { ...settings, post_type: tipo === 'story' ? 'story' : 'post' };
  }
  return settings;
};

export const TipoPublicacion: FC = () => {
  const { tipo, setTipo, hay } = useLaunchStore(
    useShallow((state) => ({
      tipo: state.tipoPublicacion,
      setTipo: state.setTipoPublicacion,
      hay: state.selectedIntegrations.some((s) =>
        [...REDES_IG, ...REDES_FB].includes(s.integration.identifier)
      ),
    }))
  );
  if (!hay) return null;
  const actual = OPCIONES.find((o) => o.id === tipo)!;
  return (
    <div className="flex flex-col gap-[8px]">
      <div className="text-[14px] font-[600]">Qué vas a subir</div>
      <div className="flex gap-[6px] flex-wrap">
        {OPCIONES.map((o) => (
          <button
            key={o.id || 'auto'}
            type="button"
            onClick={() => setTipo(o.id)}
            className={clsx(
              'h-[34px] px-[14px] rounded-[8px] text-[13px] font-[600] border transition-colors',
              tipo === o.id
                ? 'bg-btnPrimary text-white border-btnPrimary'
                : 'bg-newBgColorInner text-textColor border-newTableBorder hover:border-btnPrimary'
            )}
          >
            {o.titulo}
          </button>
        ))}
      </div>
      <div className="text-[12px] opacity-70">{actual.ayuda}</div>
    </div>
  );
};
