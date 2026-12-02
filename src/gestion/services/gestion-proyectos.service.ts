// src/gestion/services/gestion-proyectos.service.ts
// Proyectos: obras grandes con entregas (parcial, final o "cómo se vería") y sus
// archivos. Mismos permisos que Gestión: crear, editar y subir entregas, superadmin
// y gestion:read; eliminar proyectos, entregas y archivos, solo superadmin.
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
import { extname, join } from 'path';
import { EstadoProyecto, GestionProyecto } from '../entities/gestion-proyecto.entity';
import { GestionProyectoEntrega, TipoEntrega } from '../entities/gestion-proyecto-entrega.entity';
import {
  GestionProyectoArchivo,
  TipoArchivoProyecto,
} from '../entities/gestion-proyecto-archivo.entity';
import { NotificacionesService } from 'src/notificaciones/services/notificaciones.service';
import { Usuario } from 'src/usuario/entities/usuario.entity';
import {
  ArchivoSubido,
  MAX_FOTO_BYTES,
  MAX_VIDEO_BYTES,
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

// Por entrega
export const MAX_FOTOS_ENTREGA = 30;
export const MAX_VIDEOS_ENTREGA = 5;
export const MAX_PDFS_ENTREGA = 10;
export const MAX_DOCS_ENTREGA = 10;
// PDF (planos), Word y Excel
export const MAX_DOC_BYTES = 30 * MB;
const NOMBRE_MAX = 150;
const TEXTO_MAX = 5000;
const FIRMA_HORAS = 2;

const ESTADOS: EstadoProyecto[] = ['elaboracion', 'ejecucion', 'terminado'];
const TEXTO_ESTADO: Record<EstadoProyecto, string> = {
  elaboracion: 'En elaboración',
  ejecucion: 'En ejecución',
  terminado: 'Terminado',
};
const TIPOS_ENTREGA: TipoEntrega[] = ['parcial', 'final', 'render'];
const TEXTO_ENTREGA: Record<TipoEntrega, string> = {
  parcial: 'parcial',
  final: 'final',
  render: 'cómo se vería',
};
// Campo del formulario → tipos que acepta
const CAMPO_A_TIPOS: Record<string, TipoArchivoProyecto[]> = {
  fotos: ['foto'],
  videos: ['video'],
  pdfs: ['pdf'],
  docs: ['word', 'excel'],
};
const QUE_ES: Record<string, string> = {
  fotos: 'una foto JPG o PNG',
  videos: 'un video MP4, MOV o WEBM',
  pdfs: 'un PDF',
  docs: 'un archivo de Word o Excel',
};

export interface ProyectoCampos {
  nombre?: unknown;
  descripcion?: unknown;
  estado?: unknown;
  fechaInicio?: unknown;
  fechaFin?: unknown;
  lat?: unknown;
  lng?: unknown;
}

export interface EntregaCampos {
  tipo?: string;
  titulo?: string;
  nota?: string;
  // Ids de archivos a quitar, separados por coma (solo superadmin)
  quitar?: string;
}

type ProyectoValido = {
  nombre: string;
  descripcion: string;
  estado: EstadoProyecto;
  fechaInicio: string | null;
  fechaFin: string | null;
  lat: number | null;
  lng: number | null;
};

type EntregaValida = { tipo: TipoEntrega; titulo: string; nota: string };

type ArchivoValidado = { f: ArchivoSubido; tipo: TipoArchivoProyecto; ext: string; mime: string };

const texto = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

function validarFecha(v: unknown, que: string): string | null {
  const f = texto(v).trim();
  if (!f) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || Number.isNaN(Date.parse(f + 'T00:00:00Z'))) {
    throw new BadRequestException(`La fecha de ${que} no es válida.`);
  }
  return f;
}

