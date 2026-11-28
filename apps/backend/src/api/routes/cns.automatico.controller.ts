import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization } from '@prisma/client';
import OpenAI from 'openai';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import {
  correrTrabajo,
  videoToolsDisponible,
} from '@gitroom/nestjs-libraries/videos/video-tools/video-tools.client';
import {
  openAiChatModel,
  openAiSdkOptions,
} from '@gitroom/nestjs-libraries/openai/openai.config';

/**
 * CNS: "Editar y publicar". Toma un video sin editar de la biblioteca, le saca silencios y muletillas,
 * le pone subtítulos (servicio video-tools), lo guarda en la biblioteca y arma UN BORRADOR POR RED
 * de la cuenta elegida (CNS o un cliente), con un texto escrito por la IA para cada red.
 * Los borradores se revisan y aprueban desde el calendario: nada se publica solo.
 */
interface Trabajo {
  org: string;
  estado: 'procesando' | 'listo' | 'error';
  etapa: string;
  progreso: number;
  error?: string;
  nombre: string;
  borradores?: number;
  mediaPath?: string;
  creado: number;
}

const trabajos = new Map<string, Trabajo>();
const SEIS_HORAS = 6 * 3600 * 1000;

// Cuánto texto admite cada red (aproximado, para que la IA no se pase)
const LARGO: Record<string, number> = {
  x: 270,
  threads: 480,
  bluesky: 290,
  mastodon: 480,
  linkedin: 2500,
  'linkedin-page': 2500,
  instagram: 2000,
  'instagram-standalone': 2000,
  facebook: 2000,
  tiktok: 2000,
  youtube: 4500,
};

@ApiTags('CNS')
@Controller('/cns')
export class CnsAutomaticoController {
  private storage = UploadFactory.createStorage();
  private openai = new OpenAI(openAiSdkOptions());

  constructor(
    private _mediaService: MediaService,
    private _integrationService: IntegrationService,
    private _postsService: PostsService
  ) {}

  /** Cuentas (clientes) con sus redes, para elegir dónde dejar los borradores. */
  @Get('/cuentas')
  async cuentas(@GetOrgFromRequest() org: Organization) {
    const lista = (await this._integrationService.getIntegrationsList(org.id)).filter(
      (i) => !i.disabled
    );
    const grupos = new Map<string, { id: string; nombre: string; redes: any[] }>();
    for (const i of lista) {
      const id = i.customer?.id || 'sin-cliente';
      if (!grupos.has(id)) {
        grupos.set(id, { id, nombre: i.customer?.name || 'Sin cliente', redes: [] });
      }
      grupos.get(id)!.redes.push({
        id: i.id,
        nombre: i.name,
        red: i.providerIdentifier,
        reconectar: !!i.refreshNeeded,
      });
    }
    return { disponible: videoToolsDisponible(), cuentas: [...grupos.values()] };
  }

  @Post('/automatico')
  async empezar(
    @GetOrgFromRequest() org: Organization,
    @Body()
    body: {
      video: string;
      nombre?: string;
      cuenta: string;
      idioma?: string;
      cortarSilencios?: boolean;
      indicaciones?: string;
    }
  ) {
    if (!videoToolsDisponible()) {
      throw new BadRequestException('El servicio de video no está configurado');
    }
    if (!body?.video || !body?.cuenta) {
      throw new BadRequestException('Falta el video o la cuenta');
    }
    const id = makeId(16);
    const t: Trabajo = {
      org: org.id,
      estado: 'procesando',
      etapa: 'en cola',
      progreso: 0,
      nombre: body.nombre || 'video',
      creado: Date.now(),
    };
    trabajos.set(id, t);
    // Sigue en segundo plano; la Biblioteca consulta el estado
    this.procesar(org, t, body).catch((e) => {
      t.estado = 'error';
      t.error = String(e?.message || e).slice(0, 500);
    });
    return { id };
  }

  @Get('/automatico/:id')
  estado(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    const t = trabajos.get(id);
    if (!t || t.org !== org.id) {
      throw new NotFoundException();
    }
    const { org: _o, ...resto } = t;
    return resto;
  }

