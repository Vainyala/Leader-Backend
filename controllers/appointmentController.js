const Appointment = require('../models/Appointment');
const AuditLog = require('../models/auditLog');
const User = require('../models/User');
const Contactus = require('../models/LeaderContactus');
const notificationService = require('../services/notificationService');
const { createSpace, MEET_RELEASE_MS } = require('../services/appointmentMeetingService');
const googleConnection = require('../services/leaderGoogleMeetConnection');

const profileFields = ['name', 'user_email_id', 'mobile', 'fh_name', 'address', 'city',
  'district', 'state', 'pincode', 'post_office'];
const eligibleStatus = { $in: ['active', null] };
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isAdmin = (req) => req.user_type === 'admin';
const sameId = (first, second) => String(first) === String(second);

function fail(status, message) {
  throw Object.assign(new Error(message), { appointmentStatus: status });
}

function route(handler) {
  return async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      return await handler(req, res);
    } catch (err) {
      if (err.appointmentStatus) return res.status(err.appointmentStatus).json({ error: err.message });
      if (err.name === 'VersionError' || err.name === 'DocumentNotFoundError') {
        return res.status(409).json({ error: 'Appointment changed. Reload it and try again.' });
      }
      if (err.name === 'ValidationError') return res.status(400).json({ error: err.message });
      return next(err);
    }
  };
}

function cleanText(value, field, max = 250) {
  if (typeof value !== 'string' || value.trim().length > max) {
    fail(400, field + ' must be text up to ' + max + ' characters');
  }
  return value.trim();
}

function accountSnapshot(user) {
  return {
    user_id: user._id,
    ...Object.fromEntries(profileFields.map((field) => [field, user[field]]))
  };
}

function requestDetails(body) {
  const request_for = body.request_for ?? 'self';
  if (request_for === 'self') return { request_for, beneficiary: undefined };
  if (request_for !== 'other' || !body.beneficiary || Array.isArray(body.beneficiary) ||
      typeof body.beneficiary !== 'object') {
    fail(400, 'For request_for=other, supply a beneficiary object');
  }
  const beneficiary = {};
  for (const field of profileFields) {
    if (hasOwn(body.beneficiary, field)) {
      const value = body.beneficiary[field];
      if ((field === 'user_email_id' || field === 'mobile') && value == null) continue;
      beneficiary[field] = cleanText(value, 'beneficiary.' + field);
    }
  }
  if (!beneficiary.name) fail(400, 'Beneficiary name is required');
  if (beneficiary.user_email_id && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(beneficiary.user_email_id)) {
    fail(400, 'Beneficiary email is invalid');
  }
  if (beneficiary.mobile && !/^\+?\d{7,15}$/.test(beneficiary.mobile.replace(/[\s().-]/g, ''))) {
    fail(400, 'Beneficiary phone number is invalid');
  }
  if (!beneficiary.user_email_id) delete beneficiary.user_email_id;
  if (!beneficiary.mobile) delete beneficiary.mobile;
  return { request_for, beneficiary };
}

function parseTime(value, field) {
  const parts = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.exec(value);
  if (!parts) fail(400, field + ' must be an ISO date and time with a timezone');
  const date = new Date(parts[1] + 'T00:00:00Z');
  const time = new Date(value);
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== parts[1] ||
      !Number.isFinite(+time)) {
    fail(400, field + ' is not a valid date and time');
  }
  return time;
}

