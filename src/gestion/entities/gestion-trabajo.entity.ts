// src/gestion/entities/gestion-trabajo.entity.ts
import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { GestionArchivo } from './gestion-archivo.entity';

// Trabajo realizado cargado en Gestión (con fotos, videos, PDF y ubicación)
@Entity('gestion_trabajo')
export class GestionTrabajo {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'varchar', length: 150 })
  titulo!: string;

  @Column({ type: 'text', nullable: true })
  descripcion!: string | null;

  @Column({ name: 'fecha_trabajo', type: 'date' })
  fechaTrabajo!: string;

  @Column({ type: 'double precision' })
  lat!: number;

  @Column({ type: 'double precision' })
  lng!: number;

  @Column({ name: 'creado_por_dni', type: 'bigint' })
  creadoPorDni!: number;

  @Column({ name: 'creado_por_nombre', type: 'varchar', length: 200 })
  creadoPorNombre!: string;

  @CreateDateColumn({ name: 'created_at' })
  created_at!: Date;

  // Última edición (null si nunca se editó)
  @Column({ name: 'editado_por_nombre', type: 'varchar', length: 200, nullable: true })
  editadoPorNombre!: string | null;

  @Column({ name: 'editado_at', type: 'timestamp', nullable: true })
  editadoAt!: Date | null;

  @OneToMany(() => GestionArchivo, (a) => a.trabajo)
  archivos!: GestionArchivo[];
}
