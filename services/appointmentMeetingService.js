const MEET_RELEASE_MS = 15 * 60_000;
const googleConnection = require('./leaderGoogleMeetConnection');

async function meetApiError(response) {
  const payload = await response.json().catch(() => null);
  const error = payload?.error;
  const details = Array.isArray(error?.details) ? error.details : [];
  const labels = [
    error?.status,
    ...details.filter(detail => detail?.['@type'] === 'type.googleapis.com/google.rpc.ErrorInfo')
      .map(detail => detail.reason)
  ].filter(label => typeof label === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(label));
  const reason = [...new Set(labels)].join(', ');
  return new Error(`Meet API returned HTTP ${response.status}${reason ? ` (${reason})` : ''}`);
}

function emailPage() {
  const url = new URL(process.env.APPOINTMENT_APP_URL);
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('APPOINTMENT_APP_URL must be an HTTPS appointment page');
  }
  return url;
}

async function createSpace(leader) {
  const accessToken = await googleConnection.accessToken(leader);
  const response = await fetch('https://meet.googleapis.com/v2/spaces', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    // Use the connected account's Google Meet defaults for the pilot.
    body: JSON.stringify({}),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw await meetApiError(response);
  const space = await response.json();
  if (!space.name || !/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/i.test(space.meetingCode)) {
    throw new Error('Meet did not return a valid meeting space and code');
  }
  return {
    meet_space: space.name, meet_code: space.meetingCode,
    meet_link: `https://meet.google.com/${space.meetingCode}`
  };
}

async function emailInvite(user, appointment) {
  const mailer = require('../config/mailer');
  const page = emailPage();
  page.searchParams.set('regn_no', appointment.regn_no);
  page.searchParams.delete('rsvp');
  const links = [`Open in LeaderApp: ${page}`];
  for (const [label, status] of [['Yes', 'Accepted'], ['No', 'Rejected'], ['Maybe', 'Maybe']]) {
    page.searchParams.set('rsvp', status);
    links.push(`${label}: ${page}`);
  }
  await mailer.sendMail({
    from: process.env.EMAIL_USER,
    to: user.user_email_id,
    subject: `LeaderApp appointment invitation (${appointment.regn_no})`,
    text: [
      appointment.meeting_title,
      `Starts: ${appointment.starts_at.toISOString()}`,
      'Sign in to LeaderApp to confirm your response or join the meeting.',
      '',
      ...links
    ].join('\n')
  });
}

module.exports = { createSpace, emailInvite, emailPage, MEET_RELEASE_MS };
