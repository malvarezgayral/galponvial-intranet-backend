// src/gestion/gestion.module.ts
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GestionTrabajo } from './entities/gestion-trabajo.entity';
import { GestionArchivo } from './entities/gestion-archivo.entity';
import { GestionService } from './services/gestion.service';
import { GestionController } from './controllers/gestion.controller';
import { UsuarioModule } from 'src/usuario/usuario.module';
import { NotificacionesModule } from 'src/notificaciones/notificaciones.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([GestionTrabajo, GestionArchivo]),
    UsuarioModule,
    NotificacionesModule,
  ],
  controllers: [GestionController],
  providers: [GestionService],
})
export class GestionModule {}
