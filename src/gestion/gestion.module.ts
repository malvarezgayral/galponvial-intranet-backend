// src/gestion/gestion.module.ts
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GestionTrabajo } from './entities/gestion-trabajo.entity';
import { GestionArchivo } from './entities/gestion-archivo.entity';
import { GestionProximo } from './entities/gestion-proximo.entity';
import { GestionProximoArchivo } from './entities/gestion-proximo-archivo.entity';
import { GestionProyecto } from './entities/gestion-proyecto.entity';
import { GestionProyectoEntrega } from './entities/gestion-proyecto-entrega.entity';
import { GestionProyectoArchivo } from './entities/gestion-proyecto-archivo.entity';
import { GestionService } from './services/gestion.service';
import { GestionController } from './controllers/gestion.controller';
import { GestionProximosService } from './services/gestion-proximos.service';
import { GestionProximosController } from './controllers/gestion-proximos.controller';
import { GestionProyectosService } from './services/gestion-proyectos.service';
import { GestionProyectosController } from './controllers/gestion-proyectos.controller';
import { UsuarioModule } from 'src/usuario/usuario.module';
import { NotificacionesModule } from 'src/notificaciones/notificaciones.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      GestionTrabajo,
      GestionArchivo,
      GestionProximo,
      GestionProximoArchivo,
      GestionProyecto,
      GestionProyectoEntrega,
      GestionProyectoArchivo,
    ]),
    UsuarioModule,
    NotificacionesModule,
  ],
  controllers: [GestionController, GestionProximosController, GestionProyectosController],
  providers: [GestionService, GestionProximosService, GestionProyectosService],
})
export class GestionModule {}
