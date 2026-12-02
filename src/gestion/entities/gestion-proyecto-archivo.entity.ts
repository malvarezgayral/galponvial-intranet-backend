// src/gestion/entities/gestion-proyecto-archivo.entity.ts
import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { GestionProyectoEntrega } from './gestion-proyecto-entrega.entity';

export type TipoArchivoProyecto = 'foto' | 'video' | 'pdf' | 'word' | 'excel';

// Archivo de una entrega. Se guarda en GESTION_DIR, igual que los de trabajos.
@Entity('gestion_proyecto_archivo')
export class GestionProyectoArchivo {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'entrega_id', type: 'int' })
  entregaId!: number;

  @ManyToOne(() => GestionProyectoEntrega, (e) => e.archivos, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'entrega_id' })
  entrega!: GestionProyectoEntrega;

  @Column({ type: 'varchar', length: 10 })
  tipo!: TipoArchivoProyecto;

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
