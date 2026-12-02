// src/gestion/entities/gestion-proyecto.entity.ts
import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { GestionProyectoEntrega } from './gestion-proyecto-entrega.entity';

export type EstadoProyecto = 'elaboracion' | 'ejecucion' | 'terminado';

// Proyecto: una obra grande a la que se le van subiendo entregas (parciales,
// finales o "cómo se vería") con sus archivos.
@Entity('gestion_proyecto')
export class GestionProyecto {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'varchar', length: 150 })
  nombre!: string;

  @Column({ type: 'text', nullable: true })
  descripcion!: string | null;

  @Column({ type: 'varchar', length: 15 })
  estado!: EstadoProyecto;

  @Column({ name: 'fecha_inicio', type: 'date', nullable: true })
  fechaInicio!: string | null;

  @Column({ name: 'fecha_fin', type: 'date', nullable: true })
  fechaFin!: string | null;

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

  @OneToMany(() => GestionProyectoEntrega, (e) => e.proyecto)
  entregas!: GestionProyectoEntrega[];
}
