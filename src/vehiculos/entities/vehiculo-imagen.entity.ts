import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
} from 'typeorm';
import { Vehiculo } from './vehiculo.entity';

@Entity('vehiculo_imagen')
export class VehiculoImagen {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'vehiculo_id', type: 'int' })
  vehiculoId: number;

  @ManyToOne(() => Vehiculo, (v) => v.imagenes, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'vehiculo_id' })
  vehiculo: Vehiculo;

  @Column({ name: 'nombre_original', type: 'varchar', length: 255 })
  nombreOriginal: string;

  // Nombre del archivo dentro de GESTION_DIR/vehiculos
  @Column({ type: 'varchar', length: 80 })
  archivo: string;

  @Column({ type: 'varchar', length: 50 })
  mimetype: string;

  @Column({ type: 'int' })
  tamano: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
