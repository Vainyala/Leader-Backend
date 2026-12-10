const mongoose = require('mongoose');
const LeaderAbout = require('../models/LeaderAbout');
const AboutSerialTracker = require('../models/AboutSerialTracker');
const MediaCorner = require('../models/mediaCorner');

function formatSection(section, index) {
  return { ...section, section_sequence: index + 1 };
}

exports.createSection = async (req, res, next) => {
  try {
    const { section_name } = req.body;
    if (typeof section_name !== 'string' || !section_name.trim() || section_name.trim().length > 150) {
      return res.status(400).json({ error: 'Provide a section_name of 1 to 150 characters.' });
    }

    const leaderNumber = req.user.leader_regd_mobile_no;
    const serial = await AboutSerialTracker.nextSerial(leaderNumber);
    const section = {
      _id: new mongoose.Types.ObjectId(),
      section_name: section_name.trim(),
      section_code: `s${serial}`
    };
    const about = await LeaderAbout.findOneAndUpdate(
      { _id: leaderNumber },
      { $push: { sections: section }, $inc: { revision: 1 } },
      { upsert: true, new: true, runValidators: true }
    ).lean();

    return res.status(201).json({
      ...formatSection(section, about.sections.length - 1),
      revision: about.revision
    });
  } catch (error) {
    return next(error);
  }
};

exports.getAbout = async (req, res, next) => {
  try {
    const leaderNumber = req.user.leader_regd_mobile_no;
    const about = await LeaderAbout.findById(leaderNumber).lean();
    const sections = about?.sections ?? [];
    const cardsBySection = new Map(sections.map(section => [String(section._id), []]));

    if (sections.length) {
      const filter = {
        leader_regd_mobile_no: leaderNumber,
        media_type: 'about',
        about_section_id: { $in: sections.map(section => section._id) }
      };
      if (req.user_type !== 'admin' || req.user.user_type !== 'admin') {
        filter.media_status = 'Active';
      }
      const cards = await MediaCorner.find(filter).sort({ createdAt: -1, about_card_serial: -1 }).lean();
      for (const card of cards) {
        cardsBySection.get(String(card.about_section_id)).push({
          ...card,
          media_file_url: card.media_file && card.media_file !== 'null'
            ? `${(process.env.HOST_URL || '').replace(/\/$/, '')}/media/${card.media_file}`
            : null
        });
      }
    }

    return res.json({
      leader_regd_mobile_no: leaderNumber,
      revision: about?.revision ?? 0,
      sections: sections.map((section, index) => ({
        ...formatSection(section, index),
        cards: cardsBySection.get(String(section._id))
      }))
    });
  } catch (error) {
    return next(error);
  }
};

exports.reorderSections = async (req, res, next) => {
  try {
    const { section_ids, revision } = req.body;
    if (!Array.isArray(section_ids) || !section_ids.length ||
        section_ids.some(id => typeof id !== 'string' || !mongoose.isObjectIdOrHexString(id)) ||
        (revision !== undefined && (!Number.isInteger(revision) || revision < 0))) {
      return res.status(400).json({ error: 'Provide section_ids in the desired order and an optional integer revision.' });
    }

    const leaderNumber = req.user.leader_regd_mobile_no;
    const about = await LeaderAbout.findById(leaderNumber).lean();
    if (!about) return res.status(404).json({ error: 'No About Us sections found.' });
    if (revision !== undefined && revision !== about.revision) {
      return res.status(409).json({ error: 'Sections changed. Reload before reordering.' });
    }

    const byId = new Map(about.sections.map(section => [String(section._id), section]));
    const ids = section_ids.map(id => id.toLowerCase());
    if (ids.length !== byId.size || new Set(ids).size !== ids.length || ids.some(id => !byId.has(id))) {
      return res.status(400).json({ error: 'Include each section ID for this leader exactly once.' });
    }

    const sections = ids.map(id => byId.get(id));
    const updated = await LeaderAbout.findOneAndUpdate(
      { _id: leaderNumber, revision: about.revision },
      { $set: { sections }, $inc: { revision: 1 } },
      { new: true, runValidators: true }
    ).lean();
    if (!updated) return res.status(409).json({ error: 'Sections changed. Reload before reordering.' });

    return res.json({ revision: updated.revision, sections: updated.sections.map(formatSection) });
  } catch (error) {
    return next(error);
  }
};
