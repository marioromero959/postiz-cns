import React from 'react';
import { Audio, interpolate, useVideoConfig } from 'remotion';
import { recurso } from './brand';

/**
 * Música de fondo libre de derechos (Pixabay Content License: uso comercial sin atribución).
 * Los .mp3 NO van al repo (es público y la licencia no permite redistribuirlos sueltos):
 * se copian a mano al VPS en remotion-render/public/musica/ antes de construir la imagen.
 */
export const PISTAS: { nombre: string; archivo: string; auto?: boolean }[] = [
  { nombre: 'Lounge nu jazz', archivo: 'lounge-nu-jazz.mp3', auto: true },
  { nombre: 'Chill house (Aurec)', archivo: 'chill-house-aurec.mp3', auto: true },
  { nombre: 'Chill house (Kulakovka)', archivo: 'chill-house-kulakovka.mp3', auto: true },
  { nombre: 'Deep chill lounge', archivo: 'deep-chill-lounge.mp3', auto: true },
  { nombre: 'Lamp light', archivo: 'lamp-light.mp3', auto: true },
  { nombre: 'Chillhop', archivo: 'chillhop-small-window.mp3', auto: true },
  { nombre: 'Chill R&B (con voz)', archivo: 'chill-rnb.mp3' },
  { nombre: 'Chill R&B instrumental', archivo: 'chill-rnb-instrumental.mp3', auto: true },
  { nombre: 'Lounge chill', archivo: 'lounge-chill.mp3', auto: true },
  { nombre: 'Lofi chill', archivo: 'lofi-chill.mp3', auto: true },
  { nombre: 'Chill hop positivo', archivo: 'chill-hop-positivo.mp3', auto: true },
];

export const SIN_MUSICA = 'Sin música';
export const AUTOMATICA = 'Automática';

/** Elige la pista: la pedida por nombre, ninguna, o una fija según el texto (el mismo video siempre suena igual). */
export const pistaElegida = (eleccion: string | undefined, semilla: string) => {
  const e = (eleccion || AUTOMATICA).trim();
  if (e === SIN_MUSICA) return null;
  const pedida = PISTAS.find((p) => p.nombre === e);
  if (pedida) return pedida;
  const candidatas = PISTAS.filter((p) => p.auto);
  let h = 0;
  for (const c of semilla || '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return candidatas[h % candidatas.length];
};

const VOLUMEN: Record<string, number> = { Bajo: 0.18, Medio: 0.32, Alto: 0.5 };

/** Tramos (en frames) en los que habla la locución: la música baja sola en ellos y vuelve a subir en las pausas. */
export type TramoVoz = { desde: number; dur: number };

const BAJA_CON_VOZ = 0.22; // la música queda al 22% mientras se habla
const RAMPA = 9;

/** Pista de fondo en loop, con entrada y salida suaves. Con `voces` baja el volumen mientras alguien habla (ducking). */
export const MusicaDeFondo: React.FC<{ eleccion?: string; volumen?: string; semilla: string; voces?: TramoVoz[] }> = ({
  eleccion,
  volumen,
  semilla,
  voces,
}) => {
  const { durationInFrames, fps } = useVideoConfig();
  const pista = pistaElegida(eleccion, semilla);
  if (!pista) return null;
  const max = VOLUMEN[volumen || 'Medio'] ?? VOLUMEN.Medio;
  const entrada = Math.min(fps, durationInFrames / 4);
  const salida = Math.min(fps * 1.5, durationInFrames / 4);
  return (
    <Audio
      src={recurso(`musica/${pista.archivo}`)}
      loop
      volume={(f) => {
        const general = interpolate(f, [0, entrada, durationInFrames - salida, durationInFrames], [0, max, max, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        });
        let factor = 1;
        for (const v of voces || []) {
          const fin = v.desde + v.dur;
          const t = interpolate(f, [v.desde - RAMPA, v.desde, fin, fin + RAMPA * 2], [1, BAJA_CON_VOZ, BAJA_CON_VOZ, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          });
          factor = Math.min(factor, t);
        }
        return general * factor;
      }}
    />
  );
};
