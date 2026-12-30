import { Component, DestroyRef, effect, inject, input, computed, signal, output, untracked } from '@angular/core';
import { COLOR_PORTERO_PROPIO, COLOR_PORTERO_RIVAL, elegirEquipaciones, equipacionDe } from '../Equipaciones';
import { FORMACIONES } from '../formaciones';
import { TacticaService } from '../tactica';
import { Ancla, Guion, MotorPartido, Rol, W, H } from '../motor-partido';


export interface EventoVivo {
  minuto: number;
  tipo: string;
  jugador: string;
  equipo: string;
}

export interface FichaVista {
  id: number;
  propio: boolean;
  numero: number;
  etiqueta: string;
  x: number;
  y: number;
  tarjeta: 'amarilla' | 'roja' | null;
  fuera: boolean;
  relleno: string;
  borde: string;
}

const PASO = 1 / 60;      // paso fijo de simulación (segundos)
const MAX_FRAME = 0.1;    // si la pestaña estuvo oculta, no recuperamos más de esto

@Component({
  selector: 'app-campo-en-vivo',
  standalone: true,
  templateUrl: './campo-en-vivo.html',
  styleUrl: './campo-en-vivo.css',
})
export class CampoEnVivo {
  eventos = input<EventoVivo[]>([]);
  finalizado = input(false);
  enDescanso = input(false);
  /** true cuando el partido ya ha terminado del todo (tras el pitido final). */
  detener = input(false);
  esLocal = input(true);

  /** Nombres de los clubs: de ahí salen los colores de las fichas. */
  nombrePropio = input('');
  nombreRival = input('');

  kits = computed(() => elegirEquipaciones(
    equipacionDe(this.nombrePropio() || 'propio'),
    equipacionDe(this.nombreRival() || 'rival'),
  ));

  readonly W = W;
  readonly H = H;

  /** Falta sin tarjeta: el juego se para. El padre puede añadirla al resumen. */
  /** El evento ya ha ocurrido en el campo: el padre puede enseñarlo en el marcador y el resumen. */
  resuelto = output<EventoVivo>();

  falta = output<{ equipo: 'propio' | 'rival'; jugador: string }>();

  fichas = signal<FichaVista[]>([]);
  balon = signal({ x: W / 2, y: H / 2 });
  aviso = signal<string | null>(null);

  private motor: MotorPartido | null = null;
  private meta: { etiqueta: string; numero: number; propio: boolean }[] = [];
  private tarjetas = new Map<number, 'amarilla' | 'roja'>();
  private nombres = new Map<string, number>();     // nombre del jugador propio -> id de motor
  private raf = 0;
  private ultimo = 0;
  private acumulado = 0;
  private procesados = 0;
  private timerAviso: ReturnType<typeof setTimeout> | null = null;
  private cola: ({ tipo: Guion['tipo']; equipo: 0 | 1; tirador: number | null; texto: string; ev: EventoVivo }
                | { tipo: 'tarjeta'; color: 'amarilla' | 'roja'; equipo: 0 | 1; ofensor: number | null; texto: string; ev: EventoVivo })[] = [];
  private tarjetasPendientes: { color: 'amarilla' | 'roja'; texto: string; ev: EventoVivo }[] = [];
  private descansoPrevio = false;
  private propioEsEq0 = true;
  private textoPendiente: { texto: string; ev: EventoVivo }[] = [];

  constructor(private tactica: TacticaService) {
    inject(DestroyRef).onDestroy(() => this.parar());

    this.tactica.obtenerAlineacion().subscribe({
      next: (res: any) => this.iniciar(res.alineacion ?? [], res.formacion || '4-3-3'),
      error: () => this.iniciar([], '4-3-3'),
    });

    effect(() => {
      const evs = this.eventos();
      untracked(() => this.procesarEventos(evs));
    });
  }

