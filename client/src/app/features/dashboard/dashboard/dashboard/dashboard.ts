import { Component, computed, signal } from '@angular/core';
import { AuthService } from '../../../auth/auth';
import { Router, RouterLink } from '@angular/router';
import Swal from 'sweetalert2';
import { PlayerRadar } from '../../player-radar/player-radar';
import { CommonModule } from '@angular/common';
import { PartidoService, Partido } from '../../../calendario/partido';
import { JugadorService, Jugador } from '../../../plantilla/jugador';
import { TacticaService } from '../../../../shared/tactica';
import { PartidoLive } from '../../../../shared/partido-live';
import { FORMACIONES,SlotFormacion } from '../../../../shared/formaciones';

interface PlayerPosicionado {
  x: number;
  y: number;
  isGoalkeeper?: boolean;
  jugador: Jugador | null;
}

@Component({
  selector: 'app-dashboard',
  imports: [PlayerRadar, CommonModule],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css',
})
export class Dashboard {
  proximoPartido= signal<Partido | null>(null);
  ultimosResultados = signal<Partido[]>([]);
  totalJugadores = signal<number>(0);
  jugadorDestacado = signal<Jugador | null>(null);
  balanceTactico = signal<{ ataque: number; defensa: number; control: number }>({ ataque: 0, defensa: 0, control: 0 });
  playersEnCampo = signal<PlayerPosicionado[]>([]);
  simulando = signal(false);
  ultimoResultadoSimulado = signal<string | null>(null);
  errorSimulacion = signal<string | null>(null);
  sinAlineacionGuardada = signal(false);
  plantilla = signal<Jugador[]>([]);

  resumenConvocatoria = computed(() => {
    const partido = this.proximoPartido();
    const ids = new Set(
      (partido?.convocados ?? []).map((c: any) => (typeof c === 'string' ? c : c?._id))
    );
    const noDisponible = (j: any) =>
      !!j.sancionado || !!j.lesionado || (j.resistencia ?? 100) < 40;

    const convocados = this.plantilla().filter(j => ids.has(j._id));
    const porPosicion = { POR: 0, DEF: 0, CEN: 0, DEL: 0 };
    convocados.forEach(j => {
      if (j.posicion in porPosicion) porPosicion[j.posicion as keyof typeof porPosicion]++;
    });

    const titulares = this.playersEnCampo()
      .map(p => p.jugador)
      .filter((j): j is Jugador => !!j);

    return {
      total: convocados.length,
      porPosicion,
      convocadosNoDisponibles: convocados.filter(noDisponible).length,
      titularesNoDisponibles: titulares.filter(noDisponible).length,
    };
  });

  constructor(private authService: AuthService, private router: Router, 
    private partido:PartidoService, private jugador:JugadorService, 
    private tactica:TacticaService, private partidoLive: PartidoLive) {}

  ngOnInit() {
    const user = this.authService.getUser();
    if (user && !this.authService.wasWelcomeShown()) {
      Swal.fire({
        toast: true,
        position: 'top-end',
        icon: 'success',
        title: `¡Bienvenido, ${user.name}!`,
        showConfirmButton: false,
        timer: 3000,
        timerProgressBar: true,
        background: '#272C30',
        color: '#ffffff',
        iconColor: '#22c55e'
      });
      this.authService.markWelcomeAsShown();
    }
    this.cargarProximoPartido();
    this.cargarResultados();
    this.cargarJugadorDestacado();
  }

  logout() {
    this.authService.logout();
    this.router.navigate(['/']);
  }

  cargarProximoPartido() {
    this.partido.obtenerProximoPartido().subscribe({
      next: (response) => {
        this.proximoPartido.set(response.partido);

        if (response.partido?._id) {
          this.cargarBalanceTactico(response.partido._id);
          this.cargarTitulares();
        }
      },
      error: (err) => console.error(err)
    });

    this.jugador.listar().subscribe({
    next: (response) => {
      this.totalJugadores.set(response.jugadores.length);
      this.plantilla.set(response.jugadores);
    },
    error: (err) => console.error(err)
  });
  }


  cargarResultados(){
    this.partido.obtenerUltimosResultados(5).subscribe({
      next: (response)=>{
        this.ultimosResultados.set(response.resultados);
      },
      error: (err) => console.error(err)
    })
  }

  // Determinamos si fue victoria, empate o derrota
  getResultadoTipo(p: Partido): 'win' | 'draw' | 'loss' {
    const { golesPropios, golesRival } = p.resultado;
    if (golesPropios! > golesRival!) return 'win';
    if (golesPropios === golesRival) return 'draw';
    return 'loss';
  }

