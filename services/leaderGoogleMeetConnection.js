const { createHash, randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const Connection = require('../models/LeaderGoogleMeetConnection');
const AppOwner = require('../models/AppOwner');
const User = require('../models/User');
const CryptoService = require('./cryptoService');

const MEET_SCOPE = 'https://www.googleapis.com/auth/meetings.space.created';
const sha256 = value => createHash('sha256').update(value);

function fail(status, message) {
  throw Object.assign(new Error(message), { appointmentStatus: status });
}

function oauthConfig() {
  const {
    GOOGLE_MEET_CLIENT_ID: client_id,
    GOOGLE_MEET_CLIENT_SECRET: client_secret,
    GOOGLE_MEET_REDIRECT_URI: redirect_uri,
    GOOGLE_MEET_TOKEN_KEY: tokenKey
  } = process.env;
  let redirect;
  try {
    redirect = new URL(redirect_uri);
  } catch {
    fail(503, 'Configure GOOGLE_MEET_REDIRECT_URI on the server');
  }
  const local = redirect.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(redirect.hostname);
  if ((!local && redirect.protocol !== 'https:') || redirect.username || redirect.password ||
      redirect.search || redirect.hash || !client_id || !client_secret || !/^[a-f\d]{64}$/i.test(tokenKey ?? '')) {
    fail(503, 'Google Meet OAuth is not configured correctly on the server');
  }
  return { client_id, client_secret, redirect_uri, key: Buffer.from(tokenKey, 'hex') };
}

function seal(token, key, leader) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(leader));
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64');
}

function unseal(value, key, leader) {
  const data = Buffer.from(value, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  decipher.setAAD(Buffer.from(leader));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
}

async function exchange(config, params) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: config.client_id, client_secret: config.client_secret, ...params }),
    signal: AbortSignal.timeout(10000)
  });
  const tokens = await response.json();
  if (!response.ok || !tokens.access_token) {
    const error = new Error(`Google OAuth returned HTTP ${response.status}`);
    error.invalidGrant = tokens.error === 'invalid_grant';
    throw error;
  }
  return tokens;
}

async function begin({ leader, adminId, ownerId, googleEmail }) {
  const config = oauthConfig();
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const expires_at = new Date(Date.now() + 10 * 60_000);
  await Connection.updateOne({ _id: leader }, { $set: { pending: {
    state_hash: sha256(state).digest('hex'), verifier,
    expires_at, claimed: false, google_email: googleEmail, admin_id: adminId, owner_id: ownerId
  } } }, { upsert: true });

  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: config.client_id, redirect_uri: config.redirect_uri, response_type: 'code',
    scope: `openid email ${MEET_SCOPE}`, access_type: 'offline', prompt: 'consent',
    login_hint: googleEmail, state, code_challenge: sha256(verifier).digest('base64url'),
    code_challenge_method: 'S256'
  }).toString();
  return { authorization_url: url.href, expires_at };
}

async function complete({ state, code, error }) {
  if (typeof state !== 'string' || !/^[\w-]{43}$/.test(state)) {
    fail(400, 'Invalid Google connection request. Start again from LeaderApp.');
  }
  const config = oauthConfig();
  const stateHash = sha256(state).digest('hex');
  const connection = await Connection.findOneAndUpdate({
    'pending.state_hash': stateHash, 'pending.claimed': false, 'pending.expires_at': { $gt: new Date() }
  }, { $set: { 'pending.claimed': true } }, { new: true }).select('+pending.verifier').lean();
  if (!connection) fail(400, 'Google connection expired or was already used. Start again from LeaderApp.');
  const filter = { _id: connection._id, 'pending.state_hash': stateHash };
  const pending = connection.pending;
  try {
    if (error || typeof code !== 'string' || !code || code.length > 2048) {
      fail(400, 'Google authorization was not completed. Start again from LeaderApp.');
    }
    const [owner, admin] = await Promise.all([
      AppOwner.findById(pending.owner_id).lean(), User.findById(pending.admin_id).lean()
    ]);
    if (!owner || !admin || admin.user_type !== 'admin' || User.getAccountStatusError(admin) ||
        admin.leader_regd_mobile_no !== connection._id ||
        CryptoService.decrypt(owner.client_regd_mobile_no) !== connection._id ||
        CryptoService.decrypt(owner.client_regd_email).trim().toLowerCase() !== admin.user_email_id.trim().toLowerCase()) {
      fail(403, 'The LeaderApp admin authorization is no longer valid');
    }
    const tokens = await exchange(config, {
      grant_type: 'authorization_code', code, redirect_uri: config.redirect_uri,
      code_verifier: pending.verifier
    });
    if (!tokens.refresh_token || !tokens.scope?.split(' ').includes(MEET_SCOPE)) {
      fail(400, 'Allow Google Meet permission and authorize offline access');
    }
    const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error(`Google account lookup returned HTTP ${response.status}`);
    const profile = await response.json();
    if (!profile.sub || profile.email_verified !== true ||
        profile.email?.toLowerCase() !== pending.google_email) {
      fail(400, 'Select the Gmail address you entered in LeaderApp and try again');
    }
    const result = await Connection.updateOne(filter, {
      $set: {
        google_email: pending.google_email, google_subject: profile.sub, connected_at: new Date(),
        encrypted_refresh_token: seal(tokens.refresh_token, config.key, connection._id),
        reconnect_required: false
      },
      $unset: { pending: 1 }
    });
    if (!result.matchedCount) fail(409, 'A newer Google connection request was started. Use the latest link.');
    return { connected: true, google_email: pending.google_email };
  } catch (cause) {
    await Connection.updateOne(filter, { $unset: { pending: 1 } });
    if (cause.appointmentStatus) throw cause;
    console.warn('Google Meet connection failed:', cause.message);
    fail(503, 'Unable to connect to Google. Start again from LeaderApp.');
  }
}

async function status(leader) {
  const record = await Connection.findById(leader).select('google_email connected_at reconnect_required').lean();
  return {
    connected: Boolean(record?.connected_at && !record.reconnect_required),
    reconnect_required: Boolean(record?.reconnect_required),
    google_email: record?.google_email ?? null
  };
}

async function accessToken(leader) {
  const record = await Connection.findById(leader).select('+encrypted_refresh_token').lean();
  if (!record?.encrypted_refresh_token || record.reconnect_required) {
    fail(409, 'Connect this leader’s Google account before scheduling an online appointment');
  }
  const config = oauthConfig();
  try {
    const tokens = await exchange(config, {
      grant_type: 'refresh_token',
      refresh_token: unseal(record.encrypted_refresh_token, config.key, leader)
    });
    return tokens.access_token;
  } catch (error) {
    if (!error.invalidGrant) throw error;
    await Connection.updateOne({ _id: leader, encrypted_refresh_token: record.encrypted_refresh_token },
      { $set: { reconnect_required: true } });
    fail(409, 'Reconnect this leader’s Google account before scheduling an online appointment');
  }
}

module.exports = { begin, complete, status, accessToken };
