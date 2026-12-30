// motor-partido.ts — lógica pura del partido (sin Angular).
// Equipo 0 ataca hacia la derecha (x creciente). Equipo 1 ataca hacia la izquierda.

export const W = 1050;
export const H = 680;

export type Rol = 'POR' | 'DEF' | 'CEN' | 'DEL';

// Posición base de cada jugador, en la perspectiva de su equipo:
// u: 0 = su propia portería, 1 = la portería rival. v: 0..1 de lado a lado.
export interface Ancla { u: number; v: number; rol: Rol; ata?: number; pas?: number; def?: number; vel?: number; por?: number; }

export interface Jug {
  id: number;            // 0..10 equipo 0, 11..21 equipo 1
  equipo: 0 | 1;
  rol: Rol;
  u: number;
  v: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  velMax: number;
  ata: number; pas: number; def: number; vel: number; por: number;   // atributos 0..100
  fuera: boolean;        // expulsado
  aturdido: number;      // segundos sin poder disputar el balón
}

export interface Pelota {
  x: number;
  y: number;
  vx: number;
  vy: number;
  estado: 'conducido' | 'vuelo' | 'suelto' | 'parado';
  tiro: 'gol' | 'parada' | 'remate_fuera' | null;
  dueno: number | null;
  receptor: number | null;
  destino: { x: number; y: number };
  vel: number;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const dir = (eq: 0 | 1) => (eq === 0 ? 1 : -1);
const mundoX = (eq: 0 | 1, u: number) => (eq === 0 ? 50 + u * 950 : W - (50 + u * 950));
const mundoY = (eq: 0 | 1, v: number) => (eq === 0 ? 45 + v * 590 : H - (45 + v * 590));
const uDe = (eq: 0 | 1, x: number) => ((eq === 0 ? x : W - x) - 50) / 950;
const vDe = (eq: 0 | 1, y: number) => ((eq === 0 ? y : H - y) - 45) / 590;
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

// distancia de un punto a un segmento
function distSegmento(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return dist(p, a);
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2, 0, 1);
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export interface Guion {
  tipo: 'gol' | 'parada' | 'remate_fuera';
  equipo: 0 | 1;
  tirador: number | null;   // id del rematador (null = el motor elige un delantero)
  t: number;
}

export interface Falta {
  equipo: 0 | 1;          // equipo del infractor
  ofensor: number | null;
  t: number;
}

export class MotorPartido {
  falta: Falta | null = null;
  alFalta: ((ofensorId: number, forzada: boolean, dirigida: boolean) => void) | null = null;
  private faltaDirigida = true;
  private ultimaFalta = 0;
  private victima: number | null = null;
  guion: Guion | null = null;
  alResolver: ((g: Guion) => void) | null = null;
  private pausa = 0;
  private pendiente: { tipo: 'saque' | 'puerta' | 'libre'; equipo: 0 | 1 } | null = null;

  jugadores: Jug[] = [];
  balon: Pelota;
  posesion: 0 | 1 = 0;
  t = 0;

  /** true: los goles nacen del juego (simulación). false: los dirige el servidor (visor). */
  autonomo = false;
  marcador = [0, 0];
  stats = {
    tiros: [0, 0],
    alPuerta: [0, 0],
    pases: [0, 0],
    intercepciones: [0, 0],
    robos: [0, 0],
    posesionTiempo: [0, 0],
    ultimoTercio: [0, 0],
  };

  private decide = 0.5;
  private rolesPresion = new Map<number, 'presiona' | 'cubre'>();
  private sueltoCercanos = new Set<number>();
  private apoyos = new Map<number, number>();    // id -> lado (+1/-1) de apoyo al poseedor

  constructor(anclas0: Ancla[], anclas1: Ancla[], private rnd: () => number = Math.random) {
    [anclas0, anclas1].forEach((anclas, eq) => {
      anclas.forEach((a, i) => {
        const velBase = a.rol === 'POR' ? 70 : a.rol === 'DEF' ? 96 : a.rol === 'CEN' ? 104 : 112;
        const x = mundoX(eq as 0 | 1, a.u);
        const y = mundoY(eq as 0 | 1, a.v);
        this.jugadores.push({
          id: eq * 11 + i, equipo: eq as 0 | 1, rol: a.rol, u: a.u, v: a.v,
          x, y, vx: 0, vy: 0,
          ata: a.ata ?? 60, pas: a.pas ?? 60, def: a.def ?? 60, vel: a.vel ?? 60, por: a.por ?? 60,
          velMax: velBase * (0.94 + this.rnd() * 0.12) * (0.9 + 0.2 * (a.vel ?? 60) / 100),
          fuera: false, aturdido: 0,
        });
      });
    });

    this.balon = {
      x: W / 2, y: H / 2, vx: 0, vy: 0, estado: 'suelto',
      dueno: null, receptor: null, destino: { x: W / 2, y: H / 2 }, vel: 0, tiro: null,
    };
    this.prepararSaque(0, 2);
  }

