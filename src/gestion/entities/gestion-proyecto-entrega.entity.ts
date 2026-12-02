// src/gestion/entities/gestion-proyecto-entrega.entity.ts
import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { GestionProyecto } from './gestion-proyecto.entity';
import { GestionProyectoArchivo } from './gestion-proyecto-archivo.entity';

export type TipoEntrega = 'parcial' | 'final' | 'render';

// Entrega de un proyecto: material parcial, final o "cómo se vería" (render).
@Entity('gestion_proyecto_entrega')
export class GestionProyectoEntrega {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'proyecto_id', type: 'int' })
  proyectoId!: number;

  @ManyToOne(() => GestionProyecto, (p) => p.entregas, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'proyecto_id' })
  proyecto!: GestionProyecto;

  @Column({ type: 'varchar', length: 10 })
  tipo!: TipoEntrega;

  @Column({ type: 'varchar', length: 150 })
  titulo!: string;

  @Column({ type: 'text', nullable: true })
  nota!: string | null;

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

  @OneToMany(() => GestionProyectoArchivo, (a) => a.entrega)
  archivos!: GestionProyectoArchivo[];
}
