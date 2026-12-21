const mongoose = require('mongoose');

const connectionSchema = new mongoose.Schema({
  _id: { type: String, required: true }, // Leader registration number
  google_email: String,
  google_subject: String,
  encrypted_refresh_token: { type: String, select: false },
  connected_at: Date,
  reconnect_required: Boolean,
  pending: {
    state_hash: { type: String, select: false },
    verifier: { type: String, select: false },
    expires_at: Date,
    claimed: Boolean,
    google_email: String,
    admin_id: mongoose.Schema.Types.ObjectId,
    owner_id: mongoose.Schema.Types.ObjectId
  }
});

connectionSchema.index({ 'pending.state_hash': 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('LeaderGoogleMeetConnection', connectionSchema);
