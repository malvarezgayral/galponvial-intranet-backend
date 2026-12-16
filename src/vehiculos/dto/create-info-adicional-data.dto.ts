import { IsNumber, IsString, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Jurisdiccion } from '../entities/jurisdiccion.entity';
import { Vehiculo } from '../entities/vehiculo.entity';

export class CreateInfoAdicionalDataDto {
  @ApiPropertyOptional({
    description: 'Número de serie del vehículo (dato viejo, ya no se carga)',
    example: 987654,
  })
  @IsOptional()
  @IsNumber()
  numero_serie?: number;

  @ApiProperty({ description: 'Número de motor', example: 'MOT123456' })
  @IsString()
  numero_motor: string;

  @ApiProperty({ description: 'Número de chasis', example: 'CHA987654' })
  @IsString()
  numero_chasis: string;

  @ApiProperty({
    description: 'Tipo de combustible',
    example: 'Diesel',
    enum: ['Diesel', 'Euro', 'Nafta', 'Ninguno'],
  })
  @IsString()
  tipo_combustible: string;

  @ApiProperty({ description: 'Patente (única)', example: 'AB123CD' })
  @IsString()
  patente: string;

  @ApiProperty({
    description: 'Licencia del conductor asignado',
    example: 'B1-23456789',
  })
  @IsOptional()
  @IsString()
  licencia_conductor?: string | null;

  @ApiProperty({ description: 'Categoría de la licencia', example: 'B1' })
  @IsOptional()
  @IsString()
  licencia_categoria?: string | null;

  @ApiProperty({ description: 'Clase de la licencia', example: 'Profesional' })
  @IsOptional()
  @IsString()
  licencia_clase?: string | null;

  @ApiProperty({
    description: 'Vencimiento de la licencia (YYYY-MM-DD)',
    example: '2028-08-08',
  })
  @IsOptional()
  @IsString()
  licencia_vencimiento?: string | null;

  @ApiProperty({
    description: 'Color del vehículo',
    example: 'Blanco',
  })
  @IsString()
  color: string;

  @ApiProperty({
    description: 'Empresa aseguradora',
    example: 'La Caja',
  })
  @IsString()
  seguro_empresa: string;

  @ApiProperty({
    description: 'Número de póliza del seguro',
    example: 'POL-2024-9988',
  })
  @IsString()
  poliza: string;

  @ApiPropertyOptional({
    description: 'Vehículo asociado',
  })
  vehiculo: Vehiculo;

  @ApiPropertyOptional({
    description: 'Jurisdicción a la que pertenece el vehículo',
  })
  @IsOptional()
  jurisdiccion?: Jurisdiccion;
}
