import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization } from '@prisma/client';
import OpenAI from 'openai';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { ClienteActivo } from '@gitroom/backend/api/routes/cns.cliente.activo';
import { PrismaService } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { renderCarrusel } from '@gitroom/nestjs-libraries/videos/remotion/remotion.client';
import { buscarPixabay, pixabayActivo } from '@gitroom/nestjs-libraries/videos/pixabay/pixabay';
import { openAiSdkOptions } from '@gitroom/nestjs-libraries/openai/openai.config';
import {
  remotionDisponible,
  renderRemotion,
  urlInternaMedio,
} from '@gitroom/nestjs-libraries/videos/remotion/remotion.client';

/**
 * CNS: planes de contenido generados con el cerebro (método + ficha y ejemplos del cliente).
 * Cada pieza: si se puede hacer con Remotion (reel de texto o de fotos del cliente) se genera el video con
 * su marca; si necesita a alguien en cámara queda "para grabar" con el guion. En los dos casos se crea un
 * BORRADOR por red elegida (se revisan y aprueban en el calendario; nada se publica solo).
 */
// gpt-4.1-mini sale ~5 veces más barato que gpt-4.1 y alcanza para armar el plan; se puede subir con CNS_CONTENIDO_MODEL
const MODELO = () => process.env.CNS_CONTENIDO_MODEL || 'openai/gpt-4.1-mini';
const ZONA = '-03:00';

/** Qué se genera en un plan: reels, carruseles o historias (se puede elegir más de uno). */
type Tipo = 'reels' | 'carruseles' | 'historias' | 'publicaciones';
const TIPOS: Tipo[] = ['reels', 'carruseles', 'historias', 'publicaciones'];
const FORMATOS_DE: Record<Tipo, string[]> = {
  reels: ['remotion-texto', 'remotion-fotos', 'grabar'],
  carruseles: ['remotion-carrusel'],
  historias: ['remotion-historia'],
  publicaciones: ['publicacion'],
};
/** Plantillas, tipografías y tamaños de las historias con imagen. */
const ESTILOS_HISTORIA = ['clasica', 'centrada', 'tarjeta', 'banda', 'minimal', 'cartel'];
const FUENTES_HISTORIA = ['marca', 'bebas', 'manrope'];
/** Redes donde una historia se publica como historia (el resto la recibe como video común). */
const REDES_CON_HISTORIA = ['instagram', 'instagram-standalone', 'facebook'];

/** Tipo de subida según el formato de la pieza: historia, carrusel o reel (Facebook solo distingue historia). */
const tipoSubida = (formato: string, red: string, medios = 1): { post_type?: string } => {
  if (!REDES_CON_HISTORIA.includes(red)) return {};
  if (formato === 'remotion-historia') return { post_type: 'story' };
  if (formato === 'publicacion') return red === 'facebook' ? {} : { post_type: medios > 1 ? 'carousel' : 'post' };
  if (red === 'facebook') return {};
  if (formato === 'remotion-carrusel') return { post_type: 'carousel' };
  return { post_type: 'reel' };
};

interface Plan {
  org: string;
  estado: 'procesando' | 'listo' | 'error';
  etapa: string;
  progreso: number;
  error?: string;
  cliente: string;
  piezas: number;
  videos: number;
  creado: number;
}
const planes = new Map<string, Plan>();

interface PiezaIA {
  fecha: string;
  hora?: string;
  titulo: string;
  objetivo?: string;
  formato: 'remotion-texto' | 'remotion-fotos' | 'remotion-carrusel' | 'remotion-historia' | 'publicacion' | 'grabar';
  gancho: string;
  frases?: string[];
  fotos?: number[];
  textos_fotos?: string[];
  /** Carrusel: una página por idea (el gancho es la portada). */
  paginas?: { titulo: string; texto?: string }[];
  /** Qué buscar en Pixabay (2 o 3 palabras en español) para un video de fondo o fotos de stock. */
  busqueda?: string;
  /** Una búsqueda distinta por escena (hasta 4) para que el video cambie de clip. */
  busquedas?: string[];
  cierre?: string;
  guion?: string;
  leyenda: string;
}

@ApiTags('CNS')
@Controller('/cns')
export class CnsPlanesController {
  private storage = UploadFactory.createStorage();
  private openai = new OpenAI(openAiSdkOptions());

  constructor(
    private _prisma: PrismaService,
    private _mediaService: MediaService,
    private _postsService: PostsService
  ) {}

  @Post('/planes')
  async crear(
    @GetOrgFromRequest() org: Organization,
    @Body()
    body: {
      cliente: string;
      desde: string;
      semanas?: number;
      porSemana?: number;
      redes: string[];
      indicaciones?: string;
      generarVideos?: boolean;
      duracion?: number;
      /** velocidad de la voz (1 = normal; por defecto 1,25) */
      velocidad?: number;
      /** ids de las imágenes de la biblioteca del cliente que se usan en los videos (vacío: las últimas del cliente) */
      imagenes?: string[];
      /** qué generar: reels, carruseles y/o historias (por defecto, reels) */
      tipos?: string[];
      /** historias con imagen: plantilla, tipografía y tamaño del texto */
      estiloHistoria?: string;
      fuenteHistoria?: string;
      tamHistoria?: number;
    }
  ) {
    const cliente = await this._prisma.customer.findFirst({
      where: { id: body?.cliente, orgId: org.id, deletedAt: null },
    });
    if (!cliente) throw new BadRequestException('Elegí un cliente');
    const redes = await this._prisma.integration.findMany({
      where: { id: { in: body.redes || [] }, organizationId: org.id, deletedAt: null, disabled: false },
    });
    const desde = /^\d{4}-\d{2}-\d{2}$/.test(body.desde || '') ? body.desde : new Date().toISOString().slice(0, 10);
    const id = makeId(16);
    const p: Plan = {
      org: org.id,
      estado: 'procesando',
      etapa: 'leyendo el cerebro y la marca',
      progreso: 2,
      cliente: cliente.name,
      piezas: 0,
      videos: 0,
      creado: Date.now(),
    };
    planes.set(id, p);
    this.generar(org, p, id, cliente, redes, {
      desde,
      semanas: Math.max(1, Math.min(4, Number(body.semanas) || 1)),
      porSemana: Math.max(1, Math.min(7, Number(body.porSemana) || 3)),
      indicaciones: String(body.indicaciones || '').slice(0, 1500),
      generarVideos: body.generarVideos !== false && remotionDisponible(),
      duracion: [15, 20, 30, 45, 60, 90, 120, 180].includes(Number(body.duracion)) ? Number(body.duracion) : 0,
      velocidad: Math.min(2, Math.max(0.8, Number(body.velocidad) || 1.25)),
      imagenes: (Array.isArray(body.imagenes) ? body.imagenes : []).map(String).slice(0, 30),
      estiloHistoria: ESTILOS_HISTORIA.includes(String(body.estiloHistoria)) ? String(body.estiloHistoria) : 'clasica',
      fuenteHistoria: FUENTES_HISTORIA.includes(String(body.fuenteHistoria)) ? String(body.fuenteHistoria) : 'marca',
      tamHistoria: Math.min(1.4, Math.max(0.7, Number(body.tamHistoria) || 1)),
      tipos: (() => {
        const t = TIPOS.filter((x) => (Array.isArray(body.tipos) ? body.tipos : []).includes(x));
        return t.length ? t : (['reels'] as Tipo[]);
      })(),
    }).catch((e) => {
      p.estado = 'error';
      p.error = String(e?.message || e).slice(0, 500);
    });
    return { id };
  }

