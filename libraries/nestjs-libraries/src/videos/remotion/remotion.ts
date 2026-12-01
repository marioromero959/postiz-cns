import { IsObject, IsOptional, IsString } from 'class-validator';
import { estadoTolerante } from '@gitroom/nestjs-libraries/videos/reintentos';
import { JSONSchema } from 'class-validator-jsonschema';
import { OpenaiService } from '@gitroom/nestjs-libraries/openai/openai.service';
import {
  ExposeVideoFunction,
  URL,
  Video,
  VideoAbstract,
} from '@gitroom/nestjs-libraries/videos/video.interface';
import { timer } from '@gitroom/helpers/utils/timer';

// CNS: plantillas de video propias renderizadas con Remotion en el servicio interno
// remotion-render (misma red de Docker que Postiz, sin puertos publicados).
const BASE = () => (process.env.REMOTION_RENDER_URL || '').replace(/\/$/, '');
const HEADERS = () => ({
  'Content-Type': 'application/json',
  'x-render-token': process.env.REMOTION_RENDER_TOKEN || '',
});

class RemotionParams {
  @JSONSchema({
    description:
      'Template id. Call the loadTemplates tool first to get the templates and their fields',
  })
  @IsString()
  template: string;

  @JSONSchema({
    description:
      'Template fields as an object (field name -> value). "lineas" fields are one item per line, "imagenes" fields are a list of image URLs',
  })
  @IsObject()
  @IsOptional()
  fields?: Record<string, any>;

  @JSONSchema({
    description:
      'Optional idea for the video. If a "lineas" field is empty, the AI writes it from this idea',
  })
  @IsString()
  @IsOptional()
  prompt?: string;
}

@Video({
  identifier: 'remotion',
  title: 'Plantillas CNS (Remotion)',
  description:
    'Videos con las plantillas de Código Norte: reel de texto o fotos con texto, con la marca de CNS',
  placement: 'text-to-image',
  tools: [{ functionName: 'loadTemplates', output: 'templates and fields' }],
  dto: RemotionParams,
  trial: true,
  available: !!process.env.REMOTION_RENDER_URL && !!process.env.REMOTION_RENDER_TOKEN,
})
export class Remotion extends VideoAbstract<RemotionParams> {
  override dto = RemotionParams;

  constructor(private _openaiService: OpenaiService) {
    super();
  }

  @ExposeVideoFunction()
  async loadTemplates() {
    const res = await fetch(`${BASE()}/templates`, {
      headers: HEADERS(),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      throw new Error(`remotion-render ${res.status}`);
    }
    return res.json();
  }

  /** Completa con IA el primer campo de líneas vacío a partir de la idea. */
  private async completarConIa(
    template: string,
    fields: Record<string, any>,
    prompt?: string
  ) {
    if (!prompt?.trim()) {
      return fields;
    }
    const { templates } = await this.loadTemplates();
    const plantilla = (templates || []).find((t: any) => t.id === template);
    const campo = plantilla?.campos?.find(
      (c: any) =>
        c.tipo === 'lineas' &&
        !String(
          Array.isArray(fields[c.nombre])
            ? fields[c.nombre].join('')
            : fields[c.nombre] || ''
        ).trim()
    );
    if (!campo) {
      return fields;
    }
    const slides = await this._openaiService.generateSlidesFromText(
      `${prompt}\n\nEscribí en español rioplatense, frases cortas (máximo 8 palabras cada una), sin emojis ni signos de exclamación.`
    );
    const frases = (slides || [])
      .map((s: any) => String(s?.voiceText || '').trim())
      .filter(Boolean)
      .slice(0, campo.maximo || 6);
    if (!frases.length) {
      throw new Error(
        'La IA no respondió (OmniRoute). Escribí las frases a mano o probá de nuevo más tarde.'
      );
    }
    return { ...fields, [campo.nombre]: frases.join('\n') };
  }

  /** Las fotos de la biblioteca de Postiz se piden por la red interna (más rápido y sin salir a internet). */
  private mediosInternos(fields: Record<string, any>) {
    const publico = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
    const interno = (process.env.REMOTION_MEDIA_BASE || 'http://postiz:5000').replace(/\/$/, '');
    const cambiar = (v: any) =>
      typeof v === 'string' && publico && v.startsWith(publico + '/uploads/')
        ? interno + v.slice(publico.length)
        : v;
    return Object.fromEntries(
      Object.entries(fields).map(([k, v]) => [k, Array.isArray(v) ? v.map(cambiar) : v])
    );
  }

  async process(
    output: 'vertical' | 'horizontal',
    customParams: RemotionParams
  ): Promise<URL> {
    const fields = this.mediosInternos(await this.completarConIa(
      customParams.template,
      { ...(customParams.fields || {}) },
      customParams.prompt
    ));

    const inicio = await fetch(`${BASE()}/render`, {
      method: 'POST',
      headers: HEADERS(),
      body: JSON.stringify({
        template: customParams.template,
        formato: output,
        props: fields,
      }),
      signal: AbortSignal.timeout(30000),
    });
    const { id, error } = await inicio.json().catch(() => ({}));
    if (!inicio.ok || !id) {
      throw new Error(error || `remotion-render ${inicio.status}`);
    }

    // Hasta 20 minutos (el VPS tiene 2 CPU: un reel de 15 s tarda 1 a 3 minutos)
    const fallos = { n: 0 };
    for (let intento = 0; intento < 240; intento++) {
      await timer(5000);
      const estado = await estadoTolerante(
        () => fetch(`${BASE()}/render/${id}`, { headers: HEADERS(), signal: AbortSignal.timeout(15000) }),
        fallos,
        12
      );
      if (!estado) continue;
      if (estado?.estado === 'listo') {
        // Postiz guarda el video desde la URL que devolvemos, pero solo acepta URLs https públicas:
        // como el servicio es interno, lo devolvemos como data URL.
        const video = await fetch(`${BASE()}/files/${id}.mp4`, {
          signal: AbortSignal.timeout(120000),
        });
        if (!video.ok) {
          throw new Error(`No se pudo descargar el video (${video.status})`);
        }
        const buffer = Buffer.from(await video.arrayBuffer());
        return `data:video/mp4;base64,${buffer.toString('base64')}`;
      }
      if (estado?.estado === 'error') {
        throw new Error(`El render falló: ${estado.error || 'sin detalle'}`);
      }
    }
    throw new Error('El render tardó demasiado');
  }
}
