import { RegistroAdministrativo } from 'src/personal/entities/registro-administrativo.entity';
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull, Not } from 'typeorm';
import { Vehiculo } from '../entities/vehiculo.entity';
import { InfoAdicional } from '../entities/info-adicional.entity';
import { Jurisdiccion } from '../entities/jurisdiccion.entity';
import { CreateVehiculoDto } from '../dto/create-vehiculo.dto';
import { UpdateVehiculoDto } from '../dto/update-vehiculo.dto';
import { VehiculoStatus } from '../enums/vehiculo.enum';
import { CreateInfoAdicionalDataDto } from '../dto/create-info-adicional-data.dto';
import { DeleteLogicoVehiculoDto } from '../dto/delete-logico-vehiculo.dto';
import { StatusUpdateService } from './status-update.service';
import { StatusUpdate } from '../entities/status-update.entity';
import { CombustibleCarga } from '../entities/combustible-carga.entity';
import { ReporteIncidente } from 'src/usuario/entities/reporte-incidente.entity';
import { Usuario } from 'src/usuario/entities/usuario.entity';
import { CreateReporteIncidenteDto } from '../dto/create-reporte-incidente.dto';
import { CreateCombustibleCargaDto } from '../dto/create-combustible-carga.dto';
import { FallaIncidente } from 'src/usuario/enums/usuario.enum';
import { ReporteIncidenteResponseDto } from '../dto/reporte-incidente-response.dto';
import { UsuarioMinimalResponseDto } from 'src/usuario/dto/usuario-response.dto';
import { UsuarioVehiculo } from 'src/usuario/entities/usuario-vehiculo.entity';
import { NotificacionesService } from 'src/notificaciones/services/notificaciones.service';
import { conUrlsImagenes } from './vehiculo-imagenes.util';

@Injectable()
export class VehiculosService {
  constructor(
    @InjectRepository(Vehiculo)
    private readonly vehiculoRepository: Repository<Vehiculo>,
    @InjectRepository(InfoAdicional)
    private readonly infoAdicionalRepository: Repository<InfoAdicional>,
    @InjectRepository(Jurisdiccion)
    private readonly jurisdiccionRepository: Repository<Jurisdiccion>,
    @InjectRepository(StatusUpdate)
    private readonly statusUpdateRepository: Repository<StatusUpdate>,
    @InjectRepository(CombustibleCarga)
    private readonly combustibleCargaRepository: Repository<CombustibleCarga>,
    @InjectRepository(ReporteIncidente)
    private readonly reporteIncidenteRepository: Repository<ReporteIncidente>,
    @InjectRepository(Usuario)
    private readonly usuarioRepository: Repository<Usuario>,
    @InjectRepository(UsuarioVehiculo)
    private readonly usuarioVehiculoRepository: Repository<UsuarioVehiculo>,
    @InjectRepository(RegistroAdministrativo)
    private readonly registroAdministrativoRepository: Repository<RegistroAdministrativo>,
    private readonly statusUpdateService: StatusUpdateService,
    private readonly notificacionesService: NotificacionesService,
  ) {}

  private tituloCombustibleCarga(
    vehiculo: { nombre: string; codigo?: string | null },
    carga: {
      tipo_combustible: string;
      cant_combustible_despachado: number;
      chofer: string;
    },
  ): string {
    const TITULO_MAX_COMBUSTIBLE = 150;
    const identificadorVehiculo = vehiculo.codigo
      ? `${vehiculo.nombre} (cód. ${vehiculo.codigo})`
      : vehiculo.nombre;
    const titulo = [
      'Carga de combustible',
      identificadorVehiculo,
      `${carga.cant_combustible_despachado} L ${carga.tipo_combustible}`,
      `Chofer: ${carga.chofer}`,
    ].join(' · ');
    return titulo.length > TITULO_MAX_COMBUSTIBLE
      ? titulo.slice(0, TITULO_MAX_COMBUSTIBLE - 1) + '…'
      : titulo;
  }

  private tituloIncidente(
    vehiculo: { nombre: string; codigo?: string | null },
    incidente: { tipo: string; falla: string },
  ): string {
    const TITULO_MAX_INCIDENTE = 150;
    const identificadorVehiculo = vehiculo.codigo
      ? `${vehiculo.nombre} (cód. ${vehiculo.codigo})`
      : vehiculo.nombre;
    const titulo = [
      'Incidente reportado',
      identificadorVehiculo,
      `Tipo: ${incidente.tipo}`,
      `Falla: ${incidente.falla}`,
    ].join(' · ');
    return titulo.length > TITULO_MAX_INCIDENTE
      ? titulo.slice(0, TITULO_MAX_INCIDENTE - 1) + '…'
      : titulo;
  }

