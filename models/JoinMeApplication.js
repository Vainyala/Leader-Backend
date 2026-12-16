const mongoose = require('mongoose');

const applicationSchema = new mongoose.Schema({
  leader_regd_mobile_no: { type: String, required: true },
  section_id: { type: mongoose.Schema.Types.ObjectId, required: true },
  applicant_id: { type: mongoose.Schema.Types.ObjectId, required: true },
  form_type: { type: String, enum: ['internship', 'volunteer', 'counselling'], required: true },
  details: { type: mongoose.Schema.Types.Mixed, required: true },
  attachment: {
    media_type: String,
    size: Number,
    data: { type: Buffer, select: false }
  }
}, { timestamps: true });

applicationSchema.index({ leader_regd_mobile_no: 1, section_id: 1, createdAt: -1, _id: -1 });

module.exports = mongoose.model('JoinMeApplication', applicationSchema);
