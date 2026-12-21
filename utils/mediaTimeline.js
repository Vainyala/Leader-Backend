const DAY_MS = 86400000;
const IST_OFFSET_MS = 19800000;

function parseMediaTimeline(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value ? date : undefined;
}

function timelineWindow(now = new Date()) {
  const today = Date.parse(new Date(+now + IST_OFFSET_MS).toISOString().slice(0, 10));
  return { today, latestStart: new Date(today - 29 * DAY_MS), tomorrow: new Date(today + DAY_MS) };
}

function mediaDate(record) {
  return record.media_timeline ?? record.createdAt;
}

function legacyTimelineDate(record) {
  const createdAt = new Date(record.createdAt);
  return Number.isFinite(+createdAt)
    ? new Date(createdAt.toISOString().slice(0, 10))
    : new Date(timelineWindow().today);
}

function sortMedia(records) {
  return records.sort((a, b) => new Date(mediaDate(b)) - new Date(mediaDate(a)) ||
    new Date(b.createdAt) - new Date(a.createdAt));
}

function groupMediaHistory(records) {
  const groups = new Map();
  for (const record of records) {
    const year = new Date(mediaDate(record)).getUTCFullYear();
    const group = groups.get(year) ?? [];
    group.push(record);
    groups.set(year, group);
  }
  return [...groups].sort(([a], [b]) => b - a).map(([year, media]) => ({
    year, count: media.length, media
  }));
}

module.exports = { DAY_MS, parseMediaTimeline, timelineWindow, sortMedia, groupMediaHistory, legacyTimelineDate };
