const LeaderCoordinates = require('../models/LeaderCoordinates');

const fs = require('fs');
const path = require('path');

const logger = require('../utils/logger');
const { logFileChange } = require('../utils/auditLogger');

const mediaCorner = require('../models/mediaCorner');
const mongoose = require('mongoose');
const LeaderAbout = require('../models/LeaderAbout');
const AboutSerialTracker = require('../models/AboutSerialTracker');
const notificationService = require('../services/notificationService');
const { DAY_MS, parseMediaTimeline, timelineWindow, sortMedia, groupMediaHistory, legacyTimelineDate } =
  require('../utils/mediaTimeline');

const MAX_BOOK_MEDIA_FILES = 10;
const PASSPORT_ASPECT_RATIO = 35 / 45;

function parseBookForeword(value) {
  if (value === undefined || value === null || value === '') return [];
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!Array.isArray(parsed)) throw new Error('media_foreword must be a JSON array.');
  return parsed;
}

function imageDimensions(filename) {
  const data = fs.readFileSync(filename);
  if (data.length >= 24 && data.toString('hex', 0, 8) === '89504e470d0a1a0a') {
    return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  }
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 < data.length) {
    if (data[offset] !== 0xff) { offset++; continue; }
    const marker = data[offset + 1];
    offset += 2;
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > data.length) return null;
    const length = data.readUInt16BE(offset);
    if (length < 2 || offset + length > data.length) return null;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
      return { height: data.readUInt16BE(offset + 3), width: data.readUInt16BE(offset + 5) };
    }
    offset += length;
  }
  return null;
}

function validatePassportWriterImage(file) {
  if (!file || !['image/jpeg', 'image/jpg', 'image/png'].includes(file.mimetype)) {
    throw new Error('Each writer_image must be one JPEG or PNG passport-size portrait image.');
  }
  const dimensions = imageDimensions(file.path);
  if (!dimensions?.width || !dimensions?.height) {
    throw new Error(`Could not read image dimensions for ${file.fieldname}. Upload a valid JPEG or PNG image.`);
  }
  const ratio = dimensions.width / dimensions.height;
  if (dimensions.width < 300 || dimensions.height < 380 || Math.abs(ratio - PASSPORT_ASPECT_RATIO) > 0.08) {
    throw new Error(`writer_image ${file.fieldname} must be a passport-size portrait (about 35:45 ratio, at least 300x380 pixels).`);
  }
}

function attachForewordImages(forewords, files = [], existing = [], { requireImages = false } = {}) {
  if (!Array.isArray(forewords)) throw new Error('media_foreword must be a JSON array.');
  if (forewords.length > 10) throw new Error('media_foreword supports up to 10 foreword writers.');
  const indexed = new Map();
  const repeated = [];
  for (const file of files) {
    const match = /^writer_image_(\d+)$/.exec(file.fieldname) ||
      /^media_foreword\[(\d+)\]\[writer_image\]$/.exec(file.fieldname);
    if (match) {
      const index = Number(match[1]);
      if (index >= forewords.length || indexed.has(index)) throw new Error(`Invalid or duplicate writer image field: ${file.fieldname}.`);
      indexed.set(index, file);
    } else if (file.fieldname === 'writer_image') {
      repeated.push(file);
    }
  }
  if (repeated.length && indexed.size) throw new Error('Use either repeated writer_image fields or indexed writer_image_0 fields, not both.');
  if (repeated.length > forewords.length) throw new Error('There cannot be more writer_image files than foreword entries.');
  return forewords.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`media_foreword[${index}] must be an object.`);
    const file = indexed.get(index) || repeated[index];
    if (file) validatePassportWriterImage(file);
    const writerImage = file?.filename || existing[index]?.writer_image || entry.writer_image || null;
    if (requireImages && !file) throw new Error(`Upload a passport-size writer_image for foreword entry ${index + 1}.`);
    return { ...entry, writer_image: writerImage };
  });
}

function filenamesOf(value) {
  return (Array.isArray(value) ? value : [value]).filter(filename => typeof filename === 'string' && filename && filename !== 'null');
}


/**
 * ============================================================
 * Helper: Delete media file from disk
 * ============================================================
 */
const deleteFile = (relativePath) => {

  if (!relativePath || relativePath === 'null') {
    return;
  }

  const fullPath = path.join(
    process.cwd(),
    'uploads',
    'media_corner',
    relativePath
  );

  if (fs.existsSync(fullPath)) {

    fs.unlinkSync(fullPath);

    logger.info(
      `Deleted media file: ${relativePath}`
    );
  }
};


/**
 * ============================================================
 * Helper: Normalize Yes / No
 * ============================================================
 */
const normalizeUserInput = (value) => {

  if (
    value &&
    String(value).trim().toLowerCase() === 'yes'
  ) {
    return 'Yes';
  }

  return 'No';
};

const isAboutType = value => mediaCorner.normalizeMediaType(value) === 'about';

function invalidMediaType(res) {
  return res.status(400).json({ error: 'Invalid media_type', allowed_media_types: mediaCorner.mediaTypes });
}

function isAboutLink(value) {
  if (value === undefined || value === null || value === '') return true;
  if (typeof value !== 'string') return false;
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/**
 * ============================================================
 * Helper: Start of day
 * ============================================================
 */
const mediaDayBoundary = (value, time) => {
  let day = value;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return date;
    day = new Date(date.getTime() + 19800000).toISOString().slice(0, 10);
  }

  const utcDay = new Date(day);
  if (Number.isNaN(utcDay.getTime()) || utcDay.toISOString().slice(0, 10) !== day) {
    return new Date(NaN);
  }
  return new Date(`${day}T${time}+05:30`);
};

const startOfDay = (date) => mediaDayBoundary(date, '00:00:00.000');
const endOfDay = (date) => mediaDayBoundary(date, '23:59:59.999');


/**
 * ============================================================
 * CREATE MEDIA CORNER
 * ============================================================
 */
