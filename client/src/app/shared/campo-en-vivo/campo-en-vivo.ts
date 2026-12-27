import { Component, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { FORMACIONES } from '../formaciones';
import { TacticaService } from '../tactica';

const W = 1050;
const H = 680;

interface Ficha {
  id: string;
  equipo: 'propio' | 'rival';
  numero: number;
  nombre: string;
  etiqueta: string;
  posicion: string;
  baseX: number;
  baseY: number;
  x: number;
  y: number;
  tarjeta: 'amarilla' | 'roja' | null;
  expulsado: boolean;
}

export interface EventoVivo {
  minuto: number;
  tipo: string;
  jugador: string;
  equipo: string;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const azar = (n: number) => (Math.random() - 0.5) * n;
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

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
  esLocal = input(true);          // true: tu equipo a la izquierda, atacando hacia la derecha

  fichas = signal<Ficha[]>([]);
  balon = signal({ x: W / 2, y: H / 2 });
  aviso = signal<string | null>(null);

  private posesion: 'propio' | 'rival' = 'propio';
  private timers: ReturnType<typeof setTimeout>[] = [];
  private intervalo: ReturnType<typeof setInterval> | null = null;
  private procesados = 0;
  private ocupadoHasta = 0;
  private cola: EventoVivo[] = [];
  private animando = false;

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

    effect(() => {
      if (this.finalizado()) untracked(() => this.pararAmbiente());
    });
  }

  // ---------- Montaje ----------
  private iniciar(alineacion: any[], formacion: string) {
    const slots = FORMACIONES[formacion] ?? FORMACIONES['4-3-3'];
    const slotsRival = FORMACIONES['4-4-2'] ?? slots;

    const propios = slots.map((s, i) => this.crearFicha('propio', i, s, alineacion[i]));
    const rivales = slotsRival.map((s, i) => this.crearFicha('rival', i, s, null));
    this.fichas.set([...propios, ...rivales]);

    this.procesados = this.eventos().length;   // lo que ya pasó antes de cargar no se reproduce
    if (!this.finalizado()) this.intervalo = setInterval(() => this.tick(), 700);
  }

  private ataqueDerecha(equipo: 'propio' | 'rival'): boolean {
    return (equipo === 'propio') === this.esLocal();
  }

  private crearFicha(equipo: 'propio' | 'rival', i: number,
                     slot: { top: number; left: number; posicion: string }, jugador: any): Ficha {
    let x = slot.posicion === 'POR' ? 70 : 40 + (1 - slot.top / 100) * 460;
    const y = 45 + (slot.left / 100) * 590;
    if (!this.ataqueDerecha(equipo)) x = W - x;

    const nombre: string = jugador?.nombre ?? (equipo === 'rival' ? 'Rival' : '');
    const partes = nombre.split(' ');
    const etiqueta = equipo === 'rival' ? '' : (partes.length > 1 ? partes[partes.length - 1] : nombre);

    return {
      id: `${equipo}-${i}`, equipo, numero: i + 1, nombre, etiqueta,
      posicion: slot.posicion, baseX: x, baseY: y, x, y, tarjeta: null, expulsado: false,
    };
  }

  // ---------- Movimiento de fondo (entre eventos) ----------
  private tick() {
    if (this.enDescanso()) return;
    if (Date.now() < this.ocupadoHasta) return;
    if (Math.random() < 0.28) this.posesion = this.posesion === 'propio' ? 'rival' : 'propio';

    const eq = this.posesion;
    const der = this.ataqueDerecha(eq);
    const b = this.balon();

    const candidatos = this.fichas().filter(f => f.equipo === eq && !f.expulsado && f.posicion !== 'POR');
    if (!candidatos.length) return;

    const cercanos = [...candidatos].sort((a, c) => dist(a, b) - dist(c, b)).slice(0, 4);
    const adelantado = [...cercanos].sort((a, c) => (der ? c.x - a.x : a.x - c.x))[0];
    const elegido = Math.random() < 0.55
      ? adelantado
      : cercanos[Math.floor(Math.random() * cercanos.length)];

    this.basculear({ x: elegido.x, y: elegido.y });
    const nuevo = this.fichas().find(f => f.id === elegido.id) ?? elegido;
    this.balon.set({ x: nuevo.x, y: nuevo.y });
  }

  private basculear(objetivo: { x: number; y: number }) {
    const sx = (objetivo.x - W / 2) * 0.22;
    const sy = (objetivo.y - H / 2) * 0.2;

    this.fichas.update(fs => fs.map(f => {
      if (f.expulsado) return f;
      if (f.posicion === 'POR') {
        return { ...f, y: clamp(f.baseY + sy * 0.3, 250, 430) };
      }
      return {
        ...f,
        x: clamp(f.baseX + sx + azar(30), 45, W - 45),
        y: clamp(f.baseY + sy + azar(30), 40, H - 40),
      };
    }));
  }

  // ---------- Eventos reales del partido (en cola) ----------
  private procesarEventos(evs: EventoVivo[]) {
    if (this.fichas().length === 0) return;
    if (evs.length < this.procesados) this.procesados = evs.length;

    const nuevos = evs.slice(this.procesados);
    this.procesados = evs.length;
    this.cola.push(...nuevos);
    this.siguiente();
  }

  private siguiente() {
    if (this.animando) return;

    // si se acumulan, descartamos el relleno (paradas y remates fuera) para no ir con retraso
    if (this.cola.length > 3) {
      this.cola = this.cola.filter(e => e.tipo !== 'parada' && e.tipo !== 'remate_fuera');
    }

    const ev = this.cola.shift();
    if (!ev) return;

    this.animando = true;
    const duracion = this.animar(ev);
    this.timers.push(setTimeout(() => {
      this.animando = false;
      this.siguiente();
    }, duracion));
  }

  // Devuelve lo que dura la animación, en milisegundos
  private animar(ev: EventoVivo): number {
    if (ev.tipo === 'amarilla' || ev.tipo === 'roja') {
      this.mostrarTarjeta(ev);
      return 300;
    }

    const eq: 'propio' | 'rival' = ev.equipo === 'rival' ? 'rival' : 'propio';
    const contrario = eq === 'propio' ? 'rival' : 'propio';
    const golX = this.ataqueDerecha(eq) ? W - 18 : 18;
    const fs = this.fichas();

    const atacantes = fs.filter(f => f.equipo === eq && !f.expulsado && (f.posicion === 'DEL' || f.posicion === 'CEN'));
    const tirador = fs.find(f => f.equipo === eq && f.nombre === ev.jugador)
      ?? atacantes[Math.floor(Math.random() * atacantes.length)];
    if (!tirador) return 0;
    const portero = fs.find(f => f.equipo === contrario && f.posicion === 'POR');

    const pasos: (() => void)[] = [() => {
      this.basculear({ x: tirador.x, y: tirador.y });
      this.balon.set({ x: tirador.x, y: tirador.y });
    }];

    if (ev.tipo === 'gol') {
      pasos.push(() => this.balon.set({ x: golX, y: H / 2 + azar(60) }));
      pasos.push(() => this.mostrarAviso(`⚽ ¡GOL! ${eq === 'propio' ? ev.jugador : 'del rival'} (${ev.minuto}')`));
    } else if (ev.tipo === 'parada' && portero) {
      pasos.push(() => this.balon.set({ x: portero.x, y: portero.y }));
    } else if (ev.tipo === 'remate_fuera') {
      const lado = Math.random() < 0.5 ? -1 : 1;
      pasos.push(() => this.balon.set({ x: golX, y: clamp(H / 2 + lado * (130 + Math.random() * 60), 30, H - 30) }));
    } else {
      return 0;
    }

    const ms = 350;
    const total = pasos.length * ms + (ev.tipo === 'gol' ? 1500 : 500);
    this.ocupadoHasta = Date.now() + total;
    this.posesion = ev.tipo === 'gol' ? contrario : eq;
    pasos.forEach((p, i) => this.timers.push(setTimeout(p, i * ms)));

    if (ev.tipo === 'gol') {
      this.timers.push(setTimeout(() => {
        this.balon.set({ x: W / 2, y: H / 2 });
        this.fichas.update(fs2 => fs2.map(f => f.expulsado ? f : { ...f, x: f.baseX, y: f.baseY }));
      }, total - 100));
    }

    return total;
  }

  private mostrarTarjeta(ev: EventoVivo) {
    const eq: 'propio' | 'rival' = ev.equipo === 'rival' ? 'rival' : 'propio';
    const ficha = this.fichas().find(f => f.equipo === eq && f.nombre === ev.jugador);
    if (!ficha) return;

    const roja = ev.tipo === 'roja';
    this.fichas.update(fs => fs.map(f =>
      f.id === ficha.id ? { ...f, tarjeta: roja ? 'roja' : 'amarilla', expulsado: roja } : f));

    if (!roja) {
      this.timers.push(setTimeout(() => {
        this.fichas.update(fs => fs.map(f => f.id === ficha.id ? { ...f, tarjeta: null } : f));
      }, 3000));
    }
  }

  private mostrarAviso(texto: string) {
    this.aviso.set(texto);
    this.timers.push(setTimeout(() => this.aviso.set(null), 2500));
  }

  // ---------- Limpieza ----------
  private pararAmbiente() {
    if (this.intervalo) {
      clearInterval(this.intervalo);
      this.intervalo = null;
    }
  }

  private parar() {
    this.pararAmbiente();
    this.timers.forEach(clearTimeout);
    this.timers = [];
  }
}