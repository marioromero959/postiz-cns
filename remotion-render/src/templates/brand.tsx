import React from 'react';
import {
  AbsoluteFill,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';

export const FPS = 30;
export const TITULO = "'Bebas Neue', sans-serif";
export const CUERPO = "'Manrope', sans-serif";

export type Formato = 'vertical' | 'horizontal';

export const TAMANOS: Record<Formato, { width: number; height: number }> = {
  vertical: { width: 1080, height: 1920 },
  horizontal: { width: 1920, height: 1080 },
};

export const fuentesCss = `
@font-face{font-family:'Bebas Neue';src:url(${staticFile('bebas.woff2')}) format('woff2');}
@font-face{font-family:'Manrope';src:url(${staticFile('manrope.woff2')}) format('woff2');font-weight:200 800;}
`;

export const colores = (tema: string | undefined, acento: string | undefined) => {
  const oscuro = tema === 'oscuro';
  return {
    fondo: oscuro ? '#0f172a' : '#f7f9fc',
    texto: oscuro ? '#f7f9fc' : '#0f172a',
    suave: oscuro ? '#94a3b8' : '#64748b',
    acento: /^#[0-9a-fA-F]{6}$/.test(acento || '') ? (acento as string) : '#0e82ec',
  };
};

export const useVertical = () => {
  const { width, height } = useVideoConfig();
  return height > width;
};

export const useEntrada = (delay = 0, damping = 200) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - delay, fps, config: { damping } });
};

/** Escena con fade de entrada y salida. Deja libre la franja de abajo, que en Reels/TikTok tapa la interfaz. */
export const Escena: React.FC<{ children: React.ReactNode; dur: number; ultima?: boolean }> = ({
  children,
  dur,
  ultima,
}) => {
  const frame = useCurrentFrame();
  const vertical = useVertical();
  const opacity = interpolate(
    frame,
    ultima ? [0, 8] : [0, 8, dur - 8, dur],
    ultima ? [0, 1] : [0, 1, 1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );
  return (
    <AbsoluteFill
      style={{
        opacity,
        justifyContent: 'center',
        padding: vertical ? '180px 80px 360px' : '90px 160px',
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

/** Tamaño de letra según el largo del texto, para que las frases largas no se corten. */
export const tamanoTitulo = (texto: string, vertical: boolean) => {
  const base = vertical ? 150 : 140;
  const largo = texto.length;
  if (largo <= 20) return base;
  if (largo <= 40) return base * 0.78;
  if (largo <= 70) return base * 0.6;
  return base * 0.48;
};

/** Duración de una frase: más larga, más tiempo en pantalla (entre 2 y 4 segundos). */
export const durFrase = (texto: string) => Math.round(Math.min(120, Math.max(60, 45 + texto.length * 1.6)));

export const lineas = (valor: unknown, maximo: number): string[] => {
  const lista = Array.isArray(valor) ? valor.map(String) : String(valor ?? '').split('\n');
  return lista.map((l) => l.trim()).filter(Boolean).slice(0, maximo);
};

export const Cierre: React.FC<{ cierre: string; web: string; color: ReturnType<typeof colores> }> = ({
  cierre,
  web,
  color,
}) => {
  const vertical = useVertical();
  const a = useEntrada(0, 14);
  const b = useEntrada(12);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 50 }}>
      <img
        src={staticFile('cnslogo.png')}
        style={{ width: vertical ? 300 : 240, transform: `scale(${a}) rotate(${(1 - a) * -90}deg)` }}
      />
      {cierre && (
        <div
          style={{
            fontFamily: TITULO,
            fontSize: tamanoTitulo(cierre, vertical) * 0.85,
            color: color.texto,
            lineHeight: 0.95,
            opacity: b,
            transform: `translateY(${(1 - b) * 40}px)`,
          }}
        >
          {cierre}
        </div>
      )}
      {web && (
        <div
          style={{
            fontFamily: CUERPO,
            fontWeight: 700,
            fontSize: vertical ? 46 : 40,
            color: '#fff',
            background: color.acento,
            padding: '16px 36px',
            borderRadius: 999,
            opacity: b,
          }}
        >
          {web}
        </div>
      )}
    </div>
  );
};
