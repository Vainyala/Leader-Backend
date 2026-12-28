const mongoose = require('mongoose');
const LeaderCoordinates = require('./LeaderCoordinates');
const { getISTDate } = require('../utils/helperFunctions');
const { timelineWindow } = require('../utils/mediaTimeline');

const mediaTypes = ['Home', 'Highlights', 'AN', 'LN', 'PG', 'Journal', 'profileSummary', 'Book', 'Articles', 'UE', 'DL', 'VE', 'AS', 'AW', 'about', 'PE', 'PM'];
const mediaTypesByKey = new Map(mediaTypes.map(type => [type.toLowerCase(), type]));
function normalizeMediaType(value) {
  return typeof value === 'string' ? mediaTypesByKey.get(value.trim().toLowerCase()) : undefined;
}

const mediaCornerSchema = new mongoose.Schema(
  {
    leader_regd_mobile_no: {
      type: String,
      required: true
    },

    media_header: {
      type: String,
      required: true
    },

    media_narration: {
      type: String,
      required: true
    },

    media_url: {
      type: String,
      default: null
    },

    // Additional metadata used only for Book media.
    media_author: { type: String, default: undefined },
    media_content: { type: String, default: undefined },
    media_foreword: {
      type: [{
        writer_name: { type: String, default: null },
        writer_position: { type: String, default: null },
        date_written: { type: Date, default: null },
        writer_image: { type: String, default: null },
        writer_content: { type: String, default: null }
      }],
      default: undefined
    },

    media_type: {
      type: String,
      required: true,
      enum: mediaTypes,
      set: value => normalizeMediaType(value) ?? value
    },

    about_section_id: mongoose.Schema.Types.ObjectId,
    about_card_serial: Number,
    joinme_application: { type: Boolean, default: false },
    media_timeline: { type: Date, required: true, default: () => new Date(timelineWindow().today) },

    media_status: {
      type: String,
      enum: ['Active', 'Inactive', 'Expired'],
      default: 'Active',
      required: true
    },

    media_file: {
      // Most media types store one filename; Books store an array of filenames.
      type: mongoose.Schema.Types.Mixed,
      default: null
    },

    user_input: {
      type: String,
      enum: ['Yes', 'No'],
      default: 'No'
    },

    custom_text: {
      type: String,
      default: null
    },

    // NEW
    // Used only when user_input = Yes
    from_date: {
      type: Date,
      default: null
    },

    // NEW
    // Used only when user_input = Yes
    to_date: {
      type: Date,
      default: null
    },

    media_timestamp: {
      type: String,
      default: null
    }
  },
  {
    timestamps: {
      currentTime: getISTDate
    }
  }
);

mediaCornerSchema.index(
  { leader_regd_mobile_no: 1, about_section_id: 1, about_card_serial: 1 },
  { unique: true, partialFilterExpression: { media_type: 'about', about_card_serial: { $type: 'number' } } }
);
mediaCornerSchema.statics.normalizeMediaType = normalizeMediaType;
mediaCornerSchema.statics.mediaTypes = mediaTypes;

/**
 * Validate Media Corner before saving
 */
mediaCornerSchema.pre('save', async function (next) {
  try {

    // --------------------------------------------------
    // Check leader exists
    // --------------------------------------------------
    const exists = await LeaderCoordinates.findOne({
      leader_regd_mobile_no: this.leader_regd_mobile_no
    });

    if (!exists) {
      return next(
        new Error(
          `leader_regd_mobile_no ${this.leader_regd_mobile_no} not found in LeaderCoordinates`
        )
      );
    }


    // --------------------------------------------------
    // Normalize user_input
    // --------------------------------------------------
    if (this.user_input) {
      this.user_input =
        String(this.user_input).trim().toLowerCase() === 'yes'
          ? 'Yes'
          : 'No';
    }


    // --------------------------------------------------
    // If user_input = Yes
    // custom_text, from_date and to_date are required
    // --------------------------------------------------
    if (this.user_input === 'Yes') {

      if (
        !this.custom_text ||
        !this.custom_text.trim()
      ) {
        return next(
          new Error(
            'custom_text is required when user_input is Yes'
          )
        );
      }

      if (!this.from_date) {
        return next(
          new Error(
            'from_date is required when user_input is Yes'
          )
        );
      }

      if (!this.to_date) {
        return next(
          new Error(
            'to_date is required when user_input is Yes'
          )
        );
      }

      if (this.from_date > this.to_date) {
        return next(
          new Error(
            'from_date cannot be greater than to_date'
          )
        );
      }
    }


    // --------------------------------------------------
    // If user_input = No
    // date fields are not required
    // --------------------------------------------------
    if (this.user_input === 'No') {
      this.from_date = null;
      this.to_date = null;
      this.custom_text = null;
    }

    next();

  } catch (error) {
    next(error);
  }
});


module.exports = mongoose.model(
  'mediaCorner',
  mediaCornerSchema
);
















// const mongoose = require('mongoose');
// const LeaderCoordinates = require('./LeaderCoordinates');
// const {getISTDate} = require('../utils/helperFunctions'); // Get IST Date function

// const mediaCornerSchema = new mongoose.Schema({
//   leader_regd_mobile_no: { type: String, required: true },
//   media_header: String,
//   media_narration: String,
//   media_url: String,
//   media_type: String,
//   media_file: String,
//   user_input: { type: String, enum: ['Yes', 'No'], default: 'No' },   // NEW
//   custom_text: { type: String, default: null },                       // NEW (btn name)
//   media_timestamp: String,
// }, {
//   timestamps: { currentTime: getISTDate }
// });

// mediaCornerSchema.pre('save', async function (next) {
//   const exists = await LeaderCoordinates.findOne({ leader_regd_mobile_no: this.leader_regd_mobile_no });
//   if (!exists) {
//     return next(new Error(`leader_regd_mobile_no ${this.leader_regd_mobile_no} not found in LeaderCoordinates`));
//   }

//   // NEW: LN + user_input=yes requires a non-empty custom_text
//   if (this.media_type === 'LN' && this.user_input === 'yes' && (!this.custom_text || !this.custom_text.trim())) {
//     return next(new Error('custom_text is required when media_type is LN and user_input is yes'));
//   }

//   next();
// });
// module.exports = mongoose.model('mediaCorner', mediaCornerSchema);












