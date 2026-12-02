// src/gestion/controllers/gestion-proyectos.controller.ts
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
import { ArchivoSubido, MAX_VIDEO_BYTES, getGestionTmpDir } from '../services/gestion.service';
import {
  EntregaCampos,
  GestionProyectosService,
  MAX_DOCS_ENTREGA,
  MAX_FOTOS_ENTREGA,
  MAX_PDFS_ENTREGA,
  MAX_VIDEOS_ENTREGA,
  ProyectoCampos,
} from '../services/gestion-proyectos.service';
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

const MAX_ARCHIVOS = MAX_FOTOS_ENTREGA + MAX_VIDEOS_ENTREGA + MAX_PDFS_ENTREGA + MAX_DOCS_ENTREGA;

// Entregas: fotos, videos, PDF, Word y Excel. El tamaño por tipo lo controla el servicio.
const subidaEntrega = () =>
  FileFieldsInterceptor(
    [
      { name: 'fotos', maxCount: MAX_FOTOS_ENTREGA },
      { name: 'videos', maxCount: MAX_VIDEOS_ENTREGA },
      { name: 'pdfs', maxCount: MAX_PDFS_ENTREGA },
      { name: 'docs', maxCount: MAX_DOCS_ENTREGA },
    ],
    {
      storage: almacenamiento,
      limits: { fileSize: MAX_VIDEO_BYTES, files: MAX_ARCHIVOS, fields: 10 },
    },
  );

@Controller('gestion/proyectos')
export class GestionProyectosController {
  constructor(private readonly service: GestionProyectosService) {}

  @Get()
  @Auth(ValidRoles.admin, ValidRoles.superadmin)
  listar(@GetUser() user: Usuario) {
    return this.service.listar(user);
  }

  @Post()
  @Auth(ValidRoles.admin, ValidRoles.superadmin)
  crear(@Body() campos: ProyectoCampos, @GetUser() user: Usuario) {
    return this.service.crearProyecto(campos, user);
  }

  // Sin @Auth a propósito: lo protege la firma del enlace (vence a las 2 horas).
  // Va antes de ":id" para que "archivos" no se tome como un id.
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
          'Content-Disposition': `${a.descargar ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(a.nombreOriginal)}`,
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

  // Editar entrega: superadmin y gestion:read. Quitar archivos: solo superadmin (lo controla el servicio).
  @Patch('entregas/:id')
  @Auth(ValidRoles.admin, ValidRoles.superadmin)
  @UseInterceptors(subidaEntrega())
  editarEntrega(
    @Param('id', ParseIntPipe) id: number,
    @Body() campos: EntregaCampos,
    @UploadedFiles() archivos: Record<string, ArchivoSubido[] | undefined>,
    @GetUser() user: Usuario,
  ) {
    return this.service.editarEntrega(id, campos, archivos, user);
  }

  // Eliminar entrega: solo superadmin (lo controla el servicio)
  @Delete('entregas/:id')
  @Auth(ValidRoles.admin, ValidRoles.superadmin)
  eliminarEntrega(@Param('id', ParseIntPipe) id: number, @GetUser() user: Usuario) {
    return this.service.eliminarEntrega(id, user);
  }

  @Post(':id/entregas')
  @Auth(ValidRoles.admin, ValidRoles.superadmin)
  @UseInterceptors(subidaEntrega())
  crearEntrega(
    @Param('id', ParseIntPipe) id: number,
    @Body() campos: EntregaCampos,
    @UploadedFiles() archivos: Record<string, ArchivoSubido[] | undefined>,
    @GetUser() user: Usuario,
  ) {
    return this.service.crearEntrega(id, campos, archivos, user);
  }

  @Patch(':id')
  @Auth(ValidRoles.admin, ValidRoles.superadmin)
  editar(@Param('id', ParseIntPipe) id: number, @Body() campos: ProyectoCampos, @GetUser() user: Usuario) {
    return this.service.editarProyecto(id, campos, user);
  }

  // Eliminar proyecto: solo superadmin (lo controla el servicio)
  @Delete(':id')
  @Auth(ValidRoles.admin, ValidRoles.superadmin)
  eliminar(@Param('id', ParseIntPipe) id: number, @GetUser() user: Usuario) {
    return this.service.eliminarProyecto(id, user);
  }
}
