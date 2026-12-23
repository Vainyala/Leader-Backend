const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const VoiceCall = require('../models/JoinMeVoiceCall');
const Application = require('../models/JoinMeApplication');
const User = require('../models/User');
const Notification = require('../models/Notification');
const { closeCall, VOICE_PATH, VOICE_AUDIENCE } = require('../services/joinMeVoiceRelay');

const INVITE_MS = 5 * 60_000;
const CALL_MS = 2 * 60 * 60_000;

function route(handler) {
  return async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      return await handler(req, res, next);
    } catch (error) {
      return next(error);
    }
  };
}

function callResponse(call) {
  return {
    call_id: call._id, application_id: call.application_id, caller_name: call.caller_name,
    status: call.active && call.expires_at <= new Date() ? 'expired' : call.status,
    expires_at: call.expires_at
  };
}

function participantScope(req) {
  return {
    leader_regd_mobile_no: req.user.leader_regd_mobile_no,
    $or: [{ caller_id: req.user._id }, { recipient_id: req.user._id }]
  };
}

async function involvedCall(req, res, next) {
  const { callId } = req.params;
  if (!mongoose.isObjectIdOrHexString(callId)) {
    return res.status(400).json({ error: 'Invalid call ID' });
  }
  const call = await VoiceCall.findOne({ ...participantScope(req), _id: callId }).lean();
  if (!call) return res.status(404).json({ error: 'Call not found' });
  req.voiceCall = call;
  return next();
}

exports.requireCall = route(involvedCall);

exports.start = route(async (req, res) => {
  const { applicationId } = req.params;
  if (!mongoose.isObjectIdOrHexString(applicationId)) {
    return res.status(400).json({ error: 'Invalid application ID' });
  }
  const leaderNumber = req.user.leader_regd_mobile_no;
  const application = await Application.findOne({
    _id: applicationId, leader_regd_mobile_no: leaderNumber
  }).select('user_id applicant_id').lean();
  if (!application) return res.status(404).json({ error: 'Application not found' });

  const applicantId = application.user_id ?? application.applicant_id;
  if (!applicantId) {
    return res.status(409).json({ error: 'This application does not have an applicant account' });
  }
  if (String(applicantId) === String(req.user._id)) {
    return res.status(409).json({ error: 'You cannot call your own application. Select an application submitted by a regular user.' });
  }

  const recipient = await User.findOne({
    _id: applicantId, leader_regd_mobile_no: leaderNumber,
    user_type: 'user', user_status: { $in: ['active', null] }
  }).select('_id').lean();
  if (!recipient) {
    return res.status(409).json({ error: 'The application submitter must be an active regular user under this leader' });
  }

  await VoiceCall.init();
  const now = new Date();
  await VoiceCall.updateMany({
    leader_regd_mobile_no: leaderNumber, active: true, expires_at: { $lte: now },
    $or: [{ caller_id: req.user._id }, { recipient_id: recipient._id }]
  }, { $set: { active: false, status: 'expired' } });
  let call;
  try {
    call = await VoiceCall.create({
      leader_regd_mobile_no: leaderNumber, application_id: application._id,
      caller_id: req.user._id, recipient_id: recipient._id,
      caller_name: req.user.name?.trim() || 'LeaderApp',
      status: 'ringing', active: true, expires_at: new Date(Date.now() + INVITE_MS)
    });
    console.log('Join Me voice call created:', call._id, 'from', req.user._id, 'to', recipient._id);
  } catch (error) {
    console.log('Join Me voice call creation failed:', error.name, error.code);
    if (error.code === 11000) return res.status(409).json({ error: 'A participant already has an active call' });
    throw error;
  }

  try {
    await Notification.create({
      user_id: recipient._id, leader_regd_mobile_no: leaderNumber,
      title: 'Join Me voice call', body: `${call.caller_name} is calling. Open your application to join.`,
      type: 'joinme_incoming_call', reference_id: String(application._id),
      data: {
        application_id: String(application._id), call_id: String(call._id),
        caller_name: call.caller_name, expires_at: call.expires_at.toISOString()
      }
    });
  } catch (error) {
    await VoiceCall.updateOne({ _id: call._id, status: 'ringing' }, {
      $set: { status: 'unreachable', active: false }
    });
    throw error;
  }
  return res.status(201).json(callResponse(call));
});

exports.incoming = route(async (req, res) => {
  const call = await VoiceCall.findOne({
    leader_regd_mobile_no: req.user.leader_regd_mobile_no, recipient_id: req.user._id,
    status: 'ringing', active: true, expires_at: { $gt: new Date() }
  }).lean();
  return res.json({ call: call ? callResponse(call) : null });
});

exports.get = route(async (req, res) => res.json(callResponse(req.voiceCall)));

async function updateStatus(req, res, status) {
  const call = req.voiceCall;
  const isRecipient = String(call.recipient_id) === String(req.user._id);
  if (!['accepted', 'declined', 'ended'].includes(status)) {
    return res.status(400).json({ error: 'Use accepted, declined or ended' });
  }
  if (status !== 'ended' && !isRecipient) {
    return res.status(403).json({ error: 'Only the applicant can accept or decline the call' });
  }
  if (callResponse(call).status === status) return res.json(callResponse(call));

  const now = new Date();
  const updated = await VoiceCall.findOneAndUpdate({
    _id: call._id, active: true, expires_at: { $gt: now },
    status: { $in: status === 'ended' ? ['ringing', 'accepted'] : ['ringing'] }
  }, {
    $set: { status, active: status === 'accepted',
      expires_at: status === 'accepted' ? new Date(+now + CALL_MS) : now }
  }, { new: true }).lean();
  if (!updated) return res.status(409).json({ error: 'This call is no longer available for that action' });
  if (status !== 'accepted') closeCall(String(call._id));
  return res.json(callResponse(updated));
}

exports.update = route((req, res) => updateStatus(req, res, req.body?.status));
exports.join = route((req, res) => updateStatus(req, res, 'accepted'));

exports.voiceToken = route(async (req, res) => {
  const call = req.voiceCall;
  if (!call.active || call.status !== 'accepted' || call.expires_at <= new Date()) {
    return res.status(409).json({ error: 'The applicant must join the call first' });
  }
  const token = jwt.sign({ call_id: String(call._id) }, process.env.JWT_SECRET, {
    algorithm: 'HS256', audience: VOICE_AUDIENCE, subject: String(req.user._id), expiresIn: 45
  });
  return res.json({ voice_token: token, websocket_path: VOICE_PATH, expires_in: 45 });
});
