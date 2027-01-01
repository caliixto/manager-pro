//importamos la libreria de mongoose

const { Schema, model } = require("mongoose");
const { trim } = require("validator");

//Creamos el esquema (la estrucutra de cada documento de tipo proyecto);

const usersSchema = new Schema({
  nombrecompleto:{
    type:String,
    required: [true, 'El nombre es obligatorio'],
    trim: true
  },
  email: {
    type: String,
    required: [true, 'El Email es obligatorio'],
    unique: true,
    trim: true
  },
  password: {
    type: String,
    required: [true, 'La contraseña es obligatorio'],
    trim: true
  },
  nombreEquipo: {
    type: String,
    default: 'Equipo Default',
    trim: true
  },
  escudo: {
    type: String,
    default: '/img/miteam.webp',
    trim: true
  },
  resetPasswordToken: {
    type: String
  },
  formacion: {
  type: String,
  default: '4-3-3'
  },
  resetPasswordExpires: {
    type: Date
  },
  monedas: {
    type: Number,
    default: 5000000
  },
  alineacion: {
    type: [Schema.Types.ObjectId],
    ref: 'Jugador',
    default: []
  },
  liga: {
    type: String,
    enum: ['laliga-1', 'laliga-2'],
    default: 'laliga-1'
  },
  estrellasEntregadas: {
    type: Boolean,
    default: false
  },
  version: {
    type: Number,
    default: 0
  },
  createdAt: {
    type: Date,
    default: Date.now
  }

});


//Expotar modelos

module.exports = model('users', usersSchema);