  private filterUsuarioMinimal(usuario: any): UsuarioMinimalResponseDto | null {
    if (!usuario) return null;
    return {
      dni: usuario.dni,
      nombre: usuario.nombre,
      apellido: usuario.apellido,
      email: usuario.email,
    };
  }

  private filterReporteIncidenteResponse(
    incidente: any,
  ): ReporteIncidenteResponseDto | null {
    if (!incidente) return null;
    return {
      id: incidente.id,
      fecha: incidente.fecha,
      tipo: incidente.tipo,
      descripcion: incidente.descripcion,
      falla: incidente.falla,
      estado: incidente.estado,
      id_vehiculo: incidente.id_vehiculo,
      usuario: incidente.usuario
        ? this.filterUsuarioMinimal(incidente.usuario) || undefined
        : undefined,
      vehiculo: incidente.vehiculo,
      servicios: incidente.servicios,
    };
  }

  /**
   * Verifica que la patente no esté usada por otro vehículo.
   * En la edición se excluye al propio vehículo.
   */
  private async validarPatenteUnica(
    patente: string,
    idVehiculoExcluir?: number,
  ): Promise<void> {
    const existente = await this.infoAdicionalRepository.findOne({
      where: {
        patente,
        ...(idVehiculoExcluir !== undefined && {
          vehiculo: { id_vehiculo: Not(idVehiculoExcluir) },
        }),
      },
    });
    if (existente) {
      throw new ConflictException(
        `Ya existe un vehículo con la patente ${patente}`,
      );
    }
  }

  private identificadorVehiculo(vehiculo: {
    nombre: string;
    codigo?: string | null;
  }): string {
    return vehiculo.codigo
      ? `${vehiculo.nombre} (cód. ${vehiculo.codigo})`
      : vehiculo.nombre;
  }

  // Campos simples que cambian entre lo guardado y lo que llega en la edición
  private camposCambiados(actual: object, nuevos: object): string[] {
    const cambios: string[] = [];
    for (const [clave, valor] of Object.entries(nuevos)) {
      if (valor === undefined || clave === 'id_jurisdiccion') continue;
      if (typeof valor === 'object' && valor !== null) continue;
      let anterior = (actual as Record<string, unknown>)[clave];
      if (anterior instanceof Date) {
        anterior = anterior.toISOString().slice(0, 10);
      }
      if (String(valor ?? '') === String(anterior ?? '')) continue;
      cambios.push(clave.replace(/_/g, ' '));
    }
    return cambios;
  }

  // Si la notificación falla, la operación del vehículo no se cae
  private async notificarCambioStatus(
    vehiculo: Vehiculo,
    statusAnterior: string,
  ): Promise<void> {
    if (vehiculo.status === statusAnterior) return;
    await this.notificarVehiculo(
      [
        'Cambio de estado',
        this.identificadorVehiculo(vehiculo),
        `${statusAnterior} → ${vehiculo.status}`,
      ],
      `El vehículo ${vehiculo.nombre} pasó de ${statusAnterior} a ${vehiculo.status}.`,
    );
  }

  // Nombre y apellido de un usuario o de un chofer de Personal; si no hay, solo el DNI
  private nombrePersona(persona: unknown, dni: number): string {
    const p = (persona ?? {}) as { nombre?: string; apellido?: string };
    const nombre = [p.nombre, p.apellido].filter((x) => x).join(' ');
    return nombre ? `${nombre} (DNI ${dni})` : `DNI ${dni}`;
  }

  private async notificarVehiculo(
    partes: (string | null)[],
    mensaje: string,
  ): Promise<void> {
    const TITULO_MAX_VEHICULO = 150;
    const titulo = partes.filter((p) => p).join(' · ');
    const tituloFinal =
      titulo.length > TITULO_MAX_VEHICULO
        ? titulo.slice(0, TITULO_MAX_VEHICULO - 1) + '…'
        : titulo;
    try {
      await this.notificacionesService.crearNotificacionParaSuperadmin(
        'vehiculos',
        tituloFinal,
        mensaje,
      );
    } catch (error) {
      console.error('No se pudo crear la notificación de vehículo', error);
    }
  }

