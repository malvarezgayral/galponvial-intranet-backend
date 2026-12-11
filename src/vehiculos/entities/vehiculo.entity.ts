import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToOne,
  OneToMany,
  CreateDateColumn,
} from 'typeorm';
import { InfoAdicional } from './info-adicional.entity';
import { StatusUpdate } from './status-update.entity';
import { CombustibleCarga } from './combustible-carga.entity';
import { VehiculoStatus, TipoVehiculo } from '../enums/vehiculo.enum';
import { UsuarioVehiculo } from '../../usuario/entities/usuario-vehiculo.entity';
import { Reparacion } from '../../reparacion/entities/reparacion.entity';
import { Lubricante } from '../../lubricentro/entities/lubricante.entity';
import { Service } from '../../service/entities/service.entity';
import { VehiculoImagen } from './vehiculo-imagen.entity';

@Entity('vehiculo')
export class Vehiculo {
  @PrimaryGeneratedColumn()
  id_vehiculo: number;

  @Column('text', { unique: true, nullable: true })
  codigo: string;

  @Column('text')
  nombre: string;

  @Column('text')
  marca: string;

  @Column('text')
  modelo: string;

  @Column('int')
  anio: number;

  @Column({
    type: 'enum',
    enum: VehiculoStatus,
    default: VehiculoStatus.ACTIVO,
  })
  status: VehiculoStatus;

  @Column('float', { default: 0 })
  uso_combustible: number;

  @Column('float', { default: 0 })
  uso_km: number;

  @Column({
    type: 'enum',
    enum: TipoVehiculo,
  })
  tipo_vehiculo: TipoVehiculo;

  @Column('text', { nullable: true })
  dependencia: string;

  @Column({ type: 'boolean', default: false })
  eliminado: boolean;

  @CreateDateColumn({ nullable: false })
  created_at: Date;

  // Relaciones
  @OneToOne(() => InfoAdicional, (info) => info.vehiculo, { cascade: true })
  infoAdicional: InfoAdicional;

  @OneToMany(() => StatusUpdate, (status) => status.vehiculo)
  statusUpdates: StatusUpdate[];

  @OneToMany(() => CombustibleCarga, (carga) => carga.vehiculo)
  cargas: CombustibleCarga[];

  @OneToMany(() => UsuarioVehiculo, (uv) => uv.vehiculo)
  usuarios: UsuarioVehiculo[];

  @OneToMany(() => Reparacion, (reparacion) => reparacion.vehiculo)
  reparaciones: Reparacion[];

  @OneToMany(() => Lubricante, (lubricante) => lubricante.vehiculo)
  lubricantes: Lubricante[];

  @OneToMany(() => Service, (service) => service.vehiculoRef)
  services: Service[];

  @OneToMany(() => VehiculoImagen, (imagen) => imagen.vehiculo)
  imagenes: VehiculoImagen[];
}
