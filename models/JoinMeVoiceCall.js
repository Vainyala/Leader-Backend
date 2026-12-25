const mongoose = require('mongoose');

const callSchema = new mongoose.Schema({
  leader_regd_mobile_no: { type: String, required: true },
  application_id: { type: mongoose.Schema.Types.ObjectId, required: true },
  caller_id: { type: mongoose.Schema.Types.ObjectId, required: true },
  recipient_id: { type: mongoose.Schema.Types.ObjectId, required: true },
  caller_name: { type: String, required: true },
  status: {
    type: String, required: true,
    enum: ['ringing', 'accepted', 'declined', 'ended', 'expired', 'unreachable']
  },
  active: { type: Boolean, required: true },
  expires_at: { type: Date, required: true }
}, { timestamps: true });

for (const field of ['caller_id', 'recipient_id']) {
  callSchema.index({ leader_regd_mobile_no: 1, [field]: 1 }, {
    unique: true, partialFilterExpression: { active: true }
  });
}
callSchema.index({ expires_at: 1 }, { expireAfterSeconds: 86400 });

module.exports = mongoose.model('JoinMeVoiceCall', callSchema);
