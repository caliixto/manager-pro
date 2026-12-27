import { Component, OnDestroy, effect, inject, untracked  } from '@angular/core'; // ← añade effect
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { AuthService } from '../../auth/auth';
import { PartidoLive } from '../../../shared/partido-live';
import { NotificacionService } from '../../../shared/notificaciones';
import { CampoEnVivo } from '../../../shared/campo-en-vivo/campo-en-vivo';

@Component({
  selector: 'app-partido-en-vivo',
  imports: [CommonModule, CampoEnVivo],
  templateUrl: './partido-en-vivo.html',
  styleUrl: './partido-en-vivo.css',
})
export class PartidoEnVivo implements OnDestroy {
  nombreEquipoPropio = 'Tu equipo';
  escudoPropio = '';
  private notificacionesService = inject(NotificacionService);

  constructor(public live: PartidoLive, private router: Router, private auth: AuthService) {
    this.nombreEquipoPropio = this.auth.getUser()?.nombreEquipo ?? 'Tu equipo';
    this.escudoPropio = this.auth.getUser()?.escudo ?? '/img/miteam.webp';

    // Solo actualizamos el saldo de monedas cuando el partido termina de verdad (visualmente)
    effect(() => {
      if (this.live.finalizado()) {
        untracked(() => this.notificacionesService.cargar());
        const userActual = this.auth.getUser();
        if (userActual) {
          this.auth.saveUser({
            ...userActual,
            monedas: this.live.monedasActuales(),
          });
        }
      }
    });
  }

  get zonaBalon(): string {
    const eventos = this.live.eventosMostrados();
    if (eventos.length === 0) return 'medio';
    const ultimo = eventos[eventos.length - 1];
    if (ultimo.equipo === 'rival') return 'ataque-rival';
    if (ultimo.tipo === 'gol' || ultimo.tipo === 'remate_fuera' || ultimo.tipo === 'parada') return 'ataque';
    return 'medio';
  }

  volverAlDashboard(): void {
    this.router.navigate(['/dashboard']);
  }

  ngOnDestroy(): void {
    this.live.detener();
  }

}