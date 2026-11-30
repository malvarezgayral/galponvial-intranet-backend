// src/gestion/services/gestion.service.ts
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import { mkdirSync } from 'fs';
import { mkdir, open, rename, unlink } from 'fs/promises';
import { join } from 'path';
import { GestionTrabajo } from '../entities/gestion-trabajo.entity';
import {
  GestionArchivo,
  TipoArchivoGestion,
} from '../entities/gestion-archivo.entity';
import { NotificacionesService } from 'src/notificaciones/services/notificaciones.service';
import { Usuario } from 'src/usuario/entities/usuario.entity';
import { Permisos, ValidRoles } from 'src/usuario/enums/usuario.enum';

export const MB = 1024 * 1024;
export const MAX_FOTO_BYTES = 10 * MB;
export const MAX_PDF_BYTES = 10 * MB;
export const MAX_VIDEO_BYTES = 100 * MB;
export const MAX_FOTOS = 20;
export const MAX_VIDEOS = 3;
export const MAX_PDFS = 5;
const TITULO_MAX = 150;
const DESCRIPCION_MAX = 5000;
const FIRMA_HORAS = 2;
// notificacion.titulo es varchar(150)
const AVISO_TITULO_MAX = 150;

// Carpeta PRIVADA: no se publica con useStaticAssets
export function getGestionDir(): string {
  return process.env.GESTION_DIR ?? '/home/galponvial/galponvial_gestion';
}

// Carpeta de subidas a medio camino (mismo disco, para mover con rename)
export function getGestionTmpDir(): string {
  const dir = join(getGestionDir(), 'tmp');
  mkdirSync(dir, { recursive: true, mode: 0o750 });
  return dir;
}

// Clave de las firmas de los enlaces. Vive en memoria: al reiniciar el back
// los enlaces viejos dejan de servir y el front pide la lista de nuevo.
const CLAVE_FIRMA = randomBytes(32);

// Gestión: superadmin siempre; admin solo con gestion:read. Sin comodín all:*.
export function puedeGestion(user: Usuario | undefined | null): boolean {
  const roles = user?.roles ?? [];
  if (roles.some((r) => r.rol === ValidRoles.superadmin)) return true;
  if (!roles.some((r) => r.rol === ValidRoles.admin)) return false;
  return roles.some((r) => (r.permisos ?? []).includes(Permisos.GESTION_READ));
}

export interface ArchivoSubido {
  fieldname: string;
  originalname: string;
  mimetype: string;
  size: number;
  path: string;
}

export interface CrearTrabajoCampos {
  titulo?: string;
  descripcion?: string;
  fechaTrabajo?: string;
  lat?: string;
  lng?: string;
}

const CAMPO_A_TIPO: Record<string, TipoArchivoGestion> = {
  fotos: 'foto',
  videos: 'video',
  pdfs: 'pdf',
};

// Tipo real por los primeros bytes del archivo (no por la extensión)
function detectarTipoGestion(
  cab: Buffer,
): { tipo: TipoArchivoGestion; ext: string; mime: string } | null {
  if (cab.length >= 3 && cab[0] === 0xff && cab[1] === 0xd8 && cab[2] === 0xff) {
    return { tipo: 'foto', ext: 'jpg', mime: 'image/jpeg' };
  }
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (cab.length >= 8 && cab.subarray(0, 8).equals(png)) {
    return { tipo: 'foto', ext: 'png', mime: 'image/png' };
  }
  if (cab.length >= 5 && cab.toString('ascii', 0, 5) === '%PDF-') {
    return { tipo: 'pdf', ext: 'pdf', mime: 'application/pdf' };
  }
  if (cab.length >= 12 && cab.toString('ascii', 4, 8) === 'ftyp') {
    const marca = cab.toString('ascii', 8, 12);
    if (marca === 'qt  ') return { tipo: 'video', ext: 'mov', mime: 'video/quicktime' };
    return { tipo: 'video', ext: 'mp4', mime: 'video/mp4' };
  }
  const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
  if (cab.length >= 4 && cab.subarray(0, 4).equals(webm)) {
    return { tipo: 'video', ext: 'webm', mime: 'video/webm' };
  }
  return null;
}

