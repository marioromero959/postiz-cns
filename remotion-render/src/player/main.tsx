/**
 * Reproductor del editor de video de Postiz (va en un iframe). Muestra la misma composición "Edicion"
 * que se usa para el render final, así la vista previa es idéntica al video que sale.
 * Se comunica con la página de Postiz por postMessage (mismo origen):
 *   entra:  { tipo: 'props', props } | { tipo: 'ir', frame } | { tipo: 'play' } | { tipo: 'pausa' } | { tipo: 'alternar' }
 *           { tipo: 'tramo', desde, hasta }  (reproduce ese tramo y frena)
 *   sale:   { tipo: 'listo' } | { tipo: 'frame', frame } | { tipo: 'estado', reproduciendo } | { tipo: 'subtitulo', i }
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Player, PlayerRef } from '@remotion/player';
import { Edicion, EdicionProps, duracionEdicion, limpiarEdicion } from '../templates/Edicion';
import { FPS } from '../templates/brand';

(window as any).CNS_RECURSOS = './static/';

const enviar = (mensaje: any) => window.parent?.postMessage({ cns: 'editor', ...mensaje }, window.location.origin);

const App: React.FC = () => {
  const [props, setProps] = useState<EdicionProps | null>(null);
  const ref = useRef<PlayerRef>(null);
  const frenarEn = useRef<number | null>(null);

  useEffect(() => {
    const recibir = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin || ev.data?.cns !== 'editor') return;
      const m = ev.data;
      const p = ref.current;
      if (m.tipo === 'props') setProps(limpiarEdicion(m.props));
      if (!p) return;
      if (m.tipo === 'ir') {
        frenarEn.current = null;
        p.seekTo(Math.max(0, Math.round(m.frame)));
      }
      if (m.tipo === 'play') p.play();
      if (m.tipo === 'pausa') p.pause();
      if (m.tipo === 'alternar') {
        frenarEn.current = null;
        p.toggle();
      }
      if (m.tipo === 'tramo') {
        p.seekTo(Math.max(0, Math.round(m.desde)));
        frenarEn.current = Math.round(m.hasta);
        p.play();
      }
    };
    window.addEventListener('message', recibir);
    enviar({ tipo: 'listo' });
    return () => window.removeEventListener('message', recibir);
  }, []);

  useEffect(() => {
    const p = ref.current;
    if (!p) return;
    const alFrame = (e: any) => {
      const f = e.detail.frame;
      if (frenarEn.current !== null && f >= frenarEn.current) {
        frenarEn.current = null;
        p.pause();
      }
      enviar({ tipo: 'frame', frame: f });
    };
    const alPlay = () => enviar({ tipo: 'estado', reproduciendo: true });
    const alPausa = () => enviar({ tipo: 'estado', reproduciendo: false });
    p.addEventListener('frameupdate', alFrame);
    p.addEventListener('seeked', alFrame);
    p.addEventListener('play', alPlay);
    p.addEventListener('pause', alPausa);
    p.addEventListener('ended', alPausa);
    return () => {
      p.removeEventListener('frameupdate', alFrame);
      p.removeEventListener('seeked', alFrame);
      p.removeEventListener('play', alPlay);
      p.removeEventListener('pause', alPausa);
      p.removeEventListener('ended', alPausa);
    };
  }, [props !== null]);

  const tocar = useCallback((i: number) => {
    ref.current?.pause();
    enviar({ tipo: 'subtitulo', i });
  }, []);

  const entrada = useMemo(() => (props ? { ...props, alTocarSubtitulo: tocar } : null), [props, tocar]);
  if (!entrada) return null;
  return (
    <Player
      ref={ref}
      component={Edicion}
      inputProps={entrada}
      durationInFrames={duracionEdicion(entrada)}
      fps={FPS}
      compositionWidth={1080}
      compositionHeight={1920}
      style={{ width: '100%', height: '100%' }}
      clickToPlay
      doubleClickToFullscreen={false}
      spaceKeyToPlayOrPause={false}
      acknowledgeRemotionLicense
    />
  );
};

createRoot(document.getElementById('raiz')!).render(<App />);
