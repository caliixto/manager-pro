// equipaciones.ts — colores de cada club. Mientras los clubs no guarden sus colores en la base de datos,
// se buscan por nombre; si no se reconoce, sale siempre la misma combinación para el mismo nombre.

export interface Equipacion {
  c1: string;                       // color principal
  c2: string;                       // color secundario / borde
  patron: 'liso' | 'rayas' | 'mitades';
}

const K = (c1: string, c2: string, patron: Equipacion['patron'] = 'liso'): Equipacion => ({ c1, c2, patron });

// clave: texto que debe aparecer en el nombre del club (sin tildes, en minúsculas)
const CLUBES: [string, Equipacion][] = [
  ['real madrid', K('#ffffff', '#c9b037')], ['madrid', K('#ffffff', '#c9b037')],
  ['barcelona', K('#a50044', '#004d98', 'rayas')], ['barca', K('#a50044', '#004d98', 'rayas')],
  ['atletico', K('#c8102e', '#ffffff', 'rayas')],
  ['sevilla', K('#ffffff', '#d4002a')],
  ['betis', K('#0b8f3a', '#ffffff', 'rayas')],
  ['valencia', K('#ffffff', '#111111')],
  ['villarreal', K('#f4d800', '#004f9f')],
  ['athletic', K('#d8232a', '#ffffff', 'rayas')],
  ['real sociedad', K('#0067b1', '#ffffff', 'rayas')],
  ['celta', K('#7cc7ef', '#ffffff')],
  ['getafe', K('#005999', '#ffffff')],
  ['osasuna', K('#d1111b', '#0a1f44')],
  ['espanyol', K('#1d70b8', '#ffffff', 'rayas')],
  ['eibar', K('#1f4fa3', '#a8192e', 'rayas')],
  ['tenerife', K('#ffffff', '#0a4da2')],
  ['mallorca', K('#b5121b', '#111111')],
  ['girona', K('#d4202b', '#ffffff')],
  ['alaves', K('#1a4fa3', '#ffffff', 'rayas')],
  ['rayo', K('#ffffff', '#d4202b')],
  ['granada', K('#d4202b', '#ffffff', 'mitades')],
  ['united', K('#da291c', '#ffffff')],
  ['manchester city', K('#6cabdd', '#ffffff')], ['city', K('#6cabdd', '#ffffff')],
  ['chelsea', K('#034694', '#ffffff')],
  ['liverpool', K('#c8102e', '#ffffff')],
  ['arsenal', K('#ef0107', '#ffffff')],
  ['tottenham', K('#ffffff', '#132257')],
  ['juventus', K('#ffffff', '#111111', 'rayas')],
  ['milan', K('#e30613', '#111111', 'rayas')],
  ['inter', K('#0068a8', '#111111', 'rayas')],
  ['napoli', K('#12a0d7', '#ffffff')],
  ['roma', K('#8e1f2f', '#f0bc42')],
  ['bayern', K('#dc052d', '#ffffff')],
  ['dortmund', K('#fde100', '#111111')],
  ['psg', K('#004170', '#da291c')], ['paris', K('#004170', '#da291c')],
];

const RESERVA: Equipacion[] = [
  K('#e0a100', '#111111'), K('#7a1fa2', '#ffffff'), K('#00897b', '#ffffff'), K('#f4511e', '#ffffff'),
  K('#3949ab', '#ffffff', 'rayas'), K('#43a047', '#ffffff', 'rayas'), K('#8d6e63', '#ffffff'),
  K('#d81b60', '#ffffff'), K('#546e7a', '#ffffff', 'mitades'), K('#00acc1', '#111111'),
];

const normalizar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

export function equipacionDe(nombre: string): Equipacion {
  const n = normalizar(nombre);
  for (const [clave, eq] of CLUBES) if (n.includes(clave)) return eq;
  return RESERVA[hash(n) % RESERVA.length];
}

function rgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function distanciaColor(a: string, b: string): number {
  const x = rgb(a), y = rgb(b);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** Si los dos equipos se parecen, el visitante juega con la segunda equipación. */
export function elegirEquipaciones(propio: Equipacion, rival: Equipacion): { propio: Equipacion; rival: Equipacion } {
  const parecidos = (a: Equipacion, b: Equipacion) => distanciaColor(a.c1, b.c1) < 110;
  let r = rival;
  if (parecidos(propio, r)) r = { c1: r.c2, c2: r.c1, patron: 'liso' };
  if (parecidos(propio, r)) r = K('#111111', '#ffffff');       // último recurso
  return { propio, rival: r };
}

export const COLOR_PORTERO_PROPIO = '#f2c200';
export const COLOR_PORTERO_RIVAL = '#16a34a';