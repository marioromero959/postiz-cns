import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { Readable } from 'stream';
import { ApiTags } from '@nestjs/swagger';
import { Organization } from '@prisma/client';
import OpenAI from 'openai';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PrismaService } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import {
  correrTrabajo,
  estilosDisponibles,
  Subtitulo,
  urlInterna,
  videoToolsDisponible,
} from '@gitroom/nestjs-libraries/videos/video-tools/video-tools.client';
import {
  openAiChatModel,
  openAiSdkOptions,
} from '@gitroom/nestjs-libraries/openai/openai.config';

/**
 * CNS: trabajos de video de la Biblioteca, con avance real.
 *  - subtitulos: transcribe, corrige con IA y pone los subtítulos.
 *  - limpio:     además corta silencios y muletillas.
 *  - automatico: "Editar y publicar": limpio + un BORRADOR POR RED de la cuenta elegida, con texto de la IA.
 *  - clips:      la IA elige los mejores momentos y se cortan clips (subtítulos opcionales, sin efectos).
 * Con "revisar", se frena después de transcribir: se editan los subtítulos y el estilo, y recién ahí se quema.
 * Los borradores se revisan y aprueban desde el calendario: nada se publica solo.
 */
type Tipo = 'subtitulos' | 'limpio' | 'automatico' | 'clips' | 'pieza';

interface Opciones {
  idioma?: string;
  traducirA?: string;
  cortarSilencios?: boolean;
  estilo?: string;
  posicion?: string;
  revisar?: boolean;
  cuenta?: string;
  indicaciones?: string;
  plataforma?: string;
  maximo?: number | string;
  instruccion?: string;
  cliente?: string | null;
  // clips
  largo?: 'corto' | 'medio' | 'largo';
  subtitulos?: boolean;
  vertical?: boolean;
  // el medio de la biblioteca del que sale (para volver a abrir el editor)
  medioId?: string;
  // tipo 'pieza': el video crudo de una pieza "para grabar" de un plan
  pieza?: string;
}

interface Trabajo {
  org: string;
  tipo: Tipo;
  estado: 'procesando' | 'revisar' | 'listo' | 'error';
  etapa: string;
  progreso: number;
  error?: string;
  nombre: string;
  video: string;
  opciones: Opciones;
  creado: number;
  cues?: Subtitulo[];
  baseJob?: string;
  cortes?: [number, number][];
  texto?: string;
  medios?: { id: string; path: string }[];
  borradores?: number;
  detalle?: any;
}

