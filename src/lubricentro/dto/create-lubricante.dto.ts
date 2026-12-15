// src/lubricentro/dto/create-lubricante.dto.ts
import {
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';

export class CreateLubricanteDto {
  @IsInt()
  @IsNotEmpty()
  id_vehiculo!: number;

  @IsString()
  @IsNotEmpty()
  fecha!: string;

  @IsString()
  @IsOptional()
  ordenRetiro?: string;

  @IsNumber()
  @IsNotEmpty()
  cantidad!: number;

  @IsString()
  @IsNotEmpty()
  tipo!: string;

  @IsString()
  @IsOptional()
  direccion?: string;

  @IsString()
  @IsOptional()
  lubricante?: string;

  @IsNumber()
  @IsOptional()
  cantidadGrasa?: number | null;

  @IsNumber()
  @IsOptional()
  pesoGrasa?: number | null;

  @IsString()
  @IsOptional()
  observaciones?: string;
}
