const mongoose = require('mongoose');
const LeaderAbout = require('../models/LeaderAbout');
const JoinMeApplication = require('../models/JoinMeApplication');
const ApplicationMessage = require('../models/JoinMeApplicationMessage');
const VoiceCall = require('../models/JoinMeVoiceCall');
const MediaCorner = require('../models/mediaCorner');
const Pincode = require('../models/Pincodes');
const User = require('../models/User');
const { notifyUser } = require('../services/notificationService');
const { forms, states, validateApplication, profileDefaults } = require('../utils/joinMeForms');

const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024;
const decisions = {
  shortlisted: ['Application shortlisted', 'Your application was shortlisted. Please wait for the final decision.'],
  hired: ['Congratulations!', 'Your application was accepted and you have been selected.'],
  rejected: ['Application update', 'Your application was not selected. Thank you for applying, and please try again next time.']
};
const signatures = [
  { type: 'application/pdf', extension: 'pdf', prefix: Buffer.from('%PDF-') },
  { type: 'image/png', extension: 'png', prefix: Buffer.from('89504e470d0a1a0a', 'hex') },
  { type: 'image/jpeg', extension: 'jpg', prefix: Buffer.from('ffd8ff', 'hex') }
];
const stateAliases = {
  'The NCT of Delhi': ['Delhi', 'New Delhi', 'NCT of Delhi'],
  'Jammu & Kashmir': ['Jammu and Kashmir'],
  'Andaman & Nicobar Islands': ['Andaman and Nicobar Islands'],
  'Dadra and Nagar Haveli and Daman & Diu': [
    'Dadra and Nagar Haveli and Daman and Diu', 'Dadra and Nagar Haveli', 'Daman and Diu'
  ],
  Puducherry: ['Pondicherry']
};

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

function applicationScope(req) {
  const scope = { leader_regd_mobile_no: req.user.leader_regd_mobile_no };
  if (req.params.sectionId) scope.section_id = req.params.sectionId;
  return scope;
}

function visibleScope(req) {
  const scope = applicationScope(req);
  if (req.user_type !== 'admin' || req.user.user_type !== 'admin') {
    scope.$or = [{ user_id: req.user._id }, { user_id: null, applicant_id: req.user._id }];
  }
  return scope;
}

function formatApplication(application) {
  return { ...application, application_for: application.application_for ?? 'self',
    status: application.status ?? 'pending' };
}

async function includeConversation(applications, user) {
  if (!applications.length) return [];
  const ids = applications.map(application => application._id);
  const [comments, startedChats, incomingCalls] = await Promise.all([
    ApplicationMessage.find({ application_id: { $in: ids }, kind: 'comment' })
      .sort({ createdAt: 1, _id: 1 }).lean(),
    ApplicationMessage.distinct('application_id', {
      application_id: { $in: ids }, kind: 'chat', sender_role: 'admin'
    }),
    VoiceCall.find({
      application_id: { $in: ids }, leader_regd_mobile_no: user.leader_regd_mobile_no,
      recipient_id: user._id, active: true, status: 'ringing', expires_at: { $gt: new Date() }
    }).select('application_id caller_name expires_at').lean()
  ]);
  const started = new Set(startedChats.map(String));
  const entries = new Map(ids.map(id => [String(id), []]));
  for (const comment of comments) entries.get(String(comment.application_id)).push(comment);
  const callByApplication = new Map(incomingCalls.map(call => [String(call.application_id), {
    call_id: call._id, caller_name: call.caller_name, expires_at: call.expires_at
  }]));
  return applications.map(application => {
    const id = String(application._id);
    return { ...formatApplication(application), comments: entries.get(id), chat_started: started.has(id),
      incoming_call: callByApplication.get(id) ?? null };
  });
}