  // ---------- API ----------
  step(dt: number) {
    this.t += dt;
    if (this.guion) {
      this.guion.t += dt;
      const g = this.guion;
      if (g.tirador !== null && this.jugadores[g.tirador].fuera) g.tirador = null;
      if (g.tirador === null) {
        const c = this.jugadores.filter(j => j.equipo === g.equipo && !j.fuera && j.rol !== 'POR');
        g.tirador = c[Math.floor(this.rnd() * c.length)]?.id ?? null;
      }
      // si nadie del equipo atacante ha recuperado el balón en un tiempo razonable, se fuerza
      if (g.t > 7 && this.balon.estado !== 'parado' && !this.balon.tiro &&
          !(this.balon.dueno !== null && this.jugadores[this.balon.dueno].equipo === g.equipo)) {
        const c = this.jugadores.filter(j => j.equipo === g.equipo && !j.fuera && j.rol !== 'POR')
          .sort((a, b) => dist(a, this.balon) - dist(b, this.balon));
        if (c[0]) this.tomarControl(c[0].id);
      }
    }
    if (this.falta) {
      const f = this.falta;
      f.t += dt;
      const o = f.ofensor !== null ? this.jugadores[f.ofensor] : null;
      const b0 = this.balon;
      if (o && o.fuera) this.falta = null;
      else if (o && b0.estado === 'conducido' && b0.dueno !== null &&
               this.jugadores[b0.dueno].equipo !== f.equipo && dist(o, this.jugadores[b0.dueno]) < 28) {
        this.ejecutarFalta(false);
      } else if (f.t > 15) this.ejecutarFalta(true);
    }
    for (const j of this.jugadores) if (j.aturdido > 0) j.aturdido = Math.max(0, j.aturdido - dt);

    this.prepararRoles();
    this.mover(dt);
    this.actualizarBalon(dt);
    this.decidir(dt);
    this.disputar(dt);

    this.stats.posesionTiempo[this.posesion] += dt;
    if (uDe(this.posesion, this.balon.x) > 0.66) this.stats.ultimoTercio[this.posesion] += dt;
  }

  /** Pide una jugada dirigida. Devuelve false si el motor está ocupado con otra. */
  dirigir(tipo: Guion['tipo'], equipo: 0 | 1, tirador: number | null): boolean {
    if (this.ocupado) return false;
    let t = tirador;
    const vivo = (id: number | null) => id !== null && !this.jugadores[id].fuera && this.jugadores[id].equipo === equipo;
    if (!vivo(t)) {
      const c = this.jugadores.filter(j => j.equipo === equipo && !j.fuera && (j.rol === 'DEL' || j.rol === 'CEN'));
      const dels = c.filter(j => j.rol === 'DEL');
      const lista = dels.length && this.rnd() < 0.7 ? dels : c;
      t = lista[Math.floor(this.rnd() * lista.length)]?.id ?? null;
    }
    this.guion = { tipo, equipo, tirador: t, t: 0 };
    return true;
  }

  /** Coloca a todos en su sitio, balón en el centro y espera `espera` s antes del saque. */
  prepararSaque(equipo: 0 | 1, espera: number) {
    for (const j of this.jugadores) {
      j.x = mundoX(j.equipo, j.u); j.y = mundoY(j.equipo, j.v);
      j.vx = j.vy = 0; j.aturdido = 0;
    }
    const b = this.balon;
    b.x = W / 2; b.y = H / 2; b.vx = b.vy = 0;
    b.estado = 'parado'; b.dueno = null; b.receptor = null; b.tiro = null;
    this.pausa = espera;
    this.pendiente = { tipo: 'saque', equipo };
    this.guion = null; this.falta = null;
  }

  /** Cambia la espera del saque pendiente (para reanudar tras el descanso). */
  reanudar(espera: number) { if (this.pendiente) this.pausa = espera; }

