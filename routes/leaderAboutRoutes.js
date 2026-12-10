const router = require('express').Router();
const validateAppKey = require('../middleware/validateAppKey');
const authenticate = require('../middleware/authenticate');
const controller = require('../controllers/leaderAboutController');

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

module.exports = router;
