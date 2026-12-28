const express = require('express');
const router = express.Router();
const fs = require('fs');

// Multer configuration
const uploadMedia =
  require('../config/multerv2')('media_corner');

function removeUploadedFiles(files = []) {
  for (const file of files) {
    if (!file?.filename) continue;
    try { if (file.path && fs.existsSync(file.path)) fs.unlinkSync(file.path); } catch { /* best effort */ }
  }
}

function collectMediaUploads(req, res, next) {
  const files = req.files || [];
  const mediaFiles = files.filter(file => file.fieldname === 'media_file');
  const writerFiles = files.filter(file => file.fieldname === 'writer_image' ||
    /^writer_image_\d+$/.test(file.fieldname) || /^media_foreword\[\d+\]\[writer_image\]$/.test(file.fieldname));
  const unknown = files.find(file => !mediaFiles.includes(file) && !writerFiles.includes(file));
  if (unknown || mediaFiles.length > 10 || writerFiles.length > 10) {
    removeUploadedFiles(files);
    return res.status(400).json({ error: 'Only up to 10 media_file uploads and 10 writer_image uploads are allowed for a Book.' });
  }
  req.mediaFiles = mediaFiles;
  req.writerImageFiles = writerFiles;
  // Keep req.file compatible with the existing single-file controller paths.
  req.file = mediaFiles[0] || null;
  next();
}

function cleanupRejectedUploads(req, res) {
  if (res.statusCode >= 400) removeUploadedFiles(req.files || []);
}


const {
  createMediaCorner,
  getMediaCorner,
  getMediaCornerImage,
  updateMediaCorner,
  deleteMediaCornerImage
} = require('../controllers/mediaCornerController');


const validateAppKey =
  require('../middleware/validateAppKey');

const authenticate =
  require('../middleware/authenticate');

const requireLeaderAdmin = (req, res, next) => {
  if (req.user_type !== 'admin' || req.user.user_type !== 'admin' ||
      req.user.leader_regd_mobile_no !== req.client_regd_mobile_no) {
    return res.status(403).json({ error: 'Admin access is required for this leader' });
  }
  return next();
};

// ============================================================
// CREATE MEDIA CORNER
// ============================================================
router.post(
  '/',
  uploadMedia.any(),
  collectMediaUploads,
  validateAppKey,
  authenticate,
  requireLeaderAdmin,

  async (req, res) => {

    try {

      await createMediaCorner(
        req,
        res
      );
      cleanupRejectedUploads(req, res);

    } catch (error) {
      removeUploadedFiles(req.files || []);

      res.status(400).json({

        error:
          'Media Corner file upload failed',

        details:
          error.message
      });
    }
  }
);


// ============================================================
// GET MEDIA CORNER
//
// Latest:
// GET /media-corner?leader_regd_mobile_no=xxx&media_type=LN&status=latest
//
// History:
// GET /media-corner?leader_regd_mobile_no=xxx&media_type=LN&status=history
// ============================================================
router.get(
  '/',
  validateAppKey,
  (req, res, next) => req.user_type === 'admin' ? authenticate(req, res, next) : next(),
  getMediaCorner
);


// ============================================================
// GET IMAGE / VIDEO
// ============================================================
router.get(
  '/asset/',
  getMediaCornerImage
);


// ============================================================
// UPDATE MEDIA CORNER
// ============================================================
router.put(
  '/',
  uploadMedia.any(),
  collectMediaUploads,
  validateAppKey,
  authenticate,
  requireLeaderAdmin,

  async (req, res) => {

    try {

      await updateMediaCorner(
        req,
        res
      );
      cleanupRejectedUploads(req, res);

    } catch (error) {
      removeUploadedFiles(req.files || []);

      res.status(400).json({

        error:
          'Media Corner file upload failed',

        details:
          error.message
      });
    }
  }
);


// ============================================================
// DELETE MEDIA CORNER
// ============================================================
router.delete(
  '/',
  validateAppKey,
  authenticate,
  requireLeaderAdmin,
  deleteMediaCornerImage
);


module.exports = router;

















// // mediaCornerRoutes.js

// const express = require('express');
// const router = express.Router();
// const path = require('path');

// // Multer configuration for dynamic folder 'media_corner'
// const uploadMedia = require('../config/multerv2')('media_corner');

// const {
//   createMediaCorner,
//   getMediaCorner,
//   getMediaCornerImage,
//   updateMediaCorner,
//   deleteMediaCornerImage
// } = require('../controllers/mediaCornerController');

// const validateAppKey = require('../middleware/validateAppKey');
// const authenticate = require('../middleware/authenticate');

// // Route: Create Media Corner (with dynamic folder and relative path storage)
// router.post(
//   '/',
//   uploadMedia.single('media_file'),
//   validateAppKey,
//   authenticate,
//   async (req, res) => {
//     try {
//       req.body.media_file = req.file
//         ? path.join('', req.file.filename)
//         : null;

//       await createMediaCorner(req, res);
//     } catch (error) {
//       res.status(400).json({
//         error: 'Media Corner file upload failed',
//         details: error.message
//       });
//     }
//   }
// );

// // Route: Get Media Corner data by media_type
// router.get('/', validateAppKey, getMediaCorner);

// // Route: Get Media Corner Image
// router.get('/asset/', getMediaCornerImage);

// // Route: Update Media Corner Image
// router.put(
//   '/',
//   uploadMedia.single('media_file'),
//   validateAppKey,
//   authenticate,
//   async (req, res) => {
//     try {
//       req.body.media_file = req.file
//         ? path.join('', req.file.filename)
//         : null;

//       await updateMediaCorner(req, res);
//     } catch (error) {
//       res.status(400).json({
//         error: 'Media Corner file upload failed',
//         details: error.message
//       });
//     }
//   }
// );

// // Route: Delete Media Corner Image
// router.delete('/', validateAppKey, authenticate, deleteMediaCornerImage);

// module.exports = router;
