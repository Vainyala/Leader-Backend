// // models/User.js

const {getISTDate} = require('../utils/helperFunctions'); // Get IST Date function

const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  leader_regd_mobile_no: { type: String, required: true },
  user_email_id: { type: String, required: true },
  name: String,
  gender: { type: String, enum: ['male', 'female', 'transgender'], default: null },
  profession: { type: String, trim: true, default: null },
  mobile: String,
  profile_image: String,
  address: String,
  city: String,
  district: String,
  state: String,
  pincode: String,
  facebook: String,
  twitter: String,
  instagram: String,
  password: String,
  email_otp: String,
  user_type: { type: String, required: true, enum: ['admin', 'user'], default: 'user' },
  user_status: { type: String, enum: ['active', 'inactive', 'blocked'], default: 'active', required: true },
  user_status_reason: { type: String, default: null },
  user_status_changed_at: { type: Date, default: null },
  user_status_changed_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  isEmailVerified: { type: Boolean, default: false },
  isEmailOTPVerified: { type: Boolean, default: false },
  fcm_token: {type: String,default: null},
}, 
{
  timestamps: { currentTime: getISTDate }
});

// Compound unique index: email must be unique per leader
userSchema.index({ leader_regd_mobile_no: 1, user_email_id: 1 }, { unique: true });
userSchema.index({ fcm_token: 1 }, { partialFilterExpression: { fcm_token: { $type: 'string' } } });

userSchema.statics.getAccountStatusError = function (user) {
  const status = user.user_status ?? 'active';
  if (status === 'active') return null;

  return {
    user_status: status,
    message: status === 'inactive'
      ? 'Your account is inactive. Contact your admin or helpdesk.'
      : 'Your account is blocked. Contact your admin or helpdesk.'
  };
};

const User = mongoose.model('User', userSchema);

module.exports = User;

//user_status :-  active, inactive, blocked/suspended(permenently)
// in login if status is active then only login and if inactive then that can activate and suspended can't

// name, mobile, email, city some summary and one detailed get by id where full data and one excel download also where full data will also can downalod

//update status with reason, get all(summary), get by id(detailed)

// 2 notifications first simple msg where (short msg something 50 char) that something
// like to before bloack after nothing chnage block then also push notification sent 2 times ----- when any simple msg then and blocked thena also



// const {getISTDate} = require('../utils/helperFunctions'); // Get IST Date function

// const mongoose = require('mongoose');

// const userSchema = new mongoose.Schema({
//   leader_regd_mobile_no: { type: String, required: true },
//   user_email_id: { type: String, required: true },
//   name: String,
//   mobile: String,
//   profile_image: String,
//   address: String,
//   city: String,
//   district: String,
//   state: String,
//   pincode: String,
//   facebook: String,
//   twitter: String,
//   instagram: String,
//   password: String,
//   email_otp: String,
//   isEmailVerified: { type: Boolean, default: false },
//   isEmailOTPVerified: { type: Boolean, default: false },
//   fcm_token: {type: String,default: null},
// }, 
// {
//   timestamps: { currentTime: getISTDate }
// });

// // Compound unique index: email must be unique per leader
// userSchema.index({ leader_regd_mobile_no: 1, user_email_id: 1 }, { unique: true });

// const User = mongoose.model('User', userSchema);
// module.exports = User;