async function resolveMeetingLocation(req, body, existing, meetingType) {
  if (meetingType === 'online') {
    return {
      meeting_location: 'Online',
      meeting_location_type: undefined,
      meeting_location_title: undefined
    };
  }

  const locationType = hasOwn(body, 'meeting_location_type')
    ? body.meeting_location_type
    : existing.meeting_location_type ?? 'other';
    console.log('Meeting location type:', locationType); // Debugging line
  if (!['constituency', 'capital', 'other'].includes(locationType)) {
    fail(400, 'Choose constituency, capital or other as meeting_location_type');
  }

  if (locationType === 'other') {
    const previousAddress = existing.meeting_type === 'in_person' &&
      (existing.meeting_location_type ?? 'other') === 'other' ? existing.meeting_location : undefined;
    const address = cleanText(body.meeting_location ?? previousAddress ?? '', 'meeting_location', 500);
    console.log('Resolved meeting location:', { locationType, address, previousAddress }); // Debugging line
    if (!address) fail(400, 'Enter an address for the Other location');
    return {
      meeting_location: address, meeting_location_type: 'other', meeting_location_title: undefined
    };
  }

  if (!hasOwn(body, 'meeting_location_type') && existing.meeting_location) {
    return {
      meeting_location: existing.meeting_location,
      meeting_location_type: locationType,
      meeting_location_title: existing.meeting_location_title
    };
  }

  const contact = await Contactus.findOne({ leader_regd_mobile_no: req.user.leader_regd_mobile_no }).lean();
  const prefix = locationType === 'capital' ? 'capital_off_' : 'const_off_';
  const addressLines = ['address1', 'address2', 'address3']
    .map(field => contact?.[prefix + field]?.trim()).filter(Boolean);
    console.log('Address Lines:', addressLines , contact, prefix); // Debugging line
  if (!addressLines.length) fail(400, 'Set the selected office address in Contact Us first');

  return {
    meeting_location: [...addressLines, contact[prefix + 'state'], contact[prefix + 'pincode']]
      .filter(Boolean).join(', '),
    meeting_location_type: locationType,
    meeting_location_title: locationType === 'capital'
      ? contact.capital_office_title || 'Capital Head Office'
      : contact.conti_office_title || 'Constituency Office'
  };
}

async function meetingDetails(req, body, existing = {}) {
  const starts_at = hasOwn(body, 'starts_at') ? parseTime(body.starts_at, 'starts_at') : existing.starts_at;
  const ends_at = hasOwn(body, 'ends_at') ? parseTime(body.ends_at, 'ends_at') : existing.ends_at;
  if (!starts_at || !ends_at || starts_at <= new Date() || ends_at <= starts_at) {
    fail(400, 'Provide a future start time and an end time after it');
  }
  const meeting_type = body.meeting_type ?? existing.meeting_type ?? 'in_person';
  if (!['in_person', 'online'].includes(meeting_type)) fail(400, 'Invalid meeting_type');
  if (!isAdmin(req) && (meeting_type === 'online' || body.google_meet === true || hasOwn(body, 'meet_link'))) {
    fail(403, 'Users can only book face-to-face appointments. Ask your admin to arrange an online meeting.');
  }

  const meeting_title = cleanText(body.meeting_title ?? existing.meeting_title ?? '', 'meeting_title');
  const meeting_purpose = cleanText(
    body.meeting_purpose ?? existing.meeting_purpose ?? '', 'meeting_purpose', 4000
  );
  if (!meeting_title) fail(400, 'Meeting title is required');
  const location = await resolveMeetingLocation(req, body, existing, meeting_type);
  return {
    starts_at, ends_at, meeting_type, meeting_title, meeting_purpose, ...location,
    req_meeting_date: hasOwn(body, 'starts_at') ? body.starts_at.slice(0, 10) : existing.req_meeting_date
  };
}

function directoryScope(req) {
  return {
    leader_regd_mobile_no: req.user.leader_regd_mobile_no,
    user_email_id: { $ne: req.appointmentAdminEmail },
    user_type: { $ne: 'admin' },
    user_status: eligibleStatus
  };
}

async function resolveGuests(req, suppliedIds) {
  if (!isAdmin(req)) {
    if (suppliedIds !== undefined && (!Array.isArray(suppliedIds) || suppliedIds.length)) {
      fail(403, 'Users can only invite their own admin');
    }
    const admin = await User.findOne({
      leader_regd_mobile_no: req.user.leader_regd_mobile_no,
      user_email_id: req.appointmentAdminEmail,
      user_status: eligibleStatus
    });
    if (!admin) fail(409, 'An active admin account is required for this leader');
    return [admin];
  }

  if (suppliedIds === undefined) return [];
  if (!Array.isArray(suppliedIds) ||
      suppliedIds.some((id) => typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id))) {
    fail(400, 'guest_user_ids must be an array of user IDs');
  }
  const ids = [...new Set(suppliedIds.map((id) => id.toLowerCase()))];
  const guests = await User.find({ ...directoryScope(req), _id: { $in: ids } });
  if (guests.length !== ids.length) fail(400, 'All guests must be active users registered under this leader');
  const byId = new Map(guests.map((guest) => [String(guest._id), guest]));
  return ids.map((id) => byId.get(id));
}

