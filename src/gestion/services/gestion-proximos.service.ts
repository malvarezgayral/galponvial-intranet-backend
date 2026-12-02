// src/gestion/services/gestion-proximos.service.ts
// Próximos Trabajos: lo que hay que hacer. Mismos permisos que Gestión:
// cargar y editar, superadmin y gestion:read; eliminar y quitar archivos, solo superadmin.
// Cada próximo con fecha prevista tiene un recordatorio en "Mis Recordatorios" (creado por
// quien lo cargó, dirigido a la admin con gestion:read; los superadmin ven todos). Se
// actualiza al editar y se borra al eliminar, al quitar la fecha o al pasar a realizado.
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { randomUUID, timingSafeEqual } from 'crypto';
import { mkdir, rename, unlink } from 'fs/promises';
import { join } from 'path';
import {
  EstadoProximo,
  GestionProximo,
  PrioridadProximo,
} from '../entities/gestion-proximo.entity';
import {
  GestionProximoArchivo,
  TipoArchivoProximo,
} from '../entities/gestion-proximo-archivo.entity';
import { NotificacionesService } from 'src/notificaciones/services/notificaciones.service';
import { Usuario } from 'src/usuario/entities/usuario.entity';
import { Recordatorio } from 'src/vehiculos/entities/recordatorio.entity';
import { Permisos, ValidRoles } from 'src/usuario/enums/usuario.enum';
import {
  ArchivoSubido,
  MAX_FOTO_BYTES,
  MAX_PDF_BYTES,
  MB,
  borrarSilencioso,
  detectarTipoGestion,
  enlaceMapa,
  fechaArgentina,
  firmarTexto,
  getGestionDir,
  leerCabecera,
  nombreDe,
  plural,
  puedeEliminarGestion,
  puedeGestion,
  tituloDeAviso,
} from './gestion.service';

export const MAX_FOTOS_PROXIMO = 10;
export const MAX_PDFS_PROXIMO = 5;
const TITULO_MAX = 150;
const DESCRIPCION_MAX = 5000;
const FIRMA_HORAS = 2;
// Hora del recordatorio en el día de la fecha prevista (el aviso llega 24 horas antes)
const HORA_RECORDATORIO = 9;

const PRIORIDADES: PrioridadProximo[] = ['alta', 'media', 'baja'];
const ESTADOS: EstadoProximo[] = ['pendiente', 'en_curso'];
const TEXTO_PRIORIDAD: Record<PrioridadProximo, string> = { alta: 'alta', media: 'media', baja: 'baja' };
const TEXTO_ESTADO: Record<EstadoProximo, string> = { pendiente: 'Pendiente', en_curso: 'En curso' };
const CAMPO_A_TIPO: Record<string, TipoArchivoProximo> = { fotos: 'foto', pdfs: 'pdf' };

export interface ProximoCampos {
  titulo?: string;
  descripcion?: string;
  prioridad?: string;
  fechaPrevista?: string;
  estado?: string;
  lat?: string;
  lng?: string;
  // Ids de archivos a quitar, separados por coma (solo superadmin)
  quitar?: string;
}

type ProximoValido = {
  titulo: string;
  descripcion: string;
  prioridad: PrioridadProximo;
  fechaPrevista: string | null;
  estado: EstadoProximo;
  lat: number | null;
  lng: number | null;
};

type ArchivoValidado = { f: ArchivoSubido; tipo: TipoArchivoProximo; ext: string; mime: string };

