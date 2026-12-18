const mongoose = require('mongoose');
const LeaderAbout = require('../models/LeaderAbout');
const AboutSerialTracker = require('../models/AboutSerialTracker');
const MediaCorner = require('../models/mediaCorner');
const { timelineWindow, sortMedia, groupMediaHistory, legacyTimelineDate } = require('../utils/mediaTimeline');

function withTimeline(card) {
  return { ...card, media_timeline: card.media_timeline ?? legacyTimelineDate(card) };
}

const sectionType = section => section.section_type ?? 'home';
const formTypesByName = new Map([
  ['internship', 'internship'], ['internship section', 'internship'],
  ['volunteer', 'volunteer'], ['volunteer section', 'volunteer'],
  ['counselling', 'counselling'], ['counselling service', 'counselling']
]);
const validSectionType = type => ['home', 'joinme'].includes(type);

function formatSection(section, index) {
  return { ...section, section_type: sectionType(section), section_sequence: index + 1 };
}

exports.createSection = async (req, res, next) => {
  try {
    const { section_name, section_type = 'home' } = req.body;
    if (typeof section_name !== 'string' || !section_name.trim() || section_name.trim().length > 150) {
      return res.status(400).json({ error: 'Provide a section_name of 1 to 150 characters.' });
    }
    if (!validSectionType(section_type)) {
      return res.status(400).json({ error: 'section_type must be home or joinme' });
    }
    const form_type = req.body.form_type ?? formTypesByName.get(section_name.trim().toLowerCase());
    if (section_type === 'joinme' && !['internship', 'volunteer', 'counselling'].includes(form_type)) {
      return res.status(400).json({ error: 'Choose internship, volunteer or counselling as form_type' });
    }

    const leaderNumber = req.user.leader_regd_mobile_no;
    const serial = await AboutSerialTracker.nextSerial(leaderNumber);
    const section = {
      _id: new mongoose.Types.ObjectId(),
      section_name: section_name.trim(),
      section_code: `s${serial}`,
      section_type,
      ...(section_type === 'joinme' && { form_type })
    };
    const about = await LeaderAbout.findOneAndUpdate(
      { _id: leaderNumber },
      { $push: { sections: section }, $inc: { revision: 1 } },
      { upsert: true, new: true, runValidators: true }
    ).lean();

    return res.status(201).json({
      ...formatSection(section, about.sections.filter(item => sectionType(item) === section_type).length - 1),
      revision: about.revision
    });
  } catch (error) {
    return next(error);
  }
};

exports.getAbout = async (req, res, next) => {
  try {
    const { section_type = 'home' } = req.query;
    if (!validSectionType(section_type)) {
      return res.status(400).json({ error: 'section_type must be home or joinme' });
    }
    const leaderNumber = req.user.leader_regd_mobile_no;
    const about = await LeaderAbout.findById(leaderNumber).lean();
    const sections = (about?.sections ?? []).filter(section => sectionType(section) === section_type);
    const cardsBySection = new Map(sections.map(section => [String(section._id), []]));

    const isAdmin = req.user_type === 'admin' && req.user.user_type === 'admin';
    const now = new Date();
    if (sections.length) {
      const filter = {
        leader_regd_mobile_no: leaderNumber,
        media_type: 'about',
        about_section_id: { $in: sections.map(section => section._id) }
      };
      if (!isAdmin) {
        filter.media_status = 'Active';
        if (section_type === 'joinme') filter.$or = [
          { joinme_application: { $ne: true } },
          { joinme_application: true, user_input: 'Yes', from_date: { $lte: now }, to_date: { $gte: now } }
        ];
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

    const { latestStart } = timelineWindow();
    const results = sections.map((section, index) => {
      const allCards = sortMedia(cardsBySection.get(String(section._id)));
      const isHistory = card => card.joinme_application
        ? card.to_date && card.to_date < now
        : card.media_timeline && card.media_timeline < latestStart;
      const history = allCards.filter(isHistory);
      return {
        ...formatSection(section, index),
        cards: allCards.filter(card => !isHistory(card)).map(withTimeline),
        total_count: allCards.length,
        history: groupMediaHistory(history.map(withTimeline))
      };
    });
    return res.json({
      leader_regd_mobile_no: leaderNumber,
      revision: about?.revision ?? 0,
      media_type: 'about',
      total_count: results.reduce((total, section) => total + section.total_count, 0),
      sections: results
    });
  } catch (error) {
    return next(error);
  }
};

exports.reorderSections = async (req, res, next) => {
  try {
    const { section_ids, revision, section_type = 'home' } = req.body;
    if (!validSectionType(section_type) || !Array.isArray(section_ids) || !section_ids.length ||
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

    const selected = about.sections.filter(section => sectionType(section) === section_type);
    const byId = new Map(selected.map(section => [String(section._id), section]));
    const ids = section_ids.map(id => id.toLowerCase());
    if (ids.length !== byId.size || new Set(ids).size !== ids.length || ids.some(id => !byId.has(id))) {
      return res.status(400).json({ error: 'Include each section ID for this screen exactly once.' });
    }

    const ordered = ids.map(id => byId.get(id));
    let nextIndex = 0;
    const sections = about.sections.map(section => sectionType(section) === section_type
      ? ordered[nextIndex++] : section);
    const updated = await LeaderAbout.findOneAndUpdate(
      { _id: leaderNumber, revision: about.revision },
      { $set: { sections }, $inc: { revision: 1 } },
      { new: true, runValidators: true }
    ).lean();
    if (!updated) return res.status(409).json({ error: 'Sections changed. Reload before reordering.' });

    return res.json({
      revision: updated.revision,
      sections: updated.sections.filter(section => sectionType(section) === section_type).map(formatSection)
    });
  } catch (error) {
    return next(error);
  }
};