function guestSnapshots(users) {
  return users.map((user) => ({ user_id: user._id, name: user.name, status: 'Pending' }));
}

async function configureMeeting(req, body, details, existing = {}) {
  if (hasOwn(body, 'google_meet') && typeof body.google_meet !== 'boolean') {
    fail(400, 'google_meet must be true or false');
  }
  if (body.google_meet && details.meeting_type !== 'online') {
    fail(400, 'Google Meet requires an online appointment');
  }
  if (hasOwn(body, 'meet_link')) fail(400, 'Google Meet links are generated automatically');
  if (details.meeting_type !== 'online') {
    return { has_google_meet: false, meet_link: undefined, meet_space: undefined, meet_code: undefined };
  }
  if (existing.meeting_type === 'online' && existing.meet_link) return { has_google_meet: true };
  try {
    return { has_google_meet: true, ...await createSpace(req.user.leader_regd_mobile_no) };
  } catch (error) {
    if (error.appointmentStatus) throw error;
    console.warn('Appointment Meet setup failed:', error.message);
    fail(503, 'Google Meet is unavailable. The appointment was not changed.');
  }
}

exports.beginGoogleMeetConnection = route(async (req, res) => {
  if (!isAdmin(req)) fail(403, 'Admin access is required');
  res.set('Cache-Control', 'no-store');
  const googleEmail = typeof req.body?.google_email === 'string'
    ? req.body.google_email.trim().toLowerCase() : '';
  if (googleEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(googleEmail)) {
    fail(400, 'Provide the Google account email as google_email');
  }
  return res.json(await googleConnection.begin({
    leader: req.user.leader_regd_mobile_no, adminId: req.user._id,
    ownerId: req.appointmentOwnerId, googleEmail
  }));
});

exports.getGoogleMeetConnection = route(async (req, res) => {
  if (!isAdmin(req)) fail(403, 'Admin access is required');
  res.set('Cache-Control', 'no-store');
  return res.json(await googleConnection.status(req.user.leader_regd_mobile_no));
});

exports.completeGoogleMeetConnection = route(async (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  return res.json(await googleConnection.complete(req.query));
});

function scope(req) {
  const filter = { leader_regd_mobile_no: req.user.leader_regd_mobile_no };
  if (!isAdmin(req)) {
    filter.$or = [
      { requested_by: { $exists: false }, user_email_id: req.user.user_email_id },
      { 'requested_by.user_id': req.user._id },
      { 'guests.user_id': req.user._id }
    ];
  }
  return filter;
}

function byRegistration(req, regnNo) {
  if (typeof regnNo !== 'string' || !/^appmnt\d+$/.test(regnNo)) {
    fail(400, 'A valid regn_no is required');
  }
  return { ...scope(req), regn_no: regnNo };
}

function statusFilter(req) {
  const filter = scope(req);
  const status = req.query.status;
  if (status === undefined || status === '') return filter;
  if (!Appointment.STATUS_VALUES.includes(status)) fail(400, 'Invalid appointment status');

  if (isAdmin(req)) return { ...filter, status };

  return {
    ...filter,
    $and: [{
      $or: [
        { requested_by: { $exists: false }, status },
        { 'requested_by.user_id': req.user._id, status },
        { guests: { $elemMatch: { user_id: req.user._id, status } } }
      ]
    }]
  };
}

function canJoinAppointment(appointment, req, guest) {
  const creator = appointment.requested_by
    ? sameId(appointment.requested_by.user_id, req.user._id)
    : isAdmin(req) || appointment.user_email_id === req.user.user_email_id;
  return creator || Boolean(guest && guest.status !== 'Rejected');
}