  /** Falta con tarjeta: el infractor va a por el rival con balón y la comete. */
  dirigirFalta(equipo: 0 | 1, ofensor: number | null): boolean {
    if (this.ocupado) return false;
    let o = ofensor;
    if (o === null || this.jugadores[o].fuera || this.jugadores[o].equipo !== equipo) {
      const c = this.jugadores.filter(j => j.equipo === equipo && !j.fuera && j.rol !== 'POR')
        .sort((a, b) => dist(a, this.balon) - dist(b, this.balon));
      o = c[0]?.id ?? null;
    }
    if (o === null) return false;
    this.falta = { equipo, ofensor: o, t: 0 };
    this.faltaDirigida = true;
    return true;
  }

  private ejecutarFalta(forzada: boolean) {
    const f = this.falta;
    if (!f || f.ofensor === null) { this.falta = null; return; }
    const b = this.balon;
    const rival: 0 | 1 = f.equipo === 0 ? 1 : 0;
    this.victima = b.dueno !== null && this.jugadores[b.dueno].equipo === rival ? b.dueno : null;
    const ofensor = f.ofensor;
    this.falta = null;
    this.jugadores[ofensor].aturdido = 3;
    if (this.victima !== null) this.jugadores[this.victima].aturdido = 3;
    b.estado = 'parado'; b.vx = b.vy = 0; b.dueno = null; b.tiro = null;
    this.pausa = 2.5;
    this.pendiente = { tipo: 'libre', equipo: rival };
    this.alFalta?.(ofensor, forzada, this.faltaDirigida);
    this.ultimaFalta = this.t;
  }

  /** Hay una jugada en marcha que cuenta (no vale el balón parado tras un gol). */
  get jugadaEnCurso(): boolean { return !!this.guion || !!this.falta || !!this.balon.tiro; }

  get ocupado(): boolean { return !!this.guion || !!this.falta || this.balon.estado === 'parado' || !!this.balon.tiro; }

  expulsar(id: number) {
    const j = this.jugadores[id];
    if (!j || j.fuera) return;
    j.fuera = true;
    j.vx = j.vy = 0;
    if (this.balon.dueno === id) {
      this.balon.estado = 'suelto';
      this.balon.dueno = null;
      this.balon.vx = this.balon.vy = 0;
    }
  }

  saqueDeCentro(equipo: 0 | 1) {
    const candidatos = this.jugadores.filter(j => j.equipo === equipo && !j.fuera && j.rol !== 'POR');
    candidatos.sort((a, b) => dist(a, { x: W / 2, y: H / 2 }) - dist(b, { x: W / 2, y: H / 2 }));
    this.tomarControl(candidatos[0].id);
  }

  // ---------- Control ----------
  private tomarControl(id: number) {
    const j = this.jugadores[id];
    const b = this.balon;
    b.estado = 'conducido';
    b.dueno = id;
    b.receptor = null;
    b.vx = b.vy = 0;
    this.posesion = j.equipo;
    this.decide = 0.7 + this.rnd() * 0.7;
  }

  private rivalMasCercano(p: { x: number; y: number }, eq: 0 | 1): { j: Jug; d: number } | null {
    let mejor: Jug | null = null;
    let md = Infinity;
    for (const k of this.jugadores) {
      if (k.fuera || k.equipo === eq) continue;
      const d = dist(k, p);
      if (d < md) { md = d; mejor = k; }
    }
    return mejor ? { j: mejor, d: md } : null;
  }

  // ---------- Roles del instante ----------
  private prepararRoles() {
    this.rolesPresion.clear();
    this.sueltoCercanos.clear();
    this.apoyos.clear();
    const b = this.balon;

    if (b.estado === 'parado') return;
    if (b.estado === 'suelto') {
      for (const eq of [0, 1] as const) {
        const ord = this.jugadores
          .filter(j => j.equipo === eq && !j.fuera && j.rol !== 'POR')
          .sort((a, c) => dist(a, b) - dist(c, b));
        ord.slice(0, 2).forEach(j => this.sueltoCercanos.add(j.id));
      }
      return;
    }

    const refBalon = b.estado === 'vuelo' ? b.destino : b;
    const defiende: 0 | 1 = this.posesion === 0 ? 1 : 0;
    const defensores = this.jugadores
      .filter(j => j.equipo === defiende && !j.fuera && j.rol !== 'POR')
      .sort((a, c) => dist(a, refBalon) - dist(c, refBalon));
    if (defensores[0]) this.rolesPresion.set(defensores[0].id, 'presiona');
    if (defensores[1]) this.rolesPresion.set(defensores[1].id, 'cubre');

    // apoyos del equipo con balón: los dos compañeros más cercanos al poseedor
    if (b.estado === 'conducido' && b.dueno !== null) {
      const dueno = this.jugadores[b.dueno];
      const companeros = this.jugadores
        .filter(j => j.equipo === dueno.equipo && !j.fuera && j.rol !== 'POR' && j.id !== dueno.id)
        .sort((a, c) => dist(a, dueno) - dist(c, dueno));
      companeros.slice(0, 2).forEach((j, i) => this.apoyos.set(j.id, i === 0 ? 1 : -1));
    }
  }

