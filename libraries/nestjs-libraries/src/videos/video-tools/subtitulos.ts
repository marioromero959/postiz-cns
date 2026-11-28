import { IsIn, IsOptional, IsString } from 'class-validator';
import { JSONSchema } from 'class-validator-jsonschema';
import {
  URL,
  Video,
  VideoAbstract,
} from '@gitroom/nestjs-libraries/videos/video.interface';
import {
  correrHerramienta,
  videoToolsDisponible,
} from '@gitroom/nestjs-libraries/videos/video-tools/video-tools.client';

// CNS: VideoCaptioner (GPL-3.0, sin modificar) corriendo en el servicio interno video-tools.
class SubtitulosParams {
  @JSONSchema({ description: 'URL of the video to caption (a video from the media library)' })
  @IsString()
  video: string;

  @JSONSchema({ description: 'Spoken language: es, en, pt, fr, it, de or auto' })
  @IsOptional()
  @IsIn(['es', 'en', 'pt', 'fr', 'it', 'de', 'auto'])
  idioma?: string;

  @JSONSchema({ description: 'Optional: translate the subtitles to this language code (en, pt, ...). Empty = no translation' })
  @IsOptional()
  @IsString()
  traducir_a?: string;
}

@Video({
  identifier: 'subtitulos',
  title: 'Subtítulos automáticos (VideoCaptioner)',
  description:
    'Transcribe el video, corrige el texto con IA y le pone los subtítulos con la marca de CNS',
  placement: 'text-to-image',
  tools: [],
  dto: SubtitulosParams,
  trial: true,
  available: videoToolsDisponible(),
})
export class Subtitulos extends VideoAbstract<SubtitulosParams> {
  override dto = SubtitulosParams;

  async process(
    output: 'vertical' | 'horizontal',
    customParams: SubtitulosParams
  ): Promise<URL> {
    const [video] = await correrHerramienta('subtitulos', customParams.video, {
      idioma: customParams.idioma || 'es',
      traducir_a: customParams.traducir_a || '',
    });
    return video;
  }
}