  async create(createVehiculoDto: CreateVehiculoDto): Promise<Vehiculo> {
    const { infoAdicional, ...vehiculoData } = createVehiculoDto;

    await this.validarPatenteUnica(infoAdicional.patente);

    let jurisdiccion: Jurisdiccion | undefined;
    if (infoAdicional.id_jurisdiccion) {
      const foundJurisdiccion = await this.jurisdiccionRepository.findOne({
        where: { id_jurisdiccion: infoAdicional.id_jurisdiccion },
      });

      if (!foundJurisdiccion) {
        throw new NotFoundException(
          `Jurisdicción con ID ${infoAdicional.id_jurisdiccion} no encontrado`,
        );
      }
      jurisdiccion = foundJurisdiccion;
    }

    try {
      const vehiculo = this.vehiculoRepository.create(vehiculoData);
      const vehiculoGuardado = await this.vehiculoRepository.save(vehiculo);

      const infoData: Partial<CreateInfoAdicionalDataDto> = {
        numero_motor: infoAdicional.numero_motor,
        numero_chasis: infoAdicional.numero_chasis,
        tipo_combustible: infoAdicional.tipo_combustible,
        patente: infoAdicional.patente,
        licencia_conductor: infoAdicional.licencia_conductor,
        licencia_categoria: infoAdicional.licencia_categoria,
        licencia_clase: infoAdicional.licencia_clase,
        licencia_vencimiento: infoAdicional.licencia_vencimiento,
        color: infoAdicional.color,
        seguro_empresa: infoAdicional.seguro_empresa,
        poliza: infoAdicional.poliza,
        vehiculo: vehiculoGuardado,
      };

      if (jurisdiccion) {
        infoData.jurisdiccion = jurisdiccion;
      }

      const infoAdicionalCreated =
        this.infoAdicionalRepository.create(infoData);
      await this.infoAdicionalRepository.save(infoAdicionalCreated);

      const vehiculoCompleto = await this.vehiculoRepository.findOne({
        where: { id_vehiculo: vehiculoGuardado.id_vehiculo },
        relations: ['infoAdicional', 'infoAdicional.jurisdiccion'],
      });

      if (!vehiculoCompleto) {
        throw new NotFoundException('Error al recuperar el vehículo creado');
      }

      await this.notificarVehiculo(
        [
          'Vehículo creado',
          this.identificadorVehiculo(vehiculoCompleto),
          vehiculoCompleto.infoAdicional?.patente
            ? `Patente: ${vehiculoCompleto.infoAdicional.patente}`
            : null,
        ],
        `Se dio de alta el vehículo ${vehiculoCompleto.nombre}.`,
      );

      return vehiculoCompleto;
    } catch (error) {
      throw new BadRequestException(
        'Error al crear el vehículo: ' +
          (error instanceof Error ? error.message : 'Error desconocido'),
      );
    }
  }