  // ---------- Montaje ----------
  private anclas(formacion: string): Ancla[] {
    const slots = FORMACIONES[formacion] ?? FORMACIONES['4-3-3'];
    return slots.map(s => ({
      rol: s.posicion as Rol,
      u: s.posicion === 'POR' ? 0.03 : 0.05 + (1 - s.top / 100) * 0.5,
      v: s.left / 100,
    }));
  }

  private iniciar(alineacion: any[], formacion: string) {
    const propias = this.anclas(formacion);
    const rivales = this.anclas('4-4-2');

    // el motor siempre trata al equipo 0 como el que ataca hacia la derecha
    const propioEsEq0 = this.esLocal();
    this.propioEsEq0 = propioEsEq0;
    this.motor = propioEsEq0
      ? new MotorPartido(propias, rivales)
      : new MotorPartido(rivales, propias);

    const idPropio = (i: number) => (propioEsEq0 ? 0 : 11) + i;
    this.meta = [];
    for (let i = 0; i < 22; i++) this.meta.push({ etiqueta: '', numero: 0, propio: false });

    propias.forEach((_, i) => {
      const nombre: string = alineacion[i]?.nombre ?? '';
      const partes = nombre.split(' ');
      this.meta[idPropio(i)] = {
        etiqueta: partes.length > 1 ? partes[partes.length - 1] : nombre,
        numero: i + 1,
        propio: true,
      };
      if (nombre) this.nombres.set(nombre, idPropio(i));
    });
    const idRival = (i: number) => (propioEsEq0 ? 11 : 0) + i;
    rivales.forEach((_, i) => {
      this.meta[idRival(i)] = { etiqueta: '', numero: i + 1, propio: false };
    });

    // el aviso de gol sale cuando el balón entra, no cuando llega el evento
    this.motor.alResolver = g => {
      const p = this.textoPendiente.shift();
      if (!p) return;
      if (g.tipo === 'gol') this.mostrarAviso(p.texto);
      this.resuelto.emit(p.ev);
    };

    // la tarjeta aparece cuando el árbitro para el juego tras la falta
    this.motor.alFalta = (ofensorId: number, _forzada: boolean, dirigida: boolean) => {
      if (!dirigida) {
        const m = this.meta[ofensorId];
        this.falta.emit({ equipo: m.propio ? 'propio' : 'rival', jugador: m.etiqueta || `nº ${m.numero}` });
        return;
      }
      const t = this.tarjetasPendientes.shift();
      if (!t) return;
      this.tarjetas.set(ofensorId, t.color);
      if (t.color === 'roja') this.motor!.expulsar(ofensorId);
      this.mostrarAviso(t.texto);
      this.resuelto.emit(t.ev);
    };

    // lo que ya había ocurrido antes de montar el campo no se reproduce
    this.procesados = 0;

    this.publicar();
    this.procesarEventos(this.eventos());
    this.ultimo = 0;
    this.raf = requestAnimationFrame(t => this.bucle(t));
  }

