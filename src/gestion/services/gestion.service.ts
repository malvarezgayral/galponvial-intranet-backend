// src/gestion/services/gestion.service.ts
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import { mkdirSync } from 'fs';
import { mkdir, open, rename, unlink } from 'fs/promises';
import { join } from 'path';
import { GestionTrabajo } from '../entities/gestion-trabajo.entity';
import { GestionProximo } from '../entities/gestion-proximo.entity';
import {
  GestionArchivo,
  TipoArchivoGestion,
} from '../entities/gestion-archivo.entity';
import { NotificacionesService } from 'src/notificaciones/services/notificaciones.service';
import { Recordatorio } from 'src/vehiculos/entities/recordatorio.entity';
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

// Firma HMAC de un texto (trabajos: "id.exp"; próximos: "p.id.exp")
export function firmarTexto(texto: string): string {
  return createHmac('sha256', CLAVE_FIRMA).update(texto).digest('hex');
}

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
  // Id de un próximo trabajo que se pasa a realizado (opcional)
  proximoId?: string;
}

const CAMPO_A_TIPO: Record<string, TipoArchivoGestion> = {
  fotos: 'foto',
  videos: 'video',
  pdfs: 'pdf',
};

// Tipo real por los primeros bytes del archivo (no por la extensión)
export function detectarTipoGestion(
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

export async function leerCabecera(ruta: string): Promise<Buffer> {
  const fh = await open(ruta, 'r');
  try {
    const buf = Buffer.alloc(16);
    const { bytesRead } = await fh.read(buf, 0, 16, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

export async function borrarSilencioso(rutas: string[]): Promise<void> {
  await Promise.all(rutas.map((r) => unlink(r).catch(() => undefined)));
}

export function fechaArgentina(iso: string): string {
  const [a, m, d] = iso.split('-');
  return `${d}/${m}/${a}`;
}

export function plural(n: number, uno: string, varios: string): string {
  return `${n} ${n === 1 ? uno : varios}`;
}

// Eliminar trabajos y quitar archivos: solo el superadmin
export function puedeEliminarGestion(user: Usuario | undefined | null): boolean {
  return (user?.roles ?? []).some((r) => r.rol === ValidRoles.superadmin);
}

export interface EditarTrabajoCampos extends CrearTrabajoCampos {
  // Ids de archivos a quitar, separados por coma (solo superadmin)
  quitar?: string;
}

type CamposValidos = {
  titulo: string;
  descripcion: string;
  fecha: string;
  lat: number;
  lng: number;
};

type ArchivoValidado = { f: ArchivoSubido; tipo: TipoArchivoGestion; ext: string; mime: string };

function validarCampos(campos: CrearTrabajoCampos): CamposValidos {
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
  return { titulo, descripcion, fecha, lat, lng };
}

// Valida cada archivo por su contenido real y su tamaño
async function validarArchivos(subidos: ArchivoSubido[]): Promise<ArchivoValidado[]> {
  const validados: ArchivoValidado[] = [];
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
  return validados;
}

type Cuenta = Record<TipoArchivoGestion, number>;

export function contar(tipos: TipoArchivoGestion[]): Cuenta {
  const c: Cuenta = { foto: 0, video: 0, pdf: 0 };
  for (const t of tipos) c[t]++;
  return c;
}

function controlarCantidades(c: Cuenta): void {
  if (c.foto < 1) throw new BadRequestException('El trabajo tiene que tener al menos una foto.');
  if (c.foto > MAX_FOTOS) throw new BadRequestException(`Hasta ${MAX_FOTOS} fotos por trabajo.`);
  if (c.video > MAX_VIDEOS) throw new BadRequestException(`Hasta ${MAX_VIDEOS} videos por trabajo.`);
  if (c.pdf > MAX_PDFS) throw new BadRequestException(`Hasta ${MAX_PDFS} PDF por trabajo.`);
}

// "3 fotos, 1 video, 2 PDF" (solo lo que hay)
export function textoCuenta(c: Cuenta, signo = ''): string {
  return [
    c.foto ? signo + plural(c.foto, 'foto', 'fotos') : '',
    c.video ? signo + plural(c.video, 'video', 'videos') : '',
    c.pdf ? signo + plural(c.pdf, 'PDF', 'PDF') : '',
  ].filter(Boolean).join(', ');
}

export function nombreDe(user: Usuario): string {
  return `${user.nombre ?? ''} ${user.apellido ?? ''}`.replace(/\s+/g, ' ').trim();
}

export function enlaceMapa(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)} (https://www.google.com/maps?q=${lat},${lng})`;
}

// Título de aviso que no pasa de 150: si hace falta se acorta el nombre del
// trabajo (con …) y quien llama pone el nombre completo al principio del detalle.
export function tituloDeAviso(inicio: string, titulo: string, resto: string): { texto: string; acortado: boolean } {
  const lugar = AVISO_TITULO_MAX - inicio.length - resto.length;
  const acortado = titulo.length > lugar;
  const corto = acortado ? titulo.slice(0, Math.max(lugar - 1, 10)).trimEnd() + '…' : titulo;
  return { texto: (inicio + corto + resto).slice(0, AVISO_TITULO_MAX), acortado };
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
    return firmarTexto(`${id}.${exp}`);
  }

  private urlArchivo(id: number): string {
    const exp = Date.now() + FIRMA_HORAS * 3600 * 1000;
    return `gestion/archivos/${id}?exp=${exp}&firma=${this.firmar(id, exp)}`;
  }

  // Aviso para el superadmin y quien tenga gestion:read (si falla, lo hecho queda igual)
  private async avisar(titulo: string, mensaje: string, trabajoId: number): Promise<void> {
    try {
      await this.notificacionesService.crearNotificacionParaSuperadmin(
        'gestion',
        titulo,
        mensaje,
        'gestion_trabajo',
        trabajoId,
      );
    } catch (e) {
      this.logger.error(
        `No se pudo crear el aviso del trabajo ${trabajoId}: ${e instanceof Error ? e.message : e}`,
      );
    }
  }

  // Mueve los archivos validados a la carpeta final y crea sus filas (dentro de la transacción)
  private async guardarArchivos(
    manager: EntityManager,
    trabajoId: number,
    validados: ArchivoValidado[],
    movidos: string[],
  ): Promise<void> {
    const dir = getGestionDir();
    for (const v of validados) {
      const archivo = `${randomUUID()}.${v.ext}`;
      const destino = join(dir, archivo);
      await rename(v.f.path, destino);
      movidos.push(destino);
      await manager.save(
        manager.create(GestionArchivo, {
          trabajoId,
          tipo: v.tipo,
          nombreOriginal: (v.f.originalname || archivo).slice(0, 255),
          archivo,
          mimetype: v.mime,
          tamano: v.f.size,
        }),
      );
    }
  }

  // Borra del disco los archivos de filas ya eliminadas. La copia de
  // ~/respaldo_gestion (enlaces de respaldar.sh) no se toca.
  private async borrarDelDisco(archivos: GestionArchivo[]): Promise<void> {
    const dir = getGestionDir();
    await Promise.all(
      archivos.map((a) =>
        unlink(join(dir, a.archivo)).catch((e: unknown) => {
          this.logger.warn(
            `No se pudo borrar ${a.archivo}: ${e instanceof Error ? e.message : e}`,
          );
        }),
      ),
    );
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
      editadoPorNombre: t.editadoPorNombre ?? null,
      editadoAt: t.editadoAt ?? null,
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
      const { titulo, descripcion, fecha, lat, lng } = validarCampos(campos);
      const validados = await validarArchivos(subidos);
      if (contar(validados.map((v) => v.tipo)).foto < 1) {
        throw new BadRequestException('Agregá al menos una foto.');
      }

      // Pasar a realizado: los archivos del próximo trabajo se suman a este
      const textoProximo = (campos.proximoId ?? '').trim();
      let proximo: GestionProximo | null = null;
      if (textoProximo) {
        const idProximo = Number(textoProximo);
        if (Number.isInteger(idProximo) && idProximo > 0) {
          proximo = await this.dataSource.getRepository(GestionProximo).findOne({
            where: { id: idProximo },
            relations: { archivos: true },
          });
        }
        if (!proximo) {
          throw new NotFoundException('El próximo trabajo ya no existe (quizás ya lo pasaron a realizado).');
        }
      }
      const heredados = proximo?.archivos ?? [];
      const cuenta = contar([...validados.map((v) => v.tipo), ...heredados.map((a) => a.tipo)]);
      controlarCantidades(cuenta);

      await mkdir(getGestionDir(), { recursive: true, mode: 0o750 });
      const movidos: string[] = [];
      const nombre = nombreDe(user);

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
          await this.guardarArchivos(manager, t.id, validados, movidos);
          if (proximo) {
            // Los archivos quedan en el mismo lugar del disco: solo cambian de tabla
            for (const a of heredados) {
              await manager.save(
                manager.create(GestionArchivo, {
                  trabajoId: t.id,
                  tipo: a.tipo,
                  nombreOriginal: `Antes - ${a.nombreOriginal}`.slice(0, 255),
                  archivo: a.archivo,
                  mimetype: a.mimetype,
                  tamano: Number(a.tamano),
                }),
              );
            }
            const borrado = await manager.delete(GestionProximo, { id: proximo.id });
            if (!borrado.affected) {
              throw new NotFoundException('El próximo trabajo ya no existe (quizás ya lo pasaron a realizado).');
            }
            // Ya se hizo: su recordatorio de "Mis Recordatorios" se borra
            if (proximo.recordatorioId) {
              await manager.delete(Recordatorio, { id: proximo.recordatorioId });
            }
          }
          return t;
        });
      } catch (e) {
        await borrarSilencioso(movidos);
        throw e;
      }

      const aviso = tituloDeAviso(
        'Gestión · Trabajo nuevo · ',
        titulo,
        ` · ${fechaArgentina(fecha)} · ${textoCuenta(cuenta)}${proximo ? ' · desde Próximos' : ''} · por ${nombre}`,
      );
      await this.avisar(
        aviso.texto,
        (aviso.acortado ? `${titulo} | ` : '') +
          `${descripcion || 'Sin descripción'} | Ubicación: ${enlaceMapa(lat, lng)}` +
          (proximo ? ` | Estaba en Próximos Trabajos (cargado por ${proximo.creadoPorNombre})` : ''),
        trabajo.id,
      );

      return { id: trabajo.id };
    } finally {
      // Lo que no se movió a la carpeta final (por error o validación) se borra
      await borrarSilencioso(temporales);
    }
  }

  // Editar: superadmin y quien tenga gestion:read. Quitar archivos: solo superadmin.
  async editar(
    id: number,
    campos: EditarTrabajoCampos,
    archivos: Record<string, ArchivoSubido[] | undefined> | undefined,
    user: Usuario,
  ) {
    const subidos: ArchivoSubido[] = Object.values(archivos ?? {}).flatMap((l) => l ?? []);
    const temporales = subidos.map((f) => f.path);
    try {
      this.verificarAcceso(user);
      const actual = await this.trabajoRepo.findOne({
        where: { id },
        relations: { archivos: true },
      });
      if (!actual) throw new NotFoundException('El trabajo no existe (quizás lo eliminaron).');

      const nuevo = validarCampos(campos);

      const textoQuitar = (campos.quitar ?? '').trim();
      const idsQuitar = textoQuitar
        ? [...new Set(textoQuitar.split(',').map((s) => Number(s.trim())))]
        : [];
      if (idsQuitar.length > 0 && !puedeEliminarGestion(user)) {
        throw new ForbiddenException('Solo el super admin puede quitar archivos.');
      }
      const existentes = actual.archivos ?? [];
      const quitados: GestionArchivo[] = [];
      for (const q of idsQuitar) {
        const a = existentes.find((x) => x.id === q);
        if (!Number.isInteger(q) || !a) {
          throw new BadRequestException('Uno de los archivos a quitar no es de este trabajo.');
        }
        quitados.push(a);
      }

      const validados = await validarArchivos(subidos);
      const quedan = existentes.filter((a) => !idsQuitar.includes(a.id));
      controlarCantidades(contar([...quedan.map((a) => a.tipo), ...validados.map((v) => v.tipo)]));

      // Qué cambió (para el aviso)
      const descAntes = actual.descripcion ?? '';
      const cambios: string[] = [];
      const detalle: string[] = [];
      if (nuevo.titulo !== actual.titulo) {
        cambios.push('título');
        detalle.push(`Título: "${actual.titulo}" → "${nuevo.titulo}"`);
      }
      if (nuevo.descripcion !== descAntes) {
        cambios.push('descripción');
        detalle.push(`Descripción nueva: ${nuevo.descripcion || '(vacía)'}`);
      }
      if (nuevo.fecha !== actual.fechaTrabajo) {
        cambios.push('fecha');
        detalle.push(`Fecha: ${fechaArgentina(actual.fechaTrabajo)} → ${fechaArgentina(nuevo.fecha)}`);
      }
      if (Math.abs(nuevo.lat - actual.lat) > 1e-7 || Math.abs(nuevo.lng - actual.lng) > 1e-7) {
        cambios.push('ubicación');
        detalle.push(
          `Ubicación: ${enlaceMapa(actual.lat, actual.lng)} → ${enlaceMapa(nuevo.lat, nuevo.lng)}`,
        );
      }
      const agregados = contar(validados.map((v) => v.tipo));
      const sacados = contar(quitados.map((a) => a.tipo));
      if (validados.length > 0) {
        cambios.push(textoCuenta(agregados, '+'));
        detalle.push(`Agregó: ${validados.map((v) => v.f.originalname).join(', ')}`);
      }
      if (quitados.length > 0) {
        cambios.push(textoCuenta(sacados, '−'));
        detalle.push(`Quitó: ${quitados.map((a) => a.nombreOriginal).join(', ')}`);
      }
      if (cambios.length === 0) {
        throw new BadRequestException('No hay cambios para guardar.');
      }

      if (validados.length > 0) await mkdir(getGestionDir(), { recursive: true, mode: 0o750 });
      const movidos: string[] = [];
      const nombre = nombreDe(user);

      try {
        await this.dataSource.transaction(async (manager) => {
          await manager.update(GestionTrabajo, { id }, {
            titulo: nuevo.titulo,
            descripcion: nuevo.descripcion || null,
            fechaTrabajo: nuevo.fecha,
            lat: nuevo.lat,
            lng: nuevo.lng,
            editadoPorNombre: nombre.slice(0, 200),
            editadoAt: new Date(),
          });
          if (quitados.length > 0) {
            await manager.delete(GestionArchivo, { id: In(quitados.map((a) => a.id)), trabajoId: id });
          }
          await this.guardarArchivos(manager, id, validados, movidos);
        });
      } catch (e) {
        await borrarSilencioso(movidos);
        throw e;
      }
      await this.borrarDelDisco(quitados);

      const aviso = tituloDeAviso(
        'Gestión · Trabajo editado · ',
        nuevo.titulo,
        ` · ${cambios.join(', ')} · por ${nombre}`,
      );
      await this.avisar(
        aviso.texto,
        (aviso.acortado ? `${nuevo.titulo} | ` : '') +
          `${detalle.join(' | ')} | Cargado por ${actual.creadoPorNombre}`,
        id,
      );

      return { id };
    } finally {
      await borrarSilencioso(temporales);
    }
  }

  // Eliminar: solo superadmin. Borra el trabajo, sus filas de archivos y los
  // archivos de GESTION_DIR (los enlaces de ~/respaldo_gestion quedan).
  async eliminar(id: number, user: Usuario) {
    this.verificarAcceso(user);
    if (!puedeEliminarGestion(user)) {
      throw new ForbiddenException('Solo el super admin puede eliminar trabajos.');
    }
    const t = await this.trabajoRepo.findOne({ where: { id }, relations: { archivos: true } });
    if (!t) throw new NotFoundException('El trabajo no existe (quizás ya lo eliminaron).');
    const archivos = t.archivos ?? [];

    await this.dataSource.transaction(async (manager) => {
      await manager.delete(GestionArchivo, { trabajoId: id });
      await manager.delete(GestionTrabajo, { id });
    });
    await this.borrarDelDisco(archivos);

    const nombre = nombreDe(user);
    const cuenta = textoCuenta(contar(archivos.map((a) => a.tipo))) || 'sin archivos';
    const aviso = tituloDeAviso(
      'Gestión · Trabajo eliminado · ',
      t.titulo,
      ` · ${fechaArgentina(t.fechaTrabajo)} · ${cuenta} · por ${nombre}`,
    );
    await this.avisar(
      aviso.texto,
      (aviso.acortado ? `${t.titulo} | ` : '') +
        `Cargado por ${t.creadoPorNombre} | ${t.descripcion || 'Sin descripción'} | ` +
        `Ubicación: ${enlaceMapa(t.lat, t.lng)} | ` +
        `Archivos: ${archivos.map((a) => a.nombreOriginal).join(', ') || 'ninguno'}`,
      id,
    );
    return { eliminado: true };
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
