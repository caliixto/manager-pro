const jwt = require("jsonwebtoken");
const { asegurarMigrado } = require("../utils/migraciones");

const verificarToken = async (req, res, next) => {
  let decoded;

  try {
    const authHeader = req.headers.authorization;

    if (!authHeader) {
      return res.status(401).json({ status: "error", message: "No se proporcionó token" });
    }

    // El header suele venir como "Bearer eyJhbGc..."
    const token = authHeader.split(" ")[1];

    if (!token) {
      return res.status(401).json({ status: "error", message: "Token no válido" });
    }

    decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded; // aquí queda disponible { id, email } en cualquier controlador siguiente
  } catch (error) {
    return res.status(401).json({ status: "error", message: "Token inválido o caducado" });
  }

  // Migración de datos del usuario (solo consulta la base la primera vez tras cada arranque).
  // Va en su propio try/catch para que un fallo aquí NO se convierta en un error 401.
  try {
    await asegurarMigrado(decoded.id);
  } catch (error) {
    console.error("Error en migración:", error);
  }

  next(); // deja pasar la petición al controlador
};

module.exports = verificarToken;