function publicAppointment(appointment, req) {
  const result = appointment.toObject();
  delete result.meet_code;
  delete result.meet_space;
  delete result.meet_link;
  const myGuest = result.guests?.find((guest) => sameId(guest.user_id, req.user._id));
  if (result.meeting_type === 'online') {
    result.meeting_location = 'Online';
    if (result.has_google_meet && result.starts_at && result.ends_at) {
      const availableAt = new Date(+result.starts_at - MEET_RELEASE_MS);
      result.meet_available_at = availableAt;
      const now = new Date();
      const eligible = canJoinAppointment(result, req, myGuest) &&
        !['Cancelled', 'Rejected'].includes(result.status) && result.ends_at > now;
      result.meet_link_available = eligible && (isAdmin(req) || availableAt <= now);
      if (result.meet_link_available && appointment.meet_link) {
        result.meet_link = appointment.meet_link;
      } else if (eligible && !isAdmin(req) && availableAt > now) {
        result.meet_link_message = 'The meeting link opens 15 minutes before the appointment starts';
      }
    }
  }
  if (result.requested_by) result.my_rsvp_status = myGuest?.status ?? null;

  if (!isAdmin(req) && myGuest && !sameId(result.requested_by?.user_id, req.user._id)) {
    result.status = myGuest.status;
    result.guests = [myGuest];
    result.requested_by = { name: result.requested_by.name };
    delete result.beneficiary;
    for (const field of ['user_email_id', 'applicant_name', 'applicant_mobile', 'fh_name', 'address',
      'pincode', 'post_office', 'district', 'state', 'device_ip_number']) {
      delete result[field];
    }
  }
  return result;
}

async function audit(req, appointment, action) {
  try {
    await AuditLog.create({
      user_id: String(req.user._id), action, field: 'regn_no',
      leader_regd_mobile_no: appointment.leader_regd_mobile_no
    });
  } catch (err) {
    console.warn('Appointment audit failed:', err.name);
  }
}

async function invite(appointment, guests, title) {
  guests = guests.filter(user => user.leader_regd_mobile_no === appointment.leader_regd_mobile_no);
  const delivery = { notifications_failed: 0, emails_failed: 0 };
  for (let index = 0; index < guests.length; index += 25) {
    await Promise.all(guests.slice(index, index + 25).map(async (user) => {
      const [notification] = await Promise.allSettled([notificationService.notifyUser({
        user, title, body: 'Open LeaderApp to view appointment ' + appointment.regn_no,
        type: 'appointment', reference_id: appointment.regn_no
      })]);
      if (notification.status === 'rejected' || !notification.value) delivery.notifications_failed++;
    }));
  }
  return delivery;
}

exports.listEligibleGuests = route(async (req, res) => {
  if (!isAdmin(req)) fail(403, 'Only the admin can browse the guest list');
  const q = cleanText(req.query.q ?? '', 'q', 100);
  const page = Number(req.query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) fail(400, 'Invalid page');
  const filter = directoryScope(req);
  if (q) filter.name = { $regex: q.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, '\\$&'), $options: 'i' };
  const users = await User.find(filter).select('name').sort({ name: 1, _id: 1 })
    .skip((page - 1) * 50).limit(51).lean();
  return res.json({ users: users.slice(0, 50), page, has_more: users.length > 50 });
});

exports.createAppointment = route(async (req, res) => {
  const body = req.body ?? {};
  const request = requestDetails(body);
  const person = request.beneficiary ?? accountSnapshot(req.user);
  const details = await meetingDetails(req, body);
  const guests = await resolveGuests(req, body.guest_user_ids);
  const meet = await configureMeeting(req, body, details);
  if (details.starts_at <= new Date()) fail(409, 'The meeting start time has passed');

  const appointment = await Appointment.create({
    ...request, ...details, ...meet,
    leader_regd_mobile_no: req.user.leader_regd_mobile_no,
    user_email_id: req.user.user_email_id,
    requested_by: accountSnapshot(req.user),
    created_by_role: isAdmin(req) ? 'admin' : 'user',
    applicant_name: person.name,
    applicant_mobile: person.mobile,
    fh_name: person.fh_name,
    address: person.address,
    pincode: person.pincode,
    district: person.district,
    state: person.state,
    post_office: person.post_office,
    guests: guestSnapshots(guests),
    status: 'Pending',
    details_locked: false
  });
  const [delivery] = await Promise.all([
    invite(appointment, guests, isAdmin(req) ? 'Appointment invitation' : 'New appointment request'),
    audit(req, appointment, 'CREATE_APPOINTMENT')
  ]);
  return res.status(201).json({ ...publicAppointment(appointment, req), delivery });
});

