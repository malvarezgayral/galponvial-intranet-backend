// src/gestion/controllers/gestion.controller.ts
import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Res,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { randomUUID } from 'crypto';
import {
  ArchivoSubido,
  CrearTrabajoCampos,
  GestionService,
  getGestionTmpDir,
  MAX_FOTOS,
  MAX_PDFS,
  MAX_VIDEO_BYTES,
  MAX_VIDEOS,
} from '../services/gestion.service';
import { Auth } from 'src/usuario/decorators/auth.decorator';
import { GetUser } from 'src/usuario/decorators/get-user.decorator';
import { Usuario } from 'src/usuario/entities/usuario.entity';
import { ValidRoles } from 'src/usuario/enums/usuario.enum';

// multer viene con @nestjs/platform-express. Se guarda en disco (no en memoria)
// para que un video de 100 MB no quede entero en la RAM.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const multer = require('multer') as {
  diskStorage: (o: {
    destination: (req: unknown, file: unknown, cb: (e: Error | null, d: string) => void) => void;
    filename: (req: unknown, file: unknown, cb: (e: Error | null, n: string) => void) => void;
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

@Controller('gestion')
export class GestionController {
  constructor(private readonly service: GestionService) {}

  @Get('trabajos')
  @Auth(ValidRoles.admin, ValidRoles.superadmin)
  listar(@GetUser() user: Usuario) {
    return this.service.listar(user);
  }

  @Post('trabajos')
  @Auth(ValidRoles.admin, ValidRoles.superadmin)
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'fotos', maxCount: MAX_FOTOS },
        { name: 'videos', maxCount: MAX_VIDEOS },
        { name: 'pdfs', maxCount: MAX_PDFS },
      ],
      {
        storage: almacenamiento,
        limits: { fileSize: MAX_VIDEO_BYTES, files: MAX_FOTOS + MAX_VIDEOS + MAX_PDFS, fields: 10 },
      },
    ),
  )
  crear(
    @Body() campos: CrearTrabajoCampos,
    @UploadedFiles() archivos: Record<string, ArchivoSubido[] | undefined>,
    @GetUser() user: Usuario,
  ) {
    return this.service.crear(campos, archivos, user);
  }

  // Sin @Auth a propósito: lo protege la firma del enlace (vence a las 2 horas)
  @Get('archivos/:id')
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
          res.status(404).json(new NotFoundException('Archivo no encontrado.').getResponse());
        }
      },
    );
  }
}