  private parar() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.timerAviso) clearTimeout(this.timerAviso);
  }

  // ---------- Bucle ----------
  private bucle(t: number) {
    this.raf = requestAnimationFrame(x => this.bucle(x));
    if (!this.motor) return;

    const dt = this.ultimo ? Math.min((t - this.ultimo) / 1000, MAX_FRAME) : 0;
    this.ultimo = t;

    // las jugadas pendientes se sirven de una en una
    if (!this.motor.ocupado && this.cola.length) {
      const c = this.cola.shift()!;
      if (c.tipo === 'tarjeta') {
        if (this.motor.dirigirFalta(c.equipo, c.ofensor)) this.tarjetasPendientes.push({ color: c.color, texto: c.texto, ev: c.ev });
        else this.resuelto.emit(c.ev);
      } else if (this.motor.dirigir(c.tipo, c.equipo, c.tirador)) {
        this.textoPendiente.push({ texto: c.texto, ev: c.ev });
      } else {
        this.resuelto.emit(c.ev);
      }
    }

    // descanso: todos a su sitio y saque de centro del otro equipo al volver
    const descanso = this.enDescanso();
    if (descanso && !this.descansoPrevio) this.motor.prepararSaque(1, 9999);
    if (!descanso && this.descansoPrevio) this.motor.reanudar(2.5);
    this.descansoPrevio = descanso;

    // al terminar el partido se deja acabar la jugada en curso
    const acabado = this.detener() && !this.motor.jugadaEnCurso && this.cola.length === 0;
    const pausado = this.enDescanso() || acabado;
    if (!pausado) {
      // tras el pitido final, las jugadas que quedan se juegan más deprisa
      const rapido = this.finalizado() && (this.cola.length > 0 || this.motor.jugadaEnCurso) ? 1.6 : 1;
      this.acumulado += dt * rapido;
      while (this.acumulado >= PASO) {
        this.motor.step(PASO);
        this.acumulado -= PASO;
      }
    }
    this.publicar();
  }

  private publicar() {
    const m = this.motor;
    if (!m) return;
    const kits = this.kits();
    this.fichas.set(m.jugadores.map(j => {
      const propio = this.meta[j.id].propio;
      const kit = propio ? kits.propio : kits.rival;
      const portero = j.rol === 'POR';
      return {
      id: j.id,
      propio: this.meta[j.id].propio,
      numero: this.meta[j.id].numero,
      etiqueta: this.meta[j.id].etiqueta,
      x: j.x,
      y: j.y,
      tarjeta: this.tarjetas.get(j.id) ?? null,
      fuera: j.fuera,
      relleno: portero ? (propio ? COLOR_PORTERO_PROPIO : COLOR_PORTERO_RIVAL)
                       : (kit.patron === 'liso' ? kit.c1 : `url(#kit-${propio ? 'p' : 'r'})`),
      borde: portero ? '#ffffff' : kit.c2,
      };
    }));
    this.balon.set({ x: m.balon.x, y: m.balon.y });
  }

  // ---------- Eventos del servidor ----------
  private procesarEventos(evs: EventoVivo[]) {
    if (!this.motor) return;
    if (evs.length < this.procesados) this.procesados = evs.length;
    const nuevos = evs.slice(this.procesados);
    this.procesados = evs.length;

    for (const ev of nuevos) {
      if (ev.tipo === 'amarilla' || ev.tipo === 'roja') {
        const propio = ev.equipo !== 'rival';
        const eq = (propio === this.propioEsEq0 ? 0 : 1) as 0 | 1;
        this.cola.push({
          tipo: 'tarjeta', color: ev.tipo, equipo: eq,
          ofensor: propio ? (this.nombres.get(ev.jugador) ?? null) : null,
          texto: `${ev.tipo === 'roja' ? '🟥' : '🟨'} ${ev.jugador}`, ev,
        });
      } else if (ev.tipo === 'gol' || ev.tipo === 'parada' || ev.tipo === 'remate_fuera') {
        const propio = ev.equipo !== 'rival';
        const eq = (propio === this.propioEsEq0 ? 0 : 1) as 0 | 1;
        // si el que remata no es de tu equipo, el motor elige un delantero
        const tirador = propio ? (this.nombres.get(ev.jugador) ?? null) : null;
        this.cola.push({ tipo: ev.tipo, equipo: eq, tirador, texto: `⚽ ¡GOL! ${ev.jugador}`, ev });
      } else {
        this.resuelto.emit(ev);      // lo que no se dibuja en el campo se muestra ya
      }
    }

    // si se acumulan, el relleno (paradas y remates fuera) se descarta; los goles y tarjetas nunca
    if (this.cola.length > 2) {
      const quedan: typeof this.cola = [];
      for (const c of this.cola) {
        if (c.tipo === 'gol' || c.tipo === 'tarjeta') quedan.push(c);
        else this.resuelto.emit(c.ev);
      }
      this.cola = quedan;
    }
  }

  private mostrarAviso(texto: string) {
    this.aviso.set(texto);
    if (this.timerAviso) clearTimeout(this.timerAviso);
    this.timerAviso = setTimeout(() => this.aviso.set(null), 2500);
  }
}