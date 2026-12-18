const router = require('express').Router();
const validateAppKey = require('../middleware/validateAppKey');
const authenticate = require('../middleware/authenticate');
const multer = require('multer');
const controller = require('../controllers/leaderAboutController');
const joinMe = require('../controllers/joinMeApplicationController');

const uploadApplication = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: joinMe.MAX_ATTACHMENT_SIZE, fields: 1, fieldSize: 64 * 1024, files: 1 }
}).single('attachment');

router.post('/sections/:sectionId/applications', (req, res, next) => {
  if (!req.is('multipart/form-data')) {
    return res.status(415).json({ error: 'Use multipart/form-data for the application' });
  }
  return next();
});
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

router.get('/', controller.getAbout);
router.post('/sections', requireAdmin, controller.createSection);
router.patch('/sections/order', requireAdmin, controller.reorderSections);
router.get('/joinme/districts', joinMe.getDistricts);
router.get('/joinme/applications', joinMe.listApplications);
router.get('/joinme/applications/summary', requireAdmin, joinMe.getApplicationSummary);
router.get('/joinme/applications/:applicationId', joinMe.getApplication);
router.post('/joinme/applications/:applicationId/comments', requireAdmin, joinMe.addComment);
router.get('/joinme/applications/:applicationId/chat', joinMe.getChat);
router.post('/joinme/applications/:applicationId/chat', joinMe.sendChatMessage);
router.patch('/joinme/applications/:applicationId/status', requireAdmin, joinMe.updateApplicationStatus);
router.get('/joinme/applications/:applicationId/attachment', joinMe.downloadAttachment);
router.get('/sections/:sectionId/form', joinMe.requireJoinMeSection,
  joinMe.requireOpenApplicationCard, joinMe.getForm);
router.post('/sections/:sectionId/applications', joinMe.requireJoinMeSection,
  uploadApplication, joinMe.requireOpenApplicationCard, joinMe.submit);

module.exports = router;
