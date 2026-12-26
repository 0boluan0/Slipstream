'use strict';

const { mathRanges } = require('../shared/reading-math.cjs');

// A bare "pm" can be a length unit in scientific prose. Require a matching
// clock expression in Chinese for undotted whole hours. Never derive the
// displayed time or an offset from the translation.
function clockContext(translation, hour, displayHour) {
  const han = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
  const forms = [hour, displayHour, han[hour]];
  if (hour === 2) forms.push('两');
  return new RegExp(`(?<![0-9一二三四五六七八九十])0?(?:${forms.join('|')})\\s*(?:点|时|[:：]\\d{2})`, 'u').test(translation);
}

function clockReadings(source, translation = '') {
  if (!/[ap]\.?m\b/iu.test(source)) return [];
  const skip = mathRanges(source);
  for (const m of source.matchAll(/`[^`\n]*`|\b(?:https?:\/\/|www\.)\S+/giu))
    skip.push({ start: m.index, end: m.index + m[0].length });
  const result = [];
  const pattern = /(?<![\p{L}\d_@/:.])(?:0?([1-9])|(1[0-2]))(?::([0-5]\d))?[ \t\u00a0\u202f]{0,3}([ap])(\.m\.?|m)(?![\p{L}\d_])/giu;
  for (const match of source.matchAll(pattern)) {
    if (skip.some(r => match.index < r.end && match.index + match[0].length > r.start)) continue;
    const [, small, large, minutes, period, suffix] = match;
    const hour = Number(small || large);
    const displayHour = hour % 12 + (period.toLowerCase() === 'p' ? 12 : 0);
    if (!minutes && !suffix.startsWith('.') && !clockContext(translation, hour, displayHour)) continue;
    const clock = hour === 12 && !Number(minutes) ? null
      : String(displayHour).padStart(2, '0') + ':' + (minutes || '00');
    if (!result.some(r => r.source === match[0])) result.push({ source: match[0], clock });
    // A schedule is better read in place than as a detached list of hours.
    if (result.length > 4) return [];
  }
  return result;
}

module.exports = { clockReadings };