  @Get('/planes/:id')
  estado(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    const p = planes.get(id);
    if (!p || p.org !== org.id) throw new NotFoundException();
    const { org: _o, ...resto } = p;
    return resto;
  }

  /** Piezas de los planes. estado: para-grabar | generando | lista | error. Incluye cómo está su publicación en el calendario. */
  @Get('/piezas')
  async piezas(
    @GetOrgFromRequest() org: Organization,
    @ClienteActivo() activo: string | null,
    @Query('cliente') cliente?: string,
    @Query('estado') estado?: string,
    @Query('plan') plan?: string
  ) {
    cliente = cliente || activo || undefined;
    // las últimas generadas arriba de todo
    const lista = await this._prisma.cnsPieza.findMany({
      where: { orgId: org.id, ...(cliente ? { customerId: cliente } : {}), ...(estado ? { estado } : {}), ...(plan ? { plan } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const grupos = lista.flatMap((p) => this.gruposDe(p));
    const posts = grupos.length
      ? await this._prisma.post.findMany({
          where: { group: { in: grupos }, organizationId: org.id, parentPostId: null, deletedAt: null },
          select: { group: true, state: true, publishDate: true },
        })
      : [];
    const salida: any[] = [];
    for (const p of lista) {
      const g = this.gruposDe(p);
      let suyos: { group: string; state: string; publishDate: Date }[] = posts.filter((x) => g.includes(x.group));
      if (!suyos.length && p.estado !== 'generando') suyos = await this.postsDe(org.id, p);
      const estadoPub = ['PUBLISHED', 'ERROR', 'QUEUE', 'DRAFT'].find((e) => suyos.some((x) => x.state === e)) || null;
      const fechaPub = suyos.find((x) => x.state === estadoPub)?.publishDate || null;
      salida.push({ ...p, publicacion: suyos.length ? { estado: estadoPub, fecha: fechaPub, redes: suyos.length } : null });
    }
    return salida;
  }

  /** Publicaciones (borrador/programada/publicada) de la pieza. Las piezas viejas guardaron un grupo que Postiz cambió: se buscan por red, fecha y texto y se repara. */
  private async postsDe(orgId: string, pieza: { id: string; grupos: string; redes?: string | null; fecha: Date; leyenda: string; titulo: string }) {
    const grupos = this.gruposDe(pieza);
    let posts = grupos.length
      ? await this._prisma.post.findMany({ where: { group: { in: grupos }, organizationId: orgId, parentPostId: null, deletedAt: null } })
      : [];
    if (!posts.length) {
      let redes: string[] = [];
      try {
        redes = JSON.parse(pieza.redes || '[]');
      } catch {}
      if (Array.isArray(redes) && redes.length) {
        posts = await this._prisma.post.findMany({
          where: {
            organizationId: orgId,
            integrationId: { in: redes.map(String) },
            parentPostId: null,
            deletedAt: null,
            publishDate: pieza.fecha,
            content: { in: [pieza.leyenda, pieza.titulo].filter(Boolean) },
          },
        });
        if (posts.length) {
          await this._prisma.cnsPieza
            .update({ where: { id: pieza.id }, data: { grupos: JSON.stringify([...new Set(posts.map((x) => x.group))]) } })
            .catch(() => null);
        }
      }
    }
    return posts;
  }

  private gruposDe(p: { grupos: string }): string[] {
    try {
      const g = JSON.parse(p.grupos || '[]');
      return Array.isArray(g) ? g.map(String) : [];
    } catch {
      return [];
    }
  }

  /** Edita el guion y/o la leyenda de una pieza; la leyenda también se actualiza en sus publicaciones (borrador o programada). */
  @Put('/piezas/:id')
  async editarPieza(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: { guion?: string; leyenda?: string; titulo?: string }
  ) {
    const pieza = await this._prisma.cnsPieza.findFirst({ where: { id, orgId: org.id } });
    if (!pieza) throw new NotFoundException();
    const data: { guion?: string; leyenda?: string; titulo?: string } = {};
    if (typeof body?.guion === 'string') data.guion = body.guion.slice(0, 20000);
    if (typeof body?.leyenda === 'string') data.leyenda = body.leyenda.slice(0, 5000);
    if (typeof body?.titulo === 'string' && body.titulo.trim()) data.titulo = body.titulo.trim().slice(0, 200);
    if (!Object.keys(data).length) throw new BadRequestException('No hay nada para guardar');
    const actualizada = await this._prisma.cnsPieza.update({ where: { id }, data });
    if (data.leyenda !== undefined) {
      // se buscan con la leyenda anterior (así se reconocen las piezas viejas)
      const posts = await this.postsDe(org.id, pieza);
      const ids = posts.filter((x) => x.state === 'DRAFT' || x.state === 'QUEUE').map((x) => x.id);
      if (ids.length) await this._prisma.post.updateMany({ where: { id: { in: ids } }, data: { content: data.leyenda } });
    }
    return actualizada;
  }

  /** Programa la publicación de la pieza (en todas sus redes) para la fecha y hora dadas: sale sola. */
  @Post('/piezas/:id/programar')
  async programar(@GetOrgFromRequest() org: Organization, @Param('id') id: string, @Body() body: { fecha: string; ahora?: boolean }) {
    const pieza = await this._prisma.cnsPieza.findFirst({ where: { id, orgId: org.id } });
    if (!pieza) throw new NotFoundException();
    if (pieza.estado !== 'lista') {
      throw new BadRequestException(
        pieza.estado === 'para-grabar' ? 'Primero subí el video grabado de esta pieza' : 'La pieza todavía no está lista'
      );
    }
    const ahora = body?.ahora === true;
    const fecha = ahora ? new Date() : new Date(body?.fecha || '');
    if (isNaN(fecha.getTime())) throw new BadRequestException('Elegí una fecha y hora');
    if (!ahora && fecha.getTime() < Date.now() + 2 * 60000) throw new BadRequestException('La fecha tiene que ser futura (al menos en unos minutos)');
    let posts = await this.postsDe(org.id, pieza);
    if (!posts.length) {
      // la pieza se generó cuando el cliente no tenía redes (o se borraron sus borradores): se crean con las redes de hoy
      const creados = await this.crearBorradores(org, pieza);
      if (!creados) throw new BadRequestException('Este cliente no tiene redes conectadas: conectalas y volvé a intentar');
      posts = await this.postsDe(org.id, (await this._prisma.cnsPieza.findFirst({ where: { id, orgId: org.id } }))!);
      if (!posts.length) throw new BadRequestException('No se pudieron crear los borradores de esta pieza');
    }
    let hechos = 0;
    for (const post of posts) {
      if (post.state === 'PUBLISHED') continue;
      if (post.state === 'DRAFT') {
        await this._postsService.changeDate(org.id, post.id, fecha.toISOString(), 'update');
        await this._postsService.changePostStatus(org.id, post.id, 'schedule');
      } else {
        await this._postsService.changeDate(org.id, post.id, fecha.toISOString(), 'schedule', true);
      }
      hechos++;
    }
    if (!hechos) throw new BadRequestException('Esta pieza ya se publicó');
    await this._prisma.cnsPieza.update({ where: { id }, data: { fecha } });
    return { ok: true, programadas: hechos, fecha: fecha.toISOString() };
  }

  /** Crea los borradores de la pieza en las redes que el cliente tiene conectadas ahora. */
  @Post('/piezas/:id/redes')
  async conectarRedes(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    const pieza = await this._prisma.cnsPieza.findFirst({ where: { id, orgId: org.id } });
    if (!pieza) throw new NotFoundException();
    if ((await this.postsDe(org.id, pieza)).length) return { ok: true, redes: 0, yaTenia: true };
    const creados = await this.crearBorradores(org, pieza);
    if (!creados) throw new BadRequestException('Este cliente no tiene redes conectadas todavía');
    return { ok: true, redes: creados };
  }

  private async crearBorradores(
    org: Organization,
    pieza: { id: string; customerId: string; formato: string; fecha: Date; leyenda: string; titulo: string; mediaPath: string | null; datos: string | null }
  ): Promise<number> {
    const redes = await this._prisma.integration.findMany({
      where: { organizationId: org.id, customerId: pieza.customerId, deletedAt: null, disabled: false, inBetweenSteps: false },
    });
    if (!redes.length) return 0;
    let rutas: string[] = [];
    try {
      const m = JSON.parse(pieza.datos || '{}').medios;
      rutas = Array.isArray(m) && m.length ? m : pieza.mediaPath ? [pieza.mediaPath] : [];
    } catch {
      rutas = pieza.mediaPath ? [pieza.mediaPath] : [];
    }
    const medios = rutas.length
      ? await this._prisma.media.findMany({ where: { organizationId: org.id, path: { in: rutas }, deletedAt: null } })
      : [];
    const imagen = rutas.map((r) => medios.find((x) => x.path === r)).filter(Boolean).map((x) => ({ id: x!.id, path: x!.path }));
    const grupos: string[] = [];
    for (const red of redes) {
      const grupo = makeId(10);
      await this._postsService.createPost(
        org.id,
        {
          date: new Date(Math.max(pieza.fecha.getTime(), Date.now() + 3600000)).toISOString(),
          type: 'draft',
          shortLink: false,
          tags: [],
          posts: [
            {
              integration: red,
              group: grupo,
              settings: {
                __type: red.providerIdentifier,
                ...tipoSubida(pieza.formato, red.providerIdentifier, imagen.length || 1),
              } as any,
              value: [{ content: pieza.leyenda || pieza.titulo, id: makeId(10), delay: 0, image: imagen } as any],
            },
          ],
        } as any,
        'WEB' as any,
        true
      );
      grupos.push(grupo);
    }
    await this._prisma.cnsPieza.update({
      where: { id: pieza.id },
      data: { grupos: JSON.stringify(grupos), redes: JSON.stringify(redes.map((r) => r.id)) },
    });
    return redes.length;
  }

  /** Vuelve a dibujar la imagen de una historia o un carrusel con el texto editado (y la cambia también en sus borradores). */
  @Post('/piezas/:id/regenerar')
  async regenerar(@GetOrgFromRequest() org: Organization, @Param('id') id: string, @Body() body: { guion?: string }) {
    const pieza = await this._prisma.cnsPieza.findFirst({ where: { id, orgId: org.id }, include: { customer: true } });
    if (!pieza) throw new NotFoundException();
    const esHistoria = pieza.formato === 'remotion-historia';
    if (!esHistoria && pieza.formato !== 'remotion-carrusel') throw new BadRequestException('Solo las historias y los carruseles se regeneran con el texto');
    if (!remotionDisponible()) throw new BadRequestException('El generador de imágenes no está disponible');
    const guion = typeof body?.guion === 'string' ? body.guion.slice(0, 5000) : pieza.guion;
    const lineas = guion.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lineas.length) throw new BadRequestException('Escribí el texto');
    let datos: any = {};
    try {
      datos = JSON.parse(pieza.datos || '{}');
    } catch {}
    const marca = await this._prisma.cnsMarca.findUnique({ where: { customerId: pieza.customerId } });
    const marcaVideo = {
      colorFondo: marca?.colorFondo,
      colorTexto: marca?.colorTexto,
      colorAcento: marca?.colorAcento,
      logo: urlInternaMedio(marca?.logoPath),
      fuente: urlInternaMedio(marca?.fuentePath),
      nombre: pieza.customer.name,
    };
    const tieneCierre = !!datos.cierre && lineas.length > 1;
    const cierre = tieneCierre ? lineas[lineas.length - 1] : datos.cierre || 'Escribinos';
    const medio = tieneCierre ? lineas.slice(1, -1) : lineas.slice(1);
    const comunes = { cierre, web: marca?.web || '', acento: marca?.colorAcento, marca: marcaVideo };
    let imagenes: string[];
    if (esHistoria) {
      let foto: string | undefined = datos.fotoFondo;
      if (!foto) {
        const ctx = await this.contexto(org, pieza.customerId, []);
        const n = Number((datos.fotos || [])[0]);
        const f = ctx.imagenes[n - 1] || ctx.imagenes[0];
        foto = urlInternaMedio(f?.path);
      }
      imagenes = await renderCarrusel({
        ...comunes,
        historia: true,
        titulo: lineas[0],
        textoHistoria: medio.slice(0, 2).join('\n'),
        estiloHistoria: datos.estiloHistoria,
        familiaHistoria: datos.fuenteHistoria,
        escalaHistoria: datos.tamHistoria,
        paginas: 'x',
        fotos: foto ? [foto] : [],
        tema: 'oscuro',
      });
    } else {
      const paginas = medio.slice(0, 8).map((l) => {
        const i = l.indexOf(':');
        return i > 0 ? `${l.slice(0, i).trim()} | ${l.slice(i + 1).trim()}` : `${l} | `;
      });
      if (paginas.length < 2) throw new BadRequestException('El carrusel necesita al menos 2 páginas (una por línea, "título: texto")');
      imagenes = await renderCarrusel({
        ...comunes,
        titulo: lineas[0],
        paginas: paginas.join('\n'),
        fotos: Array.isArray(datos.fotosFondo) ? datos.fotosFondo : [],
        tema: 'oscuro',
      });
    }
    const nuevos: { id: string; path: string }[] = [];
    for (const [n, img] of imagenes.entries()) {
      const archivo = await this.storage.uploadSimple(img);
      const g = await this._mediaService.saveFile(org.id, archivo.split('/').pop()!, archivo, `${pieza.titulo} (${esHistoria ? 'historia' : 'carrusel ' + (n + 1)})`.slice(0, 120));
      await this._mediaService.editMedia(org.id, g.id, { customerId: pieza.customerId });
      nuevos.push({ id: g.id, path: g.path });
    }
    // rutas anteriores, para borrarlas después de cambiar los borradores
    const anteriores = (() => {
      const m = datos.medios;
      return Array.isArray(m) && m.length ? m : pieza.mediaPath ? [pieza.mediaPath] : [];
    })() as string[];
    await this._prisma.cnsPieza.update({
      where: { id },
      data: {
        guion,
        mediaPath: nuevos[0].path,
        datos: JSON.stringify({ ...datos, ...(esHistoria ? {} : { medios: nuevos.map((m) => m.path) }) }),
      },
    });
    const posts = (await this.postsDe(org.id, pieza)).filter((x) => x.state === 'DRAFT' || x.state === 'QUEUE');
    if (posts.length) {
      await this._prisma.post.updateMany({ where: { id: { in: posts.map((x) => x.id) } }, data: { image: JSON.stringify(nuevos) } });
    }
    for (const ruta of anteriores) {
      const viejo = await this._prisma.media.findFirst({ where: { organizationId: org.id, path: ruta, deletedAt: null } });
      if (viejo) await this._mediaService.deleteMedia(org.id, viejo.id).catch(() => null);
    }
    return { ok: true, mediaPath: nuevos[0].path };
  }

  /** Guarda las imágenes que armó el editor por capas: reemplazan a las de la pieza y a las de sus borradores. */
  @Post('/piezas/:id/imagenes')
  async guardarImagenes(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: { medios?: { id: string }[]; capas?: any }
  ) {
    const pieza = await this._prisma.cnsPieza.findFirst({ where: { id, orgId: org.id } });
    if (!pieza) throw new NotFoundException();
    const ids = (Array.isArray(body?.medios) ? body.medios : []).map((m) => String(m?.id)).filter(Boolean).slice(0, 12);
    if (!ids.length) throw new BadRequestException('No hay imágenes para guardar');
    const encontrados = await this._prisma.media.findMany({ where: { id: { in: ids }, organizationId: org.id, deletedAt: null } });
    const nuevos = ids.map((i) => encontrados.find((m) => m.id === i)).filter(Boolean).map((m) => ({ id: m!.id, path: m!.path }));
    if (nuevos.length !== ids.length) throw new BadRequestException('Alguna imagen no se subió bien, probá de nuevo');
    let datos: any = {};
    try {
      datos = JSON.parse(pieza.datos || '{}');
    } catch {}
    const anteriores = (Array.isArray(datos.medios) && datos.medios.length ? datos.medios : pieza.mediaPath ? [pieza.mediaPath] : []) as string[];
    const capasTxt = body?.capas ? JSON.stringify(body.capas) : '';
    if (capasTxt.length > 400000) throw new BadRequestException('El diseño es demasiado grande');
    await this._prisma.cnsPieza.update({
      where: { id },
      data: {
        mediaPath: nuevos[0].path,
        estado: 'lista',
        datos: JSON.stringify({
          ...datos,
          ...(pieza.formato === 'remotion-carrusel' ? { medios: nuevos.map((m) => m.path) } : {}),
          ...(body?.capas ? { capas: body.capas } : {}),
        }),
      },
    });
    const posts = (await this.postsDe(org.id, pieza)).filter((x) => x.state === 'DRAFT' || x.state === 'QUEUE');
    if (posts.length) {
      await this._prisma.post.updateMany({ where: { id: { in: posts.map((x) => x.id) } }, data: { image: JSON.stringify(nuevos) } });
    }
    for (const ruta of anteriores) {
      if (nuevos.some((n) => n.path === ruta)) continue;
      const viejo = await this._prisma.media.findFirst({ where: { organizationId: org.id, path: ruta, deletedAt: null } });
      if (viejo) await this._mediaService.deleteMedia(org.id, viejo.id).catch(() => null);
    }
    return { ok: true, mediaPath: nuevos[0].path };
  }

  /** Vuelve las publicaciones de la pieza a borrador (se cancela la programación). */
  @Post('/piezas/:id/borrador')
  async aBorrador(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    const pieza = await this._prisma.cnsPieza.findFirst({ where: { id, orgId: org.id } });
    if (!pieza) throw new NotFoundException();
    const posts = (await this.postsDe(org.id, pieza)).filter((x) => x.state === 'QUEUE');
    for (const post of posts) await this._postsService.changePostStatus(org.id, post.id, 'draft');
    return { ok: true, borradores: posts.length };
  }

  /** Borra la pieza y sus borradores del calendario. */
  @Delete('/piezas/:id')
  async borrarPieza(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    const pieza = await this._prisma.cnsPieza.findFirst({ where: { id, orgId: org.id } });
    if (!pieza) throw new NotFoundException();
    const grupos = new Set<string>([...this.gruposDe(pieza), ...(await this.postsDe(org.id, pieza)).map((x) => x.group)]);
    for (const g of grupos) {
      await this._postsService.deletePost(org.id, g).catch(() => null);
    }
    await this._prisma.cnsPieza.delete({ where: { id } });
    return { ok: true };
  }

  // ---------------------------------------------------------------------------

  private async contexto(org: Organization, clienteId: string, elegidas: string[] = []) {
    const recortar = (notas: { titulo: string; contenido: string }[], maximo: number) => {
      let total = 0;
      const partes: string[] = [];
      for (const n of notas) {
        const bloque = `## ${n.titulo}\n${n.contenido}`;
        if (total + bloque.length > maximo) {
          if (maximo - total > 2000) partes.push(bloque.slice(0, maximo - total) + '\n[...]');
          break;
        }
        partes.push(bloque);
        total += bloque.length;
      }
      return partes.join('\n\n');
    };
    const metodo = await this._prisma.cnsNota.findMany({
      where: { orgId: org.id, customerId: null, usarEnIa: true },
      orderBy: { orden: 'asc' },
    });
    const delCliente = await this._prisma.cnsNota.findMany({
      where: { orgId: org.id, customerId: clienteId, usarEnIa: true },
      orderBy: { orden: 'asc' },
    });
    const fotos = await this._prisma.media.findMany({
      where: { organizationId: org.id, customerId: clienteId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 60,
    });
    const esImagen = (f: { path: string }) => !/\.(mp4|mov|webm|m4v)$/i.test(f.path);
    // si se eligieron imágenes de la biblioteca, se usan solo esas (en el orden elegido)
    const delegidas = elegidas.length
      ? (await this._prisma.media.findMany({ where: { id: { in: elegidas }, organizationId: org.id, customerId: clienteId, deletedAt: null } }))
          .filter(esImagen)
          .sort((a, b) => elegidas.indexOf(a.id) - elegidas.indexOf(b.id))
      : [];
    const imagenes = delegidas.length ? delegidas : fotos.filter(esImagen).slice(0, 30);
    return {
      metodo: recortar(metodo, 45000),
      fichas: recortar(delCliente.filter((n) => n.tipo === 'ficha'), 15000),
      // Los ejemplos pesaban 20.000 caracteres en cada plan: con 8.000 alcanza para copiar el estilo sin gastar de más
      ejemplos: recortar(delCliente.filter((n) => n.tipo !== 'ficha'), 8000),
      imagenes,
    };
  }

  private async generar(
    org: Organization,
    p: Plan,
    planId: string,
    cliente: { id: string; name: string },
    redes: any[],
    op: { desde: string; semanas: number; porSemana: number; indicaciones: string; generarVideos: boolean; duracion: number; velocidad: number; imagenes: string[]; tipos: Tipo[]; estiloHistoria: string; fuenteHistoria: string; tamHistoria: number }
  ) {
    const marca = await this._prisma.cnsMarca.findUnique({ where: { customerId: cliente.id } });
    const ctx = await this.contexto(org, cliente.id, op.imagenes);
    const total = op.semanas * op.porSemana;
    const hasta = new Date(new Date(op.desde + 'T12:00:00Z').getTime() + (op.semanas * 7 - 1) * 86400000)
      .toISOString()
      .slice(0, 10);

    // 1) El plan, escrito por la IA con el método y el material del cliente
    p.etapa = 'la IA está armando el plan';
    p.progreso = 8;
    const respuesta = await this.openai.chat.completions.create({
      model: MODELO(),
      response_format: { type: 'json_object' },
      temperature: 0.8,
      // Un plan chico no necesita el máximo: se pide lo que hace falta (unos 900 tokens por pieza) con tope de 12.000
      max_tokens: Math.min(16000, 2500 + total * (900 + (op.duracion > 45 ? Math.round(op.duracion * 4) : 0))),
      messages: [
        {
          role: 'system',
          content:
            'Sos el estratega de contenido de Código Norte Soluciones (CNS). Armás planes y guiones para redes de sus clientes ' +
            'siguiendo AL PIE DE LA LETRA el método y las reglas que te paso (no inventar datos, cifras, casos ni promesas; marcar [dato] si falta algo; ' +
            'español rioplatense; un objetivo y un CTA por pieza; mezcla de 2 piezas de comunidad por cada 1 de venta; ganchos del banco adaptados).\n\n' +
            'Para cada pieza elegí el formato:\n' +
            '- "remotion-texto": un reel de texto animado (gancho + 3 a 6 frases cortas + cierre). Para tips, listas, mitos, preguntas, frases, promociones.\n' +
            '- "remotion-fotos": fotos del cliente con un texto en cada una (solo si hay fotos en su biblioteca; indicá los números de las fotos).\n' +
            '- "remotion-carrusel": un carrusel de imágenes (portada con el gancho, de 3 a 6 páginas con una idea cada una y cierre). Para guías, listas, pasos, comparaciones, mitos y datos para guardar. En "paginas" va {"titulo": máximo 4 palabras, "texto": una frase de máximo 14 palabras}.\n' +
            '- "publicacion": una publicación del feed con la foto (o las fotos) del cliente tal cual, sin armar video ni diseño. En "fotos" poné el número de 1 a 5 imágenes (de la lista) y en "leyenda" la descripción completa para publicar, escrita mirando la imagen.\n' +
            '- "grabar": necesita a una persona en cámara (opinión, historia, detrás de escena, demo). Escribí el guion para grabar segundo a segundo ' +
            '(gancho A y B, qué se dice, qué se muestra, texto en pantalla, CTA).\n' +
            (pixabayActivo()
              ? 'Para cada pieza de remotion agregá "busqueda": 2 o 3 palabras en español para buscar en Pixabay un video de fondo (remotion-texto) o fotos de stock (remotion-fotos sin fotos del cliente) que acompañen el tema, concretas y visuales (por ejemplo "cafetería", "oficina moderna", "manos escribiendo"), sin marcas ni personas famosas. En "busquedas" poné 3 o 4 búsquedas distintas, una por escena, para que el video cambie de imagen con cada frase.\n'
              : '') +
            'Preferí remotion cuando la pieza funcione sin persona; usá "grabar" cuando la cara y la voz sean la clave.\n\n' +
            'Respondé SOLO un JSON: {"piezas": [{"fecha": "YYYY-MM-DD", "hora": "HH:MM", "titulo": "...", "objetivo": "conocer|confiar|consultar", ' +
            '"formato": "remotion-texto|remotion-fotos|remotion-carrusel|publicacion|grabar", "gancho": "...", "frases": ["..."], "fotos": [1,2,3], "textos_fotos": ["..."], "paginas": [{"titulo": "...", "texto": "..."}], ' +
            '"busqueda": "...", "busquedas": ["...", "...", "..."], "cierre": "...", "guion": "...", "leyenda": "texto para publicar con el video, con CTA y hashtags si corresponde"}]}. ' +
            'Las frases y textos en pantalla: cortas (máximo 8 palabras), sin emojis. ' +
            'ORTOGRAFÍA OBLIGATORIA: todo el texto en español rioplatense correcto, con TODAS las tildes y acentos (á é í ó ú), la ñ, la diéresis (ü) y los signos de apertura ¿ ¡ (por ejemplo "Café", "Cómo", "Atención", "¿Querés?"); nunca los omitas ni los reemplaces, porque el texto también se lee en voz alta. TONO: cercano, canchero y natural, como hablaría un argentino joven con un amigo (voseo, frases cortas y con ritmo, sin sonar a locutor ni a publicidad acartonada).',
        },
        {
          role: 'user',
          content:
            `# MÉTODO Y REGLAS (para todos los clientes)\n${ctx.metodo}\n\n` +
            `# CLIENTE: ${cliente.name}\n## Ficha\n${ctx.fichas || '(sin ficha: no inventes datos del negocio)'}\n\n` +
            `## Material anterior (ejemplos de su contenido, para mantener estilo sin repetir)\n${ctx.ejemplos || '(sin ejemplos)'}\n\n` +
            `## Marca\nTono: ${marca?.tono || '(sin definir)'}\nWeb o usuario: ${marca?.web || '(sin definir)'}\n\n` +
            `## Fotos en su biblioteca\n${
              ctx.imagenes.length
                ? ctx.imagenes.map((f, i) => `${i + 1}. ${f.originalName || f.name}${f.alt ? ` — ${f.alt}` : ''}`).join('\n')
                : '(no hay fotos: no uses "remotion-fotos")'
            }\n\n` +
            (redes.length
              ? `## Redes donde se publica\n${redes.map((r) => `${r.providerIdentifier} (${r.name})`).join(', ')}\n\n`
              : '## Redes\nTodavía no hay redes conectadas: pensá el contenido para Instagram, Facebook y TikTok en general.\n\n') +
            (op.indicaciones ? `## Indicaciones de este plan\n${op.indicaciones}\n\n` : '') +
            `Armá ${total} piezas entre ${op.desde} y ${hasta} (${op.porSemana} por semana, repartidas en días distintos, en horarios buenos para esas redes).` +
            (op.generarVideos ? '' : ' Esta vez NO se generan videos: todas las piezas tienen que ser "grabar".') +
            ` TIPOS DE CONTENIDO DE ESTE PLAN (obligatorio): ${op.tipos.map((t) => t.toUpperCase()).join(', ')}. Usá ÚNICAMENTE estos formatos: ${op.tipos.flatMap((t) => FORMATOS_DE[t]).map((f) => '"' + f + '"').join(', ')}${op.tipos.length > 1 ? '; repartí las piezas en partes parecidas entre los tipos' : ''}.` +
            (op.tipos.includes('publicaciones')
              ? ' "publicacion" = foto(s) de la biblioteca publicadas tal cual. Cada pieza usa imágenes DISTINTAS (repartilas entre las piezas, una o dos por publicación; si hay más de una, se sube como carrusel). "leyenda" tiene que ser la descripción lista para publicar: 2 a 4 párrafos cortos que hablen de lo que SE VE en la imagen, con un gancho en la primera línea, un CTA y hashtags. "gancho" es una frase corta con la idea de la publicación. Si no hay imágenes en la lista no se puede hacer publicaciones.'
              : '') +
            (op.tipos.includes('historias')
              ? ' "remotion-historia" = una historia vertical de unos 10 segundos para Instagram o Facebook: "gancho" + 1 o 2 "frases" muy cortas (máximo 6 palabras) + "cierre"; sirve para avisos, promos del día, preguntas, recordatorios y novedades.' +
                (op.imagenes.length
                  ? ' Las historias se arman con las imágenes elegidas de la biblioteca: en "fotos" poné el número de 1 o 2 imágenes (de la lista de imágenes) y en "textos_fotos" un texto cortísimo (máximo 6 palabras) para cada una.'
                  : ' No lleva fotos ni páginas.')
              : '') +
            (op.generarVideos && op.duracion && op.duracion <= 60 ? ` Los videos de Remotion tienen que durar unos ${op.duracion} segundos: ajustá la cantidad de frases y fotos a ese largo.` : '') +
            (op.duracion ? ` Los guiones "grabar" tienen que durar unos ${op.duracion} segundos hablados (unas ${Math.round(op.duracion * 2.5)} palabras, a ritmo natural): ajustá el largo del guion a eso, ni más corto ni más largo.` : ''),
        },
      ],
    });
    let piezas: PiezaIA[] = [];
    try {
      piezas = (JSON.parse(respuesta.choices[0]?.message?.content || '{}').piezas || []).slice(0, total + 2);
    } catch {
      throw new Error('La IA no devolvió un plan válido, probá de nuevo');
    }
    if (!piezas.length) throw new Error('La IA no devolvió piezas');
    p.piezas = piezas.length;

    const marcaVideo = {
      colorFondo: marca?.colorFondo,
      colorTexto: marca?.colorTexto,
      colorAcento: marca?.colorAcento,
      logo: urlInternaMedio(marca?.logoPath),
      fuente: urlInternaMedio(marca?.fuentePath),
      nombre: cliente.name,
    };

    // 2) Cada pieza: video con Remotion (si se puede) + un borrador por red
    for (const [i, pz] of piezas.entries()) {
      p.etapa = `pieza ${i + 1} de ${piezas.length}: ${pz.titulo}`.slice(0, 120);
      p.progreso = 15 + Math.round((i / piezas.length) * 83);
      const fecha = new Date(`${pz.fecha}T${/^\d{2}:\d{2}$/.test(pz.hora || '') ? pz.hora : '19:00'}:00${ZONA}`);
      const fechaOk = isNaN(fecha.getTime()) ? new Date(Date.now() + (i + 1) * 86400000) : fecha;
      let formato = pz.formato;
      const permitidos = op.tipos.flatMap((t) => FORMATOS_DE[t]);
      if (!permitidos.includes(formato)) formato = permitidos[0] as PiezaIA['formato'];
      const hayStock = pixabayActivo() && !!pz.busqueda?.trim();
      if (formato === 'remotion-fotos' && !hayStock && (ctx.imagenes.length < 2 || !(pz.fotos || []).length)) formato = 'remotion-texto';
      if (formato === 'remotion-carrusel' && (pz.paginas || []).length < 2) formato = 'remotion-texto';
      const historiaConImagen = formato === 'remotion-historia' && op.imagenes.length > 0;
      if (formato === 'publicacion' && !ctx.imagenes.length) formato = 'grabar';
      if (!op.generarVideos && !historiaConImagen && formato !== 'grabar' && formato !== 'remotion-carrusel' && formato !== 'publicacion') formato = 'grabar';

      const pieza = await this._prisma.cnsPieza.create({
        data: {
          orgId: org.id,
          customerId: cliente.id,
          plan: planId,
          fecha: fechaOk,
          formato,
          estado: formato === 'grabar' ? 'para-grabar' : 'generando',
          titulo: String(pz.titulo || 'Pieza').slice(0, 200),
          objetivo: pz.objetivo || null,
          guion:
            formato === 'grabar'
              ? String(pz.guion || '')
              : formato === 'publicacion'
              ? String(pz.gancho || pz.titulo || '')
              : [pz.gancho, ...(pz.frases || pz.textos_fotos || (pz.paginas || []).map((x) => `${x.titulo}: ${x.texto || ''}`)), pz.cierre].filter(Boolean).join('\n'),
          leyenda: String(pz.leyenda || ''),
          datos: JSON.stringify(pz),
          redes: JSON.stringify(redes.map((r) => r.id)),
        },
      });

      let media: { id: string; path: string } | null = null;
      const medios: { id: string; path: string }[] = [];
      // material de stock bajado para armar esta pieza: se borra apenas el video queda listo (queda solo el video)
      const descargados: { id: string; path: string }[] = [];
      if (formato !== 'grabar') {
        try {
          // Pixabay: lo que se usa se descarga a nuestro almacenamiento y queda en la biblioteca del cliente
          const traerDePixabay = async (tipo: 'imagen' | 'video', cuantos: number, termino?: string) => {
            const lista = (await buscarPixabay(tipo, termino || pz.busqueda || '', { orientacion: 'vertical', cantidad: 12 }).catch(() => [])).slice(0, cuantos);
            const traidos: { url: string; seg?: number }[] = [];
            for (const it of lista) {
              try {
                const archivo = await this.storage.uploadSimple(it.url);
                const g = await this._mediaService.saveFile(org.id, archivo.split('/').pop()!, archivo, `Pixabay · ${it.tags}`.slice(0, 120));
                await this._mediaService.editMedia(org.id, g.id, { customerId: cliente.id });
                descargados.push({ id: g.id, path: g.path });
                traidos.push({ url: urlInternaMedio(g.path)!, seg: it.duracion });
              } catch {}
            }
            return traidos;
          };
          const avance = (pr: number) => {
            p.progreso = Math.max(p.progreso, Math.min(99, 15 + Math.round(((i + Math.min(100, pr) / 100) / piezas.length) * 83)));
          };
          const comunes = { cierre: pz.cierre || 'Escribinos', web: marca?.web || '', acento: marca?.colorAcento, marca: marcaVideo, velocidad: op.velocidad, duracion: op.duracion ? String(op.duracion) : undefined };
          let fotosPlan = (pz.fotos || [])
            .map((n) => ctx.imagenes[Number(n) - 1])
            .filter(Boolean)
            .slice(0, 6)
            .map((f) => urlInternaMedio(f!.path));
          if (formato === 'remotion-historia' && op.imagenes.length && !fotosPlan.length) {
            const n = Math.min(2, ctx.imagenes.length);
            fotosPlan = Array.from({ length: n }, (_, k) => ctx.imagenes[(i * n + k) % ctx.imagenes.length]).filter(Boolean).map((f) => urlInternaMedio(f!.path));
          }
          let fotosFondo: string[] = [];
          const historiaFotos = formato === 'remotion-historia' && fotosPlan.length > 0;
          if (formato === 'remotion-fotos' && hayStock) {
            // fotos y videos mezclados: si faltan fotos se completan con stock, y se intercalan 2 clips de video
            if (fotosPlan.length < 2) {
              fotosPlan = (await traerDePixabay('imagen', 3)).map((x) => x.url);
              if (fotosPlan.length < 2) throw new Error('No se encontraron fotos en Pixabay para este tema');
            }
            const clipsMezcla = (await traerDePixabay('video', 2)).map((x) => x.url);
            const mezcla: string[] = [];
            for (let k = 0; mezcla.length < 6 && (k < fotosPlan.length || k < clipsMezcla.length); k++) {
              if (k < fotosPlan.length) mezcla.push(fotosPlan[k]);
              if (k < clipsMezcla.length && mezcla.length < 6) mezcla.push(clipsMezcla[k]);
            }
            fotosPlan = mezcla;
          }
          // varios clips: uno por cada búsqueda (si la IA no dio varias, se usa la principal)
          const terminos = [...new Set([...(pz.busquedas || []), pz.busqueda || ''].map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 4);
          const clips: { url: string; seg?: number }[] = [];
          if ((formato === 'remotion-texto' || (formato === 'remotion-historia' && !historiaFotos)) && hayStock) {
            for (const t of terminos) {
              const c = (await traerDePixabay('video', 1, t))[0];
              if (c) clips.push(c);
            }
          }
          if (formato === 'publicacion') {
            // las fotos del cliente tal cual: no se renderiza nada
            let elegidasPz = (pz.fotos || []).map((n) => ctx.imagenes[Number(n) - 1]).filter(Boolean).slice(0, 5);
            if (!elegidasPz.length) elegidasPz = [ctx.imagenes[i % ctx.imagenes.length]];
            for (const f of elegidasPz) medios.push({ id: f!.id, path: f!.path });
            media = medios[0];
            await this._prisma.cnsPieza.update({
              where: { id: pieza.id },
              data: { datos: JSON.stringify({ ...pz, medios: medios.map((m) => m.path) }) },
            });
            p.videos++;
          } else if (formato === 'remotion-carrusel') {
            fotosFondo = fotosPlan.length ? fotosPlan : hayStock ? (await traerDePixabay('imagen', 3)).map((x) => x.url) : [];
            const imagenes = await renderCarrusel({
              ...comunes,
              titulo: pz.gancho,
              paginas: (pz.paginas || []).slice(0, 8).map((x) => `${x.titulo} | ${x.texto || ''}`).join('\n'),
              fotos: fotosFondo,
              tema: 'oscuro',
            });
            for (const [n, img] of imagenes.entries()) {
              const archivo = await this.storage.uploadSimple(img);
              const g = await this._mediaService.saveFile(org.id, archivo.split('/').pop()!, archivo, `${pz.titulo} (carrusel ${n + 1})`.slice(0, 120));
              await this._mediaService.editMedia(org.id, g.id, { customerId: cliente.id });
              medios.push({ id: g.id, path: g.path });
            }
            media = medios[0];
            await this._prisma.cnsPieza.update({
              where: { id: pieza.id },
              data: { datos: JSON.stringify({ ...pz, medios: medios.map((m) => m.path), fotosFondo }) },
            });
          } else if (historiaFotos) {
            // una historia a partir de una imagen sale como imagen 9:16, no como video
            const [img] = await renderCarrusel({
              ...comunes,
              historia: true,
              titulo: pz.gancho,
              textoHistoria: (pz.textos_fotos?.length ? pz.textos_fotos : pz.frases || []).slice(0, 2).join('\n'),
              estiloHistoria: op.estiloHistoria,
              familiaHistoria: op.fuenteHistoria,
              escalaHistoria: op.tamHistoria,
              paginas: 'x',
              fotos: fotosPlan.slice(0, 1),
              tema: 'oscuro',
            });
            const archivo = await this.storage.uploadSimple(img);
            const g = await this._mediaService.saveFile(org.id, archivo.split('/').pop()!, archivo, `${pz.titulo} (historia)`.slice(0, 120));
            await this._mediaService.editMedia(org.id, g.id, { customerId: cliente.id });
            media = { id: g.id, path: g.path };
            await this._prisma.cnsPieza.update({ where: { id: pieza.id }, data: { datos: JSON.stringify({ ...pz, fotoFondo: fotosPlan[0], estiloHistoria: op.estiloHistoria, fuenteHistoria: op.fuenteHistoria, tamHistoria: op.tamHistoria }) } });
          } else {
          const video =
            formato === 'remotion-fotos'
              ? await renderRemotion('fotos-con-texto', 'vertical', {
                  ...comunes,
                  titulo: pz.gancho,
                  fotos: fotosPlan.slice(0, 6),
                  textos: (pz.textos_fotos?.length ? pz.textos_fotos : pz.frases || []).join('\n'),
                }, avance)
              : await renderRemotion('reel-texto', 'vertical', {
                  ...comunes,
                  ...(formato === 'remotion-historia' ? { duracion: '10' } : {}),
                  gancho: pz.gancho,
                  frases: (pz.frases || []).slice(0, formato === 'remotion-historia' ? 2 : undefined).join('\n'),
                  tema: 'oscuro',
                  fondos: clips.map((c) => ({ url: c.url })),
                }, avance);
          const archivo = await this.storage.uploadSimple(video);
          const guardado = await this._mediaService.saveFile(org.id, archivo.split('/').pop()!, archivo, `${pz.titulo} (plan)`);
          await this._mediaService.editMedia(org.id, guardado.id, { customerId: cliente.id });
          media = { id: guardado.id, path: guardado.path };
          p.videos++;
          }
        } catch (e: any) {
          await this._prisma.cnsPieza.update({
            where: { id: pieza.id },
            data: { estado: 'para-grabar', formato: 'grabar', error: `No se pudo generar el video: ${String(e?.message || e).slice(0, 200)}` },
          });
        } finally {
          for (const d of descargados) {
            await this._mediaService.deleteMedia(org.id, d.id).catch(() => null);
            await this.storage.removeFile(d.path).catch(() => null);
          }
        }
      }

      const grupos: string[] = [];
      for (const red of redes) {
        const grupo = makeId(10);
        await this._postsService.createPost(
          org.id,
          {
            date: fechaOk.toISOString(),
            type: 'draft',
            shortLink: false,
            tags: [],
            posts: [
              {
                integration: red,
                group: grupo,
                settings: {
                  __type: red.providerIdentifier,
                  ...tipoSubida(formato, red.providerIdentifier, medios.length || 1),
                } as any,
                value: [
                  {
                    content: pz.leyenda || pz.titulo,
                    id: makeId(10),
                    delay: 0,
                    image: medios.length ? medios.map((m) => ({ id: m.id, path: m.path })) : media ? [{ id: media.id, path: media.path }] : [],
                  } as any,
                ],
              },
            ],
          } as any,
          'WEB' as any,
          // sin esto Postiz cambia el grupo y la pieza pierde sus publicaciones
          true
        );
        grupos.push(grupo);
      }
      await this._prisma.cnsPieza.update({
        where: { id: pieza.id },
        data: {
          grupos: JSON.stringify(grupos),
          ...(media ? { mediaPath: media.path, estado: 'lista' } : {}),
        },
      });
    }

    p.estado = 'listo';
    p.etapa = 'listo';
    p.progreso = 100;
  }
}
