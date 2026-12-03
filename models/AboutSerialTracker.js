const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  leader_regd_mobile_no: { type: String, required: true },
  section_id: mongoose.Schema.Types.ObjectId,
  last_seq_num: { type: Number, required: true }
}, { collection: 'about_serialtracker' });

schema.statics.nextSerial = async function (leaderNumber, sectionId) {
  // One atomic counter for the leader's section codes and one per section for card serials.
  const sectionKey = sectionId == null ? null : String(sectionId).toLowerCase();
  const counter = await this.findOneAndUpdate(
    { _id: JSON.stringify([leaderNumber, sectionKey]) },
    {
      $setOnInsert: { leader_regd_mobile_no: leaderNumber, section_id: sectionKey },
      $inc: { last_seq_num: 1 }
    },
    { upsert: true, new: true }
  );
  return counter.last_seq_num;
};

module.exports = mongoose.model('AboutSerialTracker', schema);