  private objetivo(j: Jug): { x: number; y: number; f: number } {
    const b = this.balon;
    const eq = j.equipo;
    const d = dir(eq);

    if (j.rol === 'POR') {
      const gx = eq === 0 ? 40 : W - 40;
      return { x: gx + d * 14, y: clamp(H / 2 + (b.y - H / 2) * 0.28, 280, 400), f: 0.8 };
    }

    // balón parado por falta: todos quietos
    if (b.estado === 'parado' && this.pendiente?.tipo === 'libre') {
      return { x: j.x, y: j.y, f: 0.3 };
    }

    // el infractor va a por el rival que lleva el balón
    const fa = this.falta;
    if (fa && fa.ofensor === j.id && b.estado === 'conducido' && b.dueno !== null &&
        this.jugadores[b.dueno].equipo !== eq) {
      const v = this.jugadores[b.dueno];
      return { x: v.x + v.vx * 0.2, y: v.y + v.vy * 0.2, f: 1.25 };
    }

    // el rematador de una jugada dirigida se ofrece en la zona de ataque
    const g = this.guion;
    if (g && g.equipo === eq && g.tirador === j.id && b.dueno !== j.id && b.estado !== 'parado' && !b.tiro) {
      return { x: mundoX(eq, 0.80), y: clamp(H / 2 + (b.y - H / 2) * 0.5 + (j.y < H / 2 ? -50 : 50), 120, H - 120), f: 1.05 };
    }

    // recibe un pase
    if (b.estado === 'vuelo' && b.receptor === j.id) {
      return { x: b.destino.x, y: b.destino.y, f: 1.15 };
    }

    // balón suelto: los dos más cercanos de cada equipo van a por él
    if (b.estado === 'suelto' && this.sueltoCercanos.has(j.id)) {
      return { x: b.x, y: b.y, f: 1.1 };
    }

    // lleva el balón: avanza esquivando
    if (b.dueno === j.id && b.estado === 'conducido') {
      let dx = d;
      let dy = (H / 2 - j.y) / 400;
      const r = this.rivalMasCercano(j, eq);
      if (r && r.d < 95) {
        const lado = Math.sign(j.y - r.j.y) || (this.rnd() < 0.5 ? 1 : -1);
        dy += lado * 0.9;
      }
      const m = Math.hypot(dx, dy) || 1;
      return {
        x: clamp(j.x + (dx / m) * 140, 40, W - 40),
        y: clamp(j.y + (dy / m) * 140, 40, H - 40),
        f: 0.85,
      };
    }

    // presión y cobertura (equipo sin balón)
    const rolP = this.rolesPresion.get(j.id);
    if (rolP && b.estado !== 'suelto') {
      const ref = b.estado === 'vuelo' ? b.destino : b;
      if (rolP === 'presiona') {
        const dueno = b.dueno !== null ? this.jugadores[b.dueno] : null;
        const px = ref.x + (dueno ? dueno.vx * 0.25 : 0);
        const py = ref.y + (dueno ? dueno.vy * 0.25 : 0);
        return { x: px, y: py, f: 1.0 };
      }
      const porteria = { x: eq === 0 ? 30 : W - 30, y: H / 2 };
      const vx = porteria.x - ref.x, vy = porteria.y - ref.y;
      const m = Math.hypot(vx, vy) || 1;
      return { x: ref.x + (vx / m) * 70, y: ref.y + (vy / m) * 70, f: 0.95 };
    }

    // apoyo al compañero con balón: ofrece línea de pase
    const lado = this.apoyos.get(j.id);
    if (lado !== undefined && b.dueno !== null) {
      const o = this.jugadores[b.dueno];
      return {
        x: clamp(o.x + d * (60 + this.rnd() * 0) + d * 50, 40, W - 40),
        y: clamp(o.y + lado * 140, 40, H - 40),
        f: 0.95,
      };
    }

    // posición de formación, que se desplaza con el balón
    const parado = b.estado === 'parado';
    const posee = !parado && this.posesion === eq;
    const ballU = parado ? 0.5 : uDe(eq, b.x);
    const ballV = parado ? 0.5 : vDe(eq, b.y);
    let shift = 0.42 * (ballU - 0.5) + (posee ? 0.10 : -0.05);
    if (j.rol === 'DEF' && posee) shift *= 0.8;
    let u = j.u + shift;
    if (posee && j.rol === 'DEL') u += 0.06 + 0.04 * Math.sin(this.t * 0.6 + j.id);
    u = clamp(u, 0.05, 0.95);
    let v = j.v + (ballV - 0.5) * 0.30;
    if (posee && j.rol !== 'DEF') v += 0.06 * Math.sin(this.t * 0.5 + j.id * 1.7);
    v = clamp(v, 0.03, 0.97);
    return { x: mundoX(eq, u), y: mundoY(eq, v), f: 0.8 };
  }

