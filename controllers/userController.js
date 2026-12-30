const { formatISTTimestamps } = require('../utils/timeFormatter');
const User = require('../models/User');
const Profession = require('../models/Profession');
const logger = require('../utils/logger');
const bcrypt = require('bcryptjs'); //  For Change Password --- Hashing
const sendEmailOTP = require('../utils/sendOTP');
const mongoose = require('mongoose');
const { pipeline } = require('node:stream/promises');
const notificationService = require('../services/notificationService');

// View Profile
exports.viewProfile = async (req, res) => {

  //console.log("viewProfile: Headers:", req.headers);
  console.log("viewProfile: Request Query Params:", req.query);
  const { leader_regd_mobile_no, user_email_id } = req.query;

  const requestId = req.requestId || 'N/A';
  const hostUrl = `${process.env.HOST_URL}`;
    
  logger.info(`[${requestId}] viewProfile(User) of: ${user_email_id} of: ${leader_regd_mobile_no}`);
  logger.debug(`[${requestId}] Host URL resolved as: ${hostUrl}`);
  logger.info(`[${requestId}] Host URL resolved as: ${hostUrl}`);

  try {
    const userId = req.user.id; // Set by JWT middleware

    const user = await User.findById(userId).select('-password');
    if (!user) return res.status(404).json({ message: 'User not found' });

/*
    const formattedData = formatISTTimestamps(user);
    res.status(200).json({ formattedData });
  } catch (err) {
    console.error('View Profile Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
*/
      const { profile_image, _id: recordId } = user;
  
      if (profile_image) {
        user.profile_image = `${hostUrl}/profile/${profile_image}`;
        logger.debug(`[${requestId}] Member image URL constructed: ${user.profile_image}`);
        logger.info(`[${requestId}] Member image URL constructed: ${user.profile_image}`);
      } else {
        logger.warn(`[${requestId}] No member image found for record ID: ${recordId}`);
      }
  
      logger.info(`[${requestId}] Successfully fetched User Profile Data for ${leader_regd_mobile_no}`);
      const formattedData = formatISTTimestamps(user);
  
      res.status(200).json({ user_profile: formattedData });
      
    } catch (error) {
      logger.error(`[${requestId}] Error fetching profile: ${error.message}`, { stack: error.stack });
      return next(error);
    }
};

