// src/notificaciones/notificaciones.module.ts
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Notificacion } from './entities/notificacion.entity';
import { NotificacionLectura } from './entities/notificacion-lectura.entity';
import { NotificacionOculta } from './entities/notificacion-oculta.entity';
import { Usuario } from 'src/usuario/entities/usuario.entity';
import { Recordatorio } from 'src/vehiculos/entities/recordatorio.entity';
import { NotificacionesService } from './services/notificaciones.service';
import { RecordatoriosAvisoService } from './services/recordatorios-aviso.service';
import { NotificacionesController } from './controllers/notificaciones.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Notificacion, NotificacionLectura, NotificacionOculta, Usuario, Recordatorio])],
  controllers: [NotificacionesController],
  providers: [NotificacionesService, RecordatoriosAvisoService],
  exports: [NotificacionesService],
})
export class NotificacionesModule {}