function validarProximo(c: ProximoCampos): ProximoValido {
  const titulo = (c.titulo ?? '').replace(/\s+/g, ' ').trim();
  if (!titulo) throw new BadRequestException('Completá qué hay que hacer.');
  if (titulo.length > TITULO_MAX) {
    throw new BadRequestException(`"Qué hay que hacer" tiene más de ${TITULO_MAX} caracteres.`);
  }
  const descripcion = (c.descripcion ?? '').trim();
  if (descripcion.length > DESCRIPCION_MAX) {
    throw new BadRequestException(`El detalle tiene más de ${DESCRIPCION_MAX} caracteres.`);
  }
  const prioridad = (c.prioridad ?? '').trim() as PrioridadProximo;
  if (!PRIORIDADES.includes(prioridad)) throw new BadRequestException('Elegí la prioridad.');
  const estado = (c.estado ?? 'pendiente').trim() as EstadoProximo;
  if (!ESTADOS.includes(estado)) throw new BadRequestException('El estado no es válido.');
  const fecha = (c.fechaPrevista ?? '').trim();
  if (fecha && (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(fecha + 'T00:00:00Z')))) {
    throw new BadRequestException('La fecha prevista no es válida.');
  }
  // Ubicación opcional: las dos coordenadas o ninguna
  const latTxt = (c.lat ?? '').trim();
  const lngTxt = (c.lng ?? '').trim();
  let lat: number | null = null;
  let lng: number | null = null;
  if (latTxt || lngTxt) {
    lat = Number(latTxt);
    lng = Number(lngTxt);
    if (
      !latTxt || !lngTxt || !Number.isFinite(lat) || !Number.isFinite(lng) ||
      lat < -90 || lat > 90 || lng < -180 || lng > 180
    ) {
      throw new BadRequestException('La ubicación no es válida.');
    }
  }
  return { titulo, descripcion, prioridad, fechaPrevista: fecha || null, estado, lat, lng };
}

async function validarArchivosProximo(subidos: ArchivoSubido[]): Promise<ArchivoValidado[]> {
  const validados: ArchivoValidado[] = [];
  for (const f of subidos) {
    const esperado = CAMPO_A_TIPO[f.fieldname];
    const t = detectarTipoGestion(await leerCabecera(f.path));
    if (!esperado || !t || t.tipo !== esperado) {
      throw new BadRequestException(`"${f.originalname}" no es ${esperado === 'foto' ? 'una foto JPG o PNG' : 'un PDF'}.`);
    }
    const max = t.tipo === 'pdf' ? MAX_PDF_BYTES : MAX_FOTO_BYTES;
    if (f.size > max) throw new BadRequestException(`"${f.originalname}" pesa más de ${max / MB} MB.`);
    validados.push({ f, tipo: esperado, ext: t.ext, mime: t.mime });
  }
  return validados;
}

function controlarCantidadesProximo(tipos: TipoArchivoProximo[]): void {
  const fotos = tipos.filter((t) => t === 'foto').length;
  const pdfs = tipos.filter((t) => t === 'pdf').length;
  if (fotos > MAX_FOTOS_PROXIMO) throw new BadRequestException(`Hasta ${MAX_FOTOS_PROXIMO} fotos por próximo trabajo.`);
  if (pdfs > MAX_PDFS_PROXIMO) throw new BadRequestException(`Hasta ${MAX_PDFS_PROXIMO} PDF por próximo trabajo.`);
}

function textoArchivos(tipos: TipoArchivoProximo[], signo = ''): string {
  const fotos = tipos.filter((t) => t === 'foto').length;
  const pdfs = tipos.filter((t) => t === 'pdf').length;
  return [
    fotos ? signo + plural(fotos, 'foto', 'fotos') : '',
    pdfs ? signo + plural(pdfs, 'PDF', 'PDF') : '',
  ].filter(Boolean).join(', ');
}

const ORDEN_PRIORIDAD: Record<PrioridadProximo, number> = { alta: 0, media: 1, baja: 2 };

@Injectable()
export class GestionProximosService {
  private readonly logger = new Logger(GestionProximosService.name);

  constructor(
    @InjectRepository(GestionProximo)
    private readonly proximoRepo: Repository<GestionProximo>,
    @InjectRepository(GestionProximoArchivo)
    private readonly archivoRepo: Repository<GestionProximoArchivo>,
    private readonly dataSource: DataSource,
    private readonly notificacionesService: NotificacionesService,
  ) {}

  private verificarAcceso(user: Usuario): void {
    if (!puedeGestion(user)) throw new ForbiddenException('No tenés acceso a Gestión.');
  }

  private urlArchivo(id: number): string {
    const exp = Date.now() + FIRMA_HORAS * 3600 * 1000;
    return `gestion/proximos/archivos/${id}?exp=${exp}&firma=${firmarTexto(`p.${id}.${exp}`)}`;
  }