exports.createMediaCorner = async (req, res) => {

  const requestId = req.requestId || 'N/A';

  try {

    console.log(
      'createMediaCorner -> Request Body:',
      req.body
    );

    console.log(
      'createMediaCorner -> Request File:',
      req.file
    );


    const {
      leader_regd_mobile_no,
      media_header,
      media_narration,
      media_url,
      media_type,
      media_author,
      media_content,
      media_foreword,
      about_section_id,
      custom_text,
      user_input,
      from_date = req.body.form_date,
      to_date
    } = req.body;
    const canonicalType = mediaCorner.normalizeMediaType(media_type);
    if (!canonicalType) {
      if (req.file) deleteFile(req.file.filename);
      return invalidMediaType(res);
    }
    const mediaFiles = req.mediaFiles || (req.file ? [req.file] : []);
    let bookForeword = [];
    if (canonicalType === 'Book') {
      if (mediaFiles.length < 1 || mediaFiles.length > MAX_BOOK_MEDIA_FILES) {
        return res.status(400).json({ error: `Book media_file requires 1 to ${MAX_BOOK_MEDIA_FILES} uploaded files.` });
      }
      try {
        bookForeword = attachForewordImages(
          parseBookForeword(media_foreword),
          req.writerImageFiles || [],
          [],
          { requireImages: true }
        );
      } catch (error) {
        return res.status(400).json({ error: error.message });
      }
    } else if (mediaFiles.length > 1 || (req.writerImageFiles || []).length) {
      return res.status(400).json({ error: 'Multiple media_file and writer_image uploads are only supported for Book media_type.' });
    }
    const mediaTimeline = parseMediaTimeline(req.body.media_timeline);
    if (mediaTimeline === undefined || (mediaTimeline && +mediaTimeline > timelineWindow().today)) {
      return res.status(400).json({ error: 'media_timeline must be a YYYY-MM-DD date up to today' });
    }


    // --------------------------------------------------------
    // Basic validation
    // --------------------------------------------------------
    if (
      !leader_regd_mobile_no ||
      !media_header ||
      !media_narration ||
      !media_type
    ) {

      return res.status(400).json({
        message:
          'Missing required parameters: leader_regd_mobile_no, media_header, media_narration and media_type'
      });
    }


    // --------------------------------------------------------
    // Role validation
    // --------------------------------------------------------
    console.log(
      'Role check:',
      req.user_type,
      'User ID:',
      req.user?.userId
    );

    if (req.user_type === 'user') {

      return res.status(403).json({
        status: 'error',
        message: 'Alert! Action forbidden'
      });
    }


    // --------------------------------------------------------
    // Normalize Yes / No
    // --------------------------------------------------------
    const normalizedUserInput =
      normalizeUserInput(user_input);

    const isAboutCard = isAboutType(media_type);
    if (isAboutCard && (!mongoose.isObjectIdOrHexString(about_section_id) ||
      !isAboutLink(media_url))) {
      if (req.file) deleteFile(req.file.filename);
      return res.status(400).json({
        error: 'About cards require about_section_id and an optional HTTP(S) media_url.'
      });
    }
    const about = isAboutCard && await LeaderAbout.findOne({
      _id: req.user.leader_regd_mobile_no, 'sections._id': about_section_id
    }, { 'sections.$': 1 }).lean();
    if (isAboutCard && !about?.sections?.length) {
      if (req.file) deleteFile(req.file.filename);
      return res.status(404).json({ error: 'About Us section not found for this leader.' });
    }
    const isJoinMe = about?.sections?.[0]?.section_type === 'joinme';
    if (isAboutCard && !isJoinMe && normalizedUserInput === 'Yes') {
      if (req.file) deleteFile(req.file.filename);
      return res.status(400).json({ error: 'Only Join Me About cards can enable Apply.' });
    }

    // --------------------------------------------------------
    // Validate Yes case
    // --------------------------------------------------------
    if (normalizedUserInput === 'Yes') {

      if (
        !isJoinMe && (!custom_text || !custom_text.trim())
      ) {

        return res.status(400).json({
          message:
            'custom_text is required when user_input is Yes'
        });
      }


      if (!from_date || !to_date) {

        return res.status(400).json({
          message:
            'from_date and to_date are required when user_input is Yes'
        });
      }


      const fromDate = startOfDay(from_date);
      const toDate = endOfDay(to_date);


      if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
        return res.status(400).json({ error: 'from_date and to_date must be valid dates' });
      }

      if (fromDate > toDate) {

        return res.status(400).json({
          message:
            'from_date cannot be greater than to_date'
        });
      }
    }


    // --------------------------------------------------------
    // Check leader exists
    // --------------------------------------------------------
    const exists = await LeaderCoordinates.findOne({
      leader_regd_mobile_no
    });

    console.log(
      'Leader Master Record:',
      exists
    );


    if (!exists) {

      logger.warn(
        `[${requestId}] Create failed: Leader not found ${leader_regd_mobile_no}`
      );

      return res.status(404).json({
        error:
          'Leader not found in master records'
      });
    }


    // --------------------------------------------------------
    // Uploaded file
    // --------------------------------------------------------
    const mediaFilePath = req.file
      ? req.file.filename
      : null;


    // --------------------------------------------------------
    // Prepare document
    // --------------------------------------------------------
    const mediaData = {

      leader_regd_mobile_no,

      media_header,

      media_narration,

      media_url:
        media_url || null,

      media_type: canonicalType,
      ...(canonicalType === 'Book' && {
        media_author: media_author || null,
        media_content: media_content || null,
        media_foreword: bookForeword
      }),
      ...(isJoinMe && normalizedUserInput === 'Yes' && { joinme_application: true }),
      media_timeline: mediaTimeline ?? new Date(timelineWindow().today),

      media_file: canonicalType === 'Book'
        ? mediaFiles.map(file => file.filename)
        : mediaFilePath,

      user_input:
        normalizedUserInput,

      custom_text:
        normalizedUserInput === 'Yes'
          ? (isJoinMe ? 'Apply' : custom_text.trim())
          : null,

      from_date:
        normalizedUserInput === 'Yes'
          ? startOfDay(from_date)
          : null,

      to_date:
        normalizedUserInput === 'Yes'
          ? endOfDay(to_date)
          : null
    };

    if (isAboutCard) {
      mediaData.about_section_id = about_section_id;
      mediaData.about_card_serial = await AboutSerialTracker.nextSerial(
        req.user.leader_regd_mobile_no, about_section_id
      );
    }

    // --------------------------------------------------------
    // Create Media Corner
    // --------------------------------------------------------
    const mediacorner =
      await mediaCorner.create(mediaData);


    logger.info(
      `[${requestId}] Media Corner created: ${mediacorner._id}`
    );


    // --------------------------------------------------------
    // Notify all users of this leader (saved + push)
    // --------------------------------------------------------
    notificationService.notifyLeaderUsers(req.user.leader_regd_mobile_no, {
      title: 'New Media Added',
      body: media_header,
      type: 'media',
      reference_id: mediacorner._id
    });


    // --------------------------------------------------------
    // Response
    // --------------------------------------------------------
    return res.status(201).json({

      message:
        'Media Corner data created successfully',

      data: mediacorner
    });


  } catch (error) {

    logger.error(
      `Media Corner creation error: ${error.message}`
    );


    // --------------------------------------------------------
    // If DB creation failed after file upload,
    // remove uploaded file.
    // --------------------------------------------------------
    if (req.file) {

      try {

        deleteFile(req.file.filename);

      } catch (fileError) {

        logger.error(
          `Failed to delete uploaded file after error: ${fileError.message}`
        );
      }
    }


    return res.status(500).json({

      error:
        'Media Corner data creation failed',

      details:
        error.message
    });
  }
};


