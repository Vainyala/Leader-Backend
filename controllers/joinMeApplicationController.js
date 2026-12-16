const mongoose = require('mongoose');
const LeaderAbout = require('../models/LeaderAbout');
const JoinMeApplication = require('../models/JoinMeApplication');
const Pincode = require('../models/Pincodes');
const { forms, states, validateApplication } = require('../utils/joinMeForms');

const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024;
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
  return { leader_regd_mobile_no: req.user.leader_regd_mobile_no, section_id: req.params.sectionId };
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

exports.getForm = route(async (req, res) => {
  const { _id, section_name, form_type } = req.joinMeSection;
  return res.json({
    section_id: _id, section_name, form_type, groups: forms[form_type],
    district_options_path: '/api/aboutus/joinme/districts',
    attachment: {
      name: 'attachment', required: false, max_bytes: MAX_ATTACHMENT_SIZE,
      accepted_types: signatures.map(signature => signature.type)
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
  const { details, error } = validateApplication(form_type, input);
  if (error) return res.status(400).json({ error });

  let attachment;
  if (req.file) {
    const match = signatures.find(({ prefix }) => req.file.buffer.subarray(0, prefix.length).equals(prefix));
    if (!match || match.type !== req.file.mimetype) {
      return res.status(400).json({ error: 'Attach a valid PDF, PNG or JPEG file' });
    }
    attachment = { media_type: match.type, size: req.file.size, data: req.file.buffer };
  }

  const application = await JoinMeApplication.create({
    ...applicationScope(req), applicant_id: req.user._id, form_type, details, attachment
  });
  return res.status(201).json({
    application_id: application._id, form_type, has_attachment: Boolean(attachment)
  });
});

exports.listApplications = route(async (req, res) => {
  const page = Number(req.query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
    return res.status(400).json({ error: 'Invalid page' });
  }
  const applications = await JoinMeApplication.find(applicationScope(req))
    .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 25).limit(26).lean();
  return res.json({ applications: applications.slice(0, 25), page, has_more: applications.length > 25 });
});

exports.downloadAttachment = route(async (req, res) => {
  const { applicationId } = req.params;
  console.log("applicationId:", applicationId);
  if (!mongoose.isObjectIdOrHexString(applicationId)) {
    return res.status(400).json({ error: 'Invalid application ID' });
  }
  const application = await JoinMeApplication.findOne({
    ...applicationScope(req), _id: applicationId
  }).select('attachment.media_type +attachment.data');
  const attachment = application?.attachment;
  const format = signatures.find(signature => signature.type === attachment?.media_type);
  console.log("format:", format);
  if (!format || !attachment?.data) return res.status(404).json({ error: 'Attachment not found' });
  res.attachment('application.' + format.extension);
  res.set('X-Content-Type-Options', 'nosniff');
  return res.type(format.type).send(attachment.data);
});

exports.MAX_ATTACHMENT_SIZE = MAX_ATTACHMENT_SIZE;
