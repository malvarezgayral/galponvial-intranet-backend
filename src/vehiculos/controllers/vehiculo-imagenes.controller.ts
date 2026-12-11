import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Res,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { randomUUID } from 'crypto';
import { ApiTags } from '@nestjs/swagger';
import { VehiculoImagenesService } from '../services/vehiculo-imagenes.service';
import {
  MAX_IMAGENES_VEHICULO,
  MAX_IMAGEN_BYTES,
} from '../services/vehiculo-imagenes.util';
import {
  ArchivoSubido,
  getGestionTmpDir,
} from 'src/gestion/services/gestion.service';
import { Auth } from 'src/usuario/decorators/auth.decorator';
import { ScopedAuth } from 'src/usuario/decorators/scoped-auth.decorator';
import { ScopedPermissions } from 'src/usuario/decorators/scoped-permissions.decorator';
import { Permisos, ValidRoles } from 'src/usuario/enums/usuario.enum';

// Igual que en Gestión: multer guarda en disco (GESTION_DIR/tmp) y el servicio mueve
// eslint-disable-next-line @typescript-eslint/no-require-imports
const multer = require('multer') as {
  diskStorage: (o: {
    destination: (
      req: unknown,
      file: unknown,
      cb: (e: Error | null, d: string) => void,
    ) => void;
    filename: (
      req: unknown,
      file: unknown,
      cb: (e: Error | null, n: string) => void,
    ) => void;
  }) => unknown;
};

const almacenamiento = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      cb(null, getGestionTmpDir());
    } catch (e) {
      cb(e as Error, '');
    }
  },
  filename: (_req, _file, cb) => cb(null, randomUUID()),
});

@ApiTags('Vehículos')
@Controller('vehiculos')
export class VehiculoImagenesController {
  constructor(private readonly service: VehiculoImagenesService) {}

  // Sin @Auth a propósito: lo protege la firma del enlace (vence a las 2 horas).
  @Get('imagenes/archivo/:id')
  async archivo(
    @Param('id', ParseIntPipe) id: number,
    @Query('exp') exp: string,
    @Query('firma') firma: string,
    @Res() res: Response,
  ) {
    const a = await this.service.archivoFirmado(id, exp, firma);
    res.sendFile(
      a.ruta,
      {
        headers: {
          'Content-Type': a.mimetype,
          'X-Content-Type-Options': 'nosniff',
          'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(a.nombreOriginal)}`,
          'Cache-Control': 'private, max-age=3600',
        },
      },
      (err) => {
        if (err && !res.headersSent) {
          res
            .status(404)
            .json(new NotFoundException('Imagen no encontrada.').getResponse());
        }
      },
    );
  }

  // Quitar una imagen: solo superadmin
  @Delete('imagenes/:id')
  @HttpCode(HttpStatus.OK)
  @Auth(ValidRoles.superadmin)
  quitar(@Param('id', ParseIntPipe) id: number) {
    return this.service.quitar(id);
  }

  // Subir imágenes: misma regla que editar un vehículo
  @Post(':id/imagenes')
  @HttpCode(HttpStatus.CREATED)
  @ScopedAuth(ValidRoles.admin, ValidRoles.superadmin)
  @ScopedPermissions(Permisos.VEHICULOS_WRITE)
  @UseInterceptors(
    FilesInterceptor('imagenes', MAX_IMAGENES_VEHICULO, {
      storage: almacenamiento,
      limits: {
        fileSize: MAX_IMAGEN_BYTES,
        files: MAX_IMAGENES_VEHICULO,
        fields: 5,
      },
    }),
  )
  subir(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFiles() archivos: ArchivoSubido[],
  ) {
    return this.service.subir(id, archivos);
  }
}