/**
 * ============================================================
 * GET MEDIA CORNER
 *
 * Query parameters:
 *
 * leader_regd_mobile_no
 * media_type
 * status = latest / history
 *
 * ============================================================
 */
exports.getMediaCorner = async (req, res, next) => {

  const {
    leader_regd_mobile_no,
    media_type: requestedType,
    status = 'latest'
  } = req.query;
  const media_type = mediaCorner.normalizeMediaType(requestedType);
  if (!media_type) return invalidMediaType(res);
  // Canonical enum values contain letters only.
  const mediaTypeFilter = new RegExp(`^${media_type}$`, 'i');


  const requestId =
    req.requestId || 'N/A';


  const hostUrl =
    process.env.HOST_URL;

console.log("hostUrl", hostUrl);
  logger.info(
    `[${requestId}] getMediaCorner -> leader=${leader_regd_mobile_no}, media_type=${media_type}, status=${status}`
  );


  // --------------------------------------------------------
  // Validation
  // --------------------------------------------------------
  if (
    !leader_regd_mobile_no ||
    !media_type
  ) {

    return res.status(400).json({

      error:
        'Missing required parameters: leader_regd_mobile_no and/or media_type'
    });
  }


  // --------------------------------------------------------
  // Validate status
  // --------------------------------------------------------
  if (
    status !== 'latest' &&
    status !== 'history' &&
    status !== 'inactive'
  ) {

    return res.status(400).json({

      error:
        'Invalid status. Use latest, history or inactive'
    });
  }


  try {

    if (leader_regd_mobile_no !== req.client_regd_mobile_no) {
      return res.status(403).json({ error: 'App key does not belong to this leader' });
    }
    const isAdmin = req.user_type === 'admin' && req.user?.user_type === 'admin';
    const summary = req.query.view === 'summary';
    const respond = (media, total) => {
      res.set('X-Media-Type-Total', String(total));
      res.set('X-Total-Count', String(media.length));
      if (!summary) return res.json(media);
      return res.json({
        media_type,
        total_count: total,
        count: media.length,
        ...(status === 'history' ? { history: groupMediaHistory(media) } : { media })
      });
    };
    if (!isAdmin && status !== 'latest') {
      return respond([], 0);
    }

    const { from_date, to_date } = req.query;
    const now = new Date();
    const { today, latestStart, tomorrow } = timelineWindow(now);
    const effectiveDate = { $ifNull: ['$media_timeline', '$createdAt'] };
    const dateRange = (start, end) => ({
      $expr: { $and: [{ $gte: [effectiveDate, start] }, { $lt: [effectiveDate, end] }] }
    });
    const visibility = [];
    const history = {
      $or: [
        { $expr: { $lt: [effectiveDate, latestStart] } },
        { media_status: 'Expired' },
        { user_input: 'Yes', to_date: { $type: 'date', $lt: now } }
      ]
    };
    const query = { leader_regd_mobile_no, media_type: mediaTypeFilter, $and: [] };

    if (from_date !== undefined || to_date !== undefined) {
      const from = parseMediaTimeline(from_date);
      const to = parseMediaTimeline(to_date);
      if (!from || !to || from > to || to - from >= 30 * DAY_MS || +to > today) {
        return res.status(400).json({
          error: 'Provide from_date and to_date in YYYY-MM-DD format for up to 30 days ending today or earlier'
        });
      }
      query.$and.push(dateRange(from, new Date(+to + DAY_MS)));
    }

    if (status === 'latest') {
      query.$and.push({ $or: [
        { $and: [{ joinme_application: { $ne: true } }, dateRange(latestStart, tomorrow),
          { $nor: history.$or }] },
        { joinme_application: true, user_input: 'Yes', to_date: { $gte: now },
          media_status: { $ne: 'Expired' } }
      ] });
    } else if (status === 'history') {
      query.$and.push({ $or: [
        { joinme_application: { $ne: true }, ...history },
        { joinme_application: true, to_date: { $type: 'date', $lt: now } }
      ] });
    } else {
      query.media_status = 'Inactive';
    }

    if (!isAdmin) {
      // Older documents without media_status were active by default.
      visibility.push(
        { $or: [{ media_status: 'Active' }, { media_status: { $exists: false } }] },
        {
          $or: [
            { user_input: { $ne: 'Yes' }, joinme_application: { $ne: true } },
            { user_input: 'Yes', from_date: { $lte: now }, to_date: { $gte: now } }
          ]
        }
      );
      query.$and.push(...visibility);
    }

    if (query.$and.length === 0) {
      delete query.$and;
    }

    const [records, total] = await Promise.all([
      mediaCorner.find(query).sort({ createdAt: -1 }).lean(),
      mediaCorner.countDocuments({
        leader_regd_mobile_no, media_type: mediaTypeFilter, ...(visibility.length && { $and: visibility })
      })
    ]);


    // --------------------------------------------------------
    // Construct media URL
    // --------------------------------------------------------
    const updatedRecords =
      records.map((record) => {

        const obj = { ...record };
        obj.media_type = mediaCorner.normalizeMediaType(obj.media_type) ?? obj.media_type;
        obj.media_timeline ??= legacyTimelineDate(obj);


        const mediaFilenames = filenamesOf(obj.media_file);
        obj.media_file_url = mediaFilenames.length
          ? (Array.isArray(obj.media_file)
            ? mediaFilenames.map(filename => `${hostUrl}/media/${filename}`)
            : `${hostUrl}/media/${mediaFilenames[0]}`)
          : null;
        if (Array.isArray(obj.media_foreword)) {
          obj.media_foreword = obj.media_foreword.map(writer => ({
            ...writer,
            writer_image_url: writer.writer_image
              ? `${hostUrl}/media/${writer.writer_image}`
              : null
          }));
        }
      //  console.log("updatedRecords", updatedRecords);

        obj.is_date_expired =
          obj.user_input === 'Yes' && Boolean(obj.to_date && obj.to_date < now);
        obj.media_status = obj.is_date_expired ? 'Expired' : (obj.media_status || 'Active');

        return obj;
      });


    return respond(sortMedia(updatedRecords), total);


  } catch (error) {

    logger.error(
      `[${requestId}] Error fetching Media Corner: ${error.message}`,
      {
        stack: error.stack
      }
    );

    return next(error);
  }
};