  // ---------- Movimiento ----------
  private mover(dt: number) {
    const b = this.balon;
    for (const j of this.jugadores) {
      if (j.fuera) continue;
      if (j.rol === 'POR' && b.tiro && this.guion && j.equipo !== this.guion.equipo) {
        // estirada: el portero rival se lanza hacia donde va el balón (o al lado contrario si es gol)
        let ty = b.destino.y;
        if (b.tiro === 'gol') ty = H / 2 - (b.destino.y - H / 2) * 1.4;
        const dy = ty - j.y;
        j.vx = 0;
        j.vy = Math.sign(dy) * Math.min(Math.abs(dy) / dt, 250);
        j.y = clamp(j.y + j.vy * dt, 280, 400);
        continue;
      }
      const o = this.objetivo(j);
      const dx = o.x - j.x, dy = o.y - j.y;
      const d = Math.hypot(dx, dy);
      const conBalon = b.dueno === j.id && b.estado === 'conducido';
      const vmax = j.velMax * o.f * (conBalon ? 0.9 : 1);
      const vel = Math.min(vmax, d * 2.2);

      let dvx = d > 0.001 ? (dx / d) * vel : 0;
      let dvy = d > 0.001 ? (dy / d) * vel : 0;

      // separación para que no se solapen
      for (const k of this.jugadores) {
        if (k === j || k.fuera) continue;
        const ddx = j.x - k.x, ddy = j.y - k.y;
        const dd = Math.hypot(ddx, ddy);
        if (dd < 30 && dd > 0.01) {
          const push = (30 - dd) / 30;
          dvx += (ddx / dd) * push * 60;
          dvy += (ddy / dd) * push * 60;
        }
      }

      let ex = dvx - j.vx, ey = dvy - j.vy;
      const em = Math.hypot(ex, ey);
      const maxd = 260 * dt;
      if (em > maxd) { ex = (ex / em) * maxd; ey = (ey / em) * maxd; }
      j.vx += ex;
      j.vy += ey;
      j.x = clamp(j.x + j.vx * dt, 20, W - 20);
      j.y = clamp(j.y + j.vy * dt, 20, H - 20);
    }
  }

