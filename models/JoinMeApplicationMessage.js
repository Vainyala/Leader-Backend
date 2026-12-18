const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
  application_id: { type: mongoose.Schema.Types.ObjectId, required: true },
  kind: { type: String, enum: ['comment', 'chat'], required: true },
  sender_id: { type: mongoose.Schema.Types.ObjectId, required: true },
  sender_role: { type: String, enum: ['admin', 'user'], required: true },
  sender_name: String,
  message: { type: String, required: true, maxlength: 2000 }
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

messageSchema.index({ application_id: 1, kind: 1, createdAt: 1, _id: 1 });

module.exports = mongoose.model('JoinMeApplicationMessage', messageSchema);
