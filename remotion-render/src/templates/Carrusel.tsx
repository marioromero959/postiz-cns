import React from 'react';
import { AbsoluteFill, CalculateMetadataFunction, Img } from 'remotion';
import { CUERPO, FPS, Fuentes, Marca, TITULO, colores, tamanoTitulo } from './brand';

/** Una página de un carrusel (imagen fija 1:1, 1080×1080). El servicio renderiza una por página. */
export type CarruselPaginaProps = {
  tipo: 'portada' | 'contenido' | 'cierre';
  n: number;
  total: number;
  titulo: string;
  texto?: string;
  cierre?: string;
  web?: string;
  acento?: string;
  tema?: string;
  marca?: Marca;
  /** Foto de fondo (https), opcional. */
  foto?: string;
};

export const ANCHO = 1080;
export const ALTO = 1080;

export const calcularCarrusel: CalculateMetadataFunction<CarruselPaginaProps> = () => ({
  durationInFrames: 1,
  fps: FPS,
  width: ANCHO,
  height: ALTO,
});

export const Carrusel: React.FC<CarruselPaginaProps> = (p) => {
  const conFoto = /^https?:\/\//.test(p.foto || '');
  // Con foto de fondo el texto va siempre en claro sobre una capa oscura
  const color = colores(
    conFoto ? 'oscuro' : p.tema,
    p.acento,
    conFoto && p.marca ? { ...p.marca, colorFondo: undefined, colorTexto: undefined } : p.marca,
  );
  const nombre = (p.marca?.nombre || 'Código Norte Soluciones').toUpperCase();
  const ultima = p.n >= p.total;
  const titulo = (p.tipo === 'cierre' ? p.cierre || p.titulo : p.titulo) || '';
  // formato cuadrado 1:1: se achica un poco el tamaño pensado para vertical
  const tam = Math.min(tamanoTitulo(titulo, true) * (p.tipo === 'contenido' ? 0.62 : 0.8), 150);
  const logo = p.marca?.logo && /^https?:\/\//.test(p.marca.logo) ? p.marca.logo : null;

  const barra = <div style={{ height: 14, width: 190, background: color.acento, borderRadius: 8, margin: '32px 0' }} />;

  return (
    <AbsoluteFill style={{ background: color.fondo, fontFamily: CUERPO, color: color.texto }}>
      <Fuentes marca={p.marca} />
      {conFoto && (
        <AbsoluteFill>
          <Img src={p.foto!} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          <AbsoluteFill style={{ background: 'linear-gradient(to right, rgba(8,12,24,.88), rgba(8,12,24,.55))' }} />
        </AbsoluteFill>
      )}

      {/* franja de acento y encabezado */}
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 12, background: color.acento }} />
      <div
        style={{
          position: 'absolute',
          top: 48,
          left: 80,
          right: 80,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontWeight: 700,
          fontSize: 26,
          letterSpacing: 3,
        }}
      >
        <span style={{ color: color.acento }}>{nombre}</span>
        <span style={{ opacity: 0.7 }}>
          {p.n} / {p.total}
        </span>
      </div>

      {/* cuerpo */}
      {p.tipo === 'contenido' ? (
        <AbsoluteFill style={{ flexDirection: 'column', justifyContent: 'center', padding: '130px 80px 140px', gap: 10 }}>
          <div style={{ fontFamily: TITULO, fontSize: 230, lineHeight: 0.85, color: color.acento, flex: 'none' }}>
            {String(p.n - 1).padStart(2, '0')}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0 }}>
            <div style={{ fontFamily: TITULO, fontSize: tam, lineHeight: 0.96 }}>{titulo}</div>
            {barra}
            {p.texto && <div style={{ fontSize: 42, lineHeight: 1.3, fontWeight: 500, opacity: 0.92, maxWidth: 920 }}>{p.texto}</div>}
          </div>
        </AbsoluteFill>
      ) : (
        <AbsoluteFill style={{ justifyContent: 'center', padding: '130px 80px 140px' }}>
          <div style={{ fontFamily: TITULO, fontSize: tam, lineHeight: 0.96, maxWidth: 920 }}>{titulo}</div>
          {barra}
          {p.tipo === 'portada' && p.texto && <div style={{ fontSize: 44, lineHeight: 1.3, fontWeight: 500, opacity: 0.9, maxWidth: 920 }}>{p.texto}</div>}
          {p.tipo === 'cierre' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 40 }}>
              {p.web && (
                <div style={{ background: color.acento, color: '#fff', fontWeight: 800, fontSize: 38, padding: '16px 38px', borderRadius: 100 }}>
                  {p.web}
                </div>
              )}
            </div>
          )}
        </AbsoluteFill>
      )}
      {p.tipo === 'cierre' && logo && (
        <div
          style={{
            position: 'absolute',
            right: 80,
            bottom: 130,
            background: '#fff',
            borderRadius: 32,
            padding: 20,
            display: 'flex',
          }}
        >
          <Img src={logo} style={{ height: 170, width: 170, objectFit: 'contain' }} />
        </div>
      )}

      {/* pie: puntos de avance y pista para deslizar */}
      <div
        style={{
          position: 'absolute',
          bottom: 50,
          left: 80,
          right: 80,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <div style={{ display: 'flex', gap: 12 }}>
          {Array.from({ length: p.total }, (_, i) => (
            <span
              key={i}
              style={{
                width: i === p.n - 1 ? 46 : 16,
                height: 16,
                borderRadius: 8,
                background: i === p.n - 1 ? color.acento : color.texto,
                opacity: i === p.n - 1 ? 1 : 0.28,
              }}
            />
          ))}
        </div>
        {!ultima && <span style={{ fontWeight: 800, fontSize: 32, color: color.acento }}>Deslizá →</span>}
      </div>
    </AbsoluteFill>
  );
};
