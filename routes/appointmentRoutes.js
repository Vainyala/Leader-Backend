const express = require('express');
const jwt = require('jsonwebtoken');
const router = express.Router();
const controller = require('../controllers/appointmentController');
const AppOwner = require('../models/AppOwner');
const User = require('../models/User');
const CryptoService = require('../services/cryptoService');

router.get('/admin/google-meet/callback', controller.completeGoogleMeetConnection);

router.use(async (req, res, next) => {
  const key = req.get('x-app-key');
  const token = /^Bearer (\S+)$/i.exec(req.get('authorization') || '')?.[1];
  if (!key || !token) return res.status(401).json({ message: 'App key and login required' });

  let identity;
  try {
    identity = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ message: 'Invalid or expired login' });
  }
  if (typeof identity?.userId !== 'string' || !/^[a-f\d]{24}$/i.test(identity.userId)) {
    return res.status(401).json({ message: 'Invalid login' });
  }

  try {
    const [owner, user] = await Promise.all([
      AppOwner.findOne({ app_key: key }),
      User.findById(identity.userId).select('-password -email_otp')
    ]);
    if (!owner || !user ||
        CryptoService.decrypt(owner.client_regd_mobile_no) !== user.leader_regd_mobile_no) {
      return res.status(403).json({ message: 'Account does not belong to this leader' });
    }
    const statusError = User.getAccountStatusError(user);
    if (statusError) return res.status(403).json(statusError);

    req.user = user;
    req.appointmentOwnerId = owner._id;
    req.appointmentAdminEmail = CryptoService.decrypt(owner.client_regd_email).trim().toLowerCase();
    req.user_type = user.user_type === 'admin' &&
      req.appointmentAdminEmail === user.user_email_id.trim().toLowerCase()
      ? 'admin' : 'user';
    return next();
  } catch (err) {
    return next(err);
  }
});

router.post('/', controller.createAppointment);
router.get('/guests', controller.listEligibleGuests);
router.get('/admin/invites', controller.getAdminInvites);
router.get('/admin/google-meet', controller.getGoogleMeetConnection);
router.post('/admin/google-meet/connect', controller.beginGoogleMeetConnection);
router.patch('/admin/:regnNo/meeting', controller.updateAdminMeeting);
router.get('/search', controller.findAppointment);
router.get('/', controller.getAllAppointments);
router.put('/', controller.updateAppointment);
router.patch('/status', controller.updateStatus);
router.get('/join', controller.joinAppointment);
router.delete('/', controller.deleteAppointment);
router.get('/count', controller.countAllAppointments);
router.get('/countstatus', controller.countAllAppointmentsbyStatus);
router.get('/status', controller.getAllAppointments);

module.exports = router;