/**
 * ============================================================
 * GET MEDIA CORNER IMAGE / VIDEO
 * ============================================================
 */
exports.getMediaCornerImage =
  (req, res, next) => {

    const filename =
      req.query.media_file;


    if (!filename) {

      return res.status(400).json({

        message:
          'media_file is required'
      });
    }


    const filePath =
      path.join(
        process.cwd(),
        'uploads',
        'media_corner',
        filename
      );


    console.log(
      'Media file path:',
      filePath
    );


    fs.access(
      filePath,
      fs.constants.F_OK,
      (err) => {

        if (err) {

          console.error(
            'Media file not found:',
            filePath
          );

          return res.status(404).json({

            message:
              'Media file not found or access denied'
          });
        }


        console.log(
          'Media file found:',
          filePath
        );


        const stream =
          fs.createReadStream(filePath);


        stream.on(
          'error',
          (streamError) => {

            console.error(
              'Error streaming media:',
              streamError.message
            );


            if (!res.headersSent) {

              return res.status(500).json({

                message:
                  'Error streaming media file'
              });
            }


            return next(streamError);
          }
        );


        stream.pipe(res);
      }
    );
  };


/**
 * ============================================================
 * UPDATE MEDIA CORNER
 * ============================================================
 */
exports.updateMediaCorner =
  async (req, res) => {

    try {

      const {
        id,
        user_input,
        custom_text,
        from_date = req.body.form_date,
        to_date,
        media_status
      } = req.body;


      if (!id) {

        return res.status(400).json({

          error:
            'Media Corner id is required'
        });
      }


      // ------------------------------------------------------
      // Role check
      // ------------------------------------------------------
      if (req.user_type === 'user') {

        return res.status(403).json({

          status: 'error',

          message:
            'Alert! Action forbidden'
        });
      }


      // ------------------------------------------------------
      // Find existing record
      // ------------------------------------------------------
      const existing =
        await mediaCorner.findOne({
          _id: id,
          leader_regd_mobile_no: req.user.leader_regd_mobile_no
        });


      if (!existing) {

        return res.status(404).json({

          error:
            'Media Data not found',

          id
        });
      }


      const updatePayload = {};
      if (Object.hasOwn(req.body, 'media_timeline')) {
        const mediaTimeline = parseMediaTimeline(req.body.media_timeline);
        if (mediaTimeline === undefined || (mediaTimeline && +mediaTimeline > timelineWindow().today)) {
          return res.status(400).json({ error: 'media_timeline must be a YYYY-MM-DD date up to today' });
        }
        updatePayload.media_timeline = mediaTimeline ?? new Date(timelineWindow().today);
      } else if (!existing.media_timeline) {
        updatePayload.media_timeline = legacyTimelineDate(existing);
      }
      const editableFields = ['media_header', 'media_narration', 'media_url', 'media_type', 'media_timestamp'];
      for (const field of editableFields) {
        if (Object.hasOwn(req.body, field)) updatePayload[field] = req.body[field];
      }
      if (Object.hasOwn(updatePayload, 'media_type')) {
        const canonicalType = mediaCorner.normalizeMediaType(updatePayload.media_type);
        if (!canonicalType) {
          if (req.file) deleteFile(req.file.filename);
          return invalidMediaType(res);
        }
        updatePayload.media_type = canonicalType;
      }

      const finalMediaType = updatePayload.media_type ?? existing.media_type;
      const mediaFiles = req.mediaFiles || (req.file ? [req.file] : []);
      const writerImageFiles = req.writerImageFiles || [];
      if (finalMediaType === 'Book') {
        if (mediaFiles.length > MAX_BOOK_MEDIA_FILES) {
          return res.status(400).json({ error: `Book media_file supports up to ${MAX_BOOK_MEDIA_FILES} uploaded files.` });
        }
        for (const field of ['media_author', 'media_content']) {
          if (Object.hasOwn(req.body, field)) updatePayload[field] = req.body[field] || null;
        }
        if (Object.hasOwn(req.body, 'media_foreword') || writerImageFiles.length) {
          try {
            const foreword = Object.hasOwn(req.body, 'media_foreword')
              ? parseBookForeword(req.body.media_foreword)
              : (existing.media_foreword || []);
            updatePayload.media_foreword = attachForewordImages(
              foreword,
              writerImageFiles,
              existing.media_foreword || []
            );
          } catch (error) {
            return res.status(400).json({ error: error.message });
          }
        }
      } else if (mediaFiles.length > 1 || writerImageFiles.length) {
        return res.status(400).json({ error: 'Multiple media_file and writer_image uploads are only supported for Book media_type.' });
      }

      const isAboutCard = existing.media_type === 'about';
      const isJoinMe = isAboutCard && Boolean(await LeaderAbout.exists({
        _id: req.user.leader_regd_mobile_no,
        sections: { $elemMatch: { _id: existing.about_section_id, section_type: 'joinme' } }
      }));
      const changesAboutLink = Object.hasOwn(req.body, 'about_section_id') &&
        String(existing.about_section_id) !== String(req.body.about_section_id);
      const changesAboutType = updatePayload.media_type !== undefined &&
        isAboutCard !== isAboutType(updatePayload.media_type);
      if (changesAboutLink || changesAboutType ||
        (isAboutCard && (!isAboutLink(updatePayload.media_url) ||
          (!isJoinMe && normalizeUserInput(user_input) === 'Yes')))) {
        if (req.file) deleteFile(req.file.filename);
        return res.status(400).json({ error: 'About cards keep their section and type. Only Join Me cards can enable Apply.' });
      }
      if (isAboutCard) updatePayload.media_type = 'about';

      if (media_status !== undefined) {
        if (typeof media_status !== 'string' ||
          !['active', 'inactive'].includes(media_status.trim().toLowerCase())) {
          return res.status(400).json({
            error: 'media_status must be Active or Inactive. Expiry is determined by date.'
          });
        }
        updatePayload.media_status =
          media_status.trim().toLowerCase() === 'active' ? 'Active' : 'Inactive';
      }

      // ------------------------------------------------------
      // Normalize user_input
      // ------------------------------------------------------
      const normalizedUserInput =
        normalizeUserInput(
          user_input !== undefined
            ? user_input
            : existing.user_input
        );


      updatePayload.user_input =
        normalizedUserInput;
      if (isJoinMe && normalizedUserInput === 'Yes') updatePayload.joinme_application = true;


      // ------------------------------------------------------
      // If Yes
      // ------------------------------------------------------
      if (normalizedUserInput === 'Yes') {

        const finalCustomText = isJoinMe ? 'Apply'
          : (custom_text !== undefined ? custom_text : existing.custom_text);


        const finalFromDate =
          from_date !== undefined
            ? from_date
            : existing.from_date;


        const finalToDate =
          to_date !== undefined
            ? to_date
            : existing.to_date;


        if (
          !finalCustomText ||
          !finalCustomText.trim()
        ) {

          return res.status(400).json({

            error:
              'custom_text is required when user_input is Yes'
          });
        }


        if (!finalFromDate || !finalToDate) {

          return res.status(400).json({

            error:
              'from_date and to_date are required when user_input is Yes'
          });
        }


        const fromDate =
          from_date === undefined ? finalFromDate : startOfDay(finalFromDate);


        const toDate =
          to_date === undefined ? finalToDate : endOfDay(finalToDate);


        if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
          return res.status(400).json({ error: 'from_date and to_date must be valid dates' });
        }

        if (fromDate > toDate) {

          return res.status(400).json({

            error:
              'from_date cannot be greater than to_date'
          });
        }


        updatePayload.custom_text =
          finalCustomText.trim();


        updatePayload.from_date =
          fromDate;


        updatePayload.to_date =
          toDate;
        if (isJoinMe && media_status === undefined && existing.media_status === 'Expired' &&
            to_date !== undefined && toDate >= new Date()) {
          updatePayload.media_status = 'Active';
        }
      }

      if (updatePayload.media_status === 'Active' &&
        normalizedUserInput === 'Yes' && updatePayload.to_date < new Date()) {
        return res.status(400).json({
          error: 'Provide a to_date of today or later to activate this media corner'
        });
      }

      // ------------------------------------------------------
      // If No
      // ------------------------------------------------------
      if (normalizedUserInput === 'No') {

        updatePayload.custom_text = null;

        updatePayload.from_date = null;

        updatePayload.to_date = null;
      }


      // ------------------------------------------------------
      // File handling
      // ------------------------------------------------------
      if (mediaFiles.length) {
        updatePayload.media_file = finalMediaType === 'Book'
          ? mediaFiles.map(file => file.filename)
          : mediaFiles[0].filename;
      } else {
        // Keep existing files when no replacement was uploaded.
        updatePayload.media_file = existing.media_file;
      }


      // ------------------------------------------------------
      // Update
      // ------------------------------------------------------
      const updatedMedia =
        await mediaCorner.findOneAndUpdate(

          {
            _id: id,
            leader_regd_mobile_no: req.user.leader_regd_mobile_no
          },

          { $set: updatePayload },

          {
            new: true,

            runValidators: true
          }
        );


      if (!updatedMedia) {
        return res.status(404).json({ error: 'Media Data not found', id });
      }

      // ------------------------------------------------------
      // Delete old file only after DB update
      // ------------------------------------------------------
      if (mediaFiles.length) {
        const retainedMediaFiles = new Set(filenamesOf(updatedMedia.media_file));
        for (const filename of filenamesOf(existing.media_file)) {
          if (!retainedMediaFiles.has(filename)) deleteFile(filename);
        }
      }
      if (updatePayload.media_foreword) {
        const retainedWriterImages = new Set(
          (updatedMedia.media_foreword || []).map(writer => writer.writer_image).filter(Boolean)
        );
        for (const writer of existing.media_foreword || []) {
          if (writer.writer_image && !retainedWriterImages.has(writer.writer_image)) deleteFile(writer.writer_image);
        }
      }


      // Notify all users of this leader (saved + push)
      notificationService.notifyLeaderUsers(req.user.leader_regd_mobile_no, {
        title: 'Media Updated',
        body: updatedMedia.media_header,
        type: 'media_update',
        reference_id: updatedMedia._id
      });


      return res.status(200).json({

        message:
          'Media Corner updated successfully',

        data:
          updatedMedia
      });


    } catch (error) {

      logger.error(
        `Media Corner update failed: ${error.message}`
      );


      return res.status(400).json({

        error:
          'Media Corner update failed',

        details:
          error.message
      });
    }
  };