  getResultadoLetra(p: Partido): string {
    const tipo = this.getResultadoTipo(p);
    return tipo === 'win' ? 'W' : tipo === 'draw' ? 'D' : 'L';
  }

  //Jugador Destacado
  cargarJugadorDestacado() {
    this.jugador.listar().subscribe({
      next: (response) => {
        // De momento, el primero de la lista
        this.jugadorDestacado.set(response.jugadores[0] || null);
      },
      error: (err) => console.error(err)
    });
  }

  //Balance Tactico
  cargarBalanceTactico(partidoId: string) {
    this.partido.obtenerBalanceTactico(partidoId).subscribe({
      next: (response) => {
        this.balanceTactico.set(response.balance);
      },
      error: (err) => console.error(err)
    });
  }

  //Titular Esquema Tactico
  cargarTitulares() {
    this.tactica.obtenerAlineacion().subscribe({
      next: (response) => {
        const titulares = response.alineacion || [];
        const formacion = response.formacion || '4-3-3';

        if (titulares.length === 0) {
          this.sugerirAlineacionAutomatica(formacion);
        } else {
          this.pintarEnCampo(titulares, formacion);
          this.sinAlineacionGuardada.set(false);
        }
      },
      error: (err) => console.error("Error al cargar la alineación en el dashboard", err)
    });
  }

  sugerirAlineacionAutomatica(formacion: string) {
    this.jugador.listarConEstadisticas().subscribe({
      next: (res) => {
        const jugadores = res.jugadores;
        const porteros = jugadores.filter(j => j.posicion === 'POR');
        const defensas = jugadores.filter(j => j.posicion === 'DEF');
        const centros = jugadores.filter(j => j.posicion === 'CEN');
        const delanteros = jugadores.filter(j => j.posicion === 'DEL');

        const sugeridos = [
          ...porteros.slice(0, 1),
          ...defensas.slice(0, 4),
          ...centros.slice(0, 3),
          ...delanteros.slice(0, 3),
        ];

        this.pintarEnCampo(sugeridos, formacion);
        this.sinAlineacionGuardada.set(true);
      },
      error: (err) => console.error("Error al sugerir alineación automática", err)
    });
  }

 // Convierte los slots (top/left en %) del catálogo de formaciones al SVG 300x450 del Dashboard
  pintarEnCampo(titulares: Jugador[], formacionId: string) {
    const slots: SlotFormacion[] = FORMACIONES[formacionId] ?? FORMACIONES['4-3-3'];

    const combinados = slots.map((slot, index) => ({
      x: (slot.left / 100) * 300,
      y: (slot.top / 100) * 450,
      isGoalkeeper: slot.posicion === 'POR',
      jugador: titulares[index] || null,
    }));

    this.playersEnCampo.set(combinados);
  }
 
  //Nombre Jugadores
  getNombreCorto(nombreCompleto: string): string {
  const partes = nombreCompleto.split(' ');
  if (partes.length === 1) return partes[0];
  
  return `${partes[0]} ${partes[1][0]}.`;
  }

  irAConvocatoria() {
    const partido = this.proximoPartido();
    if (partido?._id) {
      this.router.navigate(['/convocatoria', partido._id]);
    }
  }

  irATactica() {
      this.router.navigate(['/tacticas']); //Hacer que los jugadores al estar cansados, no te deje jugar
  }

  simularPartido() {
    this.simulando.set(true);
    this.errorSimulacion.set(null);

    this.partido.simularSiguientePartido().subscribe({
      next: (res) => {
        this.simulando.set(false);
        this.partidoLive.iniciarPartido(res.resultado);
        this.router.navigate(['/partido-en-vivo']);
      },
      error: (err) => {
      this.simulando.set(false);
      const body = err.error;

      if (body?.codigo === 'ALINEACION_INVALIDA') {
        const lista = (body.jugadores ?? [])
          .map((j: { nombre: string; motivo: string }) =>
            `<li style="margin:6px 0"><b>${j.nombre}</b> — ${j.motivo}</li>`)
          .join('');

        Swal.fire({
          icon: 'warning',
          title: 'No puedes jugar el partido',
          html: `<p>Hay jugadores en tu once que no pueden jugar:</p>
                <ul style="text-align:left; list-style:none; padding:0">${lista}</ul>`,
          showCancelButton: true,
          confirmButtonText: 'Ir a Tácticas',
          cancelButtonText: 'Cerrar',
          confirmButtonColor: '#22c55e',
          background: '#272C30',
          color: '#ffffff'
        }).then(r => {
          if (r.isConfirmed) this.router.navigate(['/tacticas']);
        });
        return;
      }

      this.errorSimulacion.set(body?.message ?? 'Error al simular el partido');
    },
    });
  }
}

