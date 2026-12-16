// const router = require('express').Router();
// const validateAppKey = require('../middleware/validateAppKey');
// const authenticate = require('../middleware/authenticate');
// const controller = require('../controllers/leaderContactDetailsController');

// router.use((req, res, next) => {
//   if (!req.get('x-app-key')) return res.status(401).json({ error: 'App key is required' });
//   return Promise.resolve(validateAppKey(req, res, next)).catch(next);
// });

// function requireLeaderAdmin(req, res, next) {
//   if (req.user_type !== 'admin' || req.user.user_type !== 'admin' ||
//       req.user.leader_regd_mobile_no !== req.client_regd_mobile_no) {
//     return res.status(403).json({ error: 'Admin access is required for this leader' });
//   }
//   return next();
// }

// router.get('/', controller.getContactDetails);
// router.post('/', authenticate, requireLeaderAdmin, controller.createContactDetails);
// router.put('/', authenticate, requireLeaderAdmin, controller.updateContactDetails);
// router.delete('/', authenticate, requireLeaderAdmin, controller.deleteContactDetails);

// module.exports = router;
