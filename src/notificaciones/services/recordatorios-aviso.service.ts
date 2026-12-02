// src/notificaciones/services/recordatorios-aviso.service.ts
// Aviso 24 horas antes de cada recordatorio de "Mis Recordatorios" (los cargados a mano
// y los automáticos de Próximos Trabajos y de licencias de conducir).
//  - Revisa cada 15 minutos (la primera vez, 1 minuto después de arrancar).
//  - Avisa una sola vez por recordatorio y por fecha: si después le cambian la fecha,
//    avisa de nuevo para la fecha nueva. Eliminar el aviso solo lo oculta, así que la
//    fila existente evita repetirlo.
//  - El aviso es de tipo "recordatorio" con referencia al recordatorio: lo ven los
//    superadmin, quien lo creó, a quien va dirigido o todos si es "para todos".
// Sin librerías de cron, igual que vencimientos-licencia.service.ts.
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, Like, Repository } from 'typeorm';
import { Notificacion } from '../entities/notificacion.entity';
import { NotificacionesService } from './notificaciones.service';
import { Recordatorio } from 'src/vehiculos/entities/recordatorio.entity';

const PRIMERA_REVISION_MS = 60 * 1000;
const INTERVALO_MS = 15 * 60 * 1000;
const VENTANA_MS = 24 * 60 * 60 * 1000;
const TITULO_MAX = 150;

@Injectable()
export class RecordatoriosAvisoService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RecordatoriosAvisoService.name);
  private primera: NodeJS.Timeout | null = null;
  private intervalo: NodeJS.Timeout | null = null;
  private corriendo = false;

  constructor(
    @InjectRepository(Recordatorio)
    private readonly recRepo: Repository<Recordatorio>,
    @InjectRepository(Notificacion)
    private readonly notifRepo: Repository<Notificacion>,
    private readonly notificacionesService: NotificacionesService,
  ) {}

  onModuleInit(): void {
    this.primera = setTimeout(() => void this.revisar(), PRIMERA_REVISION_MS);
    this.intervalo = setInterval(() => void this.revisar(), INTERVALO_MS);
  }

  onModuleDestroy(): void {
    if (this.primera) clearTimeout(this.primera);
    if (this.intervalo) clearInterval(this.intervalo);
  }

  async revisar(): Promise<number> {
    if (this.corriendo) return 0;
    this.corriendo = true;
    let creados = 0;
    try {
      const ahora = Date.now();
      const proximos = await this.recRepo.find({
        where: { fecha: Between(new Date(ahora), new Date(ahora + VENTANA_MS)) },
        relations: { usuario: true },
        order: { fecha: 'ASC' },
      });
      for (const r of proximos) {
        if (await this.avisar(r, ahora)) creados++;
      }
      if (creados > 0) this.logger.log(`Avisos de recordatorios (24 horas antes) creados: ${creados}`);
    } catch (e) {
      this.logger.error('Falló la revisión de recordatorios: ' + String(e));
    } finally {
      this.corriendo = false;
    }
    return creados;
  }

  private async avisar(r: Recordatorio, ahora: number): Promise<boolean> {
    const cuando = this.fechaHora(r.fecha);
    const prefijo = `Recordatorio · vence el ${cuando}`;
    const yaAvisado = await this.notifRepo.count({
      where: {
        tipo: 'recordatorio',
        referenciaTipo: 'recordatorio',
        referenciaId: r.id,
        titulo: Like(`${prefijo}%`),
      },
    });
    if (yaAvisado > 0) return false;

    const descripcion = String(r.descripcion ?? '').replace(/\s+/g, ' ').trim();
    let titulo = `${prefijo} · ${descripcion}`;
    if (titulo.length > TITULO_MAX) titulo = titulo.slice(0, TITULO_MAX - 1) + '…';

    const horas = Math.max(0, Math.round((new Date(r.fecha).getTime() - ahora) / 3600000));
    const falta = horas <= 1 ? 'falta menos de 1 hora' : `faltan ${horas} horas`;
    const partes = [`Vence el ${cuando} (${falta}).`, descripcion];
    if (r.usuario) partes.push(`Cargado por ${r.usuario.nombre} ${r.usuario.apellido}.`);
    partes.push('Aviso automático del sistema.');

    await this.notificacionesService.crearNotificacionParaSuperadmin(
      'recordatorio',
      titulo,
      partes.join(' '),
      'recordatorio',
      r.id,
    );
    return true;
  }

  // Misma hora local con la que se guardan y se muestran los recordatorios
  private fechaHora(fecha: Date | string): string {
    const d = fecha instanceof Date ? fecha : new Date(fecha);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
}
