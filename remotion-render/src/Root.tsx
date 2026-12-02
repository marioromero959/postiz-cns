import React from 'react';
import { Composition } from 'remotion';
import { ReelTexto, ReelTextoProps, calcularReelTexto } from './templates/ReelTexto';
import { FotosConTexto, FotosConTextoProps, calcularFotosConTexto } from './templates/FotosConTexto';
import { TAMANOS } from './templates/brand';
import { Carrusel, CarruselPaginaProps, ALTO, ANCHO, calcularCarrusel } from './templates/Carrusel';
import { Edicion, EdicionProps, calcularEdicion } from './templates/Edicion';

// Ejemplos para ver las plantillas en Remotion Studio (npm run studio). Postiz manda sus propios datos.
const reelEjemplo: ReelTextoProps = {
  formato: 'vertical',
  gancho: '¿Seguís anotando los turnos en papel?',
  frases: 'Se te pisan los horarios\nNadie avisa cuando cancela\nNo sabés cuánto facturaste',
  cierre: 'Escribinos y lo armamos',
  web: 'codigonortesoluciones.com',
  tema: 'claro',
  acento: '#0e82ec',
};

const edicionEjemplo: EdicionProps = {
  video: '',
  duracionBase: 5,
  cortes: [],
  cues: [{ inicio: 0.2, fin: 2.5, texto: 'Así se ven los subtítulos' }],
  subtitulos: true,
  estilo: { texto: '#ffffff', borde: '#000000', caja: null, negrita: true },
  posicion: 'abajo',
  karaoke: true,
  gancho: 'Mirá esto',
  cierre: { activo: true, texto: 'Escribinos', web: 'codigonortesoluciones.com' },
};

const fotosEjemplo: FotosConTextoProps = {
  formato: 'vertical',
  titulo: 'Así quedó el nuevo local',
  fotos: [],
  textos: '',
  cierre: 'Escribinos',
  web: 'codigonortesoluciones.com',
  acento: '#0e82ec',
};

const carruselEjemplo: CarruselPaginaProps = {
  tipo: 'contenido',
  n: 2,
  total: 5,
  titulo: 'Anotás los turnos en papel',
  texto: 'Se pisan los horarios y nadie avisa cuando cancela',
  acento: '#0e82ec',
};

export const RemotionRoot: React.FC = () => (
  <>
    <Composition
      id="carrusel"
      component={Carrusel}
      defaultProps={carruselEjemplo}
      calculateMetadata={calcularCarrusel}
      durationInFrames={1}
      fps={30}
      width={ANCHO}
      height={ALTO}
    />
    <Composition
      id="reel-texto"
      component={ReelTexto}
      defaultProps={reelEjemplo}
      calculateMetadata={calcularReelTexto}
      durationInFrames={300}
      fps={30}
      {...TAMANOS.vertical}
    />
    <Composition
      id="fotos-con-texto"
      component={FotosConTexto}
      defaultProps={fotosEjemplo}
      calculateMetadata={calcularFotosConTexto}
      durationInFrames={300}
      fps={30}
      {...TAMANOS.vertical}
    />
    <Composition
      id="edicion"
      component={Edicion}
      defaultProps={edicionEjemplo}
      calculateMetadata={calcularEdicion}
      durationInFrames={150}
      fps={30}
      {...TAMANOS.vertical}
    />
  </>
);