exports.getAllAppointments = route(async (req, res) => {
  const entries = await Appointment.find(statusFilter(req)).select('+meet_link').sort({ createdAt: -1 });
  return res.json(entries.map((entry) => publicAppointment(entry, req)));
});

exports.getAdminInvites = route(async (req, res) => {
  if (!isAdmin(req)) fail(403, 'Admin access is required');

  const appointments = await Appointment.find(statusFilter(req)).select('+meet_link')
    .sort({ starts_at: -1, createdAt: -1 });
  const user_invites = [];
  const admin_invites = [];
  for (const appointment of appointments) {
    const createdByAdmin = appointment.created_by_role
      ? appointment.created_by_role === 'admin'
      : sameId(appointment.requested_by?.user_id, req.user._id) ||
        appointment.user_email_id === req.appointmentAdminEmail;
    const invites = createdByAdmin ? admin_invites : user_invites;
    invites.push(publicAppointment(appointment, req));
  }
  return res.json({ user_invites, admin_invites });
});

exports.findAppointment = route(async (req, res) => {
  const entry = await Appointment.findOne(byRegistration(req, req.query.regn_no)).select('+meet_link');
  if (!entry) fail(404, 'Appointment not found');
  return res.json(publicAppointment(entry, req));
});

exports.countAllAppointments = route(async (req, res) => {
  const count = await Appointment.countDocuments(scope(req));
  return res.json({ message: 'Request Type: Appointments', count });
});

exports.countAllAppointmentsbyStatus = route(async (req, res) => {
  const count = await Appointment.countDocuments(statusFilter(req));
  const suffix = req.query.status ? ', Status: ' + req.query.status : '';
  return res.json({ message: 'Request Type: Appointments' + suffix, count });
});

exports.updateAppointment = route(async (req, res) => {
  const body = req.body ?? {};
  const appointment = await Appointment.findOne(byRegistration(req, body.regn_no))
    .select('+meet_code +meet_space +meet_link');
  if (!appointment) fail(404, 'Appointment not found');

  if (!appointment.requested_by) {
    if (!isAdmin(req)) fail(403, 'Only the admin can edit this older appointment');
    const fields = ['applicant_mobile', 'applicant_name', 'fh_name', 'address', 'pincode',
      'post_office', 'district', 'state', 'req_meeting_date', 'appr_meeting_date',
      'appr_meeting_time', 'meeting_purpose', 'action_taken_comments'];
    for (const field of fields) {
      if (hasOwn(body, field)) appointment[field] = cleanText(body[field], field, 4000);
    }
    if (hasOwn(body, 'status')) {
      if (!Appointment.STATUS_VALUES.includes(body.status)) fail(400, 'Invalid appointment status');
      appointment.status = body.status;
    }
    appointment.updated_by = req.user.user_email_id;
    await appointment.save();
    const user = await User.findOne({
      leader_regd_mobile_no: appointment.leader_regd_mobile_no,
      user_email_id: appointment.user_email_id
    }).catch(() => null);
    await Promise.all([
      audit(req, appointment, 'UPDATE_APPOINTMENT'),
      notificationService.notifyUser({
        user,
        title: body.action_taken_comments ? 'New Comment Added' : 'Appointment Updated',
        body: 'Appointment ' + appointment.regn_no + ' is ' + appointment.status,
        type: 'appointment_update',
        reference_id: appointment.regn_no
      })
    ]);
    return res.json(publicAppointment(appointment, req));
  }

  if (!sameId(appointment.requested_by.user_id, req.user._id)) fail(403, 'Only the requester can edit details');
  if (!isAdmin(req) && appointment.meeting_type === 'online') {
    fail(403, 'Only the admin can edit an online appointment');
  }
  if (hasOwn(body, 'status')) fail(400, 'Use PATCH /status to respond to an invitation');
  if (appointment.details_locked || appointment.status !== 'Pending' || appointment.starts_at <= new Date()) {
    fail(409, 'Details can only be edited before any guest responds and before the meeting starts');
  }
  const existingBeneficiary = appointment.beneficiary?.toObject();
  const request = hasOwn(body, 'request_for') || hasOwn(body, 'beneficiary')
    ? requestDetails({
      request_for: hasOwn(body, 'request_for') ? body.request_for : appointment.request_for,
      beneficiary: hasOwn(body, 'beneficiary') ? body.beneficiary : existingBeneficiary
    })
    : { request_for: appointment.request_for, beneficiary: existingBeneficiary };
  const details = await meetingDetails(req, body, appointment);
  const guestsChanged = hasOwn(body, 'guest_user_ids');
  const oldGuestIds = appointment.guests.map((guest) => guest.user_id);
  const guests = guestsChanged ? await resolveGuests(req, body.guest_user_ids) : await User.find({
    leader_regd_mobile_no: req.user.leader_regd_mobile_no,
    user_status: eligibleStatus,
    _id: { $in: oldGuestIds }
  });
  const meet = await configureMeeting(req, body, details, appointment);
  if (appointment.starts_at <= new Date() || details.starts_at <= new Date()) {
    fail(409, 'The meeting start time has passed');
  }
  const person = request.beneficiary ?? appointment.requested_by;
  appointment.set({
    ...request, ...details, ...meet,
    applicant_name: person.name, applicant_mobile: person.mobile,
    fh_name: person.fh_name, address: person.address, pincode: person.pincode,
    district: person.district, state: person.state, post_office: person.post_office,
    updated_by: req.user.user_email_id
  });
  if (guestsChanged) appointment.guests = guestSnapshots(guests);
  await appointment.save();
  const [delivery] = await Promise.all([
    invite(appointment, guests, 'Appointment updated'),
    audit(req, appointment, 'UPDATE_APPOINTMENT')
  ]);
  return res.json({ ...publicAppointment(appointment, req), delivery });
});