  async update(
    id: number,
    updateVehiculoDto: UpdateVehiculoDto,
  ): Promise<Vehiculo> {
    const vehiculo = await this.vehiculoRepository.findOne({
      where: { id_vehiculo: id, eliminado: false },
      relations: ['infoAdicional'],
    });

    if (!vehiculo) {
      throw new NotFoundException(`Vehículo con ID ${id} no encontrado`);
    }

    const { infoAdicional: infoData, ...vehiculoData } = updateVehiculoDto;
    const statusViejo: VehiculoStatus = vehiculo.status;

    if (infoData?.id_jurisdiccion) {
      const jurisdiccion = await this.jurisdiccionRepository.findOne({
        where: { id_jurisdiccion: infoData.id_jurisdiccion },
      });

      if (!jurisdiccion) {
        throw new NotFoundException(
          `Jurisdicción con ID ${infoData.id_jurisdiccion} no encontrado`,
        );
      }
    }

    if (infoData?.patente) {
      await this.validarPatenteUnica(infoData.patente, id);
    }

    const cambios = this.camposCambiados(vehiculo, vehiculoData);
    if (infoData && vehiculo.infoAdicional) {
      cambios.push(...this.camposCambiados(vehiculo.infoAdicional, infoData));
    }

    try {
      Object.assign(vehiculo, vehiculoData);
      const vehiculoGuardado = await this.vehiculoRepository.save(vehiculo);

      // Registrar historial solo si el status realmente cambió
      if (
        vehiculoData.status !== undefined &&
        vehiculoData.status !== statusViejo
      ) {
        await this.statusUpdateService.crearStatusUpdate(
          vehiculoGuardado,
          statusViejo,
        );
      }

      if (infoData && vehiculo.infoAdicional) {
        Object.assign(vehiculo.infoAdicional, infoData);
        await this.infoAdicionalRepository.save(vehiculo.infoAdicional);
      }

      const vehiculoConImagenes = await this.vehiculoRepository.findOne({
        where: { id_vehiculo: id },
        relations: ['infoAdicional', 'infoAdicional.jurisdiccion', 'imagenes'],
        order: { imagenes: { id: 'ASC' } },
      });
      const vehiculoActualizado = vehiculoConImagenes
        ? conUrlsImagenes(vehiculoConImagenes)
        : null;

      if (!vehiculoActualizado) {
        throw new NotFoundException(
          'Error al recuperar el vehículo actualizado',
        );
      }

      await this.notificarVehiculo(
        [
          'Vehículo editado',
          this.identificadorVehiculo(vehiculoActualizado),
          cambios.length > 0 ? `cambió: ${cambios.join(', ')}` : null,
        ],
        `Se editó el vehículo ${vehiculoActualizado.nombre}.`,
      );

      return vehiculoActualizado;
    } catch (error) {
      throw new BadRequestException(
        'Error al actualizar el vehículo: ' +
          (error instanceof Error ? error.message : 'Error desconocido'),
      );
    }
  }

  async updateStatus(
    idVehiculo: number,
    nuevoStatus: VehiculoStatus,
  ): Promise<Vehiculo> {
    const vehiculo = await this.vehiculoRepository.findOne({
      where: { id_vehiculo: idVehiculo, eliminado: false },
    });

    if (!vehiculo) {
      throw new NotFoundException(
        `Vehículo con ID ${idVehiculo} no encontrado`,
      );
    }

    const statusAnterior = vehiculo.status;
    vehiculo.status = nuevoStatus;
    const vehiculoGuardado = await this.vehiculoRepository.save(vehiculo);
    await this.notificarCambioStatus(vehiculoGuardado, statusAnterior);
    return vehiculoGuardado;
  }

  async findAll(): Promise<Vehiculo[]> {
    const vehiculos = await this.vehiculoRepository.find({
      where: { eliminado: false },
      relations: ['infoAdicional', 'infoAdicional.jurisdiccion', 'imagenes'],
      order: { id_vehiculo: 'DESC', imagenes: { id: 'ASC' } },
    });
    return vehiculos.map((v) => conUrlsImagenes(v));
  }

  async findOne(idVehiculo: number): Promise<Vehiculo> {
    const vehiculo = await this.vehiculoRepository.findOne({
      where: { id_vehiculo: idVehiculo, eliminado: false },
    });

    if (!vehiculo) {
      throw new NotFoundException(
        `Vehículo con ID ${idVehiculo} no encontrado`,
      );
    }

    return vehiculo;
  }

  async cambiarStatus(
    idVehiculo: number,
    isActive: boolean,
  ): Promise<Vehiculo> {
    const vehiculo = await this.vehiculoRepository.findOne({
      where: { id_vehiculo: idVehiculo, eliminado: false },
    });

    if (!vehiculo) {
      throw new NotFoundException(
        `Vehículo con ID ${idVehiculo} no encontrado`,
      );
    }

    const nuevoStatus = isActive
      ? VehiculoStatus.ACTIVO
      : VehiculoStatus.INACTIVO;

    if (vehiculo.status === nuevoStatus) {
      const accion = isActive ? 'dado de alta' : 'dado de baja';
      throw new BadRequestException(
        `El vehículo con ID ${idVehiculo} ya está ${accion}`,
      );
    }

    const statusViejo: VehiculoStatus = vehiculo.status;
    vehiculo.status = nuevoStatus;
    const vehiculoActualizado = await this.vehiculoRepository.save(vehiculo);

    await this.statusUpdateService.crearStatusUpdate(
      vehiculoActualizado,
      statusViejo,
    );
    await this.notificarCambioStatus(vehiculoActualizado, statusViejo);

    return vehiculoActualizado;
  }