  private async procesar(
    org: Organization,
    t: Trabajo,
    body: {
      video: string;
      cuenta: string;
      idioma?: string;
      cortarSilencios?: boolean;
      indicaciones?: string;
    }
  ) {
    for (const [k, v] of trabajos) {
      if (Date.now() - v.creado > SEIS_HORAS) trabajos.delete(k);
    }

    // 1) Editar: cortar silencios y muletillas, y subtitular
    const { videos, texto } = await correrTrabajo(
      'limpio',
      body.video,
      { idioma: body.idioma || 'es', cortar_silencios: body.cortarSilencios !== false },
      (etapa, progreso) => {
        t.etapa = etapa;
        t.progreso = Math.min(85, progreso);
      }
    );

    // 2) Guardar el video terminado en la biblioteca
    t.etapa = 'guardando en la biblioteca';
    t.progreso = 88;
    const archivo = await this.storage.uploadSimple(videos[0]);
    const media = await this._mediaService.saveFile(
      org.id,
      archivo.split('/').pop()!,
      archivo,
      `${t.nombre} (editado)`
    );
    t.mediaPath = media.path;

    // 3) Redes de la cuenta elegida
    const redes = (await this._integrationService.getIntegrationsList(org.id)).filter(
      (i) =>
        !i.disabled &&
        (body.cuenta === 'sin-cliente' ? !i.customer : i.customer?.id === body.cuenta)
    );
    if (!redes.length) {
      t.estado = 'listo';
      t.etapa = 'listo (la cuenta no tiene redes conectadas: el video quedó en la biblioteca)';
      t.progreso = 100;
      t.borradores = 0;
      return;
    }

    // 4) Un texto por red, escrito por la IA a partir de lo que se dice en el video
    t.etapa = 'escribiendo el texto para cada red';
    t.progreso = 92;
    const textos = await this.textosPorRed(
      texto,
      redes.map((r) => ({ id: r.id, red: r.providerIdentifier, nombre: r.name })),
      body.indicaciones
    );

    // 5) Un borrador por red (se revisa y aprueba en el calendario)
    t.etapa = 'creando los borradores';
    const fecha = new Date(Date.now() + 24 * 3600 * 1000);
    fecha.setMinutes(0, 0, 0);
    let creados = 0;
    for (const red of redes) {
      await this._postsService.createPost(
        org.id,
        {
          date: fecha.toISOString(),
          type: 'draft',
          shortLink: false,
          tags: [],
          posts: [
            {
              integration: red as any,
              group: makeId(10),
              settings: { __type: red.providerIdentifier } as any,
              value: [
                {
                  content: textos[red.id] || '',
                  id: makeId(10),
                  delay: 0,
                  image: [{ id: media.id, path: media.path }],
                } as any,
              ],
            },
          ],
        } as any,
        'WEB' as any
      );
      creados++;
    }
    t.borradores = creados;
    t.estado = 'listo';
    t.etapa = 'listo';
    t.progreso = 100;
  }

  private async textosPorRed(
    transcripcion: string,
    redes: { id: string; red: string; nombre: string }[],
    indicaciones?: string
  ): Promise<Record<string, string>> {
    const pedido = redes
      .map((r) => `- id "${r.id}": ${r.red} (${r.nombre}), máximo ${LARGO[r.red] || 1500} caracteres`)
      .join('\n');
    try {
      const respuesta = await this.openai.chat.completions.create({
        model: openAiChatModel(),
        response_format: { type: 'json_object' },
        temperature: 0.7,
        messages: [
          {
            role: 'system',
            content:
              'Escribís publicaciones para redes sociales de pymes argentinas. Español rioplatense, claro y cercano. ' +
              'Un texto distinto para cada red, adaptado a cómo se escribe ahí (Instagram y TikTok: gancho en la primera línea y 3 a 5 hashtags al final; ' +
              'LinkedIn: más profesional, sin hashtags de relleno; Facebook: conversacional; X/Threads: corto y directo). ' +
              'No inventes datos, cifras, precios ni resultados que no estén en el video. Sin promesas exageradas. ' +
              'Respondé solo un JSON con la forma {"textos": {"<id>": "<texto>"}}.',
          },
          {
            role: 'user',
            content:
              `Lo que se dice en el video:\n"""${transcripcion.slice(0, 6000)}"""\n\n` +
              (indicaciones ? `Indicaciones extra: ${indicaciones.slice(0, 500)}\n\n` : '') +
              `Escribí un texto para cada una de estas redes:\n${pedido}`,
          },
        ],
      });
      const datos = JSON.parse(respuesta.choices[0]?.message?.content || '{}');
      return datos?.textos || {};
    } catch (e) {
      // Si la IA falla, igual se crean los borradores con el comienzo de lo que se dice
      const base = transcripcion.slice(0, 250);
      return Object.fromEntries(redes.map((r) => [r.id, base]));
    }
  }
}
