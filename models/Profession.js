const mongoose = require('mongoose');

const professionSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, unique: true }
}, { timestamps: true });

professionSchema.index({ name: 1 }, { unique: true });

module.exports = mongoose.model('Profession', professionSchema);