  // ---------- Balón ----------
  private actualizarBalon(dt: number) {
    const b = this.balon;

    if (b.estado === 'parado') {
      this.pausa -= dt;
      if (this.pausa <= 0 && this.pendiente) {
        const p = this.pendiente;
        this.pendiente = null;
        if (p.tipo === 'libre') {
          const v = this.victima;
          this.victima = null;
          if (v !== null && !this.jugadores[v].fuera) this.tomarControl(v);
          else {
            const c = this.jugadores.filter(k => k.equipo === p.equipo && !k.fuera && k.rol !== 'POR')
              .sort((a, c2) => dist(a, b) - dist(c2, b));
            if (c[0]) this.tomarControl(c[0].id);
          }
        } else if (p.tipo === 'saque') {
          b.x = W / 2; b.y = H / 2;
          this.saqueDeCentro(p.equipo);
          const k = this.jugadores[b.dueno as number];
          k.x = W / 2 - dir(p.equipo) * 12; k.y = H / 2; k.vx = k.vy = 0;
        } else {
          const por = this.jugadores.find(k => k.equipo === p.equipo && k.rol === 'POR' && !k.fuera);
          if (por) this.tomarControl(por.id);
          else this.saqueDeCentro(p.equipo);
        }
      }
      return;
    }

    if (b.estado === 'conducido' && b.dueno !== null) {
      const o = this.jugadores[b.dueno];
      const sp = Math.hypot(o.vx, o.vy);
      const ux = sp > 5 ? o.vx / sp : dir(o.equipo);
      const uy = sp > 5 ? o.vy / sp : 0;
      b.x = o.x + ux * 14;
      b.y = o.y + uy * 14;
      return;
    }

    if (b.estado === 'vuelo') {
      // los rivales cerca de la trayectoria pueden cortar el pase (no los tiros)
      for (const j of this.jugadores) {
        if (b.tiro) break;
        if (j.fuera || j.equipo === this.posesion || j.aturdido > 0) continue;
        if (dist(j, b) < 22) {
          const tasa = (j.rol === 'DEL' ? 2.0 : 3.5) * this.factorDefensa(j.equipo, 'defiende') * (0.6 + 0.8 * j.def / 100);
          if (this.rnd() < 1 - Math.exp(-tasa * dt)) {
            this.stats.intercepciones[j.equipo]++;
            this.tomarControl(j.id);
            return;
          }
        }
      }

      const dx = b.destino.x - b.x, dy = b.destino.y - b.y;
      const d = Math.hypot(dx, dy);
      const paso = b.vel * dt;
      if (d <= paso) {
        b.x = b.destino.x;
        b.y = b.destino.y;
        if (b.tiro) this.resolverTiro(); else this.llegadaPase();
      } else {
        b.x += (dx / d) * paso;
        b.y += (dy / d) * paso;
      }
      return;
    }

    // suelto: se frena solo y lo recoge el más cercano
    b.x = clamp(b.x + b.vx * dt, 20, W - 20);
    b.y = clamp(b.y + b.vy * dt, 20, H - 20);
    const f = Math.exp(-1.8 * dt);
    b.vx *= f;
    b.vy *= f;
    let mejor: Jug | null = null;
    let md = 22;
    for (const j of this.jugadores) {
      if (j.fuera || j.aturdido > 0) continue;
      const d = dist(j, b);
      if (d < md) { md = d; mejor = j; }
    }
    if (mejor) this.tomarControl(mejor.id);
  }

  private llegadaPase() {
    const b = this.balon;
    const r = b.receptor !== null ? this.jugadores[b.receptor] : null;
    if (r && !r.fuera && dist(r, b) < 34) {
      this.tomarControl(r.id);
      return;
    }
    b.estado = 'suelto';
    b.dueno = null;
    b.receptor = null;
    b.vx = b.vy = 0;
  }

  // ---------- Decisiones del que tiene el balón ----------
  private decidir(dt: number) {
    const b = this.balon;
    if (b.estado !== 'conducido' || b.dueno === null) return;

    const j = this.jugadores[b.dueno];
    const rival = this.rivalMasCercano(j, j.equipo);
    const presionado = !!rival && rival.d < 40;
    if (presionado) this.decide = Math.min(this.decide, 0.45);

    this.decide -= dt;
    if (this.decide > 0) return;

    const g = this.guion;
    const dirigido = !!g && g.equipo === j.equipo && g.t >= 0;
    if (dirigido) {
      const u = uDe(j.equipo, j.x);
      if (g!.t > 10 && g!.tirador !== j.id && u > 0.55) g!.tirador = j.id;   // ya llevamos mucho: remata quien tiene el balón
      if (g!.tirador === j.id) {
        if (u >= 0.74 || (g!.t > 12 && u > 0.55)) { this.disparar(j); return; }
        if (!presionado) { this.decide = 0.3; return; }      // sigue avanzando hacia la zona de tiro
      }
    }

    // tiro autónomo (sin jugada dirigida): el resultado nace de lo que pasa
    if (this.autonomo && !this.guion && !this.falta && this.decideTiro(j, presionado)) return;

    const opciones = this.evaluarPases(j, presionado);
    const mejor = opciones[0];
    const ballU = uDe(j.equipo, j.x);

    const puedeConducir = !presionado && ballU < 0.85;
    if (!mejor || (puedeConducir && mejor.score < 1.1 && this.rnd() < 0.5)) {
      this.decide = 0.7 + this.rnd() * 0.8;      // sigue conduciendo un poco más
      return;
    }

    // elige entre las 3 mejores, favoreciendo la primera
    const top = opciones.slice(0, 3);
    const pesos = top.map(o => Math.exp(o.score / 0.5));
    const tot = pesos.reduce((a, c) => a + c, 0);
    let r = this.rnd() * tot;
    let elegida = top[0];
    for (let i = 0; i < top.length; i++) {
      r -= pesos[i];
      if (r <= 0) { elegida = top[i]; break; }
    }
    this.pasar(j, elegida.k);
  }

