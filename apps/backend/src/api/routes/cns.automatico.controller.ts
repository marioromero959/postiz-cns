import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  OnModuleInit,
  Param,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { Readable } from 'stream';
import { ApiTags } from '@nestjs/swagger';
import { Organization } from '@prisma/client';
import OpenAI from 'openai';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { ClienteActivo } from '@gitroom/backend/api/routes/cns.cliente.activo';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PrismaService } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import {
  correrTrabajo,
  estilosDisponibles,
  videoToolsDisponible,
} from '@gitroom/nestjs-libraries/videos/video-tools/video-tools.client';
import {
  remotionDisponible,
  renderRemotion,
  urlInternaMedio,
} from '@gitroom/nestjs-libraries/videos/remotion/remotion.client';
import {
  openAiChatModel,
  openAiSdkOptions,
} from '@gitroom/nestjs-libraries/openai/openai.config';

/**
 * CNS: editor de video de la Biblioteca. Todo vertical y en español.
 *  1) video-tools prepara el video (vertical, volumen parejo, sin silencios si se pide) y transcribe
 *     con el tiempo de cada palabra; la IA corrige el texto y escribe un gancho.
 *  2) Si se revisa, queda en el editor (estado "revisar"); si no, sigue solo.
 *  3) Remotion renderiza la composición "edicion" (la MISMA que muestra el reproductor del editor):
 *     cortes, subtítulos con el estilo y la tipografía de la marca, gancho y cierre.
 *  4) Se guarda en la biblioteca y, si se pidió, deja un borrador por red en el calendario.
 * Los trabajos se guardan en la base (CnsTrabajo): una edición se puede retomar días después.
 * Los borradores se revisan y aprueban en el calendario: nada se publica solo.
 */
type Tipo = 'subtitulos' | 'limpio' | 'automatico' | 'clips' | 'pieza';
type Estado = 'procesando' | 'revisar' | 'listo' | 'error' | 'descartado';

interface Palabra {
  i: number;
  f: number;
  t: string;
}
interface Cue {
  inicio: number;
  fin: number;
  texto: string;
  palabras?: Palabra[];
}

interface Edicion {
  subtitulos: boolean;
  estilo: string;
  posicion: 'abajo' | 'centro' | 'arriba';
  karaoke: boolean;
  /** Colores elegidos a mano ('' = el del estilo / el acento de la marca) */
  colorTexto: string;
  resaltado: string;
  gancho: string;
  cierre: { activo: boolean; texto: string; web: string };
  /** Música de fondo: 'Automática', 'Sin música' o el nombre de la pista; volumen 0-100 (baja sola con la voz) */
  musica: { pista: string; volumen: number };
}

interface Opciones {
  cortarSilencios?: boolean;
  estilo?: string;
  posicion?: string;
  revisar?: boolean;
  cuenta?: string;
  indicaciones?: string;
  maximo?: number | string;
  instruccion?: string;
  cliente?: string | null;
  largo?: 'corto' | 'medio' | 'largo';
  subtitulos?: boolean;
  medioId?: string;
  // tipo 'pieza': el video crudo de una pieza "para grabar" de un plan
  pieza?: string;
}

interface Trabajo {
  id: string;
  org: string;
  tipo: Tipo;
  estado: Estado;
  etapa: string;
  progreso: number;
  error?: string;
  nombre: string;
  video: string;
  opciones: Opciones;
  creado: number;
  cues?: Cue[];
  cortes?: [number, number][];
  baseJob?: string;
  duracionBase?: number;
  edicion?: Edicion;
  texto?: string;
  detalle?: any;
  medios?: { id: string; path: string }[];
  borradores?: number;
  grupos?: string[];
}

const trabajos = new Map<string, Trabajo>();
const SIETE_DIAS = 7 * 24 * 3600 * 1000;
const TIPOS: Tipo[] = ['subtitulos', 'limpio', 'automatico', 'clips', 'pieza'];
const ZONA = '-03:00';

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

const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);

