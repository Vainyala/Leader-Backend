const mongoose = require('mongoose');
const {getISTDate} = require('../utils/helperFunctions'); // Get IST Date function

const LeaderCoordinates = mongoose.model('LeaderCoordinates'); // Ensure this is registered

const contactusSchema = new mongoose.Schema({
  leader_regd_mobile_no: { type: String, unique: true },
  conti_office_title: { type: String, trim: true },
  const_off_address1: String,
  const_off_address2: String,
  const_off_address3: String,
  const_off_pincode: String,
  const_off_state: String,
  const_off_isd_code: String,
  const_off_std_code: String,
  const_off_tel_number1: String,
  const_off_mobile_number1: String,
  const_off_tel_number2: String,
  const_off_mobile_number2: String,
  const_off_emailid: String,            // Added on 30/11/2026 to generalize for non political leader
  capital_office_title: { type: String, trim: true },
  capital_off_address1: String,
  capital_off_address2: String,
  capital_off_address3: String,
  capital_off_pincode: String,
  capital_off_state: String,
  capital_off_isd_code: String,
  capital_off_std_code: String,
  capital_off_tel_number1: String,
  capital_off_mobile_number1: String,
  capital_off_tel_number2: String,
  capital_off_mobile_number2: String,   // Added on 30/11/2026 to generalize for non political leader
  capital_off_emailid: String,
  web_manager_office_title: { type: String, trim: true },
  web_manager_mobile_number: String,
  web_manager_emailid: String,
}, 
{
    timestamps: { currentTime: getISTDate }
});



// Pre-save hook to enforce referential integrity
contactusSchema.pre('save', async function (next) {
  const exists = await LeaderCoordinates.findOne({ leader_regd_mobile_no: this.leader_regd_mobile_no });
  if (!exists) {
    return next(new Error(`leader_regd_mobile_no ${this.leader_regd_mobile_no} not found in LeaderCoordinates`));
  }
  next();
});

module.exports = mongoose.model('Contactus', contactusSchema);