function validarProyecto(c: ProyectoCampos): ProyectoValido {
  const nombre = texto(c.nombre).replace(/\s+/g, ' ').trim();
  if (!nombre) throw new BadRequestException('Completá el nombre del proyecto.');
  if (nombre.length > NOMBRE_MAX) {
    throw new BadRequestException(`El nombre tiene más de ${NOMBRE_MAX} caracteres.`);
  }
  const descripcion = texto(c.descripcion).trim();
  if (descripcion.length > TEXTO_MAX) {
    throw new BadRequestException(`La descripción tiene más de ${TEXTO_MAX} caracteres.`);
  }
  const estado = (texto(c.estado).trim() || 'elaboracion') as EstadoProyecto;
  if (!ESTADOS.includes(estado)) throw new BadRequestException('El estado no es válido.');
  const fechaInicio = validarFecha(c.fechaInicio, 'inicio');
  const fechaFin = validarFecha(c.fechaFin, 'fin prevista');
  if (fechaInicio && fechaFin && fechaFin < fechaInicio) {
    throw new BadRequestException('La fecha de fin no puede ser anterior a la de inicio.');
  }
  // Ubicación opcional: las dos coordenadas o ninguna
  const latTxt = texto(c.lat).trim();
  const lngTxt = texto(c.lng).trim();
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
  return { nombre, descripcion, estado, fechaInicio, fechaFin, lat, lng };
}

function validarEntrega(c: EntregaCampos): EntregaValida {
  const tipo = (c.tipo ?? '').trim() as TipoEntrega;
  if (!TIPOS_ENTREGA.includes(tipo)) throw new BadRequestException('Elegí el tipo de entrega.');
  const titulo = (c.titulo ?? '').replace(/\s+/g, ' ').trim();
  if (!titulo) throw new BadRequestException('Completá el título de la entrega.');
  if (titulo.length > NOMBRE_MAX) {
    throw new BadRequestException(`El título tiene más de ${NOMBRE_MAX} caracteres.`);
  }
  const nota = (c.nota ?? '').trim();
  if (nota.length > TEXTO_MAX) throw new BadRequestException(`La nota tiene más de ${TEXTO_MAX} caracteres.`);
  return { tipo, titulo, nota };
}

