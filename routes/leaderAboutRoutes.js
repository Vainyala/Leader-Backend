const router = require('express').Router();
const validateAppKey = require('../middleware/validateAppKey');
const authenticate = require('../middleware/authenticate');
const multer = require('multer');
const controller = require('../controllers/leaderAboutController');
const joinMe = require('../controllers/joinMeApplicationController');
const voice = require('../controllers/joinMeVoiceCallController');

const uploadApplication = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: joinMe.MAX_ATTACHMENT_SIZE, fields: 1, fieldSize: 64 * 1024, files: 1 }
}).single('attachment');

// Check the submission content type before processing form data or an attachment.
router.post('/sections/:sectionId/applications', (req, res, next) => {
  if (!req.is('multipart/form-data')) {
    return res.status(415).json({ error: 'Use multipart/form-data for the application' });
  }
  return next();
});

// Keep private comment and chat text out of the request body logged during authentication.
router.post(['/joinme/applications/:applicationId/comments', '/joinme/applications/:applicationId/chat'],
  (req, res, next) => {
    const { message, ...identity } = req.body ?? {};
    req.joinMeMessage = message;
    req.body = identity;
    return next();
  });

router.use(validateAppKey.readAdminIdentity, validateAppKey, authenticate, (req, res, next) => {
  if (req.client_regd_mobile_no !== req.user.leader_regd_mobile_no) {
    return res.status(403).json({ error: 'App key does not belong to this leader.' });
  }
  return next();
});

function requireAdmin(req, res, next) {
  if (req.user_type !== 'admin' || req.user.user_type !== 'admin') {
    return res.status(403).json({ error: 'Admin access is required.' });
  }
  return next();
}

// GET /api/aboutus — List Home or Join Me sections and their media cards.
router.get('/', controller.getAbout);
// POST /api/aboutus/sections — Let the leader's admin create a Home or Join Me section.
router.post('/sections', requireAdmin, controller.createSection);
// PATCH /api/aboutus/sections/order — Let the admin reorder sections on the chosen screen.
router.patch('/sections/order', requireAdmin, controller.reorderSections);
// GET /api/aboutus/joinme/districts — List districts for the form's selected state.
router.get('/joinme/districts', joinMe.getDistricts);
// GET /api/aboutus/joinme/applications — List the user's submissions or all applications for the leader's admin.
router.get('/joinme/applications', joinMe.listApplications);
// GET /api/aboutus/joinme/applications/summary — Give the admin application counts by card and status.
router.get('/joinme/applications/summary', requireAdmin, joinMe.getApplicationSummary);
// GET /api/aboutus/joinme/applications/:applicationId — Read one application as its submitter or the leader's admin.
router.get('/joinme/applications/:applicationId', joinMe.getApplication);
// POST /api/aboutus/joinme/applications/:applicationId/calls — Start a call and save an in-app invitation.
router.post('/joinme/applications/:applicationId/calls', requireAdmin, voice.start);
// GET /api/aboutus/joinme/calls/incoming — Find the signed-in user's current ringing call.
router.get('/joinme/calls/incoming', voice.incoming);
// GET /api/aboutus/joinme/calls/:callId — Let either participant check the call status.
router.get('/joinme/calls/:callId', voice.requireCall, voice.get);
// POST /api/aboutus/joinme/calls/:callId/join — Let the applicant join the waiting call directly.
router.post('/joinme/calls/:callId/join', voice.requireCall, voice.join);
// PATCH /api/aboutus/joinme/calls/:callId — Let the applicant accept or decline, or either participant hang up.
router.patch('/joinme/calls/:callId', voice.requireCall, voice.update);
// GET /api/aboutus/joinme/calls/:callId/voice-token — Give a participant a short-lived audio token after acceptance.
router.get('/joinme/calls/:callId/voice-token', voice.requireCall, voice.voiceToken);
// POST /api/aboutus/joinme/applications/:applicationId/comments — Save an admin note and notify the submitter.
router.post('/joinme/applications/:applicationId/comments', requireAdmin, joinMe.addComment);
// GET /api/aboutus/joinme/applications/:applicationId/chat — Read the application chat history.
router.get('/joinme/applications/:applicationId/chat', joinMe.getChat);
// POST /api/aboutus/joinme/applications/:applicationId/chat — Send a message after the admin starts the chat.
router.post('/joinme/applications/:applicationId/chat', joinMe.sendChatMessage);
// PATCH /api/aboutus/joinme/applications/:applicationId/status — Let the admin shortlist, hire, or reject an applicant.
router.patch('/joinme/applications/:applicationId/status', requireAdmin, joinMe.updateApplicationStatus);
// GET /api/aboutus/joinme/applications/:applicationId/attachment — Download a shortlisted or hired application's attachment.
router.get('/joinme/applications/:applicationId/attachment', joinMe.downloadAttachment);
// GET /api/aboutus/sections/:sectionId/form — Load the form and Self or Other defaults for an application.
router.get('/sections/:sectionId/form', joinMe.requireJoinMeSection,
  joinMe.requireOpenApplicationCard, joinMe.getForm);
// POST /api/aboutus/sections/:sectionId/applications — Submit a Self or Other application with an optional file.
router.post('/sections/:sectionId/applications', joinMe.requireJoinMeSection,
  uploadApplication, joinMe.requireOpenApplicationCard, joinMe.submit);

module.exports = router;
