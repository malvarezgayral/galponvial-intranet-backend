// src/gestion/controllers/gestion-proximos.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { randomUUID } from 'crypto';
import { ArchivoSubido, MAX_PDF_BYTES, getGestionTmpDir } from '../services/gestion.service';
import {
  GestionProximosService,
  MAX_FOTOS_PROXIMO,
  MAX_PDFS_PROXIMO,
  ProximoCampos,
} from '../services/gestion-proximos.service';
import { Auth } from 'src/usuario/decorators/auth.decorator';
import { GetUser } from 'src/usuario/decorators/get-user.decorator';
import { Usuario } from 'src/usuario/entities/usuario.entity';
import { ValidRoles } from 'src/usuario/enums/usuario.enum';

// Igual que en trabajos: multer guarda en disco (GESTION_DIR/tmp) y el servicio mueve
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

// Próximos: solo fotos y PDF (hasta 10 MB cada uno)
const subidaProximo = () =>
  FileFieldsInterceptor(
    [
      { name: 'fotos', maxCount: MAX_FOTOS_PROXIMO },
      { name: 'pdfs', maxCount: MAX_PDFS_PROXIMO },
    ],
    {
      storage: almacenamiento,
      limits: { fileSize: MAX_PDF_BYTES, files: MAX_FOTOS_PROXIMO + MAX_PDFS_PROXIMO, fields: 12 },
    },
  );

@Controller('gestion/proximos')
export class GestionProximosController {
  constructor(private readonly service: GestionProximosService) {}

  @Get()
  @Auth(ValidRoles.admin, ValidRoles.superadmin)
  listar(@GetUser() user: Usuario) {
    return this.service.listar(user);
  }

  @Post()
  @Auth(ValidRoles.admin, ValidRoles.superadmin)
  @UseInterceptors(subidaProximo())
  crear(
    @Body() campos: ProximoCampos,
    @UploadedFiles() archivos: Record<string, ArchivoSubido[] | undefined>,
    @GetUser() user: Usuario,
  ) {
    return this.service.crear(campos, archivos, user);
  }

  // Editar: superadmin y gestion:read. Quitar archivos: solo superadmin (lo controla el servicio).
  @Patch(':id')
  @Auth(ValidRoles.admin, ValidRoles.superadmin)
  @UseInterceptors(subidaProximo())
  editar(
    @Param('id', ParseIntPipe) id: number,
    @Body() campos: ProximoCampos,
    @UploadedFiles() archivos: Record<string, ArchivoSubido[] | undefined>,
    @GetUser() user: Usuario,
  ) {
    return this.service.editar(id, campos, archivos, user);
  }

  // Eliminar: solo superadmin (lo controla el servicio)
  @Delete(':id')
  @Auth(ValidRoles.admin, ValidRoles.superadmin)
  eliminar(@Param('id', ParseIntPipe) id: number, @GetUser() user: Usuario) {
    return this.service.eliminar(id, user);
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