// Word y Excel: por la firma del contenedor (ZIP para .docx/.xlsx, OLE para
// .doc/.xls) y la extensión del nombre. Se descargan, no se abren en el navegador.
function detectarOffice(cab: Buffer, nombre: string): { tipo: TipoArchivoProyecto; ext: string; mime: string } | null {
  const ext = extname(nombre || '').toLowerCase();
  const zip = cab.length >= 4 && cab[0] === 0x50 && cab[1] === 0x4b && cab[2] === 0x03 && cab[3] === 0x04;
  const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const esOle = cab.length >= 8 && cab.subarray(0, 8).equals(ole);
  if (zip && ext === '.docx') {
    return { tipo: 'word', ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
  }
  if (zip && ext === '.xlsx') {
    return { tipo: 'excel', ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  }
  if (esOle && ext === '.doc') return { tipo: 'word', ext: 'doc', mime: 'application/msword' };
  if (esOle && ext === '.xls') return { tipo: 'excel', ext: 'xls', mime: 'application/vnd.ms-excel' };
  return null;
}

async function validarArchivos(subidos: ArchivoSubido[]): Promise<ArchivoValidado[]> {
  const validados: ArchivoValidado[] = [];
  for (const f of subidos) {
    const aceptados = CAMPO_A_TIPOS[f.fieldname];
    const cab = await leerCabecera(f.path);
    const t = detectarTipoGestion(cab) ?? detectarOffice(cab, f.originalname);
    if (!aceptados || !t || !aceptados.includes(t.tipo)) {
      throw new BadRequestException(`"${f.originalname}" no es ${QUE_ES[f.fieldname] ?? 'un archivo permitido'}.`);
    }
    const max = t.tipo === 'video' ? MAX_VIDEO_BYTES : t.tipo === 'foto' ? MAX_FOTO_BYTES : MAX_DOC_BYTES;
    if (f.size > max) throw new BadRequestException(`"${f.originalname}" pesa más de ${max / MB} MB.`);
    validados.push({ f, tipo: t.tipo, ext: t.ext, mime: t.mime });
  }
  return validados;
}

type Cuenta = Record<TipoArchivoProyecto, number>;

function contar(tipos: TipoArchivoProyecto[]): Cuenta {
  const c: Cuenta = { foto: 0, video: 0, pdf: 0, word: 0, excel: 0 };
  for (const t of tipos) c[t]++;
  return c;
}

function controlarCantidades(tipos: TipoArchivoProyecto[]): void {
  const c = contar(tipos);
  if (tipos.length < 1) throw new BadRequestException('La entrega tiene que tener al menos un archivo.');
  if (c.foto > MAX_FOTOS_ENTREGA) throw new BadRequestException(`Hasta ${MAX_FOTOS_ENTREGA} fotos por entrega.`);
  if (c.video > MAX_VIDEOS_ENTREGA) throw new BadRequestException(`Hasta ${MAX_VIDEOS_ENTREGA} videos por entrega.`);
  if (c.pdf > MAX_PDFS_ENTREGA) throw new BadRequestException(`Hasta ${MAX_PDFS_ENTREGA} PDF por entrega.`);
  if (c.word + c.excel > MAX_DOCS_ENTREGA) {
    throw new BadRequestException(`Hasta ${MAX_DOCS_ENTREGA} archivos de Word o Excel por entrega.`);
  }
}

// "3 fotos, 1 video, 2 PDF, 1 Word" (solo lo que hay)
function textoArchivos(tipos: TipoArchivoProyecto[], signo = ''): string {
  const c = contar(tipos);
  return [
    c.foto ? signo + plural(c.foto, 'foto', 'fotos') : '',
    c.video ? signo + plural(c.video, 'video', 'videos') : '',
    c.pdf ? signo + plural(c.pdf, 'PDF', 'PDF') : '',
    c.word ? signo + plural(c.word, 'Word', 'Word') : '',
    c.excel ? signo + plural(c.excel, 'Excel', 'Excel') : '',
  ].filter(Boolean).join(', ');
}

const fechaTxt = (f: string | null) => (f ? fechaArgentina(f) : 'sin fecha');

@Injectable()
export class GestionProyectosService {
  private readonly logger = new Logger(GestionProyectosService.name);

  constructor(
    @InjectRepository(GestionProyecto)
    private readonly proyectoRepo: Repository<GestionProyecto>,
    @InjectRepository(GestionProyectoEntrega)
    private readonly entregaRepo: Repository<GestionProyectoEntrega>,
    @InjectRepository(GestionProyectoArchivo)
    private readonly archivoRepo: Repository<GestionProyectoArchivo>,
    private readonly dataSource: DataSource,
    private readonly notificacionesService: NotificacionesService,
  ) {}

  private verificarAcceso(user: Usuario): void {
    if (!puedeGestion(user)) throw new ForbiddenException('No tenés acceso a Gestión.');
  }

  // Firma "y.id.exp": no choca con trabajos ("id.exp") ni con próximos ("p.id.exp")
  private urlArchivo(id: number): string {
    const exp = Date.now() + FIRMA_HORAS * 3600 * 1000;
    return `gestion/proyectos/archivos/${id}?exp=${exp}&firma=${firmarTexto(`y.${id}.${exp}`)}`;
  }

  private async avisar(titulo: string, mensaje: string, proyectoId: number): Promise<void> {
    try {
      await this.notificacionesService.crearNotificacionParaSuperadmin(
        'gestion',
        titulo,
        mensaje.slice(0, 4000),
        'gestion_proyecto',
        proyectoId,
      );
    } catch (e) {
      this.logger.error(`No se pudo crear el aviso del proyecto ${proyectoId}: ${e instanceof Error ? e.message : e}`);
    }
  }

  private async guardarArchivos(
    manager: EntityManager,
    entregaId: number,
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
        manager.create(GestionProyectoArchivo, {
          entregaId,
          tipo: v.tipo,
          nombreOriginal: (v.f.originalname || archivo).slice(0, 255),
          archivo,
          mimetype: v.mime,
          tamano: v.f.size,
        }),
      );
    }
  }

  // La copia de ~/respaldo_gestion (enlaces de respaldar.sh) no se toca
  private async borrarDelDisco(archivos: GestionProyectoArchivo[]): Promise<void> {
    const dir = getGestionDir();
    await Promise.all(
      archivos.map((a) =>
        unlink(join(dir, a.archivo)).catch((e: unknown) => {
          this.logger.warn(`No se pudo borrar ${a.archivo}: ${e instanceof Error ? e.message : e}`);
        }),
      ),
    );
  }

  private async buscarProyecto(id: number): Promise<GestionProyecto> {
    const p = await this.proyectoRepo.findOneBy({ id });
    if (!p) throw new NotFoundException('El proyecto no existe (quizás lo eliminaron).');
    return p;
  }

  // Proyectos del más nuevo al más viejo; entregas de la más nueva a la más vieja
  async listar(user: Usuario) {
    this.verificarAcceso(user);
    const lista = await this.proyectoRepo.find({
      relations: { entregas: { archivos: true } },
      order: { id: 'DESC', entregas: { id: 'DESC', archivos: { id: 'ASC' } } },
    });
    return lista.map((p) => ({
      id: p.id,
      nombre: p.nombre,
      descripcion: p.descripcion,
      estado: p.estado,
      fechaInicio: p.fechaInicio,
      fechaFin: p.fechaFin,
      lat: p.lat,
      lng: p.lng,
      creadoPorNombre: p.creadoPorNombre,
      created_at: p.created_at,
      editadoPorNombre: p.editadoPorNombre ?? null,
      editadoAt: p.editadoAt ?? null,
      entregas: (p.entregas ?? []).map((e) => ({
        id: e.id,
        tipo: e.tipo,
        titulo: e.titulo,
        nota: e.nota,
        creadoPorNombre: e.creadoPorNombre,
        created_at: e.created_at,
        editadoPorNombre: e.editadoPorNombre ?? null,
        editadoAt: e.editadoAt ?? null,
        archivos: (e.archivos ?? []).map((a) => ({
          id: a.id,
          tipo: a.tipo,
          nombreOriginal: a.nombreOriginal,
          mimetype: a.mimetype,
          tamano: Number(a.tamano),
          url: this.urlArchivo(a.id),
        })),
      })),
    }));
  }

  async crearProyecto(campos: ProyectoCampos, user: Usuario) {
    this.verificarAcceso(user);
    const v = validarProyecto(campos ?? {});
    const nombre = nombreDe(user);
    const p = await this.proyectoRepo.save(
      this.proyectoRepo.create({
        nombre: v.nombre,
        descripcion: v.descripcion || null,
        estado: v.estado,
        fechaInicio: v.fechaInicio,
        fechaFin: v.fechaFin,
        lat: v.lat,
        lng: v.lng,
        creadoPorDni: user.dni,
        creadoPorNombre: nombre.slice(0, 200),
      }),
    );
    const aviso = tituloDeAviso('Gestión · Proyecto nuevo · ', v.nombre, ` · ${TEXTO_ESTADO[v.estado].toLowerCase()} · por ${nombre}`);
    await this.avisar(
      aviso.texto,
      (aviso.acortado ? `${v.nombre} | ` : '') +
        `${v.descripcion || 'Sin descripción'} | Inicio: ${fechaTxt(v.fechaInicio)} | Fin previsto: ${fechaTxt(v.fechaFin)}` +
        (v.lat !== null && v.lng !== null ? ` | Ubicación: ${enlaceMapa(v.lat, v.lng)}` : ''),
      p.id,
    );
    return { id: p.id };
  }

  async editarProyecto(id: number, campos: ProyectoCampos, user: Usuario) {
    this.verificarAcceso(user);
    const actual = await this.buscarProyecto(id);
    const nuevo = validarProyecto(campos ?? {});
    const cambios: string[] = [];
    const detalle: string[] = [];
    if (nuevo.nombre !== actual.nombre) {
      cambios.push('nombre');
      detalle.push(`Antes: "${actual.nombre}"`);
    }
    if (nuevo.descripcion !== (actual.descripcion ?? '')) {
      cambios.push('descripción');
      detalle.push(`Descripción nueva: ${nuevo.descripcion || '(vacía)'}`);
    }
    if (nuevo.estado !== actual.estado) {
      cambios.push(TEXTO_ESTADO[nuevo.estado].toLowerCase());
      detalle.push(`Estado: ${TEXTO_ESTADO[actual.estado]} → ${TEXTO_ESTADO[nuevo.estado]}`);
    }
    if (nuevo.fechaInicio !== actual.fechaInicio) {
      cambios.push('inicio');
      detalle.push(`Inicio: ${fechaTxt(actual.fechaInicio)} → ${fechaTxt(nuevo.fechaInicio)}`);
    }
    if (nuevo.fechaFin !== actual.fechaFin) {
      cambios.push('fin previsto');
      detalle.push(`Fin previsto: ${fechaTxt(actual.fechaFin)} → ${fechaTxt(nuevo.fechaFin)}`);
    }
    const difiere = (a: number | null, b: number | null) =>
      (a === null) !== (b === null) || (a !== null && b !== null && Math.abs(a - b) > 1e-7);
    if (difiere(nuevo.lat, actual.lat) || difiere(nuevo.lng, actual.lng)) {
      cambios.push('ubicación');
      detalle.push(
        nuevo.lat !== null && nuevo.lng !== null ? `Ubicación nueva: ${enlaceMapa(nuevo.lat, nuevo.lng)}` : 'Se quitó la ubicación',
      );
    }
    if (cambios.length === 0) throw new BadRequestException('No hay cambios para guardar.');
    const nombre = nombreDe(user);
    await this.proyectoRepo.update({ id }, {
      nombre: nuevo.nombre,
      descripcion: nuevo.descripcion || null,
      estado: nuevo.estado,
      fechaInicio: nuevo.fechaInicio,
      fechaFin: nuevo.fechaFin,
      lat: nuevo.lat,
      lng: nuevo.lng,
      editadoPorNombre: nombre.slice(0, 200),
      editadoAt: new Date(),
    });
    const aviso = tituloDeAviso('Gestión · Proyecto editado · ', nuevo.nombre, ` · ${cambios.join(', ')} · por ${nombre}`);
    await this.avisar(
      aviso.texto,
      (aviso.acortado ? `${nuevo.nombre} | ` : '') + `${detalle.join(' | ')} | Creado por ${actual.creadoPorNombre}`,
      id,
    );
    return { id };
  }

  // Solo superadmin. Borra el proyecto, sus entregas y sus archivos de GESTION_DIR.
  async eliminarProyecto(id: number, user: Usuario) {
    this.verificarAcceso(user);
    if (!puedeEliminarGestion(user)) {
      throw new ForbiddenException('Solo el super admin puede eliminar proyectos.');
    }
    const p = await this.proyectoRepo.findOne({ where: { id }, relations: { entregas: { archivos: true } } });
    if (!p) throw new NotFoundException('El proyecto no existe (quizás ya lo eliminaron).');
    const entregas = p.entregas ?? [];
    const archivos = entregas.flatMap((e) => e.archivos ?? []);
    await this.dataSource.transaction(async (manager) => {
      if (entregas.length > 0) {
        await manager.delete(GestionProyectoArchivo, { entregaId: In(entregas.map((e) => e.id)) });
        await manager.delete(GestionProyectoEntrega, { proyectoId: id });
      }
      await manager.delete(GestionProyecto, { id });
    });
    await this.borrarDelDisco(archivos);

    const nombre = nombreDe(user);
    const aviso = tituloDeAviso(
      'Gestión · Proyecto eliminado · ',
      p.nombre,
      ` · ${plural(entregas.length, 'entrega', 'entregas')} · ${plural(archivos.length, 'archivo', 'archivos')} · por ${nombre}`,
    );
    await this.avisar(
      aviso.texto,
      (aviso.acortado ? `${p.nombre} | ` : '') +
        `Creado por ${p.creadoPorNombre} | ${p.descripcion || 'Sin descripción'}` +
        (archivos.length ? ` | Archivos: ${archivos.map((a) => a.nombreOriginal).join(', ')}` : ''),
      id,
    );
    return { eliminado: true };
  }

  async crearEntrega(
    proyectoId: number,
    campos: EntregaCampos,
    archivos: Record<string, ArchivoSubido[] | undefined> | undefined,
    user: Usuario,
  ) {
    const subidos = Object.values(archivos ?? {}).flatMap((l) => l ?? []);
    const temporales = subidos.map((f) => f.path);
    try {
      this.verificarAcceso(user);
      const proyecto = await this.buscarProyecto(proyectoId);
      const v = validarEntrega(campos ?? {});
      const validados = await validarArchivos(subidos);
      controlarCantidades(validados.map((x) => x.tipo));
      await mkdir(getGestionDir(), { recursive: true, mode: 0o750 });
      const movidos: string[] = [];
      const nombre = nombreDe(user);
      let id: number;
      try {
        id = await this.dataSource.transaction(async (manager) => {
          const e = await manager.save(
            manager.create(GestionProyectoEntrega, {
              proyectoId,
              tipo: v.tipo,
              titulo: v.titulo,
              nota: v.nota || null,
              creadoPorDni: user.dni,
              creadoPorNombre: nombre.slice(0, 200),
            }),
          );
          await this.guardarArchivos(manager, e.id, validados, movidos);
          return e.id;
        });
      } catch (e) {
        await borrarSilencioso(movidos);
        throw e;
      }
      const archivosTxt = textoArchivos(validados.map((x) => x.tipo));
      const aviso = tituloDeAviso(
        `Gestión · Entrega ${TEXTO_ENTREGA[v.tipo]} · `,
        proyecto.nombre,
        ` · ${archivosTxt} · por ${nombre}`,
      );
      await this.avisar(
        aviso.texto,
        (aviso.acortado ? `${proyecto.nombre} | ` : '') +
          `${v.titulo} | ${v.nota || 'Sin nota'} | Archivos: ${validados.map((x) => x.f.originalname).join(', ')}`,
        proyectoId,
      );
      return { id };
    } finally {
      await borrarSilencioso(temporales);
    }
  }

  async editarEntrega(
    id: number,
    campos: EntregaCampos,
    archivos: Record<string, ArchivoSubido[] | undefined> | undefined,
    user: Usuario,
  ) {
    const subidos = Object.values(archivos ?? {}).flatMap((l) => l ?? []);
    const temporales = subidos.map((f) => f.path);
    try {
      this.verificarAcceso(user);
      const actual = await this.entregaRepo.findOne({ where: { id }, relations: { archivos: true, proyecto: true } });
      if (!actual) throw new NotFoundException('La entrega no existe (quizás la eliminaron).');
      const nuevo = validarEntrega(campos ?? {});

      const textoQuitar = (campos?.quitar ?? '').trim();
      const idsQuitar = textoQuitar ? [...new Set(textoQuitar.split(',').map((s) => Number(s.trim())))] : [];
      if (idsQuitar.length > 0 && !puedeEliminarGestion(user)) {
        throw new ForbiddenException('Solo el super admin puede quitar archivos.');
      }
      const existentes = actual.archivos ?? [];
      const quitados: GestionProyectoArchivo[] = [];
      for (const q of idsQuitar) {
        const a = existentes.find((x) => x.id === q);
        if (!Number.isInteger(q) || !a) throw new BadRequestException('Uno de los archivos a quitar no es de esta entrega.');
        quitados.push(a);
      }
      const validados = await validarArchivos(subidos);
      const quedan = existentes.filter((a) => !idsQuitar.includes(a.id));
      controlarCantidades([...quedan.map((a) => a.tipo), ...validados.map((x) => x.tipo)]);

      const cambios: string[] = [];
      const detalle: string[] = [];
      if (nuevo.tipo !== actual.tipo) {
        cambios.push(TEXTO_ENTREGA[nuevo.tipo]);
        detalle.push(`Tipo: ${TEXTO_ENTREGA[actual.tipo]} → ${TEXTO_ENTREGA[nuevo.tipo]}`);
      }
      if (nuevo.titulo !== actual.titulo) {
        cambios.push('título');
        detalle.push(`Antes: "${actual.titulo}"`);
      }
      if (nuevo.nota !== (actual.nota ?? '')) {
        cambios.push('nota');
        detalle.push(`Nota nueva: ${nuevo.nota || '(vacía)'}`);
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
          await manager.update(GestionProyectoEntrega, { id }, {
            tipo: nuevo.tipo,
            titulo: nuevo.titulo,
            nota: nuevo.nota || null,
            editadoPorNombre: nombre.slice(0, 200),
            editadoAt: new Date(),
          });
          if (quitados.length > 0) {
            await manager.delete(GestionProyectoArchivo, { id: In(quitados.map((a) => a.id)), entregaId: id });
          }
          await this.guardarArchivos(manager, id, validados, movidos);
        });
      } catch (e) {
        await borrarSilencioso(movidos);
        throw e;
      }
      await this.borrarDelDisco(quitados);

      const proyectoNombre = actual.proyecto?.nombre ?? '';
      const aviso = tituloDeAviso('Gestión · Entrega editada · ', proyectoNombre, ` · ${cambios.join(', ')} · por ${nombre}`);
      await this.avisar(
        aviso.texto,
        (aviso.acortado ? `${proyectoNombre} | ` : '') + `${nuevo.titulo} | ${detalle.join(' | ')} | Subida por ${actual.creadoPorNombre}`,
        actual.proyectoId,
      );
      return { id };
    } finally {
      await borrarSilencioso(temporales);
    }
  }

  // Solo superadmin. Borra la entrega y sus archivos de GESTION_DIR.
  async eliminarEntrega(id: number, user: Usuario) {
    this.verificarAcceso(user);
    if (!puedeEliminarGestion(user)) {
      throw new ForbiddenException('Solo el super admin puede eliminar entregas.');
    }
    const e = await this.entregaRepo.findOne({ where: { id }, relations: { archivos: true, proyecto: true } });
    if (!e) throw new NotFoundException('La entrega no existe (quizás ya la eliminaron).');
    const archivos = e.archivos ?? [];
    await this.dataSource.transaction(async (manager) => {
      await manager.delete(GestionProyectoArchivo, { entregaId: id });
      await manager.delete(GestionProyectoEntrega, { id });
    });
    await this.borrarDelDisco(archivos);

    const nombre = nombreDe(user);
    const proyectoNombre = e.proyecto?.nombre ?? '';
    const aviso = tituloDeAviso(
      'Gestión · Entrega eliminada · ',
      proyectoNombre,
      ` · ${TEXTO_ENTREGA[e.tipo]} · ${plural(archivos.length, 'archivo', 'archivos')} · por ${nombre}`,
    );
    await this.avisar(
      aviso.texto,
      (aviso.acortado ? `${proyectoNombre} | ` : '') +
        `${e.titulo} | Subida por ${e.creadoPorNombre}` +
        (archivos.length ? ` | Archivos: ${archivos.map((a) => a.nombreOriginal).join(', ')}` : ''),
      e.proyectoId,
    );
    return { eliminado: true };
  }

  async archivoFirmado(id: number, exp: string, firma: string) {
    const expNum = Number(exp);
    if (!Number.isFinite(expNum) || expNum < Date.now() || typeof firma !== 'string') {
      throw new ForbiddenException('El enlace venció. Recargá la página.');
    }
    const esperada = Buffer.from(firmarTexto(`y.${id}.${expNum}`), 'hex');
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
      // Word y Excel se descargan; fotos, videos y PDF se abren en el navegador
      descargar: a.tipo === 'word' || a.tipo === 'excel',
    };
  }
}
