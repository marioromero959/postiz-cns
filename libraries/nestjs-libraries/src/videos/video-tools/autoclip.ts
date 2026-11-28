import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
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

// CNS: AutoClip (MIT, sin modificar) corriendo en el servicio interno video-tools.
class AutoClipParams {
  @JSONSchema({
    description:
      'Long video to cut into short clips: a video from the media library or a YouTube link',
  })
  @IsString()
  video: string;

  @JSONSchema({ description: 'Target platform: youtube_shorts, tiktok or instagram_reels' })
  @IsOptional()
  @IsIn(['youtube_shorts', 'tiktok', 'instagram_reels'])
  plataforma?: string;

  @JSONSchema({ description: 'How many clips (1 to 5)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  maximo?: number;

  @JSONSchema({ description: 'Spoken language: es, en, pt, fr, it, de or auto' })
  @IsOptional()
  @IsIn(['es', 'en', 'pt', 'fr', 'it', 'de', 'auto'])
  idioma?: string;

  @JSONSchema({ description: 'Optional: what kind of moments to look for' })
  @IsOptional()
  @IsString()
  instruccion?: string;
}

@Video({
  identifier: 'autoclip',
  title: 'Clips cortos de un video largo (AutoClip)',
  description:
    'Encuentra los mejores momentos de un video largo y arma clips verticales con subtítulos',
  placement: 'text-to-image',
  tools: [],
  dto: AutoClipParams,
  trial: true,
  available: videoToolsDisponible(),
})
export class AutoClip extends VideoAbstract<AutoClipParams> {
  override dto = AutoClipParams;

  async process(
    output: 'vertical' | 'horizontal',
    customParams: AutoClipParams
  ): Promise<URL[]> {
    return correrHerramienta('clips', customParams.video, {
      plataforma: customParams.plataforma || 'youtube_shorts',
      maximo: customParams.maximo || 3,
      idioma: customParams.idioma || 'es',
      instruccion: customParams.instruccion || '',
    });
  }
}