exports.updateAdminMeeting = route(async (req, res) => {
  if (!isAdmin(req)) fail(403, 'Admin access is required');

  const body = req.body ?? {};
  const allowedFields = [
    'starts_at', 'ends_at', 'meeting_type', 'meeting_title', 'meeting_purpose',
    'meeting_location_type', 'meeting_location', 'google_meet', 'meet_link'
  ];
  const changes = Object.fromEntries(
    allowedFields.filter(field => hasOwn(body, field)).map(field => [field, body[field]])
  );
  if (!Object.keys(changes).length) fail(400, 'Provide meeting fields to update');

  const appointment = await Appointment.findOne(byRegistration(req, req.params.regnNo))
    .select('+meet_code +meet_space +meet_link');
  if (!appointment) fail(404, 'Appointment not found');
  if (appointment.starts_at <= new Date()) fail(409, 'This meeting has already started');
  if (appointment.status === 'Cancelled') fail(409, 'This meeting is cancelled');

  const details = await meetingDetails(req, changes, appointment);
  const becameOnline = appointment.meeting_type !== 'online' && details.meeting_type === 'online';
  const meet = await configureMeeting(req, changes, details, appointment);
  if (appointment.starts_at <= new Date() || details.starts_at <= new Date()) {
    fail(409, 'This meeting has already started');
  }
  appointment.set({ ...details, ...meet, updated_by: req.user.user_email_id });
  await appointment.save();

  const recipientIds = [
    appointment.requested_by?.user_id,
    ...(appointment.guests ?? []).map(guest => guest.user_id)
  ].filter(Boolean);
  const recipients = await User.find({
    leader_regd_mobile_no: appointment.leader_regd_mobile_no,
    user_status: eligibleStatus,
    $and: [
      { _id: { $ne: req.user._id } },
      { $or: [{ _id: { $in: recipientIds } }, { user_email_id: appointment.user_email_id }] }
    ]
  }).select('_id leader_regd_mobile_no fcm_token');

  const starts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short'
  }).format(appointment.starts_at);
  const [notifications] = await Promise.all([
    Promise.allSettled(recipients.map(user => notificationService.notifyUser({
      user,
      title: 'Appointment updated',
      body: becameOnline
        ? `${appointment.meeting_title} has changed to an online meeting at ${starts} IST. The join link opens in LeaderApp 15 minutes before it starts.`
        : `${appointment.meeting_title} is now scheduled for ${starts} IST at ${appointment.meeting_location}. Open LeaderApp for details.`,
      type: 'appointment_update',
      reference_id: appointment.regn_no,
      data: { regn_no: appointment.regn_no, starts_at: appointment.starts_at.toISOString() }
    }))),
    audit(req, appointment, 'UPDATE_APPOINTMENT')
  ]);
  return res.json({
    ...publicAppointment(appointment, req),
    delivery: {
      notifications_failed: notifications.filter(result =>
        result.status === 'rejected' || !result.value).length
    }
  });
});