function applicationMessageRoute(handler) {
  return route(async (req, res) => {
    const { applicationId } = req.params;
    if (!mongoose.isObjectIdOrHexString(applicationId)) {
      return res.status(400).json({ error: 'Invalid application ID' });
    }
    const application = await JoinMeApplication.findOne({ ...visibleScope(req), _id: applicationId }).lean();
    if (!application) return res.status(404).json({ error: 'Application not found' });
    return handler(req, res, application);
  });
}

function adminChatFilter(application) {
  return { application_id: application._id, kind: 'chat', sender_role: 'admin' };
}

function saveMessage(kind) {
  return applicationMessageRoute(async (req, res, application) => {
    const isAdmin = req.user_type === 'admin' && req.user.user_type === 'admin';
    if (!isAdmin && kind === 'comment') {
      return res.status(403).json({ error: 'Only the admin can add an application comment' });
    }
    const message = typeof req.joinMeMessage === 'string' ? req.joinMeMessage.trim() : '';
    if (!message || message.length > 2000) {
      return res.status(400).json({ error: 'Provide a message of 1 to 2000 characters' });
    }

    let recipientId = application.user_id ?? application.applicant_id;
    if (!isAdmin) {
      const first = await ApplicationMessage.findOne(adminChatFilter(application))
        .sort({ createdAt: 1, _id: 1 }).select('sender_id').lean();
      if (!first) return res.status(403).json({ error: 'The admin must start this chat' });
      recipientId = first.sender_id;
    }

    const entry = await ApplicationMessage.create({
      application_id: application._id, kind, message,
      sender_id: req.user._id, sender_role: isAdmin ? 'admin' : 'user', sender_name: req.user.name
    });
    let notification_saved = false;
    try {
      const user = recipientId && await User.findOne({
        _id: recipientId, leader_regd_mobile_no: application.leader_regd_mobile_no
      }).select('_id leader_regd_mobile_no fcm_token');
      if (user && String(user._id) !== String(req.user._id)) {
        notification_saved = Boolean(await notifyUser({
          user, title: kind === 'comment' ? 'New application comment' : 'New application chat message',
          body: kind === 'comment'
            ? 'The admin commented on your application. Open LeaderApp to read it.'
            : 'Open LeaderApp to read the new message about this application.',
          type: kind === 'comment' ? 'joinme_application_comment' : 'joinme_application_chat',
          reference_id: application._id,
          data: { application_id: String(application._id), message_id: String(entry._id) }
        }));
      }
    } catch (error) {
      console.warn('Join Me message notification failed:', error.name);
    }
    return res.status(201).json({ entry, notification_saved });
  });
}

exports.requireJoinMeSection = route(async (req, res, next) => {
  const { sectionId } = req.params;
  if (!mongoose.isObjectIdOrHexString(sectionId)) {
    return res.status(400).json({ error: 'Invalid section ID' });
  }
  const about = await LeaderAbout.findById(req.user.leader_regd_mobile_no)
    .select({ sections: { $elemMatch: { _id: new mongoose.Types.ObjectId(sectionId) } } }).lean();
  const section = about?.sections?.[0];
  if (section?.section_type !== 'joinme' || !Object.hasOwn(forms, section.form_type)) {
    return res.status(404).json({ error: 'Join Me section not found' });
  }
  req.joinMeSection = section;
  return next();
});

exports.requireOpenApplicationCard = route(async (req, res, next) => {
  const { media_id } = req.query;
  const filter = {
    leader_regd_mobile_no: req.user.leader_regd_mobile_no,
    about_section_id: req.joinMeSection._id,
    media_type: 'about',
    joinme_application: true
  };
  if (media_id === undefined) {
    if (await MediaCorner.exists(filter)) {
      return res.status(400).json({ error: 'Provide the selected application card media_id' });
    }
    return next();
  }
  if (typeof media_id !== 'string' || !mongoose.isObjectIdOrHexString(media_id)) {
    return res.status(400).json({ error: 'Invalid media_id' });
  }
  const now = new Date();
  const card = await MediaCorner.findOne({
    ...filter, _id: media_id, user_input: 'Yes',
    media_status: { $in: ['Active', null] },
    from_date: { $lte: now }, to_date: { $gte: now }
  }).select('media_header from_date to_date').lean();
  if (!card) return res.status(404).json({ error: 'This application card is unavailable or closed' });
  req.applicationCard = card;
  return next();
});

