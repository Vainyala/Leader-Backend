const mailer = require('../config/mailer');

function emailPage() {
  const url = new URL(process.env.APPOINTMENT_APP_URL);
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('APPOINTMENT_APP_URL must be an HTTPS appointment page');
  }
  return url;
}

async function createSpace() {
  const { GOOGLE_MEET_CLIENT_ID, GOOGLE_MEET_CLIENT_SECRET, GOOGLE_MEET_REFRESH_TOKEN } = process.env;
  console.log('Creating Google Meet space with client ID:', GOOGLE_MEET_CLIENT_ID, 'secret:', GOOGLE_MEET_CLIENT_SECRET ? '***' : '(not set)', 'refresh token:', GOOGLE_MEET_REFRESH_TOKEN ? '***' : '(not set)');
  if (!GOOGLE_MEET_CLIENT_ID || !GOOGLE_MEET_CLIENT_SECRET || !GOOGLE_MEET_REFRESH_TOKEN) {
    throw new Error('Google Meet OAuth is not configured');
  }

  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: GOOGLE_MEET_CLIENT_ID,
      client_secret: GOOGLE_MEET_CLIENT_SECRET,
      refresh_token: GOOGLE_MEET_REFRESH_TOKEN,
      grant_type: 'refresh_token'
    }),
    signal: AbortSignal.timeout(10000)
  });
  if (!tokenResponse.ok) throw new Error(`Meet OAuth returned HTTP ${tokenResponse.status}`);
  const { access_token } = await tokenResponse.json();

  const response = await fetch('https://meet.googleapis.com/v2/spaces', {
    method: 'POST',
    headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      config: { accessType: 'RESTRICTED', entryPointAccess: 'CREATOR_APP_ONLY' }
    }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error(`Meet API returned HTTP ${response.status}`);
  const space = await response.json();
  if (!space.name || !space.meetingCode ||
      space.config?.entryPointAccess !== 'CREATOR_APP_ONLY' ||
      space.config?.accessType !== 'RESTRICTED') {
    throw new Error('Meet did not confirm the required access settings');
  }
  return { meet_space: space.name, meet_code: space.meetingCode };
}

async function emailInvite(user, appointment) {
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

module.exports = { createSpace, emailInvite, emailPage };
