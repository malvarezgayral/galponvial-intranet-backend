import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { mkdir, rename, unlink } from 'fs/promises';
import { join } from 'path';
import { randomUUID, timingSafeEqual } from 'crypto';
import { Vehiculo } from '../entities/vehiculo.entity';
import { VehiculoImagen } from '../entities/vehiculo-imagen.entity';
import {
  ArchivoSubido,
  leerCabecera,
} from 'src/gestion/services/gestion.service';
import {
  MAX_IMAGENES_VEHICULO,
  MAX_IMAGEN_BYTES,
  detectarImagen,
  dirImagenesVehiculos,
  firmaImagenEsperada,
  urlImagenVehiculo,
} from './vehiculo-imagenes.util';

@Injectable()
export class VehiculoImagenesService {
  private readonly logger = new Logger(VehiculoImagenesService.name);

  constructor(
    @InjectRepository(Vehiculo)
    private readonly vehiculoRepo: Repository<Vehiculo>,
    @InjectRepository(VehiculoImagen)
    private readonly imagenRepo: Repository<VehiculoImagen>,
  ) {}

  private async listar(idVehiculo: number) {
    const filas = await this.imagenRepo.find({
      where: { vehiculoId: idVehiculo },
      order: { id: 'ASC' },
    });
    return filas.map((i) => ({ id: i.id, url: urlImagenVehiculo(i.id) }));
  }

  async subir(idVehiculo: number, archivos: ArchivoSubido[] | undefined) {
    const subidos = archivos ?? [];
    try {
      if (subidos.length === 0) {
        throw new BadRequestException('Elegí al menos una imagen.');
      }
      const vehiculo = await this.vehiculoRepo.findOne({
        where: { id_vehiculo: idVehiculo, eliminado: false },
      });
      if (!vehiculo) {
        throw new NotFoundException(
          `Vehículo con ID ${idVehiculo} no encontrado`,
        );
      }
      const actuales = await this.imagenRepo.count({
        where: { vehiculoId: idVehiculo },
      });
      if (actuales + subidos.length > MAX_IMAGENES_VEHICULO) {
        throw new BadRequestException(
          `Un vehículo puede tener hasta ${MAX_IMAGENES_VEHICULO} imágenes (ya tiene ${actuales}).`,
        );
      }

      const validados: { f: ArchivoSubido; ext: string; mime: string }[] = [];
      for (const f of subidos) {
        const t = detectarImagen(await leerCabecera(f.path));
        if (!t) {
          throw new BadRequestException(
            `"${f.originalname}" no es una imagen JPG, PNG o WebP.`,
          );
        }
        if (f.size > MAX_IMAGEN_BYTES) {
          throw new BadRequestException(
            `"${f.originalname}" supera los 10 MB.`,
          );
        }
        validados.push({ f, ...t });
      }

      const dir = dirImagenesVehiculos();
      await mkdir(dir, { recursive: true, mode: 0o750 });
      const movidos: string[] = [];
      try {
        await this.imagenRepo.manager.transaction(async (m) => {
          for (const v of validados) {
            const archivo = `${randomUUID()}.${v.ext}`;
            const destino = join(dir, archivo);
            await rename(v.f.path, destino);
            movidos.push(destino);
            await m.save(
              m.create(VehiculoImagen, {
                vehiculoId: idVehiculo,
                nombreOriginal: (v.f.originalname || archivo).slice(0, 255),
                archivo,
                mimetype: v.mime,
                tamano: v.f.size,
              }),
            );
          }
        });
      } catch (e) {
        await Promise.all(movidos.map((r) => unlink(r).catch(() => undefined)));
        throw e;
      }
      return this.listar(idVehiculo);
    } finally {
      // Lo que no se movió (error o rechazo) no queda en tmp
      await Promise.all(
        subidos.map((f) => unlink(f.path).catch(() => undefined)),
      );
    }
  }

  // Solo superadmin (lo controla el controlador)
  async quitar(id: number) {
    const img = await this.imagenRepo.findOneBy({ id });
    if (!img) throw new NotFoundException('Imagen no encontrada.');
    await this.imagenRepo.delete({ id });
    await unlink(join(dirImagenesVehiculos(), img.archivo)).catch(
      (e: unknown) => {
        this.logger.warn(
          `No se pudo borrar ${img.archivo}: ${e instanceof Error ? e.message : e}`,
        );
      },
    );
    return { eliminado: true };
  }

  // Imagen por enlace firmado (para <img>, que no manda Authorization)
  async archivoFirmado(id: number, exp: string, firma: string) {
    const expNum = Number(exp);
    if (
      !Number.isFinite(expNum) ||
      expNum < Date.now() ||
      typeof firma !== 'string'
    ) {
      throw new ForbiddenException('El enlace venció. Recargá la página.');
    }
    const esperada = Buffer.from(firmaImagenEsperada(id, expNum), 'hex');
    const recibida = Buffer.from(firma, 'hex');
    if (
      recibida.length !== esperada.length ||
      !timingSafeEqual(recibida, esperada)
    ) {
      throw new ForbiddenException('El enlace no es válido. Recargá la página.');
    }
    const a = await this.imagenRepo.findOneBy({ id });
    if (!a) throw new NotFoundException('Imagen no encontrada.');
    return {
      ruta: join(dirImagenesVehiculos(), a.archivo),
      mimetype: a.mimetype,
      nombreOriginal: a.nombreOriginal,
    };
  }
}
