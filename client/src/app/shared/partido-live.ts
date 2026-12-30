import { Injectable, computed, signal } from '@angular/core';

export interface EventoPartido {
  minuto: number;
  tipo: 'gol' | 'amarilla' | 'roja' | 'remate_fuera' | 'parada';
  jugador: string;
  asistencia?: string;
  equipo: 'propio' | 'rival';
  descripcion: string;
}

export interface EstadisticasEquipo {
  disparos: number;
  tirosPuerta: number;
  corners: number;
  faltas: number;
  fueraDeJuego: number;
  amarillas: number;
  rojas: number;
  posesion: number;
}

export interface EstadisticasPartido {
  propio: EstadisticasEquipo;
  rival: EstadisticasEquipo;
}

export interface ResultadoSimulado {
  rival: string;
  escudoRival?: string;
  resultado: string;
  nivelEquipo: number;
  nivelRival: number;
  descuentoPrimeraParte?: number;
  descuentoSegundaParte?: number;
  eventos: EventoPartido[];
  goleadores: string[];
  premio?: number;
  progresiones?: ProgresionJugador[];
  monedasActuales?: number;
  estadisticas?: EstadisticasPartido;
  estadisticasPrimeraParte?: EstadisticasPartido;
}

export interface ProgresionJugador {
  jugador: string;
  stats: { nombre: string; antes: number; despues: number }[];
}

@Injectable({ providedIn: 'root' })


export class PartidoLive {

  rival = signal<string>('');
  minutoActual = signal<number>(0);
  /** Minutos jugados dentro del tiempo añadido (0 fuera de él). */
  minutoExtra = signal<number>(0);
  /** Texto del reloj: "53" o "45+2". Úsalo en lugar de minutoActual para pintar el minuto. */
  minutoTexto = computed(() => this.minutoExtra() > 0 ? `${this.minutoActual()}+${this.minutoExtra()}` : `${this.minutoActual()}`);
  /** Minutos añadidos anunciados por el cuarto árbitro (null = sin aviso). */
  avisoAnadido = signal<number | null>(null);
  private enAnadido = false;
  private anadidoTotal = 0;
  private timerAviso: any = null;
  golesPropios = signal<number>(0);
  golesRival = signal<number>(0);
  eventosMostrados = signal<EventoPartido[]>([]);
  finalizado = signal<boolean>(false);
  reproduciendo = signal<boolean>(false);
  enDescanso = signal<boolean>(false);
  descuentoPrimeraParte = signal<number>(0);
  descuentoSegundaParte = signal<number>(0);
  premio = signal<number>(0);
  progresiones = signal<ProgresionJugador[]>([]);
  monedasActuales = signal<number>(0);

  // Eventos que el reloj ya ha "anunciado" al campo, pero que solo se enseñan
  // (marcador y resumen) cuando el campo confirma que han pasado.
  eventosAnunciados = signal<EventoPartido[]>([]);
  relojTerminado = signal<boolean>(false);
  private revelados = new Set<EventoPartido>();
  private anunciadoEn = new Map<EventoPartido, number>();
  private descansoPendiente = false;
  private vigilante: any = null;
  private arranque: any = null;

  private eventosPendientes: EventoPartido[] = [];
  private intervalId: any = null;
  estadisticas = signal<EstadisticasPartido | null>(null);
  estadisticasPrimeraParte = signal<EstadisticasPartido | null>(null);
  escudoRival = signal<string>('');

  iniciarPartido(resultado: ResultadoSimulado): void {
    this.rival.set(resultado.rival);
    this.minutoActual.set(0);
    this.minutoExtra.set(0);
    this.avisoAnadido.set(null);
    this.enAnadido = false;
    this.golesPropios.set(0);
    this.golesRival.set(0);
    this.eventosMostrados.set([]);
    this.eventosAnunciados.set([]);
    this.revelados.clear();
    this.anunciadoEn.clear();
    this.relojTerminado.set(false);
    this.descansoPendiente = false;
    this.finalizado.set(false);
    this.enDescanso.set(false);
    this.premio.set(resultado.premio ?? 0);
    this.descuentoPrimeraParte.set(resultado.descuentoPrimeraParte ?? 0);
    this.descuentoSegundaParte.set(resultado.descuentoSegundaParte ?? 0);
    this.eventosPendientes = [...resultado.eventos].sort((a, b) => a.minuto - b.minuto);
    this.reproduciendo.set(true);
    this.progresiones.set(resultado.progresiones ?? []);
    this.monedasActuales.set(resultado.monedasActuales ?? 0);
    this.estadisticas.set(resultado.estadisticas ?? null);
    this.estadisticasPrimeraParte.set(resultado.estadisticasPrimeraParte ?? null);
    this.escudoRival.set(resultado.escudoRival ?? '');
    if (this.intervalId) clearInterval(this.intervalId);
    if (this.arranque) clearTimeout(this.arranque);
    this.iniciarVigilante();
    // unos segundos para que cargue el campo y se haga el saque de centro
    this.arranque = setTimeout(() => this.arrancarIntervalo(), 2500);
  }

