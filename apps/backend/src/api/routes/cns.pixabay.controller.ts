import { BadRequestException, Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization } from '@prisma/client';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { ClienteActivo } from '@gitroom/backend/api/routes/cns.cliente.activo';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import {
  buscarPixabay,
  esUrlPixabay,
  pixabayActivo,
  PixabayTipo,
} from '@gitroom/nestjs-libraries/videos/pixabay/pixabay';

/** CNS: buscar imágenes y videos en Pixabay e importarlos a la Biblioteca (la clave nunca llega al navegador). */
@ApiTags('CNS')
@Controller('/cns/pixabay')
export class CnsPixabayController {
  private storage = UploadFactory.createStorage();
  constructor(private _mediaService: MediaService) {}

  @Get('/estado')
  estado() {
    return { activo: pixabayActivo() };
  }

  @Get('/buscar')
  async buscar(
    @Query('tipo') tipo: string,
    @Query('q') q: string,
    @Query('page') page?: string,
    @Query('orientacion') orientacion?: string
  ) {
    if (!pixabayActivo()) throw new BadRequestException('Pixabay no está configurado en el servidor');
    if (!q?.trim()) return { resultados: [] };
    try {
      const resultados = await buscarPixabay(tipo === 'video' ? 'video' : 'imagen', q, {
        pagina: Number(page) || 1,
        orientacion: orientacion === 'vertical' || orientacion === 'horizontal' ? orientacion : undefined,
      });
      return { resultados };
    } catch (e: any) {
      throw new BadRequestException(String(e?.message || e));
    }
  }

  /** Descarga el archivo de Pixabay a nuestro almacenamiento y lo deja en la Biblioteca (en el cliente activo). */
  @Post('/importar')
  async importar(
    @GetOrgFromRequest() org: Organization,
    @ClienteActivo() activo: string | null,
    @Body() body: { tipo?: PixabayTipo; url?: string; id?: number; tags?: string; autor?: string }
  ) {
    if (!body?.url || !esUrlPixabay(body.url)) throw new BadRequestException('Archivo no válido');
    try {
      const archivo = await this.storage.uploadSimple(body.url);
      const nombre = `Pixabay · ${String(body.tags || body.id || 'archivo').slice(0, 80)}${body.autor ? ` (${String(body.autor).slice(0, 40)})` : ''}`;
      const guardado = await this._mediaService.saveFile(org.id, archivo.split('/').pop()!, archivo, nombre);
      if (activo) await this._mediaService.editMedia(org.id, guardado.id, { customerId: activo });
      return { id: guardado.id, path: guardado.path };
    } catch (e: any) {
      throw new BadRequestException(`No se pudo importar: ${String(e?.message || e).slice(0, 150)}`);
    }
  }
}
