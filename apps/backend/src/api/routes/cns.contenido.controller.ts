import {
  Req,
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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { mkdirSync, unlinkSync, writeFileSync } from 'fs';
import { randomUUID } from 'crypto';
import { ApiTags } from '@nestjs/swagger';
import { Organization } from '@prisma/client';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { ClienteActivo } from '@gitroom/backend/api/routes/cns.cliente.activo';
import { PrismaService } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

/**
 * CNS: clientes, kit de marca y cerebro de contenido.
 * - Los clientes son los "customers" de Postiz (los grupos de redes del calendario).
 * - El kit de marca (colores, logo, web, tono) lo usan las plantillas de Remotion y la IA.
 * - El cerebro: notas de método (generales) y fichas/material de cada cliente, que la IA usa para generar.
 */
const COLOR = /^#[0-9a-fA-F]{6}$/;

@ApiTags('CNS')
@Controller('/cns')
export class CnsContenidoController {
  constructor(private _prisma: PrismaService) {}

  private async cliente(org: Organization, id: string) {
    const c = await this._prisma.customer.findFirst({
      where: { id, orgId: org.id, deletedAt: null },
    });
    if (!c) {
      throw new NotFoundException('Cliente no encontrado');
    }
    return c;
  }

  // ---------------- Clientes y marca ----------------

  @Get('/clientes')
  async clientes(
    @GetOrgFromRequest() org: Organization,
    @ClienteActivo() activo: string | null,
    @Query('todos') todos?: string,
    @Req() req?: any
  ) {
    const suyos: string[] | undefined = req?.clientesPermitidos;
    // con un cliente elegido en el logo, las pantallas solo ven ese (el selector del logo pide ?todos=1)
    const lista = await this._prisma.customer.findMany({
      where: { orgId: org.id, deletedAt: null, ...(activo && !todos ? { id: activo } : suyos ? { id: { in: suyos } } : {}) },
      orderBy: { name: 'asc' },
      include: {
        cnsMarca: true,
        _count: { select: { media: { where: { deletedAt: null } }, integrations: { where: { deletedAt: null } } } },
      },
    });
    return lista.map((c) => ({
      id: c.id,
      nombre: c.name,
      marca: c.cnsMarca,
      medios: c._count.media,
      redes: c._count.integrations,
    }));
  }

  @Post('/clientes')
  async crearCliente(@GetOrgFromRequest() org: Organization, @Body('nombre') nombre: string) {
    const limpio = String(nombre || '').trim().slice(0, 80);
    if (!limpio) {
      throw new BadRequestException('Falta el nombre');
    }
    const existe = await this._prisma.customer.findFirst({
      where: { orgId: org.id, name: limpio, deletedAt: null },
    });
    if (existe) {
      return { id: existe.id, nombre: existe.name };
    }
    const c = await this._prisma.customer.create({ data: { orgId: org.id, name: limpio } });
    return { id: c.id, nombre: c.name };
  }

  @Get('/clientes/:id/marca')
  async marca(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    await this.cliente(org, id);
    return (await this._prisma.cnsMarca.findUnique({ where: { customerId: id } })) || null;
  }

  /** Tipografía de la marca (TTF u OTF): la usan los videos de Remotion y los subtítulos. */
  @Post('/clientes/:id/fuente')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 4 * 1024 * 1024 } }))
  async subirFuente(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File
  ) {
    await this.cliente(org, id);
    if (!file?.buffer?.length) throw new BadRequestException('Elegí un archivo de fuente');
    const firma = file.buffer.subarray(0, 4).toString('latin1');
    const ext = firma === 'OTTO' ? 'otf' : firma === '\x00\x01\x00\x00' || firma === 'true' ? 'ttf' : null;
    if (!ext) throw new BadRequestException('La fuente tiene que ser .ttf u .otf');
    const dir = (process.env.UPLOAD_DIRECTORY || '/uploads') + '/cns-fuentes';
    mkdirSync(dir, { recursive: true });
    const nombreArchivo = `${randomUUID()}.${ext}`;
    writeFileSync(`${dir}/${nombreArchivo}`, file.buffer);
    const anterior = await this._prisma.cnsMarca.findUnique({ where: { customerId: id } });
    this.borrarArchivoFuente(anterior?.fuentePath);
    const data = {
      fuenteNombre: String(file.originalname || 'Tipografía').replace(/\.(ttf|otf)$/i, '').slice(0, 80),
      fuentePath: `${(process.env.FRONTEND_URL || '').replace(/\/$/, '')}/uploads/cns-fuentes/${nombreArchivo}`,
    };
    return this._prisma.cnsMarca.upsert({ where: { customerId: id }, create: { customerId: id, ...data }, update: data });
  }

  @Delete('/clientes/:id/fuente')
  async quitarFuente(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    await this.cliente(org, id);
    const m = await this._prisma.cnsMarca.findUnique({ where: { customerId: id } });
    if (!m) return { ok: true };
    this.borrarArchivoFuente(m.fuentePath);
    return this._prisma.cnsMarca.update({ where: { customerId: id }, data: { fuenteNombre: null, fuentePath: null } });
  }

  private borrarArchivoFuente(path?: string | null) {
    const m = /\/uploads\/cns-fuentes\/([0-9a-f-]{36}\.(ttf|otf))$/.exec(path || '');
    if (!m) return;
    try {
      unlinkSync(`${process.env.UPLOAD_DIRECTORY || '/uploads'}/cns-fuentes/${m[1]}`);
    } catch {
      // ya no estaba
    }
  }

  @Put('/clientes/:id/marca')
  async guardarMarca(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body()
    body: {
      colorFondo?: string;
      colorTexto?: string;
      colorAcento?: string;
      logoPath?: string | null;
      web?: string;
      tono?: string;
      // cómo se editan sus videos
      video?: {
        estilo?: string;
        posicion?: string;
        karaoke?: boolean;
        gancho?: boolean;
        cierre?: boolean;
        cierreTexto?: string;
        subtitulos?: boolean;
        colorTexto?: string;
        resaltado?: string;
        musica?: string;
        musicaVolumen?: number;
      };
    }
  ) {
    await this.cliente(org, id);
    const data: any = {};
    if (body.video && typeof body.video === 'object') {
      const v = body.video;
      data.video = JSON.stringify({
        estilo: String(v.estilo || 'clasico').slice(0, 40),
        posicion: ['abajo', 'centro', 'arriba'].includes(String(v.posicion)) ? v.posicion : 'abajo',
        karaoke: v.karaoke !== false,
        gancho: v.gancho !== false,
        cierre: v.cierre !== false,
        cierreTexto: String(v.cierreTexto || 'Escribinos').slice(0, 80),
        subtitulos: v.subtitulos !== false,
        colorTexto: /^#[0-9a-fA-F]{6}$/.test(String(v.colorTexto || '')) ? v.colorTexto : '',
        resaltado: /^#[0-9a-fA-F]{6}$/.test(String(v.resaltado || '')) ? v.resaltado : '',
        musica: String(v.musica || 'Automática').slice(0, 60),
        musicaVolumen: Math.max(0, Math.min(100, Math.round(Number(v.musicaVolumen ?? 40) || 0))),
      });
    }
    for (const k of ['colorFondo', 'colorTexto', 'colorAcento'] as const) {
      if (body[k] !== undefined) {
        if (!COLOR.test(String(body[k]))) throw new BadRequestException(`Color inválido: ${k}`);
        data[k] = String(body[k]).toLowerCase();
      }
    }
    if (body.logoPath !== undefined) data.logoPath = body.logoPath ? String(body.logoPath).slice(0, 500) : null;
    if (body.web !== undefined) data.web = String(body.web).slice(0, 120);
    if (body.tono !== undefined) data.tono = String(body.tono).slice(0, 2000);
    return this._prisma.cnsMarca.upsert({
      where: { customerId: id },
      create: { customerId: id, ...data },
      update: data,
    });
  }

  // ---------------- Cerebro de contenido ----------------

  /** cliente = "general" (método) o el id de un cliente. Sin parámetro: todas. */
  @Get('/cerebro')
  async notas(
    @GetOrgFromRequest() org: Organization,
    @ClienteActivo() activo: string | null,
    @Query('cliente') cliente?: string
  ) {
    const notas = await this._prisma.cnsNota.findMany({
      where: {
        orgId: org.id,
        ...(cliente === 'general'
          ? { customerId: null }
          : cliente
          ? { customerId: cliente }
          : activo
          ? { OR: [{ customerId: null }, { customerId: activo }] }
          : {}),
      },
      orderBy: [{ orden: 'asc' }, { titulo: 'asc' }],
      select: { id: true, titulo: true, tipo: true, usarEnIa: true, orden: true, customerId: true, updatedAt: true, contenido: true },
    });
    return notas.map(({ contenido, ...n }) => ({ ...n, largo: contenido.length }));
  }

  @Get('/cerebro/:id')
  async nota(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    const n = await this._prisma.cnsNota.findFirst({ where: { id, orgId: org.id } });
    if (!n) throw new NotFoundException();
    return n;
  }

  @Post('/cerebro')
  async crearNota(
    @GetOrgFromRequest() org: Organization,
    @Body() body: { titulo: string; tipo?: string; contenido?: string; customerId?: string | null; usarEnIa?: boolean }
  ) {
    if (!body?.titulo?.trim()) throw new BadRequestException('Falta el título');
    if (body.customerId) await this.cliente(org, body.customerId);
    return this._prisma.cnsNota.create({
      data: {
        orgId: org.id,
        customerId: body.customerId || null,
        titulo: body.titulo.trim().slice(0, 200),
        tipo: ['metodo', 'ficha', 'ejemplo'].includes(String(body.tipo)) ? String(body.tipo) : 'metodo',
        contenido: String(body.contenido || '').slice(0, 200000),
        usarEnIa: body.usarEnIa !== false,
      },
    });
  }

  @Put('/cerebro/:id')
  async editarNota(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string,
    @Body() body: { titulo?: string; tipo?: string; contenido?: string; usarEnIa?: boolean; orden?: number }
  ) {
    const n = await this._prisma.cnsNota.findFirst({ where: { id, orgId: org.id } });
    if (!n) throw new NotFoundException();
    return this._prisma.cnsNota.update({
      where: { id },
      data: {
        ...(body.titulo !== undefined ? { titulo: String(body.titulo).slice(0, 200) } : {}),
        ...(body.tipo !== undefined && ['metodo', 'ficha', 'ejemplo'].includes(body.tipo) ? { tipo: body.tipo } : {}),
        ...(body.contenido !== undefined ? { contenido: String(body.contenido).slice(0, 200000) } : {}),
        ...(body.usarEnIa !== undefined ? { usarEnIa: !!body.usarEnIa } : {}),
        ...(body.orden !== undefined ? { orden: Number(body.orden) || 0 } : {}),
      },
    });
  }

  @Delete('/cerebro/:id')
  async borrarNota(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    const n = await this._prisma.cnsNota.findFirst({ where: { id, orgId: org.id } });
    if (!n) throw new NotFoundException();
    await this._prisma.cnsNota.delete({ where: { id } });
    return { ok: true };
  }

  /** Carga inicial desde el cerebro de Obsidian: no pisa notas que ya existan con el mismo título y cliente. */
  @Post('/cerebro/importar')
  async importar(
    @GetOrgFromRequest() org: Organization,
    @Body()
    body: { notas: { titulo: string; tipo: string; contenido: string; cliente?: string | null; usarEnIa?: boolean; orden?: number }[] }
  ) {
    let creadas = 0;
    let salteadas = 0;
    for (const n of (body?.notas || []).slice(0, 300)) {
      let customerId: string | null = null;
      if (n.cliente) {
        const existente = await this._prisma.customer.findFirst({
          where: { orgId: org.id, name: n.cliente, deletedAt: null },
        });
        customerId = (existente || (await this._prisma.customer.create({ data: { orgId: org.id, name: n.cliente } }))).id;
      }
      const ya = await this._prisma.cnsNota.findFirst({ where: { orgId: org.id, customerId, titulo: n.titulo } });
      if (ya) {
        salteadas++;
        continue;
      }
      await this._prisma.cnsNota.create({
        data: {
          orgId: org.id,
          customerId,
          titulo: String(n.titulo).slice(0, 200),
          tipo: ['metodo', 'ficha', 'ejemplo'].includes(n.tipo) ? n.tipo : 'metodo',
          contenido: String(n.contenido || '').slice(0, 200000),
          usarEnIa: n.usarEnIa !== false,
          orden: Number(n.orden) || 0,
        },
      });
      creadas++;
    }
    return { creadas, salteadas };
  }
}
