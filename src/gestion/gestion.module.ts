// src/gestion/gestion.module.ts
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GestionTrabajo } from './entities/gestion-trabajo.entity';
import { GestionArchivo } from './entities/gestion-archivo.entity';
import { GestionProximo } from './entities/gestion-proximo.entity';
import { GestionProximoArchivo } from './entities/gestion-proximo-archivo.entity';
import { GestionService } from './services/gestion.service';
import { GestionController } from './controllers/gestion.controller';
import { GestionProximosService } from './services/gestion-proximos.service';
import { GestionProximosController } from './controllers/gestion-proximos.controller';
import { UsuarioModule } from 'src/usuario/usuario.module';
import { NotificacionesModule } from 'src/notificaciones/notificaciones.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([GestionTrabajo, GestionArchivo, GestionProximo, GestionProximoArchivo]),
    UsuarioModule,
    NotificacionesModule,
  ],
  controllers: [GestionController, GestionProximosController],
  providers: [GestionService, GestionProximosService],
})
export class GestionModule {}
