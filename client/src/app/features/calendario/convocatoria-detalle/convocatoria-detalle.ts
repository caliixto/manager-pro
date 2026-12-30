import { Component, OnInit, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Location } from '@angular/common'; 
import { PartidoService } from '../partido';
import { JugadorService } from '../../plantilla/jugador';
import Swal from 'sweetalert2';

interface JugadorConvocatoria {
  _id: string;
  nombre: string;
  posicion: string;
  foto: string;
  lesionado: boolean;
  sancionado: boolean;
  convocado: boolean;
  resistencia?: number;
}

type Filtro = 'TODOS' | 'POR' | 'DEF' | 'CEN' | 'DEL';

@Component({
  selector: 'app-convocatoria-detalle',
  imports: [CommonModule, RouterLink],
  templateUrl: './convocatoria-detalle.html',
  styleUrl: './convocatoria-detalle.css',
})
export class ConvocatoriaDetalle implements OnInit {
  jugadores = signal<JugadorConvocatoria[]>([]);
  rival = signal<string>('');
  fecha = signal<string>('');
  loading = signal(true);
  errorMsg = signal('');
  minimoConvocados = 17;
  umbralCansado = 40;
  guardando = signal(false);
  mensajeGuardado = signal('');
  filtro = signal<Filtro>('TODOS');

  readonly filtros: Filtro[] = ['TODOS', 'POR', 'DEF', 'CEN', 'DEL'];
  readonly posiciones = [
    { id: 'POR', nombre: 'Porteros' },
    { id: 'DEF', nombre: 'Defensas' },
    { id: 'CEN', nombre: 'Centrocampistas' },
    { id: 'DEL', nombre: 'Delanteros' },
  ];

  convocadosCount = computed(() => this.jugadores().filter(j => j.convocado).length);

  faltan = computed(() => Math.max(0, this.minimoConvocados - this.convocadosCount()));

  noDisponibles = computed(() => this.jugadores().filter(j => j.lesionado || j.sancionado).length);

  cansadosConvocados = computed(() =>
    this.jugadores().filter(j => j.convocado && !j.lesionado && !j.sancionado
      && j.resistencia !== undefined && j.resistencia < this.umbralCansado).length);

  porPosicion = computed(() => {
    const c: Record<string, number> = { POR: 0, DEF: 0, CEN: 0, DEL: 0 };
    this.jugadores().filter(j => j.convocado).forEach(j => { if (j.posicion in c) c[j.posicion]++; });
    return c;
  });

  // Posición del marcador del mínimo en la barra (en %)
  marcaMinimo = computed(() => {
    const total = this.jugadores().length || 1;
    return Math.min(100, (this.minimoConvocados / total) * 100);
  });

  progreso = computed(() => {
    const total = this.jugadores().length || 1;
    return (this.convocadosCount() / total) * 100;
  });

  grupos = computed(() => {
    const f = this.filtro();
    return this.posiciones
      .map(p => ({
        ...p,
        jugadores: this.jugadores().filter(j => j.posicion === p.id && (f === 'TODOS' || f === p.id)),
      }))
      .filter(g => g.jugadores.length > 0);
  });

  constructor(
    private route: ActivatedRoute,
    private partidoService: PartidoService,
    private jugadorServie: JugadorService,
    private locacion: Location
  ) {}

  ngOnInit() {
    const partidoId = this.route.snapshot.paramMap.get('id');
    if (partidoId) {
      this.cargarConvocatoria(partidoId);
    }
  }

  cargarConvocatoria(partidoId: string) {
    this.loading.set(true);
    this.partidoService.obtenerConvocatoriaDetallada(partidoId).subscribe({
      next: (response) => {
        this.jugadores.set(response.jugadores);
        this.rival.set(response.rival);
        this.fecha.set(response.fecha);
        this.loading.set(false);
        this.cargarEnergia();
      },
      error: (err) => {
        console.error(err);
        this.errorMsg.set('No se pudo cargar la convocatoria');
        this.loading.set(false);
      }
    });
  }

