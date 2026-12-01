// src/gestion/entities/gestion-proximo-archivo.entity.ts
import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { GestionProximo } from './gestion-proximo.entity';

export type TipoArchivoProximo = 'foto' | 'pdf';

// Foto o PDF de un próximo trabajo. Se guarda en GESTION_DIR, igual que los de trabajos.
@Entity('gestion_proximo_archivo')
export class GestionProximoArchivo {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'proximo_id', type: 'int' })
  proximoId!: number;

  @ManyToOne(() => GestionProximo, (p) => p.archivos, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'proximo_id' })
  proximo!: GestionProximo;

  @Column({ type: 'varchar', length: 10 })
  tipo!: TipoArchivoProximo;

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
