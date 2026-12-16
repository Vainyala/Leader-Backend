const mongoose = require('mongoose');
const SerialTracker = require('./SerialTracker');

const RSVP_STATUSES = ['Pending', 'Accepted', 'Rejected', 'Maybe'];
const STATUS_VALUES = [...RSVP_STATUSES, 'Open', 'In Progress', 'Resolved', 'Cancelled'];

const personSchema = new mongoose.Schema({
  user_id: mongoose.Schema.Types.ObjectId,
  name: String,
  user_email_id: String,
  mobile: String,
  fh_name: String,
  address: String,
  city: String,
  district: String,
  state: String,
  pincode: String,
  post_office: String
}, { _id: false });

const appointmentSchema = new mongoose.Schema({
  leader_regd_mobile_no: { type: String, required: true },
  user_email_id: { type: String, required: true },
  regn_no: { type: String, unique: true },
  requested_by: personSchema,
  created_by_role: { type: String, enum: ['admin', 'user'] },
  request_for: { type: String, enum: ['self', 'other'] },
  beneficiary: personSchema,
  guests: {
    type: [{
      _id: false,
      user_id: { type: mongoose.Schema.Types.ObjectId, required: true },
      name: String,
      status: { type: String, enum: RSVP_STATUSES, default: 'Pending' },
      responded_at: Date
    }],
    default: undefined
  },
  starts_at: Date,
  ends_at: Date,
  meeting_title: String,
  meeting_location: String,
  meeting_location_type: { type: String, enum: ['constituency', 'capital', 'other'] },
  meeting_location_title: String,
  meeting_type: { type: String, enum: ['in_person', 'online'] },
  meet_space: { type: String, select: false },
  meet_code: { type: String, select: false },
  meet_link: { type: String, select: false },
  has_google_meet: Boolean,
  details_locked: Boolean,
  applicant_mobile: String,
  applicant_name: String,
  fh_name: String,
  address: String,
  pincode: String,
  post_office: String,
  district: String,
  state: String,
  req_meeting_date: String,
  appr_meeting_date: { type: String, default: '' },
  appr_meeting_time: { type: String, default: '' },
  meeting_purpose: String,
  status: { type: String, enum: STATUS_VALUES, default: 'Open' },
  action_taken_comments: { type: String, default: '' },
  updated_by: { type: String, default: '' },
  device_ip_number: String
}, { timestamps: true, optimisticConcurrency: true });

appointmentSchema.index({ leader_regd_mobile_no: 1, 'guests.user_id': 1 });
appointmentSchema.index({ leader_regd_mobile_no: 1, user_email_id: 1 });
appointmentSchema.index({ starts_at: 1 });

appointmentSchema.pre('save', async function () {
  if (this.regn_no) return;

  try {
    await SerialTracker.updateOne(
      { key: 'appmnt' },
      { $setOnInsert: { last_serial: 10000 } },
      { upsert: true }
    );
  } catch (err) {
    if (err.code !== 11000) throw err;
  }
  const tracker = await SerialTracker.findOneAndUpdate(
    { key: 'appmnt' }, { $inc: { last_serial: 1 } }, { new: true }
  );
  this.regn_no = `appmnt${tracker.last_serial}`;
});

module.exports = mongoose.model('Appointment', appointmentSchema);
module.exports.RSVP_STATUSES = RSVP_STATUSES;
module.exports.STATUS_VALUES = STATUS_VALUES;