  private async avisar(titulo: string, mensaje: string, id: number): Promise<void> {
    try {
      await this.notificacionesService.crearNotificacionParaSuperadmin(
        'gestion',
        titulo,
        mensaje,
        'gestion_proximo',
        id,
      );
    } catch (e) {
      this.logger.error(`No se pudo crear el aviso del próximo ${id}: ${e instanceof Error ? e.message : e}`);
    }
  }

  private async guardarArchivos(
    manager: EntityManager,
    proximoId: number,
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
        manager.create(GestionProximoArchivo, {
          proximoId,
          tipo: v.tipo,
          nombreOriginal: (v.f.originalname || archivo).slice(0, 255),
          archivo,
          mimetype: v.mime,
          tamano: v.f.size,
        }),
      );
    }
  }

  // Destino del recordatorio: la admin activa con gestion:read (hoy María José).
  // Si no hay ninguna, el recordatorio queda solo para quien lo cargó.
  private async destinoGestion(): Promise<number | null> {
    const u = await this.dataSource
      .getRepository(Usuario)
      .createQueryBuilder('usuario')
      .innerJoin('usuario.usuarioRoles', 'usuarioRol')
      .innerJoin('usuarioRol.rol', 'rol')
      .where('rol.rol = :rolAdmin', { rolAdmin: ValidRoles.admin })
      .andWhere(':permiso = ANY(rol.permisos)', { permiso: Permisos.GESTION_READ })
      .andWhere('usuario.isActive = :activo', { activo: true })
      .orderBy('usuario.apellido', 'ASC')
      .addOrderBy('usuario.nombre', 'ASC')
      .getOne();
    return u ? Number(u.dni) : null;
  }

  // Crea, actualiza o borra el recordatorio del próximo. Si falla, el próximo queda igual.
  private async sincronizarRecordatorio(
    p: { id: number; titulo: string; prioridad: PrioridadProximo; fechaPrevista: string | null; recordatorioId: number | null },
    creadorDni: number,
  ): Promise<void> {
    try {
      const repo = this.dataSource.getRepository(Recordatorio);
      if (!p.fechaPrevista) {
        if (p.recordatorioId) {
          await repo.delete({ id: p.recordatorioId });
          await this.proximoRepo.update({ id: p.id }, { recordatorioId: null });
        }
        return;
      }
      const [a, m, d] = p.fechaPrevista.slice(0, 10).split('-').map(Number);
      const fecha = new Date(a, m - 1, d, HORA_RECORDATORIO, 0, 0);
      const descripcion =
        `Próximo trabajo: ${p.titulo} · prioridad ${TEXTO_PRIORIDAD[p.prioridad]} · ` +
        `previsto para el ${fechaArgentina(p.fechaPrevista.slice(0, 10))}. ` +
        'Ver en Gestión › Listado de Próximos Trabajos. Recordatorio automático.';
      const existente = p.recordatorioId ? await repo.findOne({ where: { id: p.recordatorioId } }) : null;
      if (existente) {
        existente.fecha = fecha;
        existente.descripcion = descripcion;
        await repo.save(existente);
        return;
      }
      const destino = (await this.destinoGestion()) ?? creadorDni;
      const nuevo = await repo.save(
        repo.create({
          fecha,
          descripcion,
          usuario: { dni: creadorDni } as Usuario,
          destinoDni: destino,
          paraTodos: false,
        }),
      );
      await this.proximoRepo.update({ id: p.id }, { recordatorioId: nuevo.id });
    } catch (e) {
      this.logger.error(`No se pudo actualizar el recordatorio del próximo ${p.id}: ${e instanceof Error ? e.message : e}`);
    }
  }

  // La copia de ~/respaldo_gestion (enlaces de respaldar.sh) no se toca
  private async borrarDelDisco(archivos: GestionProximoArchivo[]): Promise<void> {
    const dir = getGestionDir();
    await Promise.all(
      archivos.map((a) =>
        unlink(join(dir, a.archivo)).catch((e: unknown) => {
          this.logger.warn(`No se pudo borrar ${a.archivo}: ${e instanceof Error ? e.message : e}`);
        }),
      ),
    );
  }

  // Ordenados por prioridad (alta primero), después por fecha prevista (sin fecha al final)
  async listar(user: Usuario) {
    this.verificarAcceso(user);
    const lista = await this.proximoRepo.find({
      relations: { archivos: true },
      order: { id: 'ASC', archivos: { id: 'ASC' } },
    });
    lista.sort((a, b) => {
      const p = ORDEN_PRIORIDAD[a.prioridad] - ORDEN_PRIORIDAD[b.prioridad];
      if (p !== 0) return p;
      if (a.fechaPrevista !== b.fechaPrevista) {
        if (!a.fechaPrevista) return 1;
        if (!b.fechaPrevista) return -1;
        return a.fechaPrevista < b.fechaPrevista ? -1 : 1;
      }
      return a.id - b.id;
    });
    return lista.map((p) => ({
      id: p.id,
      titulo: p.titulo,
      descripcion: p.descripcion,
      prioridad: p.prioridad,
      fechaPrevista: p.fechaPrevista,
      estado: p.estado,
      lat: p.lat,
      lng: p.lng,
      creadoPorNombre: p.creadoPorNombre,
      created_at: p.created_at,
      editadoPorNombre: p.editadoPorNombre ?? null,
      editadoAt: p.editadoAt ?? null,
      archivos: (p.archivos ?? []).map((a) => ({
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
    campos: ProximoCampos,
    archivos: Record<string, ArchivoSubido[] | undefined> | undefined,
    user: Usuario,
  ) {
    const subidos = Object.values(archivos ?? {}).flatMap((l) => l ?? []);
    const temporales = subidos.map((f) => f.path);
    try {
      this.verificarAcceso(user);
      const v = validarProximo(campos);
      const validados = await validarArchivosProximo(subidos);
      controlarCantidadesProximo(validados.map((x) => x.tipo));
      if (validados.length > 0) await mkdir(getGestionDir(), { recursive: true, mode: 0o750 });
      const movidos: string[] = [];
      const nombre = nombreDe(user);
      let id: number;
      try {
        id = await this.dataSource.transaction(async (manager) => {
          const p = await manager.save(
            manager.create(GestionProximo, {
              titulo: v.titulo,
              descripcion: v.descripcion || null,
              prioridad: v.prioridad,
              fechaPrevista: v.fechaPrevista,
              estado: v.estado,
              lat: v.lat,
              lng: v.lng,
              creadoPorDni: user.dni,
              creadoPorNombre: nombre.slice(0, 200),
            }),
          );
          await this.guardarArchivos(manager, p.id, validados, movidos);
          return p.id;
        });
      } catch (e) {
        await borrarSilencioso(movidos);
        throw e;
      }
      await this.sincronizarRecordatorio(
        { id, titulo: v.titulo, prioridad: v.prioridad, fechaPrevista: v.fechaPrevista, recordatorioId: null },
        user.dni,
      );

      const archivosTxt = textoArchivos(validados.map((x) => x.tipo));
      const aviso = tituloDeAviso(
        'Gestión · Próximo trabajo nuevo · ',
        v.titulo,
        ` · prioridad ${TEXTO_PRIORIDAD[v.prioridad]}` +
          (v.fechaPrevista ? ` · para el ${fechaArgentina(v.fechaPrevista)}` : '') +
          ` · por ${nombre}`,
      );
      await this.avisar(
        aviso.texto,
        (aviso.acortado ? `${v.titulo} | ` : '') +
          `${v.descripcion || 'Sin detalle'} | Estado: ${TEXTO_ESTADO[v.estado]}` +
          (v.lat !== null && v.lng !== null ? ` | Ubicación: ${enlaceMapa(v.lat, v.lng)}` : '') +
          (archivosTxt ? ` | Archivos: ${archivosTxt}` : ''),
        id,
      );
      return { id };
    } finally {
      await borrarSilencioso(temporales);
    }
  }

  async editar(
    id: number,
    campos: ProximoCampos,
    archivos: Record<string, ArchivoSubido[] | undefined> | undefined,
    user: Usuario,
  ) {
    const subidos = Object.values(archivos ?? {}).flatMap((l) => l ?? []);
    const temporales = subidos.map((f) => f.path);
    try {
      this.verificarAcceso(user);
      const actual = await this.proximoRepo.findOne({ where: { id }, relations: { archivos: true } });
      if (!actual) throw new NotFoundException('El próximo trabajo no existe (quizás lo eliminaron o ya se realizó).');
      const nuevo = validarProximo(campos);

      const textoQuitar = (campos.quitar ?? '').trim();
      const idsQuitar = textoQuitar
        ? [...new Set(textoQuitar.split(',').map((s) => Number(s.trim())))]
        : [];
      if (idsQuitar.length > 0 && !puedeEliminarGestion(user)) {
        throw new ForbiddenException('Solo el super admin puede quitar archivos.');
      }
      const existentes = actual.archivos ?? [];
      const quitados: GestionProximoArchivo[] = [];
      for (const q of idsQuitar) {
        const a = existentes.find((x) => x.id === q);
        if (!Number.isInteger(q) || !a) {
          throw new BadRequestException('Uno de los archivos a quitar no es de este próximo trabajo.');
        }
        quitados.push(a);
      }
      const validados = await validarArchivosProximo(subidos);
      const quedan = existentes.filter((a) => !idsQuitar.includes(a.id));
      controlarCantidadesProximo([...quedan.map((a) => a.tipo), ...validados.map((x) => x.tipo)]);

      const cambios: string[] = [];
      const detalle: string[] = [];
      if (nuevo.titulo !== actual.titulo) {
        cambios.push('qué hay que hacer');
        detalle.push(`Antes: "${actual.titulo}"`);
      }
      if (nuevo.descripcion !== (actual.descripcion ?? '')) {
        cambios.push('detalle');
        detalle.push(`Detalle nuevo: ${nuevo.descripcion || '(vacío)'}`);
      }
      if (nuevo.prioridad !== actual.prioridad) {
        cambios.push(`prioridad ${TEXTO_PRIORIDAD[nuevo.prioridad]}`);
        detalle.push(`Prioridad: ${TEXTO_PRIORIDAD[actual.prioridad]} → ${TEXTO_PRIORIDAD[nuevo.prioridad]}`);
      }
      if (nuevo.fechaPrevista !== actual.fechaPrevista) {
        const f = (x: string | null) => (x ? fechaArgentina(x) : 'sin fecha');
        cambios.push(nuevo.fechaPrevista ? `para el ${fechaArgentina(nuevo.fechaPrevista)}` : 'sin fecha');
        detalle.push(`Fecha prevista: ${f(actual.fechaPrevista)} → ${f(nuevo.fechaPrevista)}`);
      }
      if (nuevo.estado !== actual.estado) {
        cambios.push(TEXTO_ESTADO[nuevo.estado].toLowerCase());
        detalle.push(`Estado: ${TEXTO_ESTADO[actual.estado]} → ${TEXTO_ESTADO[nuevo.estado]}`);
      }
      const difiere = (a: number | null, b: number | null) =>
        (a === null) !== (b === null) || (a !== null && b !== null && Math.abs(a - b) > 1e-7);
      if (difiere(nuevo.lat, actual.lat) || difiere(nuevo.lng, actual.lng)) {
        cambios.push('ubicación');
        detalle.push(
          nuevo.lat !== null && nuevo.lng !== null
            ? `Ubicación nueva: ${enlaceMapa(nuevo.lat, nuevo.lng)}`
            : 'Se quitó la ubicación',
        );
      }
      if (validados.length > 0) {
        cambios.push(textoArchivos(validados.map((x) => x.tipo), '+'));
        detalle.push(`Agregó: ${validados.map((x) => x.f.originalname).join(', ')}`);
      }
      if (quitados.length > 0) {
        cambios.push(textoArchivos(quitados.map((a) => a.tipo), '−'));
        detalle.push(`Quitó: ${quitados.map((a) => a.nombreOriginal).join(', ')}`);
      }
      if (cambios.length === 0) throw new BadRequestException('No hay cambios para guardar.');

      if (validados.length > 0) await mkdir(getGestionDir(), { recursive: true, mode: 0o750 });
      const movidos: string[] = [];
      const nombre = nombreDe(user);
      try {
        await this.dataSource.transaction(async (manager) => {
          await manager.update(GestionProximo, { id }, {
            titulo: nuevo.titulo,
            descripcion: nuevo.descripcion || null,
            prioridad: nuevo.prioridad,
            fechaPrevista: nuevo.fechaPrevista,
            estado: nuevo.estado,
            lat: nuevo.lat,
            lng: nuevo.lng,
            editadoPorNombre: nombre.slice(0, 200),
            editadoAt: new Date(),
          });
          if (quitados.length > 0) {
            await manager.delete(GestionProximoArchivo, { id: In(quitados.map((a) => a.id)), proximoId: id });
          }
          await this.guardarArchivos(manager, id, validados, movidos);
        });
      } catch (e) {
        await borrarSilencioso(movidos);
        throw e;
      }
      await this.borrarDelDisco(quitados);
      await this.sincronizarRecordatorio(
        {
          id,
          titulo: nuevo.titulo,
          prioridad: nuevo.prioridad,
          fechaPrevista: nuevo.fechaPrevista,
          recordatorioId: actual.recordatorioId ?? null,
        },
        Number(actual.creadoPorDni),
      );

      const aviso = tituloDeAviso(
        'Gestión · Próximo trabajo editado · ',
        nuevo.titulo,
        ` · ${cambios.join(', ')} · por ${nombre}`,
      );
      await this.avisar(
        aviso.texto,
        (aviso.acortado ? `${nuevo.titulo} | ` : '') + `${detalle.join(' | ')} | Cargado por ${actual.creadoPorNombre}`,
        id,
      );
      return { id };
    } finally {
      await borrarSilencioso(temporales);
    }
  }

  // Solo superadmin. Borra el próximo trabajo y sus archivos de GESTION_DIR.
  async eliminar(id: number, user: Usuario) {
    this.verificarAcceso(user);
    if (!puedeEliminarGestion(user)) {
      throw new ForbiddenException('Solo el super admin puede eliminar próximos trabajos.');
    }
    const p = await this.proximoRepo.findOne({ where: { id }, relations: { archivos: true } });
    if (!p) throw new NotFoundException('El próximo trabajo no existe (quizás ya lo eliminaron o se realizó).');
    const archivos = p.archivos ?? [];
    await this.dataSource.transaction(async (manager) => {
      await manager.delete(GestionProximoArchivo, { proximoId: id });
      await manager.delete(GestionProximo, { id });
      if (p.recordatorioId) await manager.delete(Recordatorio, { id: p.recordatorioId });
    });
    await this.borrarDelDisco(archivos);

    const nombre = nombreDe(user);
    const aviso = tituloDeAviso(
      'Gestión · Próximo trabajo eliminado · ',
      p.titulo,
      ` · prioridad ${TEXTO_PRIORIDAD[p.prioridad]} · por ${nombre}`,
    );
    await this.avisar(
      aviso.texto,
      (aviso.acortado ? `${p.titulo} | ` : '') +
        `Cargado por ${p.creadoPorNombre} | ${p.descripcion || 'Sin detalle'}` +
        (archivos.length ? ` | Archivos: ${archivos.map((a) => a.nombreOriginal).join(', ')}` : ''),
      id,
    );
    return { eliminado: true };
  }

  async archivoFirmado(id: number, exp: string, firma: string) {
    const expNum = Number(exp);
    if (!Number.isFinite(expNum) || expNum < Date.now() || typeof firma !== 'string') {
      throw new ForbiddenException('El enlace venció. Recargá la página.');
    }
    const esperada = Buffer.from(firmarTexto(`p.${id}.${expNum}`), 'hex');
    const recibida = Buffer.from(firma, 'hex');
    if (recibida.length !== esperada.length || !timingSafeEqual(recibida, esperada)) {
      throw new ForbiddenException('El enlace no es válido. Recargá la página.');
    }
    const a = await this.archivoRepo.findOneBy({ id });
    if (!a) throw new NotFoundException('Archivo no encontrado.');
    return { ruta: join(getGestionDir(), a.archivo), mimetype: a.mimetype, nombreOriginal: a.nombreOriginal };
  }
}