const trabajos = new Map<string, Trabajo>();
const SEIS_HORAS = 6 * 3600 * 1000;
const TIPOS: Tipo[] = ['subtitulos', 'limpio', 'automatico', 'clips', 'pieza'];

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
    private _postsService: PostsService,
    private _prisma: PrismaService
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

  @Get('/estilos')
  async estilos() {
    if (!videoToolsDisponible()) {
      return { estilos: [], posiciones: [] };
    }
    return estilosDisponibles();
  }

  @Post('/trabajos')
  empezar(
    @GetOrgFromRequest() org: Organization,
    @Body() body: { tipo: Tipo; video: string; nombre?: string; opciones?: Opciones }
  ) {
    if (!videoToolsDisponible()) {
      throw new BadRequestException('El servicio de video no está configurado');
    }
    if (!body?.video || !TIPOS.includes(body?.tipo)) {
      throw new BadRequestException('Falta el video o el tipo de trabajo');
    }
    if (body.tipo === 'pieza' && !body.opciones?.pieza) {
      throw new BadRequestException('Falta la pieza');
    }
    if (body.tipo === 'automatico' && !body.opciones?.cuenta) {
      throw new BadRequestException('Elegí la cuenta donde dejar los borradores');
    }
    for (const [k, v] of trabajos) {
      if (Date.now() - v.creado > SEIS_HORAS) trabajos.delete(k);
    }
    const id = makeId(16);
    const t: Trabajo = {
      org: org.id,
      tipo: body.tipo,
      estado: 'procesando',
      etapa: 'en cola',
      progreso: 0,
      nombre: (body.nombre || 'video').slice(0, 120),
      video: body.video,
      opciones: body.opciones || {},
      creado: Date.now(),
    };
    trabajos.set(id, t);
    this.primeraEtapa(org, t).catch((e) => this.fallo(t, e));
    return { id };
  }

  @Get('/trabajos/:id')
  estado(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    const t = this.buscar(org, id);
    const { org: _o, video: _v, ...resto } = t;
    return resto;
  }

  /** El video preparado (ya cortado) de un trabajo en revisión, para verlo en el editor de subtítulos. */
  @Get('/trabajos/:id/video')
  async video(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: Response
  ) {
    const t = this.buscar(org, id);
    if (!t.baseJob || !/^[0-9a-f-]{36}$/.test(t.baseJob)) {
      throw new NotFoundException();
    }
    const base = (process.env.VIDEO_TOOLS_URL || '').replace(/\/$/, '');
    const rango = typeof req.headers.range === 'string' ? req.headers.range : '';
    const r = await fetch(`${base}/files/${t.baseJob}/base.mp4`, {
      headers: rango ? { Range: rango } : {},
    });
    if (!r.ok || !r.body) {
      res.status(r.status === 416 ? 416 : 404).end();
      return;
    }
    res.status(r.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = r.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    res.setHeader('Cache-Control', 'private, max-age=3600');
    const cuerpo = Readable.fromWeb(r.body as any);
    req.on('close', () => cuerpo.destroy());
    cuerpo.on('error', () => res.end());
    cuerpo.pipe(res);
  }

  /** Volumen del audio del video preparado, para dibujar la onda en la línea de tiempo del editor. */
  @Get('/trabajos/:id/ondas')
  async ondasDelVideo(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    const t = this.buscar(org, id);
    if (!t.baseJob || !/^[0-9a-f-]{36}$/.test(t.baseJob)) {
      throw new NotFoundException();
    }
    const base = (process.env.VIDEO_TOOLS_URL || '').replace(/\/$/, '');
    const r = await fetch(`${base}/ondas/${t.baseJob}`, {
      headers: { 'x-tools-token': process.env.VIDEO_TOOLS_TOKEN || '' },
      signal: AbortSignal.timeout(120000),
    });
    if (!r.ok) {
      throw new NotFoundException();
    }
    return r.json();
  }

  /** Después de revisar: quema los subtítulos editados con el estilo elegido (y sigue con los borradores). */
  @Post('/trabajos/:id/continuar')
  continuar(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body()
    body: {
      cues: Subtitulo[];
      estilo?: string;
      posicion?: string;
      cortes?: [number, number][];
      sinSubtitulos?: boolean;
      // dejar además un borrador por red de esta cuenta (antes era "Editar y publicar")
      publicar?: { cuenta?: string; indicaciones?: string } | null;
    }
  ) {
    const t = this.buscar(org, id);
    if (t.estado !== 'revisar' || !t.baseJob) {
      throw new BadRequestException('Este trabajo no está esperando revisión');
    }
    const cues = Array.isArray(body?.cues) ? body.cues : [];
    if (!body?.sinSubtitulos && !cues.length) {
      throw new BadRequestException('No hay subtítulos');
    }
    if (body?.publicar?.cuenta) {
      t.tipo = 'automatico';
      t.opciones.cuenta = String(body.publicar.cuenta);
      t.opciones.indicaciones = String(body.publicar.indicaciones || '').slice(0, 1000);
    } else if (t.tipo === 'automatico') {
      t.tipo = t.opciones.cortarSilencios === false ? 'subtitulos' : 'limpio';
    }
    // el texto para las redes sale de lo que se dice, aunque el video vaya sin subtítulos
    t.texto = cues.map((c) => String(c?.texto || '')).join(' ').slice(0, 8000) || t.texto;
    t.opciones.subtitulos = !body?.sinSubtitulos;
    t.cues = (body?.sinSubtitulos ? [] : cues)
      .slice(0, 2000)
      .map((c) => ({
        inicio: Number(c.inicio) || 0,
        fin: Number(c.fin) || 0,
        texto: String(c.texto || '').slice(0, 300),
      }))
      .filter((c) => c.texto.trim() && c.fin > c.inicio);
    t.cortes = (Array.isArray(body.cortes) ? body.cortes : [])
      .slice(0, 500)
      .map((c) => [Number(c?.[0]) || 0, Number(c?.[1]) || 0] as [number, number])
      .filter(([a, b]) => b > a);
    t.opciones.estilo = body.estilo || t.opciones.estilo;
    t.opciones.posicion = body.posicion || t.opciones.posicion;
    t.estado = 'procesando';
    t.etapa = body?.sinSubtitulos ? 'cortando el video' : 'poniendo los subtítulos en el video';
    t.progreso = 0;
    this.segundaEtapa(org, t).catch((e) => this.fallo(t, e));
    return { ok: true };
  }

  private buscar(org: Organization, id: string) {
    const t = trabajos.get(id);
    if (!t || t.org !== org.id) {
      throw new NotFoundException();
    }
    return t;
  }

  private fallo(t: Trabajo, e: any) {
    t.estado = 'error';
    t.error = String(e?.message || e).slice(0, 500);
  }

  private avance(t: Trabajo, desde = 0, hasta = 100) {
    return (etapa: string, progreso: number) => {
      t.etapa = etapa;
      t.progreso = desde + Math.round((Math.min(100, progreso) / 100) * (hasta - desde));
    };
  }

  private async primeraEtapa(org: Organization, t: Trabajo) {
    const op = t.opciones;
    if (t.tipo === 'clips') {
      const r = await correrTrabajo(
        'clips',
        t.video,
        {
          maximo: Math.min(5, Math.max(1, Number(op.maximo) || 3)),
          largo: ['corto', 'medio', 'largo'].includes(String(op.largo)) ? op.largo : 'corto',
          subtitulos: op.subtitulos !== false,
          cortar_silencios: op.cortarSilencios !== false,
          vertical: op.vertical !== false,
          estilo: op.estilo || 'clasico',
          posicion: op.posicion || 'abajo',
          instruccion: op.instruccion || '',
          fuente_url: await this.fuenteDelCliente(org, op.cliente),
        },
        this.avance(t, 0, 95)
      );
      t.detalle = r.detalle;
      return this.terminar(org, t, r.videos, r.texto, 'clip');
    }

    const cortar = t.tipo !== 'subtitulos' && op.cortarSilencios !== false; // limpio, automatico y pieza
    const opciones = {
      idioma: 'es', // siempre se habla en español
      cortar_silencios: cortar,
      traducir_a: op.traducirA || '',
      estilo: op.estilo || 'clasico',
      posicion: op.posicion || 'abajo',
      fuente_url: await this.fuenteDelCliente(org, op.cliente),
    };
    if (op.revisar) {
      const r = await correrTrabajo('transcribir', t.video, opciones, this.avance(t, 0, 100));
      t.cues = r.cues || [];
      t.baseJob = r.jobId;
      t.texto = r.texto;
      t.detalle = r.detalle;
      t.estado = 'revisar';
      t.etapa = 'listo para revisar los subtítulos';
      t.progreso = 100;
      return;
    }
    const r = await correrTrabajo(cortar ? 'limpio' : 'subtitulos', t.video, opciones, this.avance(t, 0, 92));
    t.detalle = r.detalle;
    return this.terminar(org, t, r.videos, r.texto, cortar ? 'editado' : 'subtitulado');
  }

  private async segundaEtapa(org: Organization, t: Trabajo) {
    const r = await correrTrabajo(
      'quemar',
      '',
      {
        base_job: t.baseJob,
        cues: t.cues,
        cortes: t.cortes || [],
        estilo: t.opciones.estilo || 'clasico',
        posicion: t.opciones.posicion || 'abajo',
        fuente_url: await this.fuenteDelCliente(org, t.opciones.cliente),
      },
      this.avance(t, 0, 92)
    );
    // Los textos de las redes salen de los subtítulos ya corregidos por vos
    const texto = (t.cues || []).map((c) => c.texto).join(' ') || t.texto || '';
    return this.terminar(org, t, r.videos, texto, 'editado');
  }

  /** URL interna de la tipografía del kit de marca del cliente, si tiene. */
  private async fuenteDelCliente(org: Organization, cliente?: string | null) {
    if (!cliente) return '';
    const marca = await this._prisma.cnsMarca.findFirst({
      where: { customerId: cliente, customer: { orgId: org.id } },
      select: { fuentePath: true },
    });
    return marca?.fuentePath ? urlInterna(marca.fuentePath) : '';
  }

  /** Guarda los videos en la biblioteca y, si es "Editar y publicar", arma los borradores. */
  private async terminar(org: Organization, t: Trabajo, videos: string[], texto: string, sufijo: string) {
    t.etapa = 'guardando en la biblioteca';
    t.progreso = Math.max(t.progreso, 93);
    t.medios = [];
    for (const [i, v] of videos.entries()) {
      const archivo = await this.storage.uploadSimple(v);
      const media = await this._mediaService.saveFile(
        org.id,
        archivo.split('/').pop()!,
        archivo,
        `${t.nombre} (${sufijo}${videos.length > 1 ? ` ${i + 1}` : ''})`
      );
      if (t.opciones.cliente) {
        // mismo cliente que el video de origen (biblioteca por cliente)
        await this._mediaService.editMedia(org.id, media.id, { customerId: t.opciones.cliente });
      }
      t.medios.push({ id: media.id, path: media.path });
    }
    if (t.tipo === 'automatico') {
      await this.borradores(org, t, texto);
    }
    if (t.tipo === 'pieza') {
      await this.ponerEnPieza(org, t);
    }
    t.estado = 'listo';
    t.etapa = 'listo';
    t.progreso = 100;
  }

/** El video editado reemplaza a los borradores de la pieza (mismo día, red y texto, ahora con video). */
  private async ponerEnPieza(org: Organization, t: Trabajo) {
    const pieza = await this._prisma.cnsPieza.findFirst({ where: { id: t.opciones.pieza, orgId: org.id } });
    if (!pieza) {
      throw new Error('La pieza ya no existe');
    }
    const media = t.medios![0];
    await this._mediaService.editMedia(org.id, media.id, { customerId: pieza.customerId });
    t.etapa = 'poniendo el video en los borradores';
    for (const g of JSON.parse(pieza.grupos || '[]')) {
      await this._postsService.deletePost(org.id, g).catch(() => null);
    }
    const redes = await this._prisma.integration.findMany({
      where: { id: { in: JSON.parse(pieza.redes || '[]') }, organizationId: org.id, deletedAt: null },
    });
    const grupos: string[] = [];
    for (const red of redes) {
      const grupo = makeId(10);
      await this._postsService.createPost(
        org.id,
        {
          date: pieza.fecha.toISOString(),
          type: 'draft',
          shortLink: false,
          tags: [],
          posts: [
            {
              integration: red as any,
              group: grupo,
              settings: { __type: red.providerIdentifier } as any,
              value: [
                {
                  content: pieza.leyenda || pieza.titulo,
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
      grupos.push(grupo);
    }
    await this._prisma.cnsPieza.update({
      where: { id: pieza.id },
      data: { estado: 'lista', mediaPath: media.path, grupos: JSON.stringify(grupos), error: null },
    });
    t.borradores = grupos.length;
  }

  private async borradores(org: Organization, t: Trabajo, texto: string) {
    const media = t.medios![0];
    const redes = (await this._integrationService.getIntegrationsList(org.id)).filter(
      (i) =>
        !i.disabled &&
        (t.opciones.cuenta === 'sin-cliente' ? !i.customer : i.customer?.id === t.opciones.cuenta)
    );
    t.borradores = 0;
    if (!redes.length) {
      return;
    }
    t.etapa = 'escribiendo el texto para cada red';
    t.progreso = 95;
    const textos = await this.textosPorRed(
      texto,
      redes.map((r) => ({ id: r.id, red: r.providerIdentifier, nombre: r.name })),
      t.opciones.indicaciones
    );
    t.etapa = 'creando los borradores';
    t.progreso = 98;
    const fecha = new Date(Date.now() + 24 * 3600 * 1000);
    fecha.setMinutes(0, 0, 0);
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
      t.borradores++;
    }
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
