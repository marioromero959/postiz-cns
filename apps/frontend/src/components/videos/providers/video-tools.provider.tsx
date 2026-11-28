import { videoWrapper } from '@gitroom/frontend/components/videos/video.wrapper';
import { FC, useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { MultiMediaComponent } from '@gitroom/frontend/components/media/media.component';

// CNS: formularios de las herramientas del servicio video-tools (VideoCaptioner y AutoClip).
const claseCampo =
  'w-full bg-input border border-fifth rounded-[4px] text-inputText px-[12px] py-[8px] outline-none';

const esVideo = (path: string) => /\.(mp4|mov|webm|m4v)(\?|$)/i.test(path || '');

const IDIOMAS = [
  ['es', 'Español'],
  ['en', 'Inglés'],
  ['pt', 'Portugués'],
  ['auto', 'Detectar solo'],
];

/** Elegir un video de la biblioteca (o pegar un link de YouTube si se permite). */
const SelectorVideo: FC<{ permitirLink?: boolean }> = ({ permitirLink }) => {
  const { register, setValue, watch, formState } = useFormContext();
  register('video', { required: 'Elegí un video' });
  const video = watch('video');
  const [modo, setModo] = useState<'biblioteca' | 'link'>('biblioteca');
  const error = (formState?.errors as any)?.video?.message;

  return (
    <div className="flex flex-col gap-[6px]">
      <div className="text-[14px]">Video *</div>
      {permitirLink && (
        <div className="flex gap-[12px] text-[13px]">
          <label className="flex gap-[6px] items-center cursor-pointer">
            <input
              type="radio"
              checked={modo === 'biblioteca'}
              onChange={() => {
                setModo('biblioteca');
                setValue('video', '');
              }}
            />
            De la biblioteca
          </label>
          <label className="flex gap-[6px] items-center cursor-pointer">
            <input
              type="radio"
              checked={modo === 'link'}
              onChange={() => {
                setModo('link');
                setValue('video', '');
              }}
            />
            Link de YouTube
          </label>
        </div>
      )}
      {modo === 'link' ? (
        <input
          className={claseCampo}
          placeholder="https://www.youtube.com/watch?v=..."
          value={video || ''}
          onChange={(e) => setValue('video', e.target.value.trim(), { shouldValidate: true })}
        />
      ) : (
        <MultiMediaComponent
          allData={[]}
          dummy={true}
          text="Video"
          description="Video"
          name="video"
          label="Video"
          value={video ? [{ id: 'video', path: video }] : []}
          onChange={(val: any) => {
            const elegido = (val.target.value || []).filter((f: any) => esVideo(f.path)).pop();
            setValue('video', elegido?.path || '', { shouldValidate: true });
          }}
        />
      )}
      {error && <div className="text-red-400 text-[12px]">{error}</div>}
    </div>
  );
};

const SelectorIdioma: FC = () => {
  const { register } = useFormContext();
  return (
    <div className="flex flex-col gap-[6px]">
      <div className="text-[14px]">Idioma en el que se habla</div>
      <select className={claseCampo} {...register('idioma', { value: 'es' })}>
        {IDIOMAS.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
      </select>
    </div>
  );
};

const SubtitulosSettings: FC = () => {
  const { register } = useFormContext();
  return (
    <div className="flex flex-col gap-[14px] mt-[10px]">
      <SelectorVideo />
      <SelectorIdioma />
      <div className="flex flex-col gap-[6px]">
        <div className="text-[14px]">Traducir los subtítulos a</div>
        <select className={claseCampo} {...register('traducir_a', { value: '' })}>
          <option value="">No traducir</option>
          <option value="en">Inglés</option>
          <option value="pt">Portugués</option>
          <option value="es">Español</option>
        </select>
      </div>
      <div className="text-[12px] opacity-70">
        Transcribe el audio, corrige el texto con IA y quema los subtítulos en el video (blanco con
        borde). Un video de 1 minuto tarda 1 a 3 minutos. El resultado queda en tu biblioteca.
      </div>
    </div>
  );
};

const AutoClipSettings: FC = () => {
  const { register } = useFormContext();
  return (
    <div className="flex flex-col gap-[14px] mt-[10px]">
      <SelectorVideo permitirLink />
      <div className="flex gap-[12px]">
        <div className="flex flex-col gap-[6px] flex-1">
          <div className="text-[14px]">Para</div>
          <select className={claseCampo} {...register('plataforma', { value: 'youtube_shorts' })}>
            <option value="youtube_shorts">YouTube Shorts</option>
            <option value="tiktok">TikTok</option>
            <option value="instagram_reels">Instagram Reels</option>
          </select>
        </div>
        <div className="flex flex-col gap-[6px] w-[120px]">
          <div className="text-[14px]">Cantidad</div>
          <select className={claseCampo} {...register('maximo', { value: '3' })}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={String(n)}>
                {n}
              </option>
            ))}
          </select>
        </div>
      </div>
      <SelectorIdioma />
      <div className="flex flex-col gap-[6px]">
        <div className="text-[14px]">¿Qué momentos buscar? (opcional)</div>
        <textarea
          className={claseCampo}
          rows={2}
          placeholder="Ej: los consejos prácticos, las frases más fuertes"
          {...register('instruccion')}
        />
      </div>
      <div className="text-[12px] opacity-70">
        Busca los mejores momentos y arma clips verticales con subtítulos. Un video de 10 minutos
        puede tardar 10 a 20 minutos. Todos los clips quedan en tu biblioteca; a la publicación se
        adjunta el primero.
      </div>
    </div>
  );
};

const SubtitulosComponent = () => <SubtitulosSettings />;
const AutoClipComponent = () => <AutoClipSettings />;

videoWrapper('subtitulos', SubtitulosComponent);
videoWrapper('autoclip', AutoClipComponent);
