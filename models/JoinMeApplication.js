const mongoose = require('mongoose');

const applicationSchema = new mongoose.Schema({
  leader_regd_mobile_no: { type: String, required: true },
  section_id: { type: mongoose.Schema.Types.ObjectId, required: true },
  user_id: { type: mongoose.Schema.Types.ObjectId, required: true },
  applicant_id: mongoose.Schema.Types.ObjectId,
  media_id: mongoose.Schema.Types.ObjectId,
  media_title: String,
  form_type: { type: String, enum: ['internship', 'volunteer', 'counselling'], required: true },
  application_for: { type: String, enum: ['self', 'other'], default: 'self' },
  status: { type: String, enum: ['pending', 'shortlisted', 'hired', 'rejected'], default: 'pending' },
  reviewed_at: Date,
  reviewed_by: mongoose.Schema.Types.ObjectId,
  details: { type: mongoose.Schema.Types.Mixed, required: true },
  attachment: {
    media_type: String,
    size: Number,
    data: { type: Buffer, select: false }
  }
}, { timestamps: true });

applicationSchema.index({ leader_regd_mobile_no: 1, section_id: 1, createdAt: -1, _id: -1 });
applicationSchema.index({ leader_regd_mobile_no: 1, applicant_id: 1, createdAt: -1, _id: -1 });
applicationSchema.index({ leader_regd_mobile_no: 1, media_id: 1, status: 1 });
applicationSchema.index(
  { leader_regd_mobile_no: 1, media_id: 1, user_id: 1 },
  { unique: true, partialFilterExpression: { media_id: { $type: 'objectId' }, application_for: 'self' } }
);

module.exports = mongoose.model('JoinMeApplication', applicationSchema);
