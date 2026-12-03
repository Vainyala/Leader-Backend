const LeaderSplashMsgAnnouncement = require("../models/LeaderSplashMsgAnnouncement");
const mediaCorner = require("../models/mediaCorner");
const logger = require("../utils/logger");

exports.recordSplashClick = async (req, res) => {
    const requestId = req.requestId || "N/A";

    try {

        const { media_corner_id, lat, long } = req.body;

        if (!media_corner_id || lat === undefined || long === undefined) {
            return res.status(400).json({
                message: "recordSplashClick :-> Missing params, check and try again"
            });
        }

        const user = req.user;

        const mediaRecord = await mediaCorner.findById(media_corner_id);

        if (!mediaRecord || mediaRecord.leader_regd_mobile_no !== user.leader_regd_mobile_no) {
            return res.status(404).json({
                error: "Media Corner record not found"
            });
        }

        const allowedMediaTypes = ["LN", "AN"];

        if (!allowedMediaTypes.includes(mediaRecord.media_type)) {
            return res.status(400).json({
                message: "Only Latest News and Announcements accept responses."
            });
        }

        // if (mediaRecord.media_type !== "LN" && mediaRecord.media_type !== "AN") {
        //     return res.status(400).json({
        //         message: "Only Latest News and Announcements accept responses."
        //     });
        // }

        if (mediaRecord.user_input !== "Yes") {
            return res.status(400).json({
                message: "Responses are disabled for this announcement."
            });
        }

        const now = new Date();
        if (mediaRecord.media_status !== "Active" || !mediaRecord.from_date ||
            !mediaRecord.to_date || mediaRecord.from_date > now || mediaRecord.to_date < now) {
            return res.status(409).json({
                message: "This announcement is not accepting responses."
            });
        }

        const alreadyResponded =
            await LeaderSplashMsgAnnouncement.findOne({
                media_corner_id,
                user_id: user._id
            });

        if (alreadyResponded) {
            return res.status(409).json({
                message: "You have already responded."
            });
        }

        const click = await LeaderSplashMsgAnnouncement.create({

            leader_regd_mobile_no: user.leader_regd_mobile_no,

            media_corner_id: mediaRecord._id,

            user_id: user._id,

            user_email_id: user.user_email_id,

            user_mobile_no: user.mobile,

            name: user.name,

            profile_image: user.profile_image,

            address: user.address,

            city: user.city,

            district: user.district,

            state: user.state,

            pincode: user.pincode,

            button_text:
                mediaRecord.custom_text || "Click to Continue",

            location: {
                lat,
                long
            }

        });
        logger.info(
            `[${requestId}] Splash click recorded for user ${user._id} on media ${media_corner_id}`
        );

        return res.status(201).json({
            message: "Response recorded",
            id: click._id
        });

    } catch (err) {

        logger.error(`[${requestId}] recordSplashClick error: ${err.message}`);

        return res.status(500).json({
            error: "Failed to record response"
        });

    }
};

const listSplashAnnouncements = (detailed) => async (req, res, next) => {
    const requestId = req.requestId || 'N/A';
    try {
        if (req.user_type !== 'admin') {
            return res.status(403).json({ status: 'error', message: 'Alert! Action forbidden' });
        }

        const { from_date, to_date, media_corner_id } = req.query;
        const filter = { leader_regd_mobile_no: req.user.leader_regd_mobile_no };

        if (media_corner_id) filter.media_corner_id = media_corner_id;

        if (from_date || to_date) {
            filter.createdAt = {};
            if (from_date) filter.createdAt.$gte = new Date(`${from_date}T00:00:00.000Z`);
            if (to_date) filter.createdAt.$lte = new Date(`${to_date}T23:59:59.999Z`);
        }

        const query = LeaderSplashMsgAnnouncement.find(filter).sort({ createdAt: -1 });
        if (detailed) {
            query.populate("media_corner_id", "media_header media_type custom_text media_file");
        } else {
            query.select("name user_mobile_no user_email_id location.lat location.long createdAt -_id");
        }
        const records = await query;
        const totalResponses =
            await LeaderSplashMsgAnnouncement.countDocuments(filter);
        logger.info(`[${requestId}] ${records.length} splash announcement records fetched`);
        return res.status(200).json({ total: totalResponses, data: records });
    } catch (err) {
        logger.error(`[${requestId}] getSplashAnnouncements error: ${err.message}`);
        return next(err);
    }
};

exports.getSplashAnnouncements = listSplashAnnouncements(false);
exports.getSplashAnnouncementDetails = listSplashAnnouncements(true);