  private evaluarPases(j: Jug, presionado: boolean): { k: Jug; score: number }[] {
    const eq = j.equipo;
    const d = dir(eq);
    const rivales = this.jugadores.filter(k => k.equipo !== eq && !k.fuera);
    const res: { k: Jug; score: number }[] = [];

    for (const k of this.jugadores) {
      if (k.equipo !== eq || k.fuera || k.id === j.id) continue;
      const dd = dist(j, k);
      if (dd < 70 || dd > 380) continue;
      if (k.rol === 'POR' && !(uDe(eq, j.x) < 0.3 && presionado)) continue;

      const avance = (k.x - j.x) * d;
      const abierto = Math.min(120, Math.min(...rivales.map(r => dist(r, k))));
      const carril = Math.min(80, Math.min(...rivales.map(r => distSegmento(r, j, k))));

      let score = 1.5 * (avance / 180) + 0.7 * (abierto / 90) + 0.9 * (carril / 50) - 0.6 * (dd / 300);
      if (k.rol === 'POR') score -= 0.5;
      if (carril < 18) score -= 2;
      const gd = this.guion;
      if (gd && gd.equipo === eq && gd.t >= 0) {
        if (k.id === gd.tirador) score += 1.6;
        else if (gd.tirador !== null && !this.jugadores[gd.tirador].fuera) {
          // en una jugada dirigida, prefiere pases que acerquen el balón al rematador
          score += (dist(j, this.jugadores[gd.tirador]) - dist(k, this.jugadores[gd.tirador])) / 150;
        }
      }
      res.push({ k, score });
    }
    return res.sort((a, c) => c.score - a.score);
  }

  private pasar(j: Jug, k: Jug) {
    const b = this.balon;
    const dd = dist(j, k);
    const vel = 300 + Math.min(dd, 360) * 0.4;
    const t = dd / vel;
    const sigma = ((110 - j.pas) / 100) * dd * 0.12;
    const gauss = () => (this.rnd() + this.rnd() + this.rnd() - 1.5) * 1.6;
    b.destino = {
      x: clamp(k.x + k.vx * t + gauss() * sigma, 30, W - 30),
      y: clamp(k.y + k.vy * t + gauss() * sigma, 30, H - 30),
    };
    b.estado = 'vuelo';
    b.dueno = null;
    b.receptor = k.id;
    b.vel = vel;
    j.aturdido = 0.4;
    this.stats.pases[j.equipo]++;
  }

  // ---------- Entradas ----------
  private disputar(dt: number) {
    const b = this.balon;
    if (b.estado !== 'conducido' || b.dueno === null) return;
    const o = this.jugadores[b.dueno];
    // faltas normales (sin tarjeta): contacto en la disputa y al menos 8 s desde la última
    if (!this.ocupado && this.t - this.ultimaFalta > 8) {
      for (const k of this.jugadores) {
        if (k.fuera || k.equipo === o.equipo || k.aturdido > 0 || k.rol === 'POR') continue;
        if (dist(k, o) < 26 && this.rnd() < 1 - Math.exp(-0.45 * dt)) {
          this.falta = { equipo: k.equipo, ofensor: k.id, t: 0 };
          this.faltaDirigida = false;
          this.ejecutarFalta(false);
          return;
        }
      }
    }
    for (const k of this.jugadores) {
      if (k.fuera || k.equipo === o.equipo || k.aturdido > 0) continue;
      if (dist(k, o) < 24) {
        const tasa = (k.rol === 'DEL' ? 0.7 : 1.1) * this.factorDefensa(k.equipo, 'roba') * (0.6 + 0.8 * k.def / 100) / (0.6 + 0.8 * o.pas / 100);
        if (this.rnd() < 1 - Math.exp(-tasa * dt)) {
          this.stats.robos[k.equipo]++;
          o.aturdido = 1.0;
          this.tomarControl(k.id);
          return;
        }
      }
    }
  }