/**
 * ============================================================
 * DELETE MEDIA CORNER
 * ============================================================
 */
exports.deleteMediaCornerImage =
  async (req, res, next) => {

    const {
      leader_regd_mobile_no,
      id
    } = req.query;


    const requestId =
      req.requestId || 'N/A';


    const userId =
      req.headers['x-user-id'] ||
      'anonymous';


    try {

      if (!id) {

        return res.status(400).json({

          error:
            'Media Corner id is required'
        });
      }


      // IMPORTANT:
      // findOneAndDelete gives us the actual document,
      // unlike deleteOne()
      const profile =
        await mediaCorner.findOneAndDelete({
          _id: id,
          leader_regd_mobile_no: req.user.leader_regd_mobile_no
        });


      if (!profile) {

        logger.warn(
          `[${requestId}] Media Corner not found for delete: ${id}`
        );


        return res.status(404).json({

          error:
            'Media Corner data not found'
        });
      }


      notificationService.notifyLeaderChange(
        profile.leader_regd_mobile_no,
        'a media corner item',
        'removed'
      );


      // ------------------------------------------------------
      // Delete physical file
      // ------------------------------------------------------
      const filesToDelete = [
        ...filenamesOf(profile.media_file),
        ...(profile.media_foreword || []).map(writer => writer.writer_image).filter(Boolean)
      ];
      if (filesToDelete.length) {
        for (const filename of new Set(filesToDelete)) {
          deleteFile(filename);
          await logFileChange({
            leader_regd_mobile_no: leader_regd_mobile_no || profile.leader_regd_mobile_no,
            action: 'Deleted',
            filename,
            field: 'media_file',
            requestId,
            userId
          });
        }
      } else {

        console.log(
          'No Media File found to delete'
        );
      }


      logger.info(
        `[${requestId}] Media Corner deleted: ${id}`
      );


      return res.status(200).json({

        message:
          'Media Corner data deleted'
      });


    } catch (error) {

      logger.error(
        `[${requestId}] Media Corner delete error: ${error.message}`
      );


      return next(error);
    }
  };