  // La energía actual de cada jugador sale de la plantilla
  private cargarEnergia() {
    this.jugadorServie.listar().subscribe({
      next: (res: any) => {
        const porId = new Map<string, any>((res.jugadores ?? []).map((j: any) => [j._id, j]));
        this.jugadores.update(actuales =>
          actuales.map(j => {
            const origen = porId.get(j._id);
            return origen && typeof origen.resistencia === 'number'
              ? { ...j, resistencia: origen.resistencia }
              : j;
          })
        );
      },
      error: (err) => console.error(err),
    });
  }

  setFiltro(f: Filtro) {
    this.filtro.set(f);
  }

  getIniciales(nombre: string): string {
    return nombre
      .split(' ')
      .map(p => p[0])
      .join('')
      .substring(0, 2)
      .toUpperCase();
  }

  private estaCansado(j: JugadorConvocatoria): boolean {
    return j.resistencia !== undefined && j.resistencia < this.umbralCansado;
  }

  getEstadoTexto(j: JugadorConvocatoria): string {
    if (j.lesionado) return 'Lesionado';
    if (j.sancionado) return 'Sancionado';
    if (j.convocado && this.estaCansado(j)) return 'Cansado';
    if (j.convocado) return 'Convocado';
    return 'No convocado';
  }

  getEstadoClase(j: JugadorConvocatoria): string {
    if (j.lesionado) return 'lesionado';
    if (j.sancionado) return 'sancionado';
    if (j.convocado && this.estaCansado(j)) return 'cansado';
    if (j.convocado) return 'convocado';
    return 'no-convocado';
  }

  claseEnergia(r: number | undefined): string {
    if (r === undefined) return '';
    if (r >= 70) return 'verde';
    if (r >= this.umbralCansado) return 'naranja';
    return 'roja';
  }

  cargarEstadisticas(id: string) {
    this.jugadorServie.obtenerEstadisticasJugador(id).subscribe({
      next: (response) => {
        this.jugadores.update(actuales =>
          actuales.map(j =>
            j._id === id
              ? { ...j, ...response.estadisticas }
              : j
          )
        );
      },
      error: (err) => {
        console.error(err);
      }
    });
  }

  toggleConvocado(jugador: JugadorConvocatoria, event: Event) {
    event.stopPropagation();

    if (jugador.lesionado || jugador.sancionado) return;

    this.mensajeGuardado.set('');
    this.jugadores.update(actuales =>
      actuales.map(j => j._id === jugador._id ? { ...j, convocado: !j.convocado } : j)
    );
  }

  guardarConvocatoria() {
    const count = this.convocadosCount();
    if (count < this.minimoConvocados) {
      this.mensajeGuardado.set(`Necesitas convocar al menos ${this.minimoConvocados} jugadores (tienes ${count})`);
      return;
    }

    const partidoId = this.route.snapshot.paramMap.get('id');
    if (!partidoId) return;

    const idsConvocados = this.jugadores().filter(j => j.convocado).map(j => j._id);

    this.guardando.set(true);
    this.mensajeGuardado.set('');

    this.partidoService.actualizarConvocatoria(partidoId, idsConvocados).subscribe({
      next: (res: any) => {
        this.guardando.set(false);
        this.mensajeGuardado.set('¡Convocatoria guardada correctamente!');

        const cambios: { sale: string; entra: string }[] = res.cambios ?? [];
        const sin: string[] = res.sinSustituto ?? [];

        if (cambios.length > 0 || sin.length > 0) {
          const filasCambios = cambios.map(c =>
            `<li style="margin:6px 0"><b>${c.sale}</b> sale del once → entra <b>${c.entra}</b></li>`).join('');
          const filasSin = sin.map(n =>
            `<li style="margin:6px 0"><b>${n}</b> no tiene sustituto en su posición</li>`).join('');

          Swal.fire({
            icon: sin.length ? 'warning' : 'info',
            title: 'Tu once ha cambiado',
            html: `<ul style="text-align:left; list-style:none; padding:0">${filasCambios}${filasSin}</ul>`,
            confirmButtonText: 'Entendido',
            confirmButtonColor: '#22c55e',
            background: '#272C30',
            color: '#ffffff'
          });
        }
      },
      error: (err) => {
        console.error(err);
        this.guardando.set(false);
        this.mensajeGuardado.set(err.error?.message ?? 'Error al guardar la convocatoria');
      }
    });
  }

  volver() {
    this.locacion.back();
  }
}