exports.updateStatus = route(async (req, res) => {
  const { regn_no, status } = req.body ?? {};
  console.log('Update status request:', regn_no, 'status:', status, 'user:', req.user._id);
  if (!Appointment.RSVP_STATUSES.includes(status)) fail(400, 'Use Pending, Accepted, Rejected or Maybe');
  const appointment = await Appointment.findOne(byRegistration(req, regn_no)).select('+meet_link');
  console.log('Found appointment:', appointment ? appointment.regn_no : 'not found');
  if (!appointment) fail(404, 'Appointment not found');
  const guest = appointment.guests?.find((entry) => sameId(entry.user_id, req.user._id));
  console.log('Found guest:', guest ? guest.user_id : 'not found');
  if (!guest) fail(403, 'Only invited guests can respond');
  if (appointment.ends_at <= new Date()) fail(409, 'This meeting has ended');
  if (guest.status === status) return res.json(publicAppointment(appointment, req));

  guest.status = status;
  guest.responded_at = new Date();
  appointment.details_locked = true;
  const statuses = new Set(appointment.guests.map((entry) => entry.status));
  appointment.status = statuses.size === 1 ? status : 'Pending';
  await appointment.save();
  await audit(req, appointment, 'RSVP_APPOINTMENT');
  return res.json(publicAppointment(appointment, req));
});

exports.joinAppointment = route(async (req, res) => {
  const appointment = await Appointment.findOne(byRegistration(req, req.query.regn_no))
    .select('+meet_code +meet_space +meet_link');
  if (!appointment) fail(404, 'Appointment not found');
  const guest = appointment.guests?.find((entry) => sameId(entry.user_id, req.user._id));
  if (!canJoinAppointment(appointment, req, guest)) fail(403, 'Meeting access denied');
  if (appointment.ends_at <= new Date()) fail(410, 'This meeting has ended');
  if (appointment.meeting_type !== 'online' || !appointment.has_google_meet ||
      !appointment.starts_at || !appointment.ends_at) fail(404, 'No Google Meet link available');
  if (['Cancelled', 'Rejected'].includes(appointment.status)) fail(409, 'This meeting is unavailable');
  const availableAt = new Date(+appointment.starts_at - MEET_RELEASE_MS);
  if (!isAdmin(req) && availableAt > new Date()) {
    return res.status(403).json({
      error: 'The meeting link opens 15 minutes before the appointment starts',
      meet_available_at: availableAt
    });
  }
  if (appointment.meet_link) {
    return res.json({ provider: 'google_meet', meet_link: appointment.meet_link });
  }
  if (!appointment.meet_code) fail(404, 'No Google Meet space available');

  return res.json({
    provider: 'google_meet',
    entry_point_access: 'CREATOR_APP_ONLY',
    space: appointment.meet_space,
    meeting_code: appointment.meet_code
  });
});

exports.deleteAppointment = route(async (req, res) => {
  if (!isAdmin(req)) fail(403, 'Only the admin can delete appointments');
  const appointment = await Appointment.findOneAndDelete(byRegistration(req, req.query.regn_no));
  if (!appointment) fail(404, 'Appointment not found');
  await audit(req, appointment, 'DELETE_APPOINTMENT');
  return res.json({ message: 'Appointment deleted successfully', regn_no: appointment.regn_no });
});