// const LeaderCoordinates = require('../models/LeaderCoordinates');

// const fs = require('fs');
// const path = require('path');

// const logger = require('../utils/logger');
// const { logFileChange } = require('../utils/auditLogger');

// const mediaCorner = require('../models/mediaCorner');
// const notificationService = require('../services/notificationService');


// /**
//  * ============================================================
//  * Helper: Delete media file from disk
//  * ============================================================
//  */
// const deleteFile = (relativePath) => {

//   if (!relativePath || relativePath === 'null') {
//     return;
//   }

//   const fullPath = path.join(
//     process.cwd(),
//     'uploads',
//     'media_corner',
//     relativePath
//   );

//   if (fs.existsSync(fullPath)) {

//     fs.unlinkSync(fullPath);

//     logger.info(
//       `Deleted media file: ${relativePath}`
//     );
//   }
// };


// /**
//  * ============================================================
//  * Helper: Normalize Yes / No
//  * ============================================================
//  */
// const normalizeUserInput = (value) => {

//   if (
//     value &&
//     String(value).trim().toLowerCase() === 'yes'
//   ) {
//     return 'Yes';
//   }

//   return 'No';
// };


// /**
//  * ============================================================
//  * Helper: Start of day
//  * ============================================================
//  */
// const startOfDay = (date) => {

//   const d = new Date(date);

//   d.setHours(0, 0, 0, 0);

//   return d;
// };


// /**
//  * ============================================================
//  * Helper: End of day
//  * ============================================================
//  */
// const endOfDay = (date) => {

//   const d = new Date(date);

//   d.setHours(23, 59, 59, 999);

//   return d;
// };


// /**
//  * ============================================================
//  * CREATE MEDIA CORNER
//  * ============================================================
//  */
// exports.createMediaCorner = async (req, res) => {

//   const requestId = req.requestId || 'N/A';

//   try {

//     console.log(
//       'createMediaCorner -> Request Body:',
//       req.body
//     );

//     console.log(
//       'createMediaCorner -> Request File:',
//       req.file
//     );


//     const {
//       leader_regd_mobile_no,
//       media_header,
//       media_narration,
//       media_url,
//       media_type,
//       custom_text,
//       user_input,
//       from_date,
//       to_date
//     } = req.body;


//     // --------------------------------------------------------
//     // Basic validation
//     // --------------------------------------------------------
//     if (
//       !leader_regd_mobile_no ||
//       !media_header ||
//       !media_narration ||
//       !media_type
//     ) {

//       return res.status(400).json({
//         message:
//           'Missing required parameters: leader_regd_mobile_no, media_header, media_narration and media_type'
//       });
//     }


//     // --------------------------------------------------------
//     // Role validation
//     // --------------------------------------------------------
//     console.log(
//       'Role check:',
//       req.user_type,
//       'User ID:',
//       req.user?.userId
//     );

//     if (req.user_type === 'user') {

//       return res.status(403).json({
//         status: 'error',
//         message: 'Alert! Action forbidden'
//       });
//     }


//     // --------------------------------------------------------
//     // Normalize Yes / No
//     // --------------------------------------------------------
//     const normalizedUserInput =
//       normalizeUserInput(user_input);


//     // --------------------------------------------------------
//     // Validate Yes case
//     // --------------------------------------------------------
//     if (normalizedUserInput === 'Yes') {

//       if (
//         !custom_text ||
//         !custom_text.trim()
//       ) {

//         return res.status(400).json({
//           message:
//             'custom_text is required when user_input is Yes'
//         });
//       }


//       if (!from_date || !to_date) {

//         return res.status(400).json({
//           message:
//             'from_date and to_date are required when user_input is Yes'
//         });
//       }


//       const fromDate = startOfDay(from_date);
//       const toDate = endOfDay(to_date);


//       if (fromDate > toDate) {

//         return res.status(400).json({
//           message:
//             'from_date cannot be greater than to_date'
//         });
//       }
//     }


//     // --------------------------------------------------------
//     // Check leader exists
//     // --------------------------------------------------------
//     const exists = await LeaderCoordinates.findOne({
//       leader_regd_mobile_no
//     });

//     console.log(
//       'Leader Master Record:',
//       exists
//     );


//     if (!exists) {

//       logger.warn(
//         `[${requestId}] Create failed: Leader not found ${leader_regd_mobile_no}`
//       );

//       return res.status(404).json({
//         error:
//           'Leader not found in master records'
//       });
//     }


//     // --------------------------------------------------------
//     // Uploaded file
//     // --------------------------------------------------------
//     const mediaFilePath = req.file
//       ? req.file.filename
//       : null;


//     // --------------------------------------------------------
//     // Prepare document
//     // --------------------------------------------------------
//     const mediaData = {

//       leader_regd_mobile_no,

//       media_header,

//       media_narration,

//       media_url:
//         media_url || null,

//       media_type,

//       media_file:
//         mediaFilePath,

//       user_input:
//         normalizedUserInput,

//       custom_text:
//         normalizedUserInput === 'Yes'
//           ? custom_text.trim()
//           : null,

//       from_date:
//         normalizedUserInput === 'Yes'
//           ? startOfDay(from_date)
//           : null,

//       to_date:
//         normalizedUserInput === 'Yes'
//           ? endOfDay(to_date)
//           : null
//     };


//     // --------------------------------------------------------
//     // Create Media Corner
//     // --------------------------------------------------------
//     const mediacorner =
//       await mediaCorner.create(mediaData);


//     logger.info(
//       `[${requestId}] Media Corner created: ${mediacorner._id}`
//     );


//     // --------------------------------------------------------
//     // Send notification
//     // --------------------------------------------------------
//     const User =
//       require('../models/User');


//     try {

//       const users = await User.find({

//         leader_regd_mobile_no:
//           leader_regd_mobile_no,

//         fcm_token: {
//           $exists: true,
//           $ne: null
//         }
//       });


//       for (const user of users) {

//         try {

//           await notificationService.sendNotification({

//             token: user.fcm_token,

//             title: 'New Media Added',

//             body: media_header,

//             type: 'media'
//           });

//         } catch (notificationError) {

//           logger.error(
//             `Notification failed for user ${user._id}: ${notificationError.message}`
//           );
//         }
//       }