function selfApplicationFilter(req) {
  return {
    leader_regd_mobile_no: req.user.leader_regd_mobile_no,
    media_id: req.applicationCard._id,
    user_id: req.user._id,
    application_for: 'self'
  };
}

exports.getForm = route(async (req, res) => {
  const { _id, section_name, form_type } = req.joinMeSection;
  const applicationFor = req.query.application_for ?? 'self';
  if (!['self', 'other'].includes(applicationFor)) {
    return res.status(400).json({ error: 'application_for must be self or other' });
  }
  const alreadyApplied = req.applicationCard && applicationFor === 'self'
    ? Boolean(await JoinMeApplication.exists(selfApplicationFilter(req))) : false;
  return res.json({
    section_id: _id, section_name, form_type, groups: forms[form_type],
    application_for: applicationFor,
    ...(req.applicationCard && {
      media_id: req.applicationCard._id, media_title: req.applicationCard.media_header,
      to_date: req.applicationCard.to_date, already_applied: alreadyApplied
    }),
    application_for_options: ['self', 'other'],
    prefill: applicationFor === 'self' ? profileDefaults(form_type, req.user) : {},
    submission_notice: 'Please check your answers before submitting. You cannot edit this application after submission.',
    district_options_path: '/api/aboutus/joinme/districts',
    attachment: {
      name: 'attachment', required: false, max_bytes: MAX_ATTACHMENT_SIZE,
      accepted_types: signatures.map(signature => signature.type),
      accepted_extensions: ['pdf', 'png', 'jpg', 'jpeg']
    },
    privacy_notice: 'Your details are used only by the Manch to contact you about its work. They are never shown publicly. To correct or remove your data, write to the national office.'
  });
});

exports.getDistricts = route(async (req, res) => {
  const { state } = req.query;
  if (!states.includes(state)) return res.status(400).json({ error: 'Select a valid state or UT' });
  const names = [state, ...(stateAliases[state] ?? [])];
  const districts = await Pincode.distinct('district', {
    statename: { $in: names.map(name => new RegExp('^' + name + '$', 'i')) }
  });
  return res.json({
    state,
    districts: [...new Set(districts.filter(name => typeof name === 'string').map(name => name.trim())
      .filter(Boolean))].sort((a, b) => a.localeCompare(b))
  });
});

exports.submit = route(async (req, res) => {
  let input;
  try {
    input = JSON.parse(req.body.application);
  } catch {
    return res.status(400).json({ error: 'Send application as a JSON text field in form-data' });
  }
  const { form_type } = req.joinMeSection;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return res.status(400).json({ error: 'application must be a JSON object' });
  }
  const applicationFor = Object.hasOwn(input, 'application_for') ? input.application_for : 'self';
  if (!['self', 'other'].includes(applicationFor)) {
    return res.status(400).json({ error: 'application_for must be self or other' });
  }
  if (req.applicationCard && applicationFor === 'self' &&
      await JoinMeApplication.exists(selfApplicationFilter(req))) {
    return res.status(409).json({ error: 'You have already applied for this card as Self' });
  }
  const defaults = applicationFor === 'self' ? profileDefaults(form_type, req.user) : {};
  const { details, error } = validateApplication(form_type, { ...defaults, ...input });
  if (error) return res.status(400).json({ error });

  let attachment;
  if (req.file) {
    const match = signatures.find(({ prefix }) => req.file.buffer.subarray(0, prefix.length).equals(prefix));
    if (!match || match.type !== req.file.mimetype) {
      return res.status(400).json({ error: 'Attach a valid PDF, PNG or JPEG file' });
    }
    attachment = { media_type: match.type, size: req.file.size, data: req.file.buffer };
  }

  let application;
  try {
    application = await JoinMeApplication.create({
      ...applicationScope(req), user_id: req.user._id, form_type,
      ...(req.applicationCard && {
        media_id: req.applicationCard._id, media_title: req.applicationCard.media_header
      }),
      application_for: applicationFor, details, attachment
    });
  } catch (error) {
    if (error.code === 11000 && req.applicationCard && applicationFor === 'self') {
      return res.status(409).json({ error: 'You have already applied for this card as Self' });
    }
    throw error;
  }
  return res.status(201).json({
    application_id: application._id, form_type, application_for: applicationFor,
    status: 'pending', media_id: application.media_id, has_attachment: Boolean(attachment)
  });
});

