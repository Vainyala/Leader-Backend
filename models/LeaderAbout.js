const mongoose = require('mongoose');

const sectionSchema = new mongoose.Schema({
  section_name: { type: String, required: true, trim: true, maxlength: 150 },
  section_code: { type: String, required: true },
  section_type: { type: String, enum: ['home', 'joinme'], default: 'home' },
  form_type: { type: String, enum: ['internship', 'volunteer', 'counselling'] }
});

const aboutSchema = new mongoose.Schema({
  _id: { type: String, required: true }, // Leader registration number
  // Array order determines the display sequence. Section IDs stay fixed.
  sections: [sectionSchema],
  revision: { type: Number, default: 0 }
}, { collection: 'leader_about', timestamps: true });

module.exports = mongoose.model('LeaderAbout', aboutSchema);