//     } catch (notificationError) {

//       logger.error(
//         `Bulk notification failed: ${notificationError.message}`
//       );
//     }


//     // --------------------------------------------------------
//     // Response
//     // --------------------------------------------------------
//     return res.status(201).json({

//       message:
//         'Media Corner data created successfully',

//       data: mediacorner
//     });


//   } catch (error) {

//     logger.error(
//       `Media Corner creation error: ${error.message}`
//     );


//     // --------------------------------------------------------
//     // If DB creation failed after file upload,
//     // remove uploaded file.
//     // --------------------------------------------------------
//     if (req.file) {

//       try {

//         deleteFile(req.file.filename);

//       } catch (fileError) {

//         logger.error(
//           `Failed to delete uploaded file after error: ${fileError.message}`
//         );
//       }
//     }


//     return res.status(500).json({

//       error:
//         'Media Corner data creation failed',

//       details:
//         error.message
//     });
//   }
// };


// /**
//  * ============================================================
//  * GET MEDIA CORNER
//  *
//  * Query parameters:
//  *
//  * leader_regd_mobile_no
//  * media_type
//  * status = latest / history
//  *
//  * ============================================================
//  */
// exports.getMediaCorner = async (req, res, next) => {

//   const {
//     leader_regd_mobile_no,
//     media_type,
//     status = 'latest'
//   } = req.query;


//   const requestId =
//     req.requestId || 'N/A';


//   const hostUrl =
//     process.env.HOST_URL;


//   logger.info(
//     `[${requestId}] getMediaCorner -> leader=${leader_regd_mobile_no}, media_type=${media_type}, status=${status}`
//   );


//   // --------------------------------------------------------
//   // Validation
//   // --------------------------------------------------------
//   if (
//     !leader_regd_mobile_no ||
//     !media_type
//   ) {

//     return res.status(400).json({

//       error:
//         'Missing required parameters: leader_regd_mobile_no and/or media_type'
//     });
//   }


//   // --------------------------------------------------------
//   // Validate status
//   // --------------------------------------------------------
//   if (
//     status !== 'latest' &&
//     status !== 'history'
//   ) {

//     return res.status(400).json({

//       error:
//         'Invalid status. Use latest or history'
//     });
//   }


//   try {

//     const today =
//       startOfDay(new Date());


//     let query = {

//       leader_regd_mobile_no,

//       media_type
//     };


//     // ========================================================
//     // LATEST
//     // ========================================================
//     if (status === 'latest') {

//       query.$or = [

//         // ----------------------------------------------------
//         // Case 1:
//         // user_input = No
//         //
//         // Created date + 30 days
//         // ----------------------------------------------------
//         {
//           user_input: 'No',

//           $expr: {

//             $gte: [

//               {
//                 $dateAdd: {

//                   startDate: '$createdAt',

//                   unit: 'day',

//                   amount: 30
//                 }
//               },

//               today
//             ]
//           }
//         },


//         // ----------------------------------------------------
//         // Case 2:
//         // user_input = Yes
//         //
//         // Today must be between from_date and to_date
//         // ----------------------------------------------------
//         {
//           user_input: 'Yes',

//           from_date: {
//             $lte: endOfDay(new Date())
//           },

//           to_date: {
//             $gte: today
//           }
//         }
//       ];
//     }


//     // ========================================================
//     // HISTORY
//     // ========================================================
//     if (status === 'history') {

//       query.$or = [

//         // ----------------------------------------------------
//         // Case 1:
//         // user_input = No
//         //
//         // More than 30 days old
//         // ----------------------------------------------------
//         {
//           user_input: 'No',

//           $expr: {

//             $lt: [

//               {
//                 $dateAdd: {

//                   startDate: '$createdAt',

//                   unit: 'day',

//                   amount: 30
//                 }
//               },

//               today
//             ]
//           }
//         },


//         // ----------------------------------------------------
//         // Case 2:
//         // user_input = Yes
//         //
//         // to_date has already passed
//         // ----------------------------------------------------
//         {
//           user_input: 'Yes',

//           to_date: {
//             $lt: today
//           }
//         }
//       ];
//     }


//     // --------------------------------------------------------
//     // Latest date first
//     // --------------------------------------------------------
//     const records =
//       await mediaCorner
//         .find(query)
//         .sort({
//           createdAt: -1
//         });


//     if (
//       !records ||
//       records.length === 0
//     ) {

//       return res.status(200).json([]);
//     }


//     // --------------------------------------------------------
//     // Construct media URL
//     // --------------------------------------------------------
//     const updatedRecords =
//       records.map((record) => {

//         const obj =
//           record.toObject();


//         if (
//           obj.media_file &&
//           obj.media_file !== 'null'
//         ) {

//           obj.media_file_url =
//             `${hostUrl}/media/${obj.media_file}`;

//         } else {

//           obj.media_file_url =
//             null;
//         }


//         // ----------------------------------------------------
//         // Useful for frontend
//         // ----------------------------------------------------
//         if (obj.user_input === 'Yes') {

//           const todayStart =
//             startOfDay(new Date());

//           const toDate =
//             obj.to_date
//               ? startOfDay(obj.to_date)
//               : null;


//           obj.is_date_expired =
//             toDate
//               ? todayStart > toDate
//               : false;

//         } else {

//           obj.is_date_expired = false;
//         }


//         return obj;
//       });


//     return res.status(200).json(
//       updatedRecords
//     );


//   } catch (error) {

//     logger.error(
//       `[${requestId}] Error fetching Media Corner: ${error.message}`,
//       {
//         stack: error.stack
//       }
//     );

//     return next(error);
//   }
// };


// /**
//  * ============================================================
//  * GET MEDIA CORNER IMAGE / VIDEO
//  * ============================================================
//  */
// exports.getMediaCornerImage =
//   (req, res, next) => {

//     const filename =
//       req.query.media_file;


//     if (!filename) {

//       return res.status(400).json({

//         message:
//           'media_file is required'
//       });
//     }


//     const filePath =
//       path.join(
//         process.cwd(),
//         'uploads',
//         'media_corner',
//         filename
//       );


//     console.log(
//       'Media file path:',
//       filePath
//     );


//     fs.access(
//       filePath,
//       fs.constants.F_OK,
//       (err) => {

//         if (err) {

//           console.error(
//             'Media file not found:',
//             filePath
//           );

//           return res.status(404).json({

//             message:
//               'Media file not found or access denied'
//           });
//         }