  async updateVehiculoStatusConHistorico(
    idVehiculo: number,
    nuevoStatus: string,
  ): Promise<Vehiculo> {
    const vehiculo = await this.findOne(idVehiculo);

    const statusValido = Object.values(VehiculoStatus).includes(
      nuevoStatus as VehiculoStatus,
    );
    if (!statusValido) {
      throw new BadRequestException(
        `Status '${nuevoStatus}' no válido. Valores permitidos: ${Object.values(VehiculoStatus).join(', ')}`,
      );
    }

    const statusViejo = vehiculo.status;
    vehiculo.status = nuevoStatus as VehiculoStatus;

    const vehiculoActualizado = await this.vehiculoRepository.save(vehiculo);

    await this.statusUpdateService.crearStatusUpdate(
      vehiculoActualizado,
      statusViejo,
    );
    await this.notificarCambioStatus(vehiculoActualizado, statusViejo);

    return vehiculoActualizado;
  }

  async softDelete(
    idVehiculo: number,
    dto: DeleteLogicoVehiculoDto,
  ): Promise<Vehiculo> {
    const vehiculo = await this.vehiculoRepository.findOne({
      where: { id_vehiculo: idVehiculo },
      relations: ['infoAdicional', 'infoAdicional.jurisdiccion'],
    });

    if (!vehiculo) {
      throw new NotFoundException(
        `Vehículo con ID ${idVehiculo} no encontrado`,
      );
    }

    if (dto.eliminado === vehiculo.eliminado) {
      const estado = vehiculo.eliminado ? 'eliminado' : 'activo';
      throw new BadRequestException(
        `El vehículo con ID ${idVehiculo} ya está ${estado}`,
      );
    }

    vehiculo.eliminado = dto.eliminado;
    const vehiculoGuardado = await this.vehiculoRepository.save(vehiculo);
    await this.notificarVehiculo(
      [
        dto.eliminado ? 'Vehículo eliminado' : 'Vehículo restaurado',
        this.identificadorVehiculo(vehiculoGuardado),
      ],
      dto.eliminado
        ? `Se eliminó el vehículo ${vehiculoGuardado.nombre}.`
        : `Se restauró el vehículo ${vehiculoGuardado.nombre}.`,
    );
    return vehiculoGuardado;
  }

