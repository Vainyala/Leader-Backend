const LeaderContactDetails = require('../models/LeaderContactDetails');

function contactPayload(body) {
  const { mobile, email } = body ?? {};
  if (typeof mobile !== 'string' || !/^\+?\d{7,15}$/.test(mobile.replace(/[\s().-]/g, '')) ||
      typeof email !== 'string' || email.trim().length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return null;
  }
  return { mobile: mobile.trim(), email: email.trim().toLowerCase() };
}

function respond(res, contact, status = 200) {
  if (!contact) return res.status(404).json({ error: 'Contact details not found' });
  return res.status(status).json({ mobile: contact.mobile, email: contact.email });
}

exports.getContactDetails = async (req, res, next) => {
  try {
    return respond(res, await LeaderContactDetails.findById(req.client_regd_mobile_no));
  } catch (error) {
    return next(error);
  }
};

exports.createContactDetails = async (req, res, next) => {
  const contact = contactPayload(req.body);
  if (!contact) return res.status(400).json({ error: 'Provide a valid mobile number and email' });
  try {
    const saved = await LeaderContactDetails.create({ _id: req.client_regd_mobile_no, ...contact });
    return respond(res, saved, 201);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'Contact details already exist' });
    return next(error);
  }
};

exports.updateContactDetails = async (req, res, next) => {
  const contact = contactPayload(req.body);
  if (!contact) return res.status(400).json({ error: 'Provide a valid mobile number and email' });
  try {
    const saved = await LeaderContactDetails.findByIdAndUpdate(
      req.client_regd_mobile_no, { $set: contact }, { new: true, runValidators: true }
    );
    return respond(res, saved);
  } catch (error) {
    return next(error);
  }
};

exports.deleteContactDetails = async (req, res, next) => {
  try {
    const deleted = await LeaderContactDetails.findByIdAndDelete(req.client_regd_mobile_no);
    if (!deleted) return res.status(404).json({ error: 'Contact details not found' });
    return res.sendStatus(204);
  } catch (error) {
    return next(error);
  }
};