//         console.log(
//           'Media file found:',
//           filePath
//         );


//         const stream =
//           fs.createReadStream(filePath);


//         stream.on(
//           'error',
//           (streamError) => {

//             console.error(
//               'Error streaming media:',
//               streamError.message
//             );


//             if (!res.headersSent) {

//               return res.status(500).json({

//                 message:
//                   'Error streaming media file'
//               });
//             }


//             return next(streamError);
//           }
//         );


//         stream.pipe(res);
//       }
//     );
//   };


// /**
//  * ============================================================
//  * UPDATE MEDIA CORNER
//  * ============================================================
//  */
// exports.updateMediaCorner =
//   async (req, res) => {

//     try {

//       const {
//         id,
//         user_input,
//         custom_text,
//         from_date,
//         to_date
//       } = req.body;


//       if (!id) {

//         return res.status(400).json({

//           error:
//             'Media Corner id is required'
//         });
//       }


//       // ------------------------------------------------------
//       // Role check
//       // ------------------------------------------------------
//       if (req.user_type === 'user') {

//         return res.status(403).json({

//           status: 'error',

//           message:
//             'Alert! Action forbidden'
//         });
//       }


//       // ------------------------------------------------------
//       // Find existing record
//       // ------------------------------------------------------
//       const existing =
//         await mediaCorner.findOne({
//           _id: id
//         });


//       if (!existing) {

//         return res.status(404).json({

//           error:
//             'Media Data not found',

//           id
//         });
//       }


//       const updatePayload = {
//         ...req.body
//       };


//       // ------------------------------------------------------
//       // Normalize user_input
//       // ------------------------------------------------------
//       const normalizedUserInput =
//         normalizeUserInput(
//           user_input !== undefined
//             ? user_input
//             : existing.user_input
//         );


//       updatePayload.user_input =
//         normalizedUserInput;


//       // ------------------------------------------------------
//       // If Yes
//       // ------------------------------------------------------
//       if (normalizedUserInput === 'Yes') {

//         const finalCustomText =
//           custom_text !== undefined
//             ? custom_text
//             : existing.custom_text;


//         const finalFromDate =
//           from_date !== undefined
//             ? from_date
//             : existing.from_date;


//         const finalToDate =
//           to_date !== undefined
//             ? to_date
//             : existing.to_date;


//         if (
//           !finalCustomText ||
//           !finalCustomText.trim()
//         ) {

//           return res.status(400).json({

//             error:
//               'custom_text is required when user_input is Yes'
//           });
//         }


//         if (!finalFromDate || !finalToDate) {

//           return res.status(400).json({

//             error:
//               'from_date and to_date are required when user_input is Yes'
//           });
//         }


//         const fromDate =
//           startOfDay(finalFromDate);


//         const toDate =
//           endOfDay(finalToDate);


//         if (fromDate > toDate) {

//           return res.status(400).json({

//             error:
//               'from_date cannot be greater than to_date'
//           });
//         }


//         updatePayload.custom_text =
//           finalCustomText.trim();


//         updatePayload.from_date =
//           fromDate;


//         updatePayload.to_date =
//           toDate;
//       }


//       // ------------------------------------------------------
//       // If No
//       // ------------------------------------------------------
//       if (normalizedUserInput === 'No') {

//         updatePayload.custom_text = null;

//         updatePayload.from_date = null;

//         updatePayload.to_date = null;
//       }


//       // ------------------------------------------------------
//       // File handling
//       // ------------------------------------------------------
//       if (req.file) {

//         updatePayload.media_file =
//           req.file.filename;

//       } else {

//         // Keep old file
//         updatePayload.media_file =
//           existing.media_file;
//       }


//       // ------------------------------------------------------
//       // Update
//       // ------------------------------------------------------
//       const updatedMedia =
//         await mediaCorner.findOneAndUpdate(

//           {
//             _id: id
//           },

//           updatePayload,

//           {
//             new: true,

//             runValidators: true
//           }
//         );


//       // ------------------------------------------------------
//       // Delete old file only after DB update
//       // ------------------------------------------------------
//       if (
//         req.file &&
//         existing.media_file &&
//         existing.media_file !== req.file.filename
//       ) {

//         deleteFile(
//           existing.media_file
//         );
//       }


//       return res.status(200).json({

//         message:
//           'Media Corner updated successfully',

//         data:
//           updatedMedia
//       });


//     } catch (error) {

//       logger.error(
//         `Media Corner update failed: ${error.message}`
//       );


//       return res.status(400).json({

//         error:
//           'Media Corner update failed',

//         details:
//           error.message
//       });
//     }
//   };


// /**
//  * ============================================================
//  * DELETE MEDIA CORNER
//  * ============================================================
//  */
// exports.deleteMediaCornerImage =
//   async (req, res, next) => {

//     const {
//       leader_regd_mobile_no,
//       id
//     } = req.query;


//     const requestId =
//       req.requestId || 'N/A';


//     const userId =
//       req.headers['x-user-id'] ||
//       'anonymous';


//     try {

//       if (!id) {

//         return res.status(400).json({

//           error:
//             'Media Corner id is required'
//         });
//       }


//       // IMPORTANT:
//       // findOneAndDelete gives us the actual document,
//       // unlike deleteOne()
//       const profile =
//         await mediaCorner.findOneAndDelete({
//           _id: id
//         });


//       if (!profile) {

//         logger.warn(
//           `[${requestId}] Media Corner not found for delete: ${id}`
//         );


//         return res.status(404).json({

//           error:
//             'Media Corner data not found'
//         });
//       }


//       // ------------------------------------------------------
//       // Delete physical file
//       // ------------------------------------------------------
//       if (
//         profile.media_file &&
//         profile.media_file !== 'null'
//       ) {

//         deleteFile(
//           profile.media_file
//         );


//         await logFileChange({

//           leader_regd_mobile_no:
//             leader_regd_mobile_no ||
//             profile.leader_regd_mobile_no,

//           action:
//             'Deleted',

//           filename:
//             profile.media_file,

//           field:
//             'media_file',

//           requestId,

//           userId
//         });

//       } else {

//         console.log(
//           'No Media File found to delete'
//         );
//       }


//       logger.info(
//         `[${requestId}] Media Corner deleted: ${id}`
//       );


//       return res.status(200).json({

//         message:
//           'Media Corner data deleted'
//       });


//     } catch (error) {

//       logger.error(
//         `[${requestId}] Media Corner delete error: ${error.message}`
//       );


//       return next(error);
//     }
//   };



