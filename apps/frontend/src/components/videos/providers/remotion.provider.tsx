import { videoWrapper } from '@gitroom/frontend/components/videos/video.wrapper';
import { FC, useCallback, useEffect, useMemo } from 'react';
import { useFormContext } from 'react-hook-form';
import useSWR from 'swr';
import { useVideoFunction } from '@gitroom/frontend/components/videos/video.render.component';
import { MultiMediaComponent } from '@gitroom/frontend/components/media/media.component';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';

// CNS: formulario de las plantillas de Remotion. Los campos salen del servicio remotion-render.
interface Campo {
  nombre: string;
  etiqueta: string;
  tipo: 'texto' | 'lineas' | 'color' | 'opcion' | 'imagenes';
  requerido?: boolean;
  defecto?: string;
  ejemplo?: string;
  opciones?: string[];
  maximo?: number;
}

interface Plantilla {
  id: string;
  titulo: string;
  descripcion: string;
  campos: Campo[];
}

const claseCampo =
  'w-full bg-input border border-fifth rounded-[4px] text-inputText px-[12px] py-[8px] outline-none';

const RemotionSettings: FC = () => {
  const { register, watch, setValue, formState } = useFormContext();
  const videoFunction = useVideoFunction();

  const cargar = useCallback(() => videoFunction('loadTemplates', {}), []);
  const { data, isLoading } = useSWR<{ templates: Plantilla[] }>(
    'remotion-templates',
    cargar,
    { revalidateOnFocus: false }
  );

  register('template', { required: true });
  const elegida = watch('template');
  const plantilla = useMemo(
    () => data?.templates?.find((t) => t.id === elegida),
    [data, elegida]
  );

  // Al cambiar de plantilla, cargar los valores por defecto de sus campos
  useEffect(() => {
    if (!data?.templates?.length) return;
    if (!elegida) {
      setValue('template', data.templates[0].id);
      return;
    }
    plantilla?.campos.forEach((c) => {
      if (c.tipo === 'imagenes') {
        setValue(`fields.${c.nombre}`, []);
      } else {
        setValue(`fields.${c.nombre}`, c.defecto || '');
      }
    });
  }, [data, elegida, plantilla]);

  if (isLoading) {
    return <div className="py-[20px]">Cargando plantillas...</div>;
  }
  if (!data?.templates?.length) {
    return (
      <div className="py-[20px]">
        No se pudo conectar con el servicio de plantillas.
      </div>
    );
  }

  const errores: any = (formState?.errors as any)?.fields || {};
  const tieneLineas = plantilla?.campos.some((c) => c.tipo === 'lineas');

  return (
    <div className="flex flex-col gap-[14px] mt-[10px]">
      <div className="flex flex-col gap-[6px]">
        <div className="text-[14px]">Plantilla</div>
        <select className={claseCampo} {...register('template')}>
          {data.templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.titulo}
            </option>
          ))}
        </select>
        {plantilla && (
          <div className="text-[12px] opacity-70">{plantilla.descripcion}</div>
        )}
      </div>

      {plantilla?.campos.map((c) => {
        const nombre = `fields.${c.nombre}`;
        const reglas = { required: c.requerido ? 'Este campo es obligatorio' : false };
        return (
          <div key={`${plantilla.id}-${c.nombre}`} className="flex flex-col gap-[6px]">
            <div className="text-[14px]">
              {c.etiqueta}
              {c.requerido ? ' *' : ''}
            </div>
            {c.tipo === 'texto' && (
              <input className={claseCampo} placeholder={c.ejemplo} {...register(nombre, reglas)} />
            )}
            {c.tipo === 'lineas' && (
              <textarea
                className={claseCampo}
                rows={4}
                placeholder={c.ejemplo}
                {...register(nombre, reglas)}
              />
            )}
            {c.tipo === 'color' && (
              <input type="color" className="h-[40px] w-[80px] bg-transparent" {...register(nombre)} />
            )}
            {c.tipo === 'opcion' && (
              <select className={claseCampo} {...register(nombre)}>
                {(c.opciones || []).map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            )}
            {c.tipo === 'imagenes' && (
              <MultiMediaComponent
                allData={[]}
                dummy={true}
                text="Fotos"
                description="Fotos"
                name={nombre}
                label="Fotos"
                value={(watch(nombre) || []).map((path: string, i: number) => ({ id: String(i), path }))}
                onChange={(val: any) =>
                  setValue(
                    nombre,
                    (val.target.value || [])
                      .filter((f: any) => !hasExtension(f.path, 'mp4'))
                      .slice(0, c.maximo || 6)
                      .map((f: any) => f.path)
                  )
                }
                error={errores?.[c.nombre]?.message}
              />
            )}
            {errores?.[c.nombre]?.message && (
              <div className="text-red-400 text-[12px]">{errores[c.nombre].message}</div>
            )}
          </div>
        );
      })}

      {tieneLineas && (
        <div className="flex flex-col gap-[6px]">
          <div className="text-[14px]">Idea para la IA (opcional)</div>
          <textarea
            className={claseCampo}
            rows={3}
            placeholder="Ej: 3 problemas de un gimnasio que anota los turnos en papel"
            {...register('prompt')}
          />
          <div className="text-[12px] opacity-70">
            Si dejás las frases vacías, la IA las escribe a partir de esta idea.
          </div>
        </div>
      )}
      <div className="text-[12px] opacity-70">
        El video tarda entre 1 y 3 minutos. Cuando termina aparece en la publicación y en tu biblioteca de medios.
      </div>
    </div>
  );
};

const RemotionComponent = () => <RemotionSettings />;

videoWrapper('remotion', RemotionComponent);