  async getStatusUpdatesPaginado(
    idVehiculo: number,
    page: number = 1,
    pageSize: number = 10,
  ): Promise<{
    data: StatusUpdate[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    await this.findOne(idVehiculo);

    const [data, total] = await this.statusUpdateRepository.findAndCount({
      where: { vehiculo: { id_vehiculo: idVehiculo } },
      relations: ['vehiculo'],
      skip: (page - 1) * pageSize,
      take: pageSize,
      order: { id_status: 'DESC' },
    });

    return { data, total, page, pageSize };
  }

  async getIncidentesPaginado(
    idVehiculo: number,
    page: number = 1,
    pageSize: number = 10,
  ): Promise<{
    data: ReporteIncidenteResponseDto[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    await this.findOne(idVehiculo);

    const [data, total] = await this.reporteIncidenteRepository.findAndCount({
      where: { vehiculo: { id_vehiculo: idVehiculo } },
      relations: ['usuario', 'vehiculo', 'servicios'],
      skip: (page - 1) * pageSize,
      take: pageSize,
      order: { id: 'DESC' },
    });

    return {
      data: data
        .map((incidente) => this.filterReporteIncidenteResponse(incidente))
        .filter((i) => i !== null),
      total,
      page,
      pageSize,
    };
  }

  async getCombustibleCargasPaginado(
    idVehiculo: number,
    page: number = 1,
    pageSize: number = 10,
  ): Promise<{
    data: CombustibleCarga[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    await this.findOne(idVehiculo);

    const [data, total] = await this.combustibleCargaRepository.findAndCount({
      where: { vehiculo: { id_vehiculo: idVehiculo } },
      relations: ['vehiculo'],
      skip: (page - 1) * pageSize,
      take: pageSize,
      order: { id_carga: 'DESC' },
    });

    return { data, total, page, pageSize };
  }

  async agregarIncidente(
    idVehiculo: number,
    data: CreateReporteIncidenteDto,
  ): Promise<ReporteIncidenteResponseDto> {
    const vehiculo = await this.findOne(idVehiculo);

    const usuarioReportante = await this.usuarioRepository.findOne({
      where: { dni: data.id_usuario },
    });

    if (!usuarioReportante) {
      throw new NotFoundException(
        `Usuario con DNI ${data.id_usuario} no encontrado`,
      );
    }

    if (data.falla === FallaIncidente.CRITICA) {
      const statusViejo: VehiculoStatus = vehiculo.status;
      await this.updateStatus(
        vehiculo.id_vehiculo,
        VehiculoStatus.INACTIVO,
      );
      await this.statusUpdateService.crearStatusUpdate(vehiculo, statusViejo);
    }

    const incidente = new ReporteIncidente();
    incidente.fecha = new Date(data.fecha);
    incidente.tipo = data.tipo;
    incidente.descripcion = data.descripcion;
    incidente.falla = data.falla;
    incidente.vehiculo = vehiculo;
    incidente.usuario = usuarioReportante;
    incidente.id_usuario = usuarioReportante.dni;

    const incidenteGuardado =
      await this.reporteIncidenteRepository.save(incidente);

    const incidenteCompleto = await this.reporteIncidenteRepository.findOne({
      where: { id: incidenteGuardado.id },
      relations: ['vehiculo', 'usuario', 'servicios'],
    });

    await this.notificacionesService.crearNotificacionParaSuperadmin(
      'incidentes',
      this.tituloIncidente(vehiculo, incidente),
      `Se reportó un incidente en ${vehiculo.nombre}: ${incidente.descripcion}`,
    );

    return this.filterReporteIncidenteResponse(
      incidenteCompleto,
    ) as ReporteIncidenteResponseDto;
  }

  async agregarCombustibleCarga(
    idVehiculo: number,
    data: CreateCombustibleCargaDto,
  ): Promise<CombustibleCarga> {
    const vehiculo = await this.findOne(idVehiculo);

    const carga = new CombustibleCarga();
    carga.fecha_carga = new Date(data.fecha_carga);
    carga.despachante = data.despachante || '';
    carga.tipo_combustible = data.tipo_combustible;
    carga.Galpón_Vial = data.Galpón_Vial;
    carga.km_actual = data.km_actual;
    carga.cant_combustible_despachado = data.cant_combustible_despachado;
    carga.chofer = data.chofer;
    carga.estacion_servicio = data.estacion_servicio;
    carga.litros_entrada = data.litros_entrada;
    carga.litros_salida = data.litros_salida;
    carga.estado_parcial = data.estado_parcial;
    carga.vehiculo = vehiculo;

    vehiculo.uso_combustible += data.cant_combustible_despachado;
    if (data.km_actual != null && data.km_actual > 0) {
      vehiculo.uso_km = data.km_actual;
    }

    await this.vehiculoRepository.save(vehiculo);

    const cargaGuardada = await this.combustibleCargaRepository.save(carga);

    await this.notificacionesService.crearNotificacionParaSuperadmin(
      'combustible',
      this.tituloCombustibleCarga(vehiculo, cargaGuardada),
      `Se cargó combustible para ${vehiculo.nombre} en ${carga.estacion_servicio}.`,
    );

    return cargaGuardada;
  }

  async assignVehicleToUser(
    dni: number,
    idVehiculo: number,
  ): Promise<UsuarioVehiculo> {
    const usuario = await this.usuarioRepository.findOne({
      where: { dni },
    });
    const chofer = await this.buscarChoferRegistro(dni);

    if (usuario === null && chofer === null) {
      throw new NotFoundException(
        'No hay un usuario ni un chofer del Registro Administrativo con DNI ' + dni,
      );
    }

    if (chofer === null && usuario && usuario.isActive === false) {
      throw new BadRequestException('El usuario no está activo');
    }

    const vehiculo = await this.vehiculoRepository.findOne({
      where: { id_vehiculo: idVehiculo },
    });

    if (!vehiculo) {
      throw new NotFoundException(
        `Vehículo con ID ${idVehiculo} no encontrado`,
      );
    }

    if (
      vehiculo.status === VehiculoStatus.EN_REPARACION ||
      vehiculo.status === VehiculoStatus.INACTIVO
    ) {
      throw new BadRequestException(
        `El vehículo no puede ser asignado porque está en estado: ${vehiculo.status}`,
      );
    }

    const relacionExistente = await this.usuarioVehiculoRepository.findOne({
      where: {
        id_usuario: dni,
        id_vehiculo: idVehiculo,
        fecha_hasta: IsNull(),
      },
    });

    if (relacionExistente) {
      throw new BadRequestException('Vehículo y usuario ya están relacionados');
    }

    const nuevaRelacion = new UsuarioVehiculo();
    nuevaRelacion.id_usuario = dni;
    nuevaRelacion.id_vehiculo = idVehiculo;
    nuevaRelacion.fecha_desde = new Date();
    nuevaRelacion.fecha_hasta = null;
    nuevaRelacion.usuario = usuario;
    nuevaRelacion.vehiculo = vehiculo;

    const relacionGuardada =
      await this.usuarioVehiculoRepository.save(nuevaRelacion);
    const asignado = this.nombrePersona(chofer ?? usuario, dni);
    await this.notificarVehiculo(
      ['Chofer asignado', this.identificadorVehiculo(vehiculo), asignado],
      `Se asignó ${asignado} al vehículo ${vehiculo.nombre}.`,
    );
    return relacionGuardada;
  }

  private async registrosPorDni(
    soloChoferes: boolean,
  ): Promise<Map<string, { dni: string; nombre: string; apellido: string }>> {
    const filas = await this.registroAdministrativoRepository.find({
      where: soloChoferes ? { tipoCargo: 'Chofer' } : {},
      select: { nombre: true, apellido: true, numeroDni: true },
    });
    const mapa = new Map<string, { dni: string; nombre: string; apellido: string }>();
    for (const f of filas) {
      const dniLimpio = String(f.numeroDni ?? '').replace(/\D/g, '');
      if (dniLimpio) mapa.set(dniLimpio, { dni: dniLimpio, nombre: f.nombre, apellido: f.apellido });
    }
    return mapa;
  }

  private async buscarChoferRegistro(
    dni: number | string,
  ): Promise<{ dni: string; nombre: string; apellido: string } | null> {
    const mapa = await this.registrosPorDni(true);
    return mapa.get(String(dni).replace(/\D/g, '')) ?? null;
  }

  async getAllUsuarioVehiculo(
    page: number = 1,
    pageSize: number = 10,
  ): Promise<{
    data: UsuarioVehiculo[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    const [data, total] = await this.usuarioVehiculoRepository.findAndCount({
      relations: ['usuario', 'vehiculo'],
      skip: (page - 1) * pageSize,
      take: pageSize,
      order: { id_usuario_vehiculo: 'DESC' },
    });

    const registros = await this.registrosPorDni(false);
    const conChofer = data.map((r) =>
      Object.assign(r, {
        chofer: r.usuario ? null : (registros.get(String(r.id_usuario)) ?? null),
      }),
    );

    return { data: conChofer, total, page, pageSize };
  }

  async unassignVehicleFromUser(
    idUsuarioVehiculo: number,
  ): Promise<UsuarioVehiculo> {
    const relacion = await this.usuarioVehiculoRepository.findOne({
      where: { id_usuario_vehiculo: idUsuarioVehiculo },
      relations: ['usuario', 'vehiculo'],
    });

    if (!relacion) {
      throw new NotFoundException(
        `Relación usuario-vehículo con ID ${idUsuarioVehiculo} no encontrada`,
      );
    }

    if (relacion.fecha_hasta !== null) {
      throw new BadRequestException(
        'La relación usuario-vehículo ya ha sido desasignada',
      );
    }

    // update() solo toca fecha_hasta. Con save(), si relacion.usuario venia
    // en null, TypeORM intentaba poner id_usuario en NULL y la base fallaba (500).
    const hoy = new Date();
    await this.usuarioVehiculoRepository.update(idUsuarioVehiculo, {
      fecha_hasta: hoy,
    });
    relacion.fecha_hasta = hoy;
    const dniRelacion = Number(relacion.id_usuario);
    const persona =
      relacion.usuario ?? (await this.buscarChoferRegistro(dniRelacion));
    const desasignado = this.nombrePersona(persona, dniRelacion);
    await this.notificarVehiculo(
      [
        'Chofer desasignado',
        relacion.vehiculo ? this.identificadorVehiculo(relacion.vehiculo) : null,
        desasignado,
      ],
      relacion.vehiculo
        ? `Se desasignó ${desasignado} del vehículo ${relacion.vehiculo.nombre}.`
        : `Se desasignó ${desasignado}.`,
    );
    return relacion;
  }

  async getAllJurisdicciones(): Promise<string[]> {
    const jurisdicciones = await this.jurisdiccionRepository.find();
    return jurisdicciones.map((jurisdiccion) => jurisdiccion.nombre);
  }
}