exports.listApplications = route(async (req, res) => {
  const page = Number(req.query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
    return res.status(400).json({ error: 'Invalid page' });
  }
  const filter = visibleScope(req);
  const { status, form_type, media_id } = req.query;
  if (media_id !== undefined) {
    if (typeof media_id !== 'string' || !mongoose.isObjectIdOrHexString(media_id)) {
      return res.status(400).json({ error: 'Invalid media_id' });
    }
    filter.media_id = media_id;
  }
  if (status !== undefined) {
    if (status !== 'pending' && (typeof status !== 'string' || !Object.hasOwn(decisions, status))) {
      return res.status(400).json({ error: 'Invalid application status' });
    }
    filter.status = status === 'pending' ? { $in: ['pending', null] } : status;
  }
  if (form_type !== undefined) {
    if (typeof form_type !== 'string' || !Object.hasOwn(forms, form_type)) {
      return res.status(400).json({ error: 'Invalid form_type' });
    }
    filter.form_type = form_type;
  }
  const applications = await JoinMeApplication.find(filter)
    .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 25).limit(26).lean();
  return res.json({
    applications: await includeConversation(applications.slice(0, 25), req.user),
    page, has_more: applications.length > 25
  });
});

exports.getApplication = route(async (req, res) => {
  const { applicationId } = req.params;
  if (!mongoose.isObjectIdOrHexString(applicationId)) {
    return res.status(400).json({ error: 'Invalid application ID' });
  }
  const application = await JoinMeApplication.findOne({ ...visibleScope(req), _id: applicationId }).lean();
  if (!application) return res.status(404).json({ error: 'Application not found' });
  const [result] = await includeConversation([application], req.user);
  return res.json(result);
});

exports.addComment = saveMessage('comment');
exports.sendChatMessage = saveMessage('chat');

exports.getChat = applicationMessageRoute(async (req, res, application) => {
  const page = Number(req.query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
    return res.status(400).json({ error: 'Invalid page' });
  }
  const chat_started = Boolean(await ApplicationMessage.exists(adminChatFilter(application)));
  if (!chat_started) return res.json({ chat_started, messages: [], page, has_more: false });

  const messages = await ApplicationMessage.find({ application_id: application._id, kind: 'chat' })
    .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 25).limit(26).lean();
  return res.json({ chat_started, messages: messages.slice(0, 25).reverse(), page,
    has_more: messages.length > 25 });
});

