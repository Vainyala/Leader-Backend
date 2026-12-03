const User = require('../models/User');
const { FcmTokenOwner } = require('../models/Notification');

exports.saveFcmToken = async (req, res) => {

  try {

    const {
      leader_regd_mobile_no,
      user_email_id,
      fcm_token
    } = req.body;
    if (
      !leader_regd_mobile_no ||
      !user_email_id ||
      typeof fcm_token !== 'string' ||
      !fcm_token.trim()
    ) {
      return res.status(400).json({
        success: false,
        message:
          'leader_regd_mobile_no, user_email_id and fcm_token are required'
      });
    }

    if (req.client_regd_mobile_no !== req.user.leader_regd_mobile_no) {
      return res.status(403).json({ success: false, message: 'App key does not belong to this leader' });
    }

    const token = fcm_token.trim();
    await FcmTokenOwner.updateOne(
      { _id: token },
      { $set: { user_id: req.user._id } },
      { upsert: true }
    );

    const user =
      await User.findOneAndUpdate(

        {
          _id: req.user._id,
          leader_regd_mobile_no: req.user.leader_regd_mobile_no
        },

        {
          $set: {
            fcm_token: token
          }
        },

        {
          new: true
        }

      );

    if (!user) {

      return res.status(404).json({
        success: false,
        message: 'User not found'
      });

    }

    return res.status(200).json({
      success: true,
      message: 'FCM token saved successfully'
    });

  } catch (err) {

    console.error(
      'saveFcmToken error:',
      err
    );

    return res.status(500).json({
      success: false,
      message: err.message
    });

  }

};






// const User = require('../models/User');

// exports.saveFcmToken = async (req, res) => {
//   try {
//     const { user_email_id, fcm_token } = req.body;

//     if (!user_email_id || !fcm_token) {
//       return res.status(400).json({
//         success: false,
//         message: "user_email_id and fcm_token required"
//       });
//     }

//     await User.findOneAndUpdate(
//       { user_email_id },
//       { fcm_token },
//       { new: true }
//     );

//     return res.status(200).json({
//       success: true,
//       message: "FCM token saved successfully"
//     });

//   } catch (err) {
//     return res.status(500).json({
//       success: false,
//       message: err.message
//     });
//   }
// };
