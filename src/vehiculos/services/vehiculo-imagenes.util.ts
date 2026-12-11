import { Vehiculo } from '../entities/vehiculo.entity';
import { VehiculoImagen } from '../entities/vehiculo-imagen.entity';
import {
  firmarTexto,
  getGestionDir,
} from 'src/gestion/services/gestion.service';

export const MAX_IMAGENES_VEHICULO = 3;
export const MAX_IMAGEN_BYTES = 10 * 1024 * 1024;

// Las fotos de vehículos van directo en GESTION_DIR (nombre uuid.ext): así
// respaldar.sh, que solo enlaza archivos sueltos de esa carpeta, las respalda.
export function dirImagenesVehiculos(): string {
  return getGestionDir();
}

// Enlace firmado (2 horas). Prefijo "v." para que no abra archivos de otras secciones.
export function urlImagenVehiculo(id: number): string {
  const exp = Date.now() + 2 * 60 * 60 * 1000;
  return `vehiculos/imagenes/archivo/${id}?exp=${exp}&firma=${firmarTexto(`v.${id}.${exp}`)}`;
}

export function firmaImagenEsperada(id: number, exp: number): string {
  return firmarTexto(`v.${id}.${exp}`);
}

// Deja en vehiculo.imagenes solo { id, url }: no se muestran nombres internos
export function conUrlsImagenes(v: Vehiculo): Vehiculo {
  const imagenes = (v.imagenes ?? []).map((i) => ({
    id: i.id,
    url: urlImagenVehiculo(i.id),
  }));
  return Object.assign(v, {
    imagenes: imagenes as unknown as VehiculoImagen[],
  });
}

// Tipo real por los primeros bytes (no por la extensión): JPG, PNG o WebP
export function detectarImagen(
  cab: Buffer,
): { ext: string; mime: string } | null {
  if (cab.length >= 3 && cab[0] === 0xff && cab[1] === 0xd8 && cab[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (cab.length >= 8 && cab.subarray(0, 8).equals(png)) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (
    cab.length >= 12 &&
    cab.toString('ascii', 0, 4) === 'RIFF' &&
    cab.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}
