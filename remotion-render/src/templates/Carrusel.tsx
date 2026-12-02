import React from 'react';
import { AbsoluteFill, CalculateMetadataFunction, Img } from 'remotion';
import { CUERPO, FPS, Fuentes, Marca, TITULO, colores, tamanoTitulo } from './brand';

/** Una página de un carrusel (imagen fija 1080×1350, formato 4:5 de Instagram). El servicio renderiza una por página. */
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
export const ALTO = 1350;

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
  const titulo = p.titulo || '';
  const tam = Math.min(tamanoTitulo(titulo, true) * (p.tipo === 'contenido' ? 0.62 : 0.8), 190);

  return (
    <AbsoluteFill style={{ background: color.fondo, fontFamily: CUERPO, color: color.texto }}>
      <Fuentes marca={p.marca} />
      {conFoto && (
        <AbsoluteFill>
          <Img src={p.foto!} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          <AbsoluteFill style={{ background: 'linear-gradient(to bottom, rgba(8,12,24,.55), rgba(8,12,24,.82))' }} />
        </AbsoluteFill>
      )}

      {/* franja de acento y encabezado */}
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 14, background: color.acento }} />
      <div
        style={{
          position: 'absolute',
          top: 70,
          left: 90,
          right: 90,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          fontWeight: 700,
          fontSize: 30,
          letterSpacing: 3,
        }}
      >
        <span style={{ color: color.acento }}>{nombre}</span>
        <span style={{ opacity: 0.7 }}>
          {p.n} / {p.total}
        </span>
      </div>

      {/* cuerpo */}
      <AbsoluteFill style={{ justifyContent: 'center', padding: '190px 90px 220px' }}>
        {p.tipo === 'contenido' && (
          <div style={{ fontFamily: TITULO, fontSize: 280, lineHeight: 0.8, color: color.acento, marginBottom: 20 }}>
            {String(p.n - 1).padStart(2, '0')}
          </div>
        )}
        <div style={{ fontFamily: TITULO, fontSize: tam, lineHeight: 0.96 }}>{p.tipo === 'cierre' ? p.cierre || titulo : titulo}</div>
        <div style={{ height: 14, width: 190, background: color.acento, borderRadius: 8, margin: '38px 0' }} />
        {p.tipo === 'contenido' && p.texto && (
          <div style={{ fontSize: 50, lineHeight: 1.35, fontWeight: 500, opacity: 0.92 }}>{p.texto}</div>
        )}
        {p.tipo === 'portada' && p.texto && (
          <div style={{ fontSize: 46, lineHeight: 1.35, fontWeight: 500, opacity: 0.9 }}>{p.texto}</div>
        )}
        {p.tipo === 'cierre' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 28, alignItems: 'flex-start' }}>
            {p.texto && <div style={{ fontSize: 46, lineHeight: 1.35, opacity: 0.9 }}>{p.texto}</div>}
            {p.web && (
              <div
                style={{
                  background: color.acento,
                  color: '#fff',
                  fontWeight: 800,
                  fontSize: 40,
                  padding: '18px 38px',
                  borderRadius: 100,
                }}
              >
                {p.web}
              </div>
            )}
            {p.marca?.logo && /^https?:\/\//.test(p.marca.logo) && (
              <div style={{ background: '#fff', borderRadius: 28, padding: 18, marginTop: 10, display: 'flex' }}>
                <Img src={p.marca.logo} style={{ height: 120, objectFit: 'contain' }} />
              </div>
            )}
          </div>
        )}
      </AbsoluteFill>

      {/* pie: puntos de avance y pista para deslizar */}
      <div
        style={{
          position: 'absolute',
          bottom: 80,
          left: 90,
          right: 90,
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
        {!ultima && <span style={{ fontWeight: 800, fontSize: 38, color: color.acento }}>Deslizá →</span>}
      </div>
    </AbsoluteFill>
  );
};
