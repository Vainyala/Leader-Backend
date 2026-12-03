const express = require('express');
const router = express.Router();
const controller = require('../controllers/appGrievCompController');
const authenticate = require('../middleware/authenticate');
const validateAppKey = require('../middleware/validateAppKey');
const { getRequestTypes, getLeaderRequestSettings } = require('../utils/leaderRequestTypes');

router.get('/request-types', validateAppKey, authenticate, (req, res) => {
  if (req.client_regd_mobile_no !== req.user.leader_regd_mobile_no) {
    return res.status(403).json({ message: 'App key does not belong to this leader' });
  }
  return res.json(getLeaderRequestSettings(req.is_member_of_parliament));
});

function checkRequestType(req, res, next) {
  if (req.client_regd_mobile_no !== req.user.leader_regd_mobile_no) {
    return res.status(403).json({ message: 'App key does not belong to this leader' });
  }

  const allowedTypes = getRequestTypes(req.is_member_of_parliament);
  const requestType = req.method === 'POST' ? req.body.request_type : req.query.request_type;
  if (requestType === undefined && req.method === 'POST') {
    return res.status(400).json({ message: 'request_type is required' });
  }
  if (requestType !== undefined && !allowedTypes.includes(requestType)) {
    return res.status(403).json({ message: 'Request type is not enabled for this leader' });
  }

  req.requestTypeFilter = requestType ?? { $in: allowedTypes };
  return next();
}

router.post('/', validateAppKey, authenticate, checkRequestType, controller.createAppGrievComp);
router.get('/status', validateAppKey, authenticate, checkRequestType, controller.getAllAppGrievCompbyTypenStatus);
router.get('/search', validateAppKey, authenticate, checkRequestType, controller.findAppGrievComp);
router.get('/', validateAppKey, authenticate, checkRequestType, controller.getAllAppGrievComp);
router.put('/', validateAppKey, authenticate, controller.updateAppGrievComp);
router.delete('/', validateAppKey, authenticate, controller.deleteAppGrievComp);
router.get('/count', validateAppKey, authenticate, checkRequestType, controller.countAllAppGrievComp);
router.get('/countstatus', validateAppKey, authenticate, checkRequestType, controller.countAllAppGrievCompbyStatus);


module.exports = router;
