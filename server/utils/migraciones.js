const Users = require('../models/users');

// Sube este número cada vez que añadas una migración nueva
const VERSION_ACTUAL = 1;

// Cada migración: version, descripción y la función "up".
// IMPORTANTE: deben poder ejecutarse dos veces sin romper nada.
const migraciones = [
  {
    version: 1,
    descripcion: 'Versión base (sin cambios)',
    up: async (userId) => {}
  },
  // Ejemplo para el futuro:
  // {
  //   version: 2,
  //   descripcion: 'Añadir campo X a todos los jugadores',
  //   up: async (userId) => {
  //     await Jugador.updateMany({ equipo: userId, x: { $exists: false } }, { $set: { x: 0 } });
  //   }
  // },
];

const migrarUsuario = async (userId) => {
  const user = await Users.findById(userId).select('version');
  if (!user) return;

  let actual = user.version ?? 0;
  const pendientes = migraciones
    .filter(m => m.version > actual)
    .sort((a, b) => a.version - b.version);

  for (const m of pendientes) {
    await m.up(userId);
    actual = m.version;
    await Users.updateOne({ _id: userId }, { version: actual });
    console.log(`Migración ${m.version} aplicada a ${userId}: ${m.descripcion}`);
  }
};

const migrados = new Map();  // userId -> ya migrado en este arranque del servidor
const enCurso = new Map();   // userId -> migración en marcha

const asegurarMigrado = async (userId) => {
  const id = String(userId);
  if (migrados.get(id)) return;
  // Si ya hay una migración en marcha para este usuario, esperamos a esa.
  // Importante porque el dashboard lanza varias peticiones a la vez.
  if (enCurso.has(id)) return enCurso.get(id);

  const p = migrarUsuario(id)
    .then(() => { migrados.set(id, true); })
    .finally(() => { enCurso.delete(id); });

  enCurso.set(id, p);
  return p;
};

module.exports = { migrarUsuario, VERSION_ACTUAL, asegurarMigrado };