const limpiarCues = (lista: any): Cue[] =>
  (Array.isArray(lista) ? lista : [])
    .slice(0, 3000)
    .map((c: any) => ({
      inicio: num(c?.inicio),
      fin: num(c?.fin),
      texto: String(c?.texto || '').slice(0, 300),
      palabras: Array.isArray(c?.palabras)
        ? c.palabras.slice(0, 60).map((w: any) => ({ i: num(w?.i), f: num(w?.f), t: String(w?.t || '').slice(0, 60) }))
        : undefined,
    }))
    .filter((c: Cue) => c.texto.trim() && c.fin > c.inicio);

const limpiarCortes = (lista: any): [number, number][] =>
  (Array.isArray(lista) ? lista : [])
    .slice(0, 500)
    .map((c: any) => [num(c?.[0]), num(c?.[1])] as [number, number])
    .filter(([a, b]) => b > a);

const hex = (v: any) => (/^#[0-9a-fA-F]{6}$/.test(String(v || '')) ? String(v) : '');

const limpiarEdicion = (e: any, previa?: Edicion): Edicion => ({
  subtitulos: e?.subtitulos ?? previa?.subtitulos ?? true,
  estilo: String(e?.estilo || previa?.estilo || 'clasico').slice(0, 40),
  posicion: ['abajo', 'centro', 'arriba'].includes(e?.posicion) ? e.posicion : previa?.posicion || 'abajo',
  karaoke: e?.karaoke ?? previa?.karaoke ?? true,
  colorTexto: hex(e?.colorTexto ?? previa?.colorTexto),
  resaltado: hex(e?.resaltado ?? previa?.resaltado),
  gancho: String(e?.gancho ?? previa?.gancho ?? '').slice(0, 90),
  cierre: {
    activo: e?.cierre?.activo ?? previa?.cierre?.activo ?? true,
    texto: String(e?.cierre?.texto ?? previa?.cierre?.texto ?? 'Escribinos').slice(0, 80),
    web: String(e?.cierre?.web ?? previa?.cierre?.web ?? '').slice(0, 80),
  },
  musica: {
    pista: String(e?.musica?.pista ?? previa?.musica?.pista ?? 'Automática').slice(0, 60) || 'Automática',
    volumen: Math.max(0, Math.min(100, Math.round(num(e?.musica?.volumen ?? previa?.musica?.volumen ?? 40)))),
  },
});

@ApiTags('CNS')
@Controller('/cns')
export class CnsAutomaticoController implements OnModuleInit {
  private storage = UploadFactory.createStorage();
  private openai = new OpenAI(openAiSdkOptions());
  private estilosCache: { at: number; lista: any[] } = { at: 0, lista: [] };

  constructor(
    private _mediaService: MediaService,
    private _integrationService: IntegrationService,
    private _postsService: PostsService,
    private _prisma: PrismaService
  ) {}

  /** Lo que se estaba procesando cuando se reinició el servidor no sigue solo: se puede volver a generar. */
  async onModuleInit() {
    try {
      const cortados = await this._prisma.cnsTrabajo.findMany({ where: { estado: 'procesando' } });
      for (const c of cortados) {
        const datos = JSON.parse(c.datos || '{}');
        await this._prisma.cnsTrabajo.update({
          where: { id: c.id },
          data: datos.baseJob && c.tipo !== 'clips'
            ? { estado: 'revisar', etapa: 'se reinició el servidor: revisá y generá de nuevo', error: null }
            : { estado: 'error', error: 'Se reinició el servidor mientras se procesaba. Volvé a intentarlo.' },
        });
      }
    } catch {
      // la tabla se crea al arrancar (prisma db push); si todavía no está, no pasa nada
    }
  }

  // ---------- Persistencia ----------

  private async guardarT(t: Trabajo) {
    const { id, org, tipo, estado, etapa, progreso, error, nombre, video, ...datos } = t;
    const fila = {
      orgId: org,
      tipo,
      estado,
      etapa: (etapa || '').slice(0, 200),
      progreso: Math.round(progreso || 0),
      error: error ? error.slice(0, 500) : null,
      nombre,
      video,
      datos: JSON.stringify(datos),
    };
    await this._prisma.cnsTrabajo.upsert({ where: { id }, create: { id, ...fila }, update: fila }).catch(() => null);
  }

  private desdeFila(f: any): Trabajo {
    const datos = JSON.parse(f.datos || '{}');
    return {
      ...datos,
      id: f.id,
      org: f.orgId,
      tipo: f.tipo,
      estado: f.estado,
      etapa: f.etapa,
      progreso: f.progreso,
      error: f.error || undefined,
      nombre: f.nombre,
      video: f.video,
      opciones: datos.opciones || {},
      creado: datos.creado || new Date(f.createdAt).getTime(),
    };
  }

  private async buscar(org: Organization, id: string) {
    let t = trabajos.get(id);
    if (!t) {
      const f = await this._prisma.cnsTrabajo.findFirst({ where: { id, orgId: org.id } });
      if (f) {
        t = this.desdeFila(f);
        trabajos.set(id, t);
      }
    }
    if (!t || t.org !== org.id) {
      throw new NotFoundException();
    }
    return t;
  }

  private publico(t: Trabajo) {
    const { org: _o, video: _v, ...resto } = t;
    return resto;
  }

  // ---------- Datos para la pantalla ----------

  /** Cuentas (clientes) con sus redes, para elegir dónde dejar los borradores. */
  @Get('/cuentas')
  async cuentas(@GetOrgFromRequest() org: Organization, @ClienteActivo() activo: string | null) {
    const lista = (await this._integrationService.getIntegrationsList(org.id)).filter(
      (i) => !i.disabled && (!activo || i.customer?.id === activo)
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

  private async estiloPorId(id: string) {
    if (Date.now() - this.estilosCache.at > 10 * 60 * 1000 || !this.estilosCache.lista.length) {
      const r = await estilosDisponibles().catch(() => ({ estilos: [] as any[] }));
      this.estilosCache = { at: Date.now(), lista: r.estilos || [] };
    }
    const e = this.estilosCache.lista.find((x) => x.id === id) || this.estilosCache.lista[0];
    return e
      ? { texto: e.texto, borde: e.borde, caja: e.caja, negrita: !!e.negrita }
      : { texto: '#ffffff', borde: '#000000', caja: null, negrita: true };
  }

  /** Trabajos en curso, para revisar y con error (los terminados hace un momento, para avisar). */
  @Get('/trabajos')
  async lista(@GetOrgFromRequest() org: Organization, @ClienteActivo() activo: string | null) {
    const filas = await this._prisma.cnsTrabajo.findMany({
      where: {
        orgId: org.id,
        updatedAt: { gt: new Date(Date.now() - SIETE_DIAS) },
        OR: [
          { estado: { in: ['procesando', 'revisar', 'error'] } },
          { estado: 'listo', updatedAt: { gt: new Date(Date.now() - 2 * 60 * 1000) } },
        ],
      },
      orderBy: { updatedAt: 'desc' },
      take: activo ? 100 : 30,
    });
    return filas
      .map((f) => trabajos.get(f.id) || this.desdeFila(f))
      // con un cliente elegido en el logo, solo sus trabajos
      .filter((t) => !activo || t.opciones?.cliente === activo)
      .slice(0, 30)
      .map((t) => {
      const { cues: _c, texto: _x, ...liviano } = this.publico(t);
      return liviano;
    });
  }

  @Get('/trabajos/:id')
  async estado(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    return this.publico(await this.buscar(org, id));
  }

  /** El último trabajo de edición de un medio (el video original o el editado), para retomarlo. */
  @Get('/medios/:id/trabajo')
  async trabajoDeMedio(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    if (!/^[\w-]{6,64}$/.test(id)) throw new NotFoundException();
    const filas = await this._prisma.cnsTrabajo.findMany({
      where: {
        orgId: org.id,
        tipo: { not: 'clips' },
        estado: { not: 'descartado' },
        datos: { contains: `"${id}"` },
        updatedAt: { gt: new Date(Date.now() - SIETE_DIAS) },
      },
      orderBy: { updatedAt: 'desc' },
      take: 1,
    });
    const f = filas[0];
    if (!f || !JSON.parse(f.datos || '{}').baseJob) throw new NotFoundException();
    return { id: f.id, estado: f.estado };
  }

  // ---------- Empezar, guardar, retomar ----------

  @Post('/trabajos')
  async empezar(
    @GetOrgFromRequest() org: Organization,
    @Body() body: { tipo: Tipo; video: string; nombre?: string; opciones?: Opciones }
  ) {
    if (!videoToolsDisponible() || !remotionDisponible()) {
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
      if (Date.now() - v.creado > SIETE_DIAS) trabajos.delete(k);
    }
    const t: Trabajo = {
      id: makeId(16),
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
    trabajos.set(t.id, t);
    await this.guardarT(t);
    this.primeraEtapa(org, t).catch((e) => this.fallo(t, e));
    return { id: t.id };
  }

  /** Lo que se va editando se guarda solo (subtítulos, cortes, estilo, gancho, cierre). */
  @Put('/trabajos/:id/borrador')
  async borrador(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: { cues?: Cue[]; cortes?: [number, number][]; edicion?: Partial<Edicion> }
  ) {
    const t = await this.buscar(org, id);
    if (t.estado === 'procesando') {
      throw new BadRequestException('Se está generando: esperá a que termine');
    }
    if (body?.cues) t.cues = limpiarCues(body.cues);
    if (body?.cortes) t.cortes = limpiarCortes(body.cortes);
    if (body?.edicion) t.edicion = limpiarEdicion(body.edicion, t.edicion);
    await this.guardarT(t);
    return { ok: true };
  }

  /** Volver a abrir en el editor un video ya generado (mientras el video preparado exista: 7 días). */
  @Post('/trabajos/:id/reabrir')
  async reabrir(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    const t = await this.buscar(org, id);
    if (!t.baseJob || t.tipo === 'clips') {
      throw new BadRequestException('Este video no se puede volver a editar');
    }
    if (t.estado !== 'procesando') {
      t.estado = 'revisar';
      t.etapa = 'en el editor';
      t.error = undefined;
      await this.guardarT(t);
    }
    return this.publico(t);
  }

  @Delete('/trabajos/:id')
  async descartar(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    const t = await this.buscar(org, id);
    if (t.estado !== 'procesando') {
      t.estado = 'descartado';
      await this.guardarT(t);
    }
    return { ok: true };
  }

  /** Generar el video con lo que se editó (y, si se pide, los borradores en las redes). */
  @Post('/trabajos/:id/continuar')
  async continuar(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body()
    body: {
      cues?: Cue[];
      cortes?: [number, number][];
      edicion?: Partial<Edicion>;
      publicar?: { cuenta?: string; indicaciones?: string } | null;
    }
  ) {
    const t = await this.buscar(org, id);
    if (t.estado === 'procesando' || !t.baseJob) {
      throw new BadRequestException('Este trabajo no está listo para generar');
    }
    if (body?.cues) t.cues = limpiarCues(body.cues);
    if (body?.cortes) t.cortes = limpiarCortes(body.cortes);
    t.edicion = limpiarEdicion(body?.edicion || {}, t.edicion);
    if (body?.publicar?.cuenta) {
      if (t.tipo !== 'pieza') t.tipo = 'automatico';
      t.opciones.cuenta = String(body.publicar.cuenta);
      t.opciones.indicaciones = String(body.publicar.indicaciones || '').slice(0, 1000);
    } else if (t.tipo === 'automatico') {
      t.tipo = 'limpio';
    }
    t.estado = 'procesando';
    t.etapa = 'armando el video';
    t.progreso = 0;
    t.error = undefined;
    await this.guardarT(t);
    this.segundaEtapa(org, t).catch((e) => this.fallo(t, e));
    return { ok: true };
  }

  // ---------- Archivos para el editor ----------

  /** El video preparado de un trabajo (vertical y sin silencios), para el reproductor del editor. */
  @Get('/trabajos/:id/video')
  async video(@GetOrgFromRequest() org: Organization, @Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    const t = await this.buscar(org, id);
    if (!t.baseJob || !/^[0-9a-f-]{36}$/.test(t.baseJob)) {
      throw new NotFoundException();
    }
    const base = (process.env.VIDEO_TOOLS_URL || '').replace(/\/$/, '');
    const rango = typeof req.headers.range === 'string' ? req.headers.range : '';
    const r = await fetch(`${base}/files/${t.baseJob}/base.mp4`, { headers: rango ? { Range: rango } : {} });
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

  /** Volumen del audio del video preparado, para dibujar la onda en la línea de tiempo. */
  @Get('/trabajos/:id/ondas')
  async ondasDelVideo(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    const t = await this.buscar(org, id);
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

  /** Reproductor del editor (la misma composición de Remotion que el render final). */
  @Get('/player/:archivo')
  async reproductor(@Param('archivo') archivo: string, @Res() res: Response) {
    return this.reenviarReproductor(archivo, res);
  }

  /** Pistas de música para la vista previa (se reenvía el Range para poder adelantar). */
  @Get('/player/static/musica/:archivo')
  async reproductorMusica(@Param('archivo') archivo: string, @Req() req: Request, @Res() res: Response) {
    if (!/^[a-z0-9-]+\.mp3$/.test(archivo)) {
      throw new NotFoundException();
    }
    const base = (process.env.REMOTION_RENDER_URL || '').replace(/\/$/, '');
    const rango = req.headers.range;
    const r = await fetch(`${base}/player/static/musica/${archivo}`, { headers: rango ? { range: String(rango) } : {} });
    if (!r.ok) {
      res.status(r.status === 416 ? 416 : 404).end();
      return;
    }
    res.status(r.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = r.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(Buffer.from(await r.arrayBuffer()));
  }

  @Get('/player/static/:archivo')
  async reproductorEstatico(@Param('archivo') archivo: string, @Res() res: Response) {
    return this.reenviarReproductor(`static/${archivo}`, res);
  }

  private async reenviarReproductor(archivo: string, res: Response) {
    if (!/^(index\.html|player\.js|static\/(bebas\.woff2|manrope\.woff2|cnslogo\.png))$/.test(archivo)) {
      throw new NotFoundException();
    }
    const base = (process.env.REMOTION_RENDER_URL || '').replace(/\/$/, '');
    const r = await fetch(`${base}/player/${archivo}`);
    if (!r.ok) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', r.headers.get('content-type') || 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(Buffer.from(await r.arrayBuffer()));
  }

  // ---------- Proceso ----------

  private fallo(t: Trabajo, e: any) {
    t.estado = t.baseJob && t.tipo !== 'clips' ? 'revisar' : 'error';
    t.error = String(e?.message || e).slice(0, 500);
    t.etapa = t.estado === 'revisar' ? 'no se pudo generar: revisá y probá de nuevo' : 'error';
    this.guardarT(t);
  }

  private avance(t: Trabajo, desde = 0, hasta = 100) {
    return (etapa: string, progreso: number) => {
      t.etapa = etapa;
      t.progreso = desde + Math.round((Math.min(100, progreso) / 100) * (hasta - desde));
    };
  }

  /** Kit de marca del cliente: colores, logo, tipografía y cómo se editan sus videos. */
  private async marcaDe(org: Organization, cliente?: string | null) {
    if (!cliente) return null;
    const c = await this._prisma.customer.findFirst({
      where: { id: cliente, orgId: org.id },
      include: { cnsMarca: true },
    });
    if (!c) return null;
    let video: any = {};
    try {
      video = JSON.parse(c.cnsMarca?.video || '{}');
    } catch {
      video = {};
    }
    return { nombre: c.name, m: c.cnsMarca, video };
  }

  private edicionInicial(marca: Awaited<ReturnType<CnsAutomaticoController['marcaDe']>>, op: Opciones): Edicion {
    const v = marca?.video || {};
    return limpiarEdicion({
      subtitulos: op.subtitulos ?? v.subtitulos ?? true,
      estilo: op.estilo || v.estilo || 'clasico',
      posicion: op.posicion || v.posicion || 'abajo',
      karaoke: v.karaoke ?? true,
      colorTexto: v.colorTexto || '',
      resaltado: v.resaltado || '',
      gancho: '',
      cierre: { activo: v.cierre ?? true, texto: v.cierreTexto || 'Escribinos', web: marca?.m?.web || '' },
      musica: { pista: v.musica || 'Automática', volumen: v.musicaVolumen ?? 40 },
    });
  }

  /** Props de la composición "edicion" para el render (con URLs de la red interna). */
  private async propsRender(
    org: Organization,
    t: Trabajo,
    video: string,
    duracionBase: number,
    cortes: [number, number][],
    cues: Cue[],
    edicion: Edicion
  ) {
    const marca = await this.marcaDe(org, t.opciones.cliente);
    return {
      video,
      duracionBase,
      cortes,
      cues,
      subtitulos: edicion.subtitulos,
      estilo: await (async () => {
        const e = await this.estiloPorId(edicion.estilo);
        return edicion.colorTexto ? { ...e, texto: edicion.colorTexto } : e;
      })(),
      posicion: edicion.posicion,
      karaoke: edicion.karaoke,
      resaltado: edicion.resaltado || undefined,
      gancho: edicion.gancho,
      cierre: edicion.cierre,
      musica: edicion.musica,
      marca: marca
        ? {
            colorFondo: marca.m?.colorFondo,
            colorTexto: marca.m?.colorTexto,
            colorAcento: marca.m?.colorAcento,
            logo: urlInternaMedio(marca.m?.logoPath),
            fuente: urlInternaMedio(marca.m?.fuentePath),
            nombre: marca.nombre,
          }
        : undefined,
    };
  }

  /** Un gancho corto para los primeros segundos, sacado de lo que se dice (sin inventar). */
  private async gancho(texto: string) {
    try {
      const r = await this.openai.chat.completions.create({
        model: openAiChatModel(),
        response_format: { type: 'json_object' },
        temperature: 0.6,
        messages: [
          {
            role: 'system',
            content:
              'Escribís ganchos para reels de pymes argentinas: una frase de 3 a 7 palabras que va escrita en pantalla ' +
              'en los primeros segundos para que la gente no pase de largo. Español rioplatense, sin emojis, sin hashtags, ' +
              'sin inventar datos ni promesas. Respondé solo {"gancho": "..."}.',
          },
          { role: 'user', content: `Lo que se dice en el video:\n"""${texto.slice(0, 4000)}"""` },
        ],
      });
      return String(JSON.parse(r.choices[0]?.message?.content || '{}').gancho || '').slice(0, 60);
    } catch {
      return '';
    }
  }

  private async primeraEtapa(org: Organization, t: Trabajo) {
    const op = t.opciones;
    const marca = await this.marcaDe(org, op.cliente);
    if (t.tipo === 'clips') {
      return this.clips(org, t, marca);
    }

    // 1) preparar y transcribir
    const cortar = t.tipo !== 'subtitulos' && op.cortarSilencios !== false;
    const r = await correrTrabajo(
      'transcribir',
      t.video,
      { idioma: 'es', cortar_silencios: cortar },
      this.avance(t, 0, op.revisar ? 92 : 45)
    );
    t.cues = limpiarCues(r.cues);
    t.baseJob = r.jobId;
    t.texto = r.texto;
    t.detalle = r.detalle;
    t.duracionBase = num(r.detalle?.duracion_final);
    t.cortes = [];
    t.edicion = this.edicionInicial(marca, op);
    if (marca?.video?.gancho !== false) {
      t.etapa = 'escribiendo el gancho';
      t.edicion.gancho = await this.gancho(t.cues.map((c) => c.texto).join(' ') || t.texto || '');
    }
    if (op.revisar) {
      t.estado = 'revisar';
      t.etapa = 'listo para editar';
      t.progreso = 100;
      await this.guardarT(t);
      return;
    }
    await this.guardarT(t);
    // 2) sin revisión: sigue solo
    return this.segundaEtapa(org, t, 45);
  }

  private async segundaEtapa(org: Organization, t: Trabajo, desde = 0) {
    if (!t.baseJob || !t.edicion) throw new Error('Falta el video preparado');
    const base = (process.env.VIDEO_TOOLS_URL || '').replace(/\/$/, '');
    t.etapa = 'armando el video';
    const props = await this.propsRender(
      org,
      t,
      `${base}/files/${t.baseJob}/base.mp4`,
      t.duracionBase || 0,
      t.cortes || [],
      t.cues || [],
      t.edicion
    );
    const avance = this.avance(t, desde, 90);
    const video = await renderRemotion('edicion', 'vertical', props, (p) => avance('armando el video', p), 60);
    // Los textos de las redes salen de lo que se dice (ya corregido)
    const texto = (t.cues || []).map((c) => c.texto).join(' ') || t.texto || '';
    return this.terminar(org, t, [video], texto, 'editado');
  }

  /** Clips: la IA elige los momentos, video-tools los corta y Remotion les pone subtítulos, gancho y cierre. */
  private async clips(org: Organization, t: Trabajo, marca: Awaited<ReturnType<CnsAutomaticoController['marcaDe']>>) {
    const op = t.opciones;
    const r = await correrTrabajo(
      'clips',
      t.video,
      {
        maximo: Math.min(5, Math.max(1, Number(op.maximo) || 3)),
        largo: ['corto', 'medio', 'largo'].includes(String(op.largo)) ? op.largo : 'corto',
        cortar_silencios: op.cortarSilencios !== false,
        subtitulos: false,
        solo_cortar: true,
        instruccion: op.instruccion || '',
      },
      this.avance(t, 0, 50)
    );
    t.detalle = r.detalle;
    const base = (process.env.VIDEO_TOOLS_URL || '').replace(/\/$/, '');
    const datos: { cues: Cue[]; duracion: number }[] = r.detalle?.clips || [];
    const titulos: string[] = r.detalle?.titulos || [];
    const edicion = this.edicionInicial(marca, op);
    const videos: string[] = [];
    for (const [k, c] of datos.entries()) {
      t.etapa = `armando el clip ${k + 1} de ${datos.length}`;
      const props = await this.propsRender(
        org,
        t,
        `${base}/files/${r.jobId}/clip-${k + 1}.mp4`,
        num(c.duracion),
        [],
        limpiarCues(c.cues),
        { ...edicion, gancho: marca?.video?.gancho === false ? '' : String(titulos[k] || '').slice(0, 60) }
      );
      const avance = this.avance(t, 50 + Math.round((40 * k) / datos.length), 50 + Math.round((40 * (k + 1)) / datos.length));
      videos.push(await renderRemotion('edicion', 'vertical', props, (p) => avance(t.etapa, p), 30));
    }
    if (!videos.length) throw new Error('No salió ningún clip');
    return this.terminar(org, t, videos, r.texto, 'clip');
  }

  /** Guarda en la biblioteca (reemplaza lo que había generado antes este trabajo) y arma los borradores. */
  private async terminar(org: Organization, t: Trabajo, videos: string[], texto: string, sufijo: string) {
    t.etapa = 'guardando en la biblioteca';
    t.progreso = Math.max(t.progreso, 92);
    const anteriores = t.medios || [];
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
    // la versión anterior de esta edición se reemplaza
    for (const m of anteriores) {
      await this._mediaService.deleteMedia(org.id, m.id).catch(() => null);
    }
    for (const g of t.grupos || []) {
      await this._postsService.deletePost(org.id, g).catch(() => null);
    }
    t.grupos = [];
    t.borradores = 0;
    if (t.tipo === 'automatico') {
      await this.borradores(org, t, texto);
    }
    if (t.tipo === 'pieza') {
      await this.ponerEnPieza(org, t);
    }
    t.estado = 'listo';
    t.etapa = 'listo';
    t.progreso = 100;
    await this.guardarT(t);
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

  /** Un borrador por red de la cuenta, para mañana a las 19 (se cambia en el calendario). */
  private async borradores(org: Organization, t: Trabajo, texto: string) {
    const media = t.medios![0];
    const redes = (await this._integrationService.getIntegrationsList(org.id)).filter(
      (i) =>
        !i.disabled &&
        (t.opciones.cuenta === 'sin-cliente' ? !i.customer : i.customer?.id === t.opciones.cuenta)
    );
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
    const manana = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10);
    const fecha = new Date(`${manana}T19:00:00${ZONA}`);
    for (const red of redes) {
      const grupo = makeId(10);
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
              group: grupo,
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
      t.grupos!.push(grupo);
      t.borradores = (t.borradores || 0) + 1;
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
