// src/gestion/entities/gestion-proximo.entity.ts
import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { GestionProximoArchivo } from './gestion-proximo-archivo.entity';

export type PrioridadProximo = 'alta' | 'media' | 'baja';
export type EstadoProximo = 'pendiente' | 'en_curso';

// Próximo trabajo (pendiente de hacer). Al pasarlo a realizado se borra de acá
// y sus archivos pasan al trabajo realizado.
@Entity('gestion_proximo')
export class GestionProximo {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'varchar', length: 150 })
  titulo!: string;

  @Column({ type: 'text', nullable: true })
  descripcion!: string | null;

  @Column({ type: 'varchar', length: 10 })
  prioridad!: PrioridadProximo;

  @Column({ name: 'fecha_prevista', type: 'date', nullable: true })
  fechaPrevista!: string | null;

  @Column({ type: 'varchar', length: 15 })
  estado!: EstadoProximo;

  @Column({ type: 'double precision', nullable: true })
  lat!: number | null;

  @Column({ type: 'double precision', nullable: true })
  lng!: number | null;

  @Column({ name: 'creado_por_dni', type: 'bigint' })
  creadoPorDni!: number;

  @Column({ name: 'creado_por_nombre', type: 'varchar', length: 200 })
  creadoPorNombre!: string;

  @CreateDateColumn({ name: 'created_at' })
  created_at!: Date;

  @Column({ name: 'editado_por_nombre', type: 'varchar', length: 200, nullable: true })
  editadoPorNombre!: string | null;

  @Column({ name: 'editado_at', type: 'timestamp', nullable: true })
  editadoAt!: Date | null;

  // Recordatorio automático en "Mis Recordatorios" (solo si hay fecha prevista)
  @Column({ name: 'recordatorio_id', type: 'int', nullable: true })
  recordatorioId!: number | null;

  @OneToMany(() => GestionProximoArchivo, (a) => a.proximo)
  archivos!: GestionProximoArchivo[];
}