// Edit Profile :   POST & PUT Methods -- Both
exports.editProfile = async (req, res, next) => {

  //console.log("editProfile: Headers:", req.headers);
  console.log("editProfile: Body:", req.body);
  
  // const user_email_id = req.body.email;  // Non-Editable as it is used as Login Id
  
  try {
    const userId = req.user.id;

    const updates = {
      mobile: req.body.mobile,
      address: req.body.address,
      city: req.body.city,
      district: req.body.district,
      state: req.body.state,
      pincode: req.body.pincode,
      facebook: req.body.facebook,
      twitter: req.body.twitter,
      instagram: req.body.instagram
    };

    if (req.file) {
      updates.profile_image = req.file.filename;
    }

    const updatedUser = await User.findByIdAndUpdate(userId, updates, {
      new: true,
      runValidators: true
    }).select('-password');

    const formattedData = formatISTTimestamps(updatedUser);
    res.status(200).json({
      message: 'Profile updated successfully',
      user: formattedData
    });
  } catch (err) {
    console.error('Edit Profile Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};


// 29/10/2025
// Change Password :   PUT Methods 
exports.changePassword = async (req, res, next) => {

  console.log("changePassword: Body:", req.body);
  
  try {
    const userId = req.user.id;
    console.log("changePassword: userId received from authenticate.js: ", userId);
    const { user_email_id, opassword, npassword } = req.body;
    const email = user_email_id;

   console.log('user_email_id from req.body: ', email);

    const user = await User.findOne({ user_email_id });
    
    if (!user ) return res.status(400).json({ message: 'User not found or not verified' });

    const isMatch = await bcrypt.compare(opassword, user.password);
    if (!isMatch) return res.status(401).json({ message: 'Incorrect old password' });

    const hashedPassword = await bcrypt.hash(npassword, 10);
    const updates = {
       password: hashedPassword
    };

    const updatedUser = await User.findByIdAndUpdate(userId, updates, {
      new: true,
      runValidators: true
    });

    if (updatedUser) {
      res.status(200).json({
        message: 'Password changed successfully',
      });
    } else {
      return res.status(401).json({ message: 'Alert! Password change failed, please retry.' });
    }
  } catch (err) {
    console.error('Change Password Error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

// 02/11/2025
// To get User Document URL

// View Profile
exports.viewProfileDocument = async (req, res) => {

  console.log("viewProfileDocument: Request Query Params:", req.query);
  const { leader_regd_mobile_no, user_email_id } = req.query;

  const requestId = req.requestId || 'N/A';
  const hostUrl = `${process.env.HOST_URL}`;
    
  logger.info(`[${requestId}] viewProfile(User) of: ${user_email_id} of: ${leader_regd_mobile_no}`);
  logger.debug(`[${requestId}] Host URL resolved as: ${hostUrl}`);
  logger.info(`[${requestId}] Host URL resolved as: ${hostUrl}`);

  try {
    const userId = req.user.id; // Set by JWT middleware

    const user = await User.findById(userId).select('-password');
    if (!user) return res.status(404).json({ message: 'User not found' });

      const { profile_doc, _id: recordId } = user;
  
      if (profile_doc) {
        user.profile_doc = `${hostUrl}/profile/${profile_doc}`;
        logger.debug(`[${requestId}] Member image URL constructed: ${user.profile_doc}`);
        logger.info(`[${requestId}] Member image URL constructed: ${user.profile_doc}`);
      } else {
        logger.warn(`[${requestId}] No member image found for record ID: ${recordId}`);
      }
  
      logger.info(`[${requestId}] Successfully fetched User Profile Data for ${leader_regd_mobile_no}`);
      const formattedData = formatISTTimestamps(user);
  
      res.status(200).json({ user_profile: formattedData });
      
    } catch (error) {
      logger.error(`[${requestId}] Error fetching profile: ${error.message}`, { stack: error.stack });
      return next(error);
    }
};


//27/11/2025
 exports.verifyEmail = async (req, res) => {
  let status_code = 400;
  try {
        
    const regd_mobile_no = req.body.leader_regd_mobile_no; 
    const email = req.body.user_email_id;
    console.log('Request Body:', regd_mobile_no, ', ', email);

    if (!regd_mobile_no || !email) {
      return res.status(400).json({
         message: 'Missing Body Params: leader_regd_mobile_no / Email is required'
         });
    }

    const registeruser = await User.findOne({
      leader_regd_mobile_no : regd_mobile_no,
      user_email_id: email.toLowerCase().trim() 
    });

    if (!registeruser) {
      console.log("Email id not FOUND");
       res.status(401).json({ message: 'Email id not found', email });
    } else {
      registeruser.isEmailVerified = true;
      await registeruser.save();

      console.log('Email id verified successfully', email );
      res.status(201).json({ message: 'Email id verified successfully', email });
    }
  } catch (err) {
      console.error('Verify Email :', err);

      let message = err.message;

      if (err.code === 11000) {
        console.error('Error Code:', err.code, ' Error Message', err.message);
        status_code = 409;
        message = "Email Id already registered, please proceed to Login!";
      } 
      res.status(status_code).json({ message });
    }
};


// 26/11/2025

exports.sendOTP = async (req, res) => {
  console.log("sendOTP:  Req.body: ", req.body);

  try {
    const email = req.body.user_email_id;
    const regd_mobile_no = req.body.leader_regd_mobile_no;
console.log('Request Body:', regd_mobile_no, ', ', email);
    const email_otp = Math.floor(100000 + Math.random() * 900000).toString();

    if (!email || !regd_mobile_no) {
      return res.status(400).json({ message: 'Missing Body Params: Email and leader_regd_mobile_no are required' });
    }

    console.log("Searching for email:", `"${email}"`);
    console.log("Looking for email:", email);
    // const registeruser = await User.findOne({ user_email_id: email.toLowerCase().trim() });
    const registeruser = await User.findOne({
      leader_regd_mobile_no : regd_mobile_no,
      user_email_id: email.toLowerCase().trim() 
    });
    //const registeruser = await Registeruser.findOne({ email: new RegExp(`^${email}$`, 'i') });
    console.log("Found user:", registeruser);

    //const registeruser = await Registeruser.findOne({ email });
    
    if (!registeruser) {
      return res.status(404).json({ message: 'Email not found' });
    }

    if (!registeruser.isEmailVerified) {
      console.log('Alert! Email is not verified, Plz verify Email and then retry', email );
      return res.status(400).json({ message: 'Alert! Email is not verified, Plz verify Email and then retry' });
    } 
    
    console.log('sendOTP API: isEmailVerified: ', registeruser.isEmailVerified);

    // Update email_otp in database
    registeruser.email_otp = email_otp;
    registeruser.isEmailVerified = false; // Set to disable recalling of send otpp api
    await registeruser.save();

    console.log("Email OTP updated: ", email_otp);

    await sendEmailOTP(email, email_otp);
    res.status(200).json({ message: "OTP sent to email successfully" });
  } catch (err) {
    console.error('send Email OTP Error:', err);
    res.status(400).json({ error: err.message });
  }
};


//Verify email otp durimng Forgot Password

exports.verifyEmailOTP = async (req, res) => {
  try {
    const email = req.body.user_email_id;
    const otp = req.body.otp;
    const regd_mobile_no = req.body.leader_regd_mobile_no;
console.log('Request Body:', email, ', ', otp);
    if (!email || !regd_mobile_no || !otp) {
      return res.status(400).json({ 
        message: 'Missing Body Params: Email, leader_regd_mobile_no, and OTP are required' });
    }

    // const registeruser = await User.findOne( { user_email_id: email.toLowerCase().trim() });
const registeruser = await User.findOne({
      leader_regd_mobile_no : regd_mobile_no,
      user_email_id: email.toLowerCase().trim() 
    });

    if (!registeruser) {
      return res.status(404).json({ message: 'Email not found' });
    }

    if (!registeruser.email_otp) {
      console.log('Alert! Email OTP is not found, Plz call Send Email OTP API & retry', email );
      return res.status(400).json({ message: 'Alert! Email OTP is not found, Plz send email OTP and then retry' });
    }

    // Check OTP
    if (registeruser.email_otp !== otp) {
      return res.status(400).json({ message: 'Invalid OTP, Try again!' });
    }

    // Mark email otp verified as true = verified
    registeruser.isEmailOTPVerified = true;
    registeruser.email_otp = '1a2b3c'; // Update as null to disable recalling the api without sequence
    const result = await registeruser.save();
    if (result) {
          console.log('isEmailotpVerified set to true');
          res.status(200).json({
          message: 'Email OTP verified successfully!',
        });
      } else {
        console.log('isEmailotpVerified = true -- Failed to update in User DB');
        return res.status(400).json({ message: 'Internal Server Error, Try again!' });      
      }

  } catch (err) {
    console.error("Email OTP verification error:", err);
    res.status(500).json({ error: 'Internal server error' });
  }
};

exports.forgotPassword = async (req, res, next) => {
  try {
    const {
      user_email_id,
      leader_regd_mobile_no,
      npassword
    } = req.body;
console.log("forgotPassword: Body:", req.body);
    // Validate required parameters
    if (!user_email_id || !leader_regd_mobile_no || !npassword) {
      return res.status(400).json({
        message:
          'Email, leader_regd_mobile_no and new password are required'
      });
    }

    const email = user_email_id.toLowerCase().trim();
    const regd_mobile_no = String(leader_regd_mobile_no).trim();

    console.log('[FORGOT PASSWORD] Email:', email);
    console.log('[FORGOT PASSWORD] Requested Leader:', regd_mobile_no);

    // Find user registered under the specific leader
    const user = await User.findOne({
      user_email_id: email,
      leader_regd_mobile_no: regd_mobile_no
    });
console.log('[FORGOT PASSWORD] User found:', user);
    if (!user) {
      return res.status(400).json({
        message: 'User not found or not verified'
      });
    }

    console.log('[FORGOT PASSWORD] Matched User ID:', user._id);
    console.log(
      '[FORGOT PASSWORD] Matched Leader:',
      user.leader_regd_mobile_no
    );

    // Additional leader validation
    if (String(user.leader_regd_mobile_no).trim() !== regd_mobile_no) {
      return res.status(400).json({
        message: 'Leader mismatch'
      });
    }

    // Check OTP verification
    if (!user.isEmailOTPVerified) {
      return res.status(400).json({
        message:
          'Alert! Email OTP is not verified, Plz verify Email OTP and then retry'
      });
    }

    const hashedPassword = await bcrypt.hash(npassword, 10);

    // Update only the matched user and consume OTP verification
    const updatedUser = await User.findOneAndUpdate(
      {
        _id: user._id,
        user_email_id: email,
        leader_regd_mobile_no: regd_mobile_no,
        isEmailOTPVerified: true
      },
      {
        $set: {
          password: hashedPassword,
          isEmailOTPVerified: false,
          isEmailVerified: true,
          email_otp: null
        }
      },
      {
        new: true,
        runValidators: true
      }
    );

    if (!updatedUser) {
      return res.status(400).json({
        message: 'Password update failed, please retry'
      });
    }

    console.log(
      '[FORGOT PASSWORD] Password updated for User:',
      updatedUser._id
    );

    console.log(
      '[FORGOT PASSWORD] Password updated for Leader:',
      updatedUser.leader_regd_mobile_no
    );

    return res.status(200).json({
      message: 'Password updated successfully'
    });

  } catch (err) {
    console.error('[FORGOT PASSWORD] Error:', err.message);

    return res.status(500).json({
      message: 'Server error'
    });
  }
};

// Admin user management and Excel export.
const XML_ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

function row(values) {
  const cells = values.map((value) => {
    const text = value instanceof Date ? value.toISOString() : String(value ?? '');
    const escaped = text.replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
      .replace(/[&<>"]/g, (character) => XML_ENTITIES[character]);
    return `<Cell><Data ss:Type="String">${escaped}</Data></Cell>`;
  });
  return `<Row>${cells.join('')}</Row>\n`;
}

async function* excelWorkbook(columns, records) {
  yield '<?xml version="1.0" encoding="UTF-8"?>\n<?mso-application progid="Excel.Sheet"?>\n';
  yield '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">';
  yield '<Worksheet ss:Name="Users"><Table>\n';
  yield row(columns);
  for await (const record of records) {
    yield row(columns.map((column) => record[column]));
  }
  yield '</Table></Worksheet></Workbook>';
}

const SUMMARY = 'name mobile user_email_id profile_image city gender profession user_type user_status';
const DETAILS = [
  '_id', 'leader_regd_mobile_no', 'name', 'mobile', 'user_email_id', 'profile_image', 'gender', 'profession',
  'address', 'city', 'district', 'state', 'pincode', 'facebook', 'twitter', 'instagram',
  'user_type', 'user_status', 'user_status_reason', 'user_status_changed_at',
  'user_status_changed_by', 'isEmailVerified', 'isEmailOTPVerified', 'createdAt', 'updatedAt'
];
const STATUS_MESSAGES = {
  active: 'Your account has been reactivated by your admin.',
  inactive: 'Your account has been inactivated by your admin. Contact your admin or helpdesk.',
  blocked: 'Your account has been permanently blocked by your admin. Contact your admin or helpdesk.'
};

const leaderUsers = (req) => ({ leader_regd_mobile_no: req.user.leader_regd_mobile_no });
const moderationTarget = (req) => ({
  ...leaderUsers(req),
  _id: req.params.user_id,
  $or: [{ user_type: 'user' }, { user_type: { $exists: false } }]
});
const withStatus = (user) => ({
  ...user,
  profile_image: user.profile_image
    ? `${(process.env.HOST_URL || '').replace(/\/$/, '')}/profile/${user.profile_image}`
    : user.profile_image,
  user_type: user.user_type ?? 'user',
  user_status: user.user_status ?? 'active'
});

exports.listUsers = async (req, res, next) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    const filter = leaderUsers(req);
    const [total, users] = await Promise.all([
      User.countDocuments(filter),
      User.find(filter).select(SUMMARY).sort({ name: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean()
    ]);
    res.json({ total, page, limit, users: users.map(withStatus) });
  } catch (err) {
    next(err);
  }
};

exports.listProfessions = async (req, res, next) => {
  try {
    const professions = await Profession.find({}).select('name').sort({ name: 1 }).lean();
    return res.json({ professions: professions.map(({ name }) => name) });
  } catch (err) {
    return next(err);
  }
};

exports.getUser = async (req, res, next) => {
  try {
    const user = await User.findOne({ ...leaderUsers(req), _id: req.params.user_id }).select(DETAILS.join(' ')).lean();
    if (!user) return res.status(404).json({ message: 'User not found' });
    return res.json(withStatus(user));
  } catch (err) {
    next(err);
  }
};

exports.exportUsers = async (req, res, next) => {
  try {
    const cursor = User.find(leaderUsers(req)).select(DETAILS.join(' ')).sort({ name: 1, _id: 1 }).lean().cursor();
    async function* records() {
      for await (const user of cursor) yield withStatus(user);
    }
    res.attachment('users.xml').type('application/xml');
    await pipeline(excelWorkbook(DETAILS, records()), res);
  } catch (err) {
    next(err);
  }
};

exports.validateUserId = (req, res, next) => {
  if (!mongoose.isObjectIdOrHexString(req.params.user_id)) {
    return res.status(400).json({ message: 'Invalid user_id' });
  }
  return next();
};

exports.updateStatus = async (req, res, next) => {
  try {
    const requestedStatus = req.body.user_status ?? req.query.user_status;
    let status = typeof requestedStatus === 'string' ? requestedStatus.trim().toLowerCase() : '';
    if (['suspended', 'suspend'].includes(status)) status = 'blocked';
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
    if (!Object.hasOwn(STATUS_MESSAGES, status) || !reason || reason.length > 250) {
      return res.status(400).json({
        message: 'Use active, inactive, or blocked and provide a reason of 1 to 250 characters'
      });
    }

    const target = moderationTarget(req);
    const statusFilter = status === 'active'
      ? { user_status: 'inactive' }
      : { user_status: { $nin: [status, 'blocked', 'suspended', 'suspend'] } };
    const updated = await User.findOneAndUpdate(
      { ...target, ...statusFilter },
      { $set: {
        user_status: status,
        user_status_reason: reason,
        user_status_changed_at: new Date(),
        user_status_changed_by: req.user._id
      } },
      { new: true, runValidators: true }
    ).select('_id user_status user_status_reason user_status_changed_at user_status_changed_by leader_regd_mobile_no fcm_token');

    if (!updated) {
      const current = await User.findOne(target).select('user_status').lean();
      if (!current) return res.status(404).json({ message: 'User not found' });
      if ((current.user_status ?? 'active') === status) {
        return res.json({ user_id: current._id, user_status: status, changed: false });
      }
      const message = ['blocked', 'suspended', 'suspend'].includes(current.user_status)
        ? 'Permanently blocked accounts cannot be reactivated.'
        : 'The account status changed. Refresh and try again.';
      return res.status(409).json({ message });
    }

    const notification = await notificationService.notifyUser({
      user: updated,
      title: 'Account status updated',
      body: STATUS_MESSAGES[status],
      type: 'user_status',
      data: { user_status: status, reason }
    });
    return res.json({
      user_id: updated._id,
      user_status: updated.user_status,
      user_status_reason: updated.user_status_reason,
      user_status_changed_at: updated.user_status_changed_at,
      changed: true,
      notification_saved: Boolean(notification)
    });
  } catch (err) {
    next(err);
  }
};

exports.sendWarning = async (req, res, next) => {
  try {
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    if (!message || [...message].length > 50) {
      return res.status(400).json({ message: 'Warning must contain 1 to 50 characters' });
    }

    const user = await User.findOne(moderationTarget(req))
      .select('_id leader_regd_mobile_no fcm_token');
    if (!user) return res.status(404).json({ message: 'User not found' });

    const notification = await notificationService.notifyUser({
      user, title: 'Message from your admin', body: message, type: 'user_warning'
    });
    if (!notification) return res.status(503).json({ message: 'Warning could not be saved' });
    return res.status(201).json({ notification_id: notification._id });
  } catch (err) {
    next(err);
  }
};
