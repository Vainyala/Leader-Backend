const { createHash } = require('node:crypto');
const { Types } = require('mongoose');
const cron = require('node-cron');
const Appointment = require('../models/Appointment');
const User = require('../models/User');
const { notifyUser } = require('./notificationService');

const MINUTE = 60_000;

function reminderId(appointment, user, minutes) {
  const key = [appointment._id, user._id, appointment.starts_at.toISOString(), minutes].join(':');
  return new Types.ObjectId(createHash('sha256').update(key).digest('hex').slice(0, 24));
}

async function remindParticipants(appointment, minutes) {
  const ids = [
    appointment.requested_by?.user_id,
    ...(appointment.guests ?? []).filter(guest => guest.status !== 'Rejected').map(guest => guest.user_id)
  ].filter(Boolean);
  const participants = ids.length || appointment.requested_by
    ? { _id: { $in: ids } }
    : { $or: [{ user_email_id: appointment.user_email_id }, { user_type: 'admin' }] };
  const users = await User.find({
    leader_regd_mobile_no: appointment.leader_regd_mobile_no,
    user_status: { $in: ['active', null] },
    ...participants
  }).select('_id leader_regd_mobile_no fcm_token');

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

function startAppointmentReminderScheduler() {
  let running = false;
  return cron.schedule('* * * * *', async () => {
    if (running) return;
    running = true;

    try {
      const now = new Date();
      const appointments = Appointment.find({
        starts_at: { $gt: now, $lte: new Date(+now + 30 * MINUTE) },
        status: { $nin: ['Cancelled', 'Rejected'] }
      }).lean().cursor();

      for await (const appointment of appointments) {
        if (appointment.starts_at <= new Date()) continue;
        const minutes = appointment.starts_at - now <= 10 * MINUTE ? 10 : 30;
        try {
          await remindParticipants(appointment, minutes);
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