async function leerCabecera(ruta: string): Promise<Buffer> {
  const fh = await open(ruta, 'r');
  try {
    const buf = Buffer.alloc(16);
    const { bytesRead } = await fh.read(buf, 0, 16, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

async function borrarSilencioso(rutas: string[]): Promise<void> {
  await Promise.all(rutas.map((r) => unlink(r).catch(() => undefined)));
}

function fechaArgentina(iso: string): string {
  const [a, m, d] = iso.split('-');
  return `${d}/${m}/${a}`;
}

function plural(n: number, uno: string, varios: string): string {
  return `${n} ${n === 1 ? uno : varios}`;
}

@Injectable()
export class GestionService {
  private readonly logger = new Logger(GestionService.name);

  constructor(
    @InjectRepository(GestionTrabajo)
    private readonly trabajoRepo: Repository<GestionTrabajo>,
    @InjectRepository(GestionArchivo)
    private readonly archivoRepo: Repository<GestionArchivo>,
    private readonly dataSource: DataSource,
    private readonly notificacionesService: NotificacionesService,
  ) {}

  verificarAcceso(user: Usuario): void {
    if (!puedeGestion(user)) {
      throw new ForbiddenException('No tenés acceso a Gestión.');
    }
  }

  private firmar(id: number, exp: number): string {
    return createHmac('sha256', CLAVE_FIRMA).update(`${id}.${exp}`).digest('hex');
  }

  private urlArchivo(id: number): string {
    const exp = Date.now() + FIRMA_HORAS * 3600 * 1000;
    return `gestion/archivos/${id}?exp=${exp}&firma=${this.firmar(id, exp)}`;
  }

  async listar(user: Usuario) {
    this.verificarAcceso(user);
    const trabajos = await this.trabajoRepo.find({
      relations: { archivos: true },
      order: { fechaTrabajo: 'DESC', id: 'DESC', archivos: { id: 'ASC' } },
    });
    return trabajos.map((t) => ({
      id: t.id,
      titulo: t.titulo,
      descripcion: t.descripcion,
      fechaTrabajo: t.fechaTrabajo,
      lat: t.lat,
      lng: t.lng,
      creadoPorNombre: t.creadoPorNombre,
      created_at: t.created_at,
      archivos: (t.archivos ?? []).map((a) => ({
        id: a.id,
        tipo: a.tipo,
        nombreOriginal: a.nombreOriginal,
        mimetype: a.mimetype,
        tamano: Number(a.tamano),
        url: this.urlArchivo(a.id),
      })),
    }));
  }

  async crear(
    campos: CrearTrabajoCampos,
    archivos: Record<string, ArchivoSubido[] | undefined> | undefined,
    user: Usuario,
  ) {
    const subidos: ArchivoSubido[] = Object.values(archivos ?? {}).flatMap((l) => l ?? []);
    const temporales = subidos.map((f) => f.path);
    try {
      this.verificarAcceso(user);

      const titulo = (campos.titulo ?? '').replace(/\s+/g, ' ').trim();
      if (!titulo) throw new BadRequestException('Completá el trabajo realizado.');
      if (titulo.length > TITULO_MAX) {
        throw new BadRequestException(`El trabajo realizado tiene más de ${TITULO_MAX} caracteres.`);
      }
      const descripcion = (campos.descripcion ?? '').trim();
      if (descripcion.length > DESCRIPCION_MAX) {
        throw new BadRequestException(`La descripción tiene más de ${DESCRIPCION_MAX} caracteres.`);
      }
      const fecha = (campos.fechaTrabajo ?? '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(fecha + 'T00:00:00Z'))) {
        throw new BadRequestException('La fecha del trabajo no es válida.');
      }
      const lat = Number(campos.lat);
      const lng = Number(campos.lng);
      if (
        campos.lat === undefined || campos.lng === undefined ||
        !Number.isFinite(lat) || !Number.isFinite(lng) ||
        lat < -90 || lat > 90 || lng < -180 || lng > 180
      ) {
        throw new BadRequestException('Marcá la ubicación del trabajo.');
      }

      // Validar cada archivo por su contenido real y su tamaño
      const validados: { f: ArchivoSubido; tipo: TipoArchivoGestion; ext: string; mime: string }[] = [];
      for (const f of subidos) {
        const esperado = CAMPO_A_TIPO[f.fieldname];
        const t = detectarTipoGestion(await leerCabecera(f.path));
        if (!esperado || !t || t.tipo !== esperado) {
          const que = esperado === 'foto' ? 'una foto JPG o PNG'
            : esperado === 'video' ? 'un video MP4, MOV o WEBM' : 'un PDF';
          throw new BadRequestException(`"${f.originalname}" no es ${que}.`);
        }
        const max = t.tipo === 'video' ? MAX_VIDEO_BYTES : t.tipo === 'pdf' ? MAX_PDF_BYTES : MAX_FOTO_BYTES;
        if (f.size > max) {
          throw new BadRequestException(`"${f.originalname}" pesa más de ${max / MB} MB.`);
        }
        validados.push({ f, ...t });
      }
      const cuenta = (tipo: TipoArchivoGestion) => validados.filter((v) => v.tipo === tipo).length;
      if (cuenta('foto') < 1) throw new BadRequestException('Agregá al menos una foto.');
      if (cuenta('foto') > MAX_FOTOS) throw new BadRequestException(`Hasta ${MAX_FOTOS} fotos por trabajo.`);
      if (cuenta('video') > MAX_VIDEOS) throw new BadRequestException(`Hasta ${MAX_VIDEOS} videos por trabajo.`);
      if (cuenta('pdf') > MAX_PDFS) throw new BadRequestException(`Hasta ${MAX_PDFS} PDF por trabajo.`);

      const dir = getGestionDir();
      await mkdir(dir, { recursive: true, mode: 0o750 });
      const movidos: string[] = [];
      const nombre = `${user.nombre ?? ''} ${user.apellido ?? ''}`.replace(/\s+/g, ' ').trim();

      let trabajo: GestionTrabajo;
      try {
        trabajo = await this.dataSource.transaction(async (manager) => {
          const t = await manager.save(
            manager.create(GestionTrabajo, {
              titulo,
              descripcion: descripcion || null,
              fechaTrabajo: fecha,
              lat,
              lng,
              creadoPorDni: user.dni,
              creadoPorNombre: nombre.slice(0, 200),
            }),
          );
          for (const v of validados) {
            const archivo = `${randomUUID()}.${v.ext}`;
            const destino = join(dir, archivo);
            await rename(v.f.path, destino);
            movidos.push(destino);
            await manager.save(
              manager.create(GestionArchivo, {
                trabajoId: t.id,
                tipo: v.tipo,
                nombreOriginal: (v.f.originalname || archivo).slice(0, 255),
                archivo,
                mimetype: v.mime,
                tamano: v.f.size,
              }),
            );
          }
          return t;
        });
      } catch (e) {
        await borrarSilencioso(movidos);
        throw e;
      }

      // Aviso (si falla, el trabajo queda guardado igual)
      const partes = [
        plural(cuenta('foto'), 'foto', 'fotos'),
        cuenta('video') ? plural(cuenta('video'), 'video', 'videos') : '',
        cuenta('pdf') ? plural(cuenta('pdf'), 'PDF', 'PDF') : '',
      ].filter(Boolean).join(', ');
      // El título del aviso no pasa de 150: si hace falta se acorta el nombre del
      // trabajo (con …) y el nombre completo va al principio del detalle.
      const resto = ` · ${fechaArgentina(fecha)} · ${partes} · por ${nombre}`;
      const inicio = 'Gestión · Trabajo nuevo · ';
      const lugar = AVISO_TITULO_MAX - inicio.length - resto.length;
      const acortado = titulo.length > lugar;
      const tituloCorto = acortado ? titulo.slice(0, Math.max(lugar - 1, 10)).trimEnd() + '…' : titulo;
      const tituloAviso = (inicio + tituloCorto + resto).slice(0, AVISO_TITULO_MAX);
      const mensajeAviso =
        (acortado ? `${titulo} | ` : '') +
        `${descripcion || 'Sin descripción'} | Ubicación: ${lat.toFixed(5)}, ${lng.toFixed(5)} ` +
        `(https://www.google.com/maps?q=${lat},${lng})`;
      try {
        await this.notificacionesService.crearNotificacionParaSuperadmin(
          'gestion',
          tituloAviso,
          mensajeAviso,
          'gestion_trabajo',
          trabajo.id,
        );
      } catch (e) {
        this.logger.error(
          `No se pudo crear el aviso del trabajo ${trabajo.id}: ${e instanceof Error ? e.message : e}`,
        );
      }

      return { id: trabajo.id };
    } finally {
      // Lo que no se movió a la carpeta final (por error o validación) se borra
      await borrarSilencioso(temporales);
    }
  }

  // Archivo por enlace firmado (para <img>, <video> y PDF sin encabezado Authorization)
  async archivoFirmado(id: number, exp: string, firma: string) {
    const expNum = Number(exp);
    if (!Number.isFinite(expNum) || expNum < Date.now() || typeof firma !== 'string') {
      throw new ForbiddenException('El enlace venció. Recargá la página.');
    }
    const esperada = Buffer.from(this.firmar(id, expNum), 'hex');
    const recibida = Buffer.from(firma, 'hex');
    if (recibida.length !== esperada.length || !timingSafeEqual(recibida, esperada)) {
      throw new ForbiddenException('El enlace no es válido. Recargá la página.');
    }
    const a = await this.archivoRepo.findOneBy({ id });
    if (!a) throw new NotFoundException('Archivo no encontrado.');
    return {
      ruta: join(getGestionDir(), a.archivo),
      mimetype: a.mimetype,
      nombreOriginal: a.nombreOriginal,
    };
  }
}
