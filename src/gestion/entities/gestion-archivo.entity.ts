// src/gestion/entities/gestion-archivo.entity.ts
import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { GestionTrabajo } from './gestion-trabajo.entity';

export type TipoArchivoGestion = 'foto' | 'video' | 'pdf';

// Archivo de un trabajo de Gestión. Se guarda en GESTION_DIR con un nombre al azar.
@Entity('gestion_archivo')
export class GestionArchivo {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'trabajo_id', type: 'int' })
  trabajoId!: number;

  @ManyToOne(() => GestionTrabajo, (t) => t.archivos, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'trabajo_id' })
  trabajo!: GestionTrabajo;

  @Column({ type: 'varchar', length: 10 })
  tipo!: TipoArchivoGestion;

  @Column({ name: 'nombre_original', type: 'varchar', length: 255 })
  nombreOriginal!: string;

  @Column({ type: 'varchar', length: 80 })
  archivo!: string;

  @Column({ type: 'varchar', length: 100 })
  mimetype!: string;

  @Column({ type: 'bigint' })
  tamano!: number;

  @CreateDateColumn({ name: 'created_at' })
  created_at!: Date;
}
