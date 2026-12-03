const express = require('express');
const router = express.Router();
const { saveFcmToken } = require('../controllers/fcmController');
const validateAppKey = require('../middleware/validateAppKey');
const authenticate = require('../middleware/authenticate');

router.post('/save-token', validateAppKey, authenticate, saveFcmToken);

module.exports = router;
