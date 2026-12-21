const { createHash } = require('node:crypto');
const { Types } = require('mongoose');
const cron = require('node-cron');
const Appointment = require('../models/Appointment');
const User = require('../models/User');
const { notifyUser } = require('./notificationService');
const { MEET_RELEASE_MS } = require('./appointmentMeetingService');

const MINUTE = 60_000;

function reminderId(appointment, user, minutes) {
  const key = [appointment._id, user._id, appointment.starts_at.toISOString(), minutes].join(':');
  return new Types.ObjectId(createHash('sha256').update(key).digest('hex').slice(0, 24));
}

async function appointmentParticipants(appointment) {
  const ids = [
    appointment.requested_by?.user_id,
    ...(appointment.guests ?? []).filter(guest => guest.status !== 'Rejected').map(guest => guest.user_id)
  ].filter(Boolean);
  const participants = ids.length || appointment.requested_by
    ? { _id: { $in: ids } }
    : { $or: [{ user_email_id: appointment.user_email_id }, { user_type: 'admin' }] };
  return User.find({
    leader_regd_mobile_no: appointment.leader_regd_mobile_no,
    user_status: { $in: ['active', null] },
    ...participants
  }).select('_id leader_regd_mobile_no fcm_token user_type');
}

async function remindParticipants(appointment, users, minutes) {
  const online = appointment.meeting_type === 'online';
  const meetingLabel = online
    ? (appointment.has_google_meet ? 'Google Meet' : 'Online meeting')
    : 'Face-to-face meeting';
  const starts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short'
  }).format(appointment.starts_at);
  const instructions = online
    ? 'Open LeaderApp for the meeting details.'
    : `Location: ${appointment.meeting_location}.`;

  await Promise.allSettled(users.map(user => notifyUser({
    user,
    notificationId: reminderId(appointment, user, minutes),
    title: `Appointment reminder · ${minutes} minutes`,
    body: `${appointment.meeting_title} · ${meetingLabel} · ${starts} IST. ${instructions}`,
    type: 'appointment_reminder',
    reference_id: appointment.regn_no,
    data: {
      regn_no: appointment.regn_no,
      starts_at: appointment.starts_at.toISOString(),
      meeting_type: appointment.meeting_type,
      reminder_minutes: minutes
    }
  })));
}

async function notifyLinkAvailable(appointment, users) {
  await Promise.allSettled(users.filter(user => user.user_type !== 'admin').map(user => notifyUser({
    user,
    notificationId: reminderId(appointment, user, 'meet-link'),
    title: 'Google Meet link is ready',
    body: `You can now open LeaderApp to join ${appointment.meeting_title}.`,
    type: 'appointment_meet_link_enabled',
    reference_id: appointment.regn_no,
    data: { regn_no: appointment.regn_no, starts_at: appointment.starts_at.toISOString() }
  })));
}

function startAppointmentReminderScheduler() {
  let running = false;
  return cron.schedule('* * * * *', async () => {
    if (running) return;
    running = true;

    try {
      const now = new Date();
      const appointments = Appointment.find({
        status: { $nin: ['Cancelled', 'Rejected'] },
        $or: [
          { starts_at: { $gt: now, $lte: new Date(+now + 30 * MINUTE) } },
          { meeting_type: 'online', has_google_meet: true,
            starts_at: { $lte: now }, ends_at: { $gt: now } }
        ]
      }).lean().cursor();

      for await (const appointment of appointments) {
        try {
          const users = await appointmentParticipants(appointment);
          const remaining = appointment.starts_at - Date.now();
          if (remaining > 0) {
            await remindParticipants(appointment, users, remaining <= 10 * MINUTE ? 10 : 30);
          }
          if (appointment.meeting_type === 'online' && appointment.has_google_meet &&
              remaining <= MEET_RELEASE_MS && appointment.ends_at > new Date()) {
            await notifyLinkAvailable(appointment, users);
          }
        } catch (error) {
          console.error('Appointment reminder failed:', error.message);
        }
      }
    } catch (error) {
      console.error('Appointment reminder scheduler failed:', error.message);
    } finally {
      running = false;
    }
  });
}

module.exports = startAppointmentReminderScheduler;