  // Durante una jugada dirigida, el equipo atacante recupera antes el balón y el defensor lo impide menos.
  private factorDefensa(eq: 0 | 1, _m: 'defiende' | 'roba'): number {
    const g = this.guion;
    if (!g) return 1;
    return eq === g.equipo ? 5 : 0.35;
  }

  private disparar(j: Jug) {
    const g = this.guion;
    if (!g) return;
    const b = this.balon;
    const eq = j.equipo;
    const d = dir(eq);
    const portero = this.jugadores.find(k => k.equipo !== eq && k.rol === 'POR' && !k.fuera);
    const lineaX = eq === 0 ? W - 25 : 25;
    const lado = this.rnd() < 0.5 ? -1 : 1;
    let destino: { x: number; y: number };
    if (g.tipo === 'gol') destino = { x: lineaX + d * 10, y: H / 2 + lado * (22 + this.rnd() * 22) };
    else if (g.tipo === 'parada') destino = { x: portero ? portero.x : lineaX - d * 20, y: H / 2 + (this.rnd() - 0.5) * 80 };
    else destino = { x: lineaX + d * 10, y: H / 2 + lado * (62 + this.rnd() * 70) };

    b.estado = 'vuelo';
    b.tiro = g.tipo;
    b.dueno = null;
    b.receptor = null;
    b.destino = destino;
    b.vel = 560;
    j.aturdido = 0.6;
    g.t = -100;      // ya no cuenta para los tiempos de construcción
  }

  private resolverTiro() {
    const b = this.balon;
    const g = this.guion;
    const tipo = b.tiro;
    b.tiro = null;
    if (!g || !tipo) { b.estado = 'suelto'; return; }
    const def: 0 | 1 = g.equipo === 0 ? 1 : 0;
    this.guion = null;
    b.vx = b.vy = 0;
    if (tipo === 'gol') {
      this.marcador[g.equipo]++;
      b.estado = 'parado'; this.pausa = 4; this.pendiente = { tipo: 'saque', equipo: def };
    } else if (tipo === 'parada') {
      const por = this.jugadores.find(k => k.equipo === def && k.rol === 'POR' && !k.fuera);
      if (por) this.tomarControl(por.id);
      else { b.estado = 'parado'; this.pausa = 1.5; this.pendiente = { tipo: 'puerta', equipo: def }; }
    } else {
      b.estado = 'parado'; this.pausa = 1.8; this.pendiente = { tipo: 'puerta', equipo: def };
    }
    this.alResolver?.(g);
  }

  // ---------- Tiros autónomos ----------
  private distPorteria(j: Jug): number {
    const gx = j.equipo === 0 ? W - 25 : 25;
    return Math.hypot(gx - j.x, H / 2 - j.y);
  }

  private probGol(j: Jug, presionado: boolean): number {
    const d = this.distPorteria(j);
    const por = this.jugadores.find(k => k.equipo !== j.equipo && k.rol === 'POR' && !k.fuera);
    let xg = 1.5 * Math.exp(-d / 135);
    xg *= 0.55 + 0.9 * j.ata / 100;
    xg *= por ? 1.35 - 0.7 * por.por / 100 : 1.6;
    if (presionado) xg *= 0.7;
    return clamp(xg, 0.01, 0.55);
  }

  private decideTiro(j: Jug, presionado: boolean): boolean {
    if (j.rol === 'POR') return false;
    const u = uDe(j.equipo, j.x);
    if (u < 0.60) return false;
    const d = this.distPorteria(j);
    const xg = this.probGol(j, presionado);
    // quiere tirar si la ocasión es buena o si está muy encima de la portería
    const ganas = xg * 3.5 + 0.12 + (presionado ? 0.15 : 0) + (u > 0.88 ? 0.25 : 0);
    if (this.rnd() > Math.min(0.9, ganas * 0.9)) return false;

    const r = this.rnd();
    let tipo: Guion['tipo'];
    if (r < xg) tipo = 'gol';
    else {
      const q = (r - xg) / (1 - xg);
      const aPuerta = 0.50 + 0.2 * (j.ata - 60) / 100 - (d > 250 ? 0.1 : 0);
      tipo = q < aPuerta ? 'parada' : 'remate_fuera';
    }
    this.guion = { tipo, equipo: j.equipo, tirador: j.id, t: -100 };
    this.disparar(j);
    this.stats.tiros[j.equipo]++;
    if (tipo !== 'remate_fuera') this.stats.alPuerta[j.equipo]++;
    return true;
  }
}