  /** Lo llama el campo cuando un evento ya ha ocurrido en pantalla. */
  revelar(evento: any): void {
    if (this.revelados.has(evento)) return;
    this.revelados.add(evento);
    this.eventosMostrados.update(lista => [...lista, evento]);
    if (evento.tipo === 'gol') {
      if (evento.equipo === 'propio') this.golesPropios.update(g => g + 1);
      else this.golesRival.update(g => g + 1);
    }
    this.comprobarCierres();
  }

  private todoRevelado(): boolean {
    return this.revelados.size >= this.eventosAnunciados().length;
  }

  // Cuando todo está enseñado, la parte NO termina de golpe: el juego sigue unos segundos
  // para que el pitido no llegue siempre justo después de un tiro.
  private cierreProgramado = false;

  private comprobarCierres(): void {
    if (!this.todoRevelado() || this.cierreProgramado) return;
    const pideDescanso = this.descansoPendiente;
    const pideFin = this.relojTerminado() && !this.finalizado();
    if (!pideDescanso && !pideFin) return;

    this.cierreProgramado = true;
    setTimeout(() => {
      this.cierreProgramado = false;
      if (!this.todoRevelado()) { this.comprobarCierres(); return; }
      if (this.descansoPendiente) {
        this.descansoPendiente = false;
        this.enDescanso.set(true);
      }
      if (this.relojTerminado() && !this.finalizado()) {
        this.finalizado.set(true);
        if (this.vigilante) { clearInterval(this.vigilante); this.vigilante = null; }
      }
    }, 3000 + Math.random() * 2500);
  }

  // Red de seguridad: si el campo no confirma un evento en 90 s, se enseña igualmente.
  private iniciarVigilante(): void {
    if (this.vigilante) clearInterval(this.vigilante);
    this.vigilante = setInterval(() => {
      const ahora = Date.now();
      for (const ev of this.eventosAnunciados()) {
        if (!this.revelados.has(ev) && ahora - (this.anunciadoEn.get(ev) ?? ahora) > 90000) this.revelar(ev);
      }
      this.comprobarCierres();
    }, 1000);
  }


  private arrancarIntervalo(): void {
    this.intervalId = setInterval(() => {
      // si el campo va muy retrasado, el reloj espera a que se juegue lo anunciado
      if (this.eventosAnunciados().length - this.revelados.size >= 3) return;

      // ----- tiempo añadido -----
      if (this.enAnadido) {
        this.minutoExtra.update(x => x + 1);
        if (this.minutoExtra() >= this.anadidoTotal) {
          this.enAnadido = false;
          this.cerrarParte(this.minutoActual() >= 90 ? 2 : 1);
        }
        return;
      }

      const minutoSiguiente = this.minutoActual() + 1;
      this.minutoActual.set(minutoSiguiente);

      while (this.eventosPendientes.length > 0 && this.eventosPendientes[0].minuto <= minutoSiguiente) {
        const evento = this.eventosPendientes.shift()!;
        this.anunciadoEn.set(evento, Date.now());
        this.eventosAnunciados.update(lista => [...lista, evento]);
      }

      if (minutoSiguiente === 45 || minutoSiguiente >= 90) {
        const parte = minutoSiguiente === 45 ? 1 : 2;
        const extra = parte === 1 ? this.descuentoPrimeraParte() : this.descuentoSegundaParte();
        if (extra > 0) {
          this.enAnadido = true;
          this.anadidoTotal = extra;
          this.minutoExtra.set(0);
          this.avisoAnadido.set(extra);
          if (this.timerAviso) clearTimeout(this.timerAviso);
          this.timerAviso = setTimeout(() => this.avisoAnadido.set(null), 7000);
        } else {
          this.cerrarParte(parte);
        }
      }
    }, 1000);
  }

  // Final de la primera parte (descanso) o del partido
  private cerrarParte(parte: 1 | 2): void {
    if (parte === 1) {
      clearInterval(this.intervalId);
      this.intervalId = null;
      this.reproduciendo.set(false);
      this.descansoPendiente = true;   // el descanso empieza cuando se han jugado las jugadas pendientes
      this.comprobarCierres();
    } else {
      this.detener();
      this.relojTerminado.set(true);   // 'finalizado' llega cuando el campo ha enseñado todo
      this.comprobarCierres();
    }
  }

  continuarSegundaParte(): void { // ← nuevo
    this.enDescanso.set(false);
    this.minutoExtra.set(0);
    this.reproduciendo.set(true);
    this.arrancarIntervalo();
  }

  detener(): void {
    if (this.arranque) { clearTimeout(this.arranque); this.arranque = null; }
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.reproduciendo.set(false);
  }
}