exports.getApplicationSummary = route(async (req, res) => {
  const leaderNumber = req.user.leader_regd_mobile_no;
  const [cards, totals] = await Promise.all([
    MediaCorner.find({ leader_regd_mobile_no: leaderNumber, joinme_application: true })
      .select('media_header about_section_id user_input media_status from_date to_date')
      .sort({ createdAt: -1 }).lean(),
    JoinMeApplication.aggregate([
      { $match: { leader_regd_mobile_no: leaderNumber, media_id: { $type: 'objectId' } } },
      { $group: {
        _id: { media_id: '$media_id', status: { $ifNull: ['$status', 'pending'] } },
        count: { $sum: 1 }, title: { $first: '$media_title' }, section_id: { $first: '$section_id' }
      } }
    ])
  ]);
  const summary = new Map();
  const counts = () => ({ total: 0, pending: 0, shortlisted: 0, rejected: 0, hired: 0 });
  for (const card of cards) {
    summary.set(String(card._id), {
      media_id: card._id, media_title: card.media_header, section_id: card.about_section_id,
      from_date: card.from_date, to_date: card.to_date, counts: counts()
    });
  }
  for (const row of totals) {
    const key = String(row._id.media_id);
    if (!summary.has(key)) summary.set(key, {
      media_id: row._id.media_id, media_title: row.title,
      section_id: row.section_id, counts: counts()
    });
    const entry = summary.get(key);
    entry.counts.total += row.count;
    if (row._id.status === 'pending' || Object.hasOwn(decisions, row._id.status)) {
      entry.counts[row._id.status] += row.count;
    }
  }
  return res.json({ cards: [...summary.values()] });
});

exports.updateApplicationStatus = route(async (req, res) => {
  const { applicationId } = req.params;
  const { status } = req.body;
  if (!mongoose.isObjectIdOrHexString(applicationId)) {
    return res.status(400).json({ error: 'Invalid application ID' });
  }
  if (typeof status !== 'string' || !Object.hasOwn(decisions, status)) {
    return res.status(400).json({ error: 'Use shortlisted, hired or rejected' });
  }

  const filter = { ...applicationScope(req), _id: applicationId };
  const allowed = status === 'shortlisted' ? ['pending', null] : ['pending', 'shortlisted', null];
  const application = await JoinMeApplication.findOneAndUpdate(
    { ...filter, status: { $in: allowed } },
    { $set: { status, reviewed_at: new Date(), reviewed_by: req.user._id } },
    { new: true, runValidators: true }
  ).lean();

  if (!application) {
    const existing = await JoinMeApplication.findOne(filter).lean();
    if (!existing) return res.status(404).json({ error: 'Application not found' });
    if (existing.status === status) return res.json(formatApplication(existing));
    return res.status(409).json({ error: 'This application already has a final decision' });
  }

  const [title, body] = decisions[status];
  let notification_saved = false;
  try {
    const user = await User.findOne({
      _id: application.user_id ?? application.applicant_id,
      leader_regd_mobile_no: application.leader_regd_mobile_no
    }).select('_id leader_regd_mobile_no fcm_token');
    if (user) {
      notification_saved = Boolean(await notifyUser({
        user, title, body, type: 'joinme_application', reference_id: application._id,
        data: { application_id: String(application._id), form_type: application.form_type, status }
      }));
    }
  } catch (error) {
    console.warn('Join Me decision notification failed:', error.name);
  }
  return res.json({ ...formatApplication(application), notification_saved });
});

exports.downloadAttachment = route(async (req, res) => {
  const { applicationId } = req.params;
  if (!mongoose.isObjectIdOrHexString(applicationId)) {
    return res.status(400).json({ error: 'Invalid application ID' });
  }
  const scope = req.params.sectionId ? applicationScope(req) : {
    ...visibleScope(req), status: { $in: ['shortlisted', 'hired'] }
  };
  const application = await JoinMeApplication.findOne({ ...scope, _id: applicationId })
    .select('attachment.media_type +attachment.data');
  const attachment = application?.attachment;
  const format = signatures.find(signature => signature.type === attachment?.media_type);
  if (!format || !attachment?.data) return res.status(404).json({ error: 'Attachment not found' });
  res.attachment('application.' + format.extension);
  res.set('X-Content-Type-Options', 'nosniff');
  return res.type(format.type).send(attachment.data);
});

exports.MAX_ATTACHMENT_SIZE = MAX_ATTACHMENT_SIZE;
