import React from 'react';
import { AbsoluteFill, CalculateMetadataFunction, Img } from 'remotion';
import { CUERPO, FPS, Fuentes, Marca, TITULO, colores, tamanoTitulo } from './brand';

/** Una página de un carrusel (imagen fija 1:1, 1080×1080). El servicio renderiza una por página. */
export type CarruselPaginaProps = {
  tipo: 'portada' | 'contenido' | 'cierre' | 'historia';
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
  /** Solo historias: estilo (clasica, centrada, tarjeta, banda, minimal, cartel), tipografía (marca, bebas, manrope) y escala del texto */
  estilo?: string;
  familia?: string;
  escala?: number;
};

export const ANCHO = 1080;
export const ALTO = 1080;

export const calcularCarrusel: CalculateMetadataFunction<CarruselPaginaProps> = ({ props }) => ({
  durationInFrames: 1,
  fps: FPS,
  width: ANCHO,
  // una historia es una imagen vertical 9:16 (1080×1920); las páginas del carrusel son 1:1
  height: props.tipo === 'historia' ? 1920 : ALTO,
});

/** Historia de una sola imagen (9:16): 6 estilos, con tipografía y tamaño a elección. El texto queda lejos de lo que tapa la app. */
const Historia: React.FC<CarruselPaginaProps> = (p) => {
  const color = colores('oscuro', p.acento, p.marca ? { ...p.marca, colorFondo: undefined, colorTexto: undefined } : p.marca);
  const estilo = ['clasica', 'centrada', 'tarjeta', 'banda', 'minimal', 'cartel'].includes(p.estilo || '') ? (p.estilo as string) : 'clasica';
  const esc = Math.min(1.4, Math.max(0.7, Number(p.escala) || 1));
  const manrope = p.familia === 'manrope';
  const fam = p.familia === 'bebas' ? "'Bebas Neue', sans-serif" : manrope ? "'Manrope', sans-serif" : null;
  const FT = fam || TITULO;
  const FC = fam || CUERPO;
  const nombre = (p.marca?.nombre || 'Código Norte Soluciones').toUpperCase();
  const titulo = p.titulo || '';
  const lineas = (p.texto || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 3);
  const cierre = p.cierre || p.web || '';
  const foto = /^https?:\/\//.test(p.foto || '') ? p.foto! : '';
  const acento = color.acento;
  // tamaño del título: se ajusta al largo del texto, con tope por estilo; Manrope es más ancha que Bebas
  const tamTitulo = (tope: number) => Math.round(Math.min(tamanoTitulo(titulo, true) * 0.95, tope) * (manrope ? 0.62 : 1) * esc);
  const tamTexto = (base: number) => Math.round(base * (manrope ? 0.92 : 1) * esc);
  const pesoTitulo = manrope ? 800 : 400;

  const fotoCapa = (top = 0, alto = 1920, brillo = 1) =>
    foto ? (
      <>
        <Img src={foto} style={{ position: 'absolute', width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(40px) brightness(.55)', transform: 'scale(1.2)' }} />
        <Img src={foto} style={{ position: 'absolute', top, left: 0, width: 1080, height: alto, objectFit: 'contain', filter: brillo < 1 ? `brightness(${brillo})` : undefined }} />
      </>
    ) : null;
  const marcaTxt = (top: number, centrado = false, col = acento) => (
    <div style={{ position: 'absolute', top, left: 80, right: 80, fontFamily: FC, fontWeight: 800, fontSize: 32, letterSpacing: 4, color: col, textAlign: centrado ? 'center' : 'left' }}>{nombre}</div>
  );
  const barra = <div style={{ height: 14, width: 190, background: acento, borderRadius: 8, margin: '30px 0' }} />;
  const lineasTxt = (tam: number, col = '#fff', centrado = false, sombra = false) =>
    lineas.map((l, i) => (
      <div key={i} style={{ fontFamily: FC, fontSize: tamTexto(tam), lineHeight: 1.3, fontWeight: 600, marginBottom: 14, color: col, textAlign: centrado ? 'center' : 'left', textShadow: sombra ? '0 3px 14px rgba(0,0,0,.55)' : undefined }}>{l}</div>
    ));
  const boton = (fondo = acento, col = '#fff', centrado = false) =>
    cierre ? (
      <div style={{ alignSelf: centrado ? 'center' : 'flex-start', marginTop: 24, background: fondo, color: col, fontFamily: FC, fontWeight: 800, fontSize: tamTexto(42), padding: '16px 40px', borderRadius: 100 }}>{cierre}</div>
    ) : null;
  const tituloEl = (tope: number, col = '#fff', extra: React.CSSProperties = {}) => (
    <div style={{ fontFamily: FT, fontWeight: pesoTitulo, fontSize: tamTitulo(tope), lineHeight: 0.98, color: col, ...extra }}>{titulo}</div>
  );
  const sombraTxt = '0 4px 18px rgba(0,0,0,.55)';

  let capas: React.ReactNode;
  if (estilo === 'centrada') {
    capas = (
      <>
        {fotoCapa()}
        <AbsoluteFill style={{ background: 'rgba(8,12,24,.55)' }} />
        {marcaTxt(160, true)}
        <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', padding: '0 80px 260px', textAlign: 'center' }}>
          {tituloEl(160, '#fff', { textAlign: 'center', textShadow: sombraTxt })}
          <div style={{ height: 36 }} />
          {lineasTxt(54, '#fff', true, true)}
          {boton(acento, '#fff', true)}
        </AbsoluteFill>
      </>
    );
  } else if (estilo === 'tarjeta') {
    capas = (
      <>
        {fotoCapa(0, 1400)}
        <div style={{ position: 'absolute', left: 60, top: 1050, width: 960, height: 700, background: '#fff', borderRadius: 48, padding: '0 50px', display: 'flex', flexDirection: 'column', justifyContent: 'center', boxSizing: 'border-box' }}>
          {tituloEl(110, '#111827')}
          <div style={{ height: 26 }} />
          {lineasTxt(46, '#374151')}
          {boton()}
        </div>
        {marcaTxt(140)}
      </>
    );
  } else if (estilo === 'banda') {
    capas = (
      <>
        {fotoCapa(0, 1100)}
        <div style={{ position: 'absolute', left: 0, top: 1020, width: 1080, height: 900, background: acento }} />
        <div style={{ position: 'absolute', left: 80, right: 80, top: 1020, height: 900, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', paddingBottom: 130 }}>
          {tituloEl(130, '#fff')}
          <div style={{ height: 26 }} />
          {lineasTxt(48)}
          {boton('#fff', acento)}
        </div>
        {marcaTxt(130, false, '#fff')}
      </>
    );
  } else if (estilo === 'minimal') {
    capas = (
      <>
        {marcaTxt(160)}
        <AbsoluteFill style={{ justifyContent: 'flex-end', padding: '0 80px 420px' }}>
          <div style={{ height: 14, width: 190, background: acento, borderRadius: 8, marginBottom: 50 }} />
          {tituloEl(170, '#fff')}
          <div style={{ height: 40 }} />
          {lineasTxt(54, '#9ca3af')}
          {boton()}
        </AbsoluteFill>
      </>
    );
  } else if (estilo === 'cartel') {
    capas = (
      <>
        {fotoCapa(0, 1920, 0.85)}
        <AbsoluteFill style={{ background: 'linear-gradient(to bottom, rgba(8,12,24,.8), rgba(8,12,24,.6))' }} />
        {marcaTxt(120)}
        <div style={{ position: 'absolute', top: 220, left: 80, right: 80 }}>
          {tituloEl(200, '#fff', { textTransform: 'uppercase', lineHeight: 0.92, textShadow: sombraTxt })}
        </div>
        <AbsoluteFill style={{ justifyContent: 'flex-end', padding: '0 80px 220px' }}>
          {lineasTxt(52, '#fff', false, true)}
          {boton()}
        </AbsoluteFill>
      </>
    );
  } else {
    capas = (
      <>
        {fotoCapa()}
        <AbsoluteFill style={{ background: 'linear-gradient(to bottom, rgba(8,12,24,.45) 0%, rgba(8,12,24,0) 28%, rgba(8,12,24,.2) 50%, rgba(8,12,24,.92) 100%)' }} />
        {marcaTxt(210)}
        <AbsoluteFill style={{ justifyContent: 'flex-end', padding: '0 80px 330px' }}>
          {tituloEl(170, '#fff', { textShadow: sombraTxt })}
          {barra}
          {lineasTxt(54, '#fff', false, true)}
          {boton()}
        </AbsoluteFill>
      </>
    );
  }
  return (
    <AbsoluteFill style={{ background: '#0b1020', fontFamily: FC, color: '#fff' }}>
      <Fuentes marca={p.marca} />
      {capas}
    </AbsoluteFill>
  );
};

export const Carrusel: React.FC<CarruselPaginaProps> = (p) => {
  if (p.tipo === 'historia') return <Historia {...p} />;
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
