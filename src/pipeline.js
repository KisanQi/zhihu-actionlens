/**
 * ActionLens main chain. Two branches start together and meet at the end:
 *   runReading — model reads the user's words            → first screen
 *   runVoices  — Zhihu search on the user's words, then
 *                model picks same-kind people + one step  → rest of the page
 * `finishVoices` fills any gap with a labelled rules fallback, so the page
 * never dead-ends when the model or Zhihu search is unavailable.
 */

const fs = require('fs');
const path = require('path');
const { diagnoseViaSlice, extractRoads } = require('./core/via/diagnosisEngine');
const { looksLikeCrisis, readDilemma, pickVoices, queriesFromWords } = require('./core/via/insightEngine');
const { searchZhihuCandidates } = require('./adapters/zhihu/zhihuClient');

const DATA_DIR = path.join(__dirname, '..', 'data');
const MAX_CANDIDATES = 10; // the model's thinking time grows with every candidate

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'));
  } catch (_e) {
    return fallback;
  }
}

// Real answers harvested ahead of time by scripts/build_presets.js.
let voicesPool = readJson('voices_pool.json', { byStrength: {} });
let presetCache = readJson('preset_cache.json', { presets: {} });
function reloadShippedData() {
  voicesPool = readJson('voices_pool.json', { byStrength: {} });
  presetCache = readJson('preset_cache.json', { presets: {} });
}
function getPresetSlice(presetId) {
  return (presetCache.presets || {})[presetId] || null;
}

const SAFETY_BLOCK = {
  title: '这句话听起来很重。',
  body: '这里给的只是 15 分钟的小动作，接不住这样的时刻。请先别一个人扛：现在就联系一位信得过的人，或者拨打下面的电话，那边有受过训练的人在。',
  lines: [
    { label: '全国统一心理援助热线', value: '12356' },
    { label: '有立即的危险', value: '110 / 120' },
  ],
};

function isCrisis(text) {
  return looksLikeCrisis(text);
}

/**
 * Branch 1.
 * @returns {Promise<{safety?: object, diagnosis?: object}>}
 */
async function runReading({ dilemmaText, quickChoices = {}, behaviorTopics = [], rawScaleScores = null, footprint = null }, llm) {
  if (isCrisis(dilemmaText)) return { safety: SAFETY_BLOCK };

  // Standard scale scores, when supplied, are the stronger evidence: keep the rules engine in charge.
  const reading = dilemmaText.trim() && !rawScaleScores ? await readDilemma({ dilemmaText, footprint }, llm) : null;
  if (reading && reading.risk) return { safety: SAFETY_BLOCK };

  const diagnosis = await diagnoseViaSlice(
    { dilemmaText, quickChoices, behaviorTopics, rawScaleScores },
    reading ? { forced: { hot: reading.hot, co: reading.co, cold: reading.cold } } : {}
  );
  diagnosis.quote = reading ? reading.quote : '';
  diagnosis.evidence = reading ? reading.evidence : '';
  diagnosis.sameKind = '';
  if (reading) {
    diagnosis.headline = reading.insight;
    diagnosis.mechanism = reading.mechanism;
  }
  const roads = (reading && Array.isArray(reading.roads) && reading.roads.length === 2)
    ? reading.roads
    : (diagnosis.crossroad && Array.isArray(diagnosis.crossroad.roads) && diagnosis.crossroad.roads.length === 2)
      ? diagnosis.crossroad.roads
      : extractRoads(dilemmaText, { fallback: true });
  diagnosis.crossroad = { roads };
  // What we actually searched Zhihu with: the user's own words.
  const words = queriesFromWords(dilemmaText);
  if (words.length) diagnosis.zhihuSearchQueries = words;
  return { diagnosis };
}

function publicVoice(c, extra = {}) {
  const rawRoad = extra.road !== undefined ? Number(extra.road) : (c.road !== undefined ? Number(c.road) : -1);
  const road = (rawRoad === 0 || rawRoad === 1) ? rawRoad : -1;
  return {
    title: c.title,
    authorName: c.authorName,
    authorBadge: c.authorBadge || '',
    authorityLevel: c.authorityLevel || '',
    voteUpCount: c.voteUpCount || 0,
    excerpt: c.excerpt,
    commentHighlight: c.commentHighlight || '',
    url: c.url,
    fromFavorites: Boolean(c.fromFavorites),
    favTime: c.favTime || 0,
    road,
    choice: extra.choice !== undefined ? extra.choice : (c.choice || ''),
    outcome: extra.outcome !== undefined ? extra.outcome : (c.outcome || ''),
    elapsed: extra.elapsed !== undefined ? extra.elapsed : (c.elapsed || ''),
    regret: extra.regret !== undefined ? extra.regret : (c.regret || ''),
    move: extra.move || '',
    why: extra.why || '',
  };
}

/**
 * Branch 2. Needs only the user's words, so it can start at the same moment as branch 1.
 * @returns {Promise<{roads?: Array<string>|null, prescriptions: Array, step: object|null, sameKind: string, prescriptionSource: string}>}
 */
async function runVoices({ dilemmaText, roads = null, footprint = null, queries = null, minVotes = 0 }, llm, cacheStore) {
  // Fetch generously, then narrow: an answer nobody has upvoted is a weak "someone who has been there".
  const found = await searchZhihuCandidates(queries || queriesFromWords(dilemmaText), cacheStore, 20);
  let candidates = found.items;
  if (minVotes > 0) {
    candidates = candidates.filter((c) => c.voteUpCount >= minVotes);
  } else {
    const endorsed = candidates.filter((c) => c.voteUpCount >= 5);
    if (endorsed.length >= 6) candidates = endorsed;
  }
  candidates = candidates.slice(0, MAX_CANDIDATES);

  // What the user already saved goes in front: "you collected the answer already".
  const favs = (footprint && footprint.collections ? footprint.collections : []).filter((c) => c.excerptLong && c.excerptLong.length >= 30);
  if (favs.length) {
    const seen = new Set(favs.map((f) => f.url.split('?')[0]));
    candidates = [...favs.slice(0, 4), ...candidates.filter((c) => !seen.has(c.url.split('?')[0]))].slice(0, MAX_CANDIDATES + 2);
  }
  if (!candidates.length) {
    return { prescriptions: [], step: null, sameKind: '', prescriptionSource: 'unavailable' };
  }

  const targetRoads = (Array.isArray(roads) && roads.length === 2 && roads[0] && roads[1])
    ? [String(roads[0]).trim(), String(roads[1]).trim()]
    : extractRoads(dilemmaText, { fallback: false });

  const picked = await pickVoices({ dilemmaText, candidates, roads: targetRoads }, llm);
  if (!picked) {
    // Rules fallback: best-voted real answers, no invented commentary.
    const top = candidates.filter((c) => !c.fromFavorites).sort((a, b) => b.voteUpCount - a.voteUpCount).slice(0, 3);
    return { prescriptions: top.map((c) => publicVoice(c)), step: null, sameKind: '', prescriptionSource: 'zhihu_live_api' };
  }

  const prescriptions = picked.picks.map((p) => publicVoice(candidates[p.i], {
    road: p.road,
    choice: p.choice,
    outcome: p.outcome,
    elapsed: p.elapsed,
    regret: p.regret,
    move: p.move,
    why: p.why,
  }));
  const fromIndex = picked.picks.findIndex((p) => p.i === picked.step.from);
  const src = fromIndex >= 0 ? prescriptions[fromIndex] : null;
  return {
    roads: picked.roads || targetRoads || null,
    prescriptions,
    sameKind: picked.sameKind,
    step: {
      text: picked.step.text,
      firstMinute: picked.step.firstMinute,
      fromIndex,
      sourceAuthor: src ? src.authorName : '',
      sourceTitle: src ? src.title : '',
      sourceUrl: src ? src.url : '',
    },
    prescriptionSource: 'zhihu_live_api',
  };
}

function rulesStep(diagnosis) {
  return { text: diagnosis.counterIntuitiveRx, firstMinute: '', fromIndex: -1, sourceAuthor: '', sourceTitle: '', sourceUrl: '' };
}

/**
 * Join the two branches: fill in whatever branch 2 could not produce.
 */
function finishVoices(voices, diagnosis) {
  const out = voices || { prescriptions: [], step: null, sameKind: '', prescriptionSource: 'unavailable' };
  if (diagnosis && Array.isArray(out.roads) && out.roads.length === 2 && out.prescriptions.some((p) => p.outcome || p.choice)) {
    diagnosis.crossroad = { roads: out.roads };
  }
  if (!out.prescriptions.length && out.prescriptionSource === 'unavailable') {
    // Zhihu search unreachable: fall back to real answers harvested earlier.
    const pool = voicesPool.byStrength || {};
    const cached = [...(pool[diagnosis.overused.id] || []), ...(pool[diagnosis.suppressed.id] || [])].slice(0, 3);
    if (cached.length) {
      out.prescriptions = cached.map((c) => publicVoice(c));
      out.prescriptionSource = 'zhihu_cached_pool';
    }
  }
  if (!out.step) out.step = rulesStep(diagnosis);
  return out;
}

module.exports = { runReading, runVoices, finishVoices, isCrisis, getPresetSlice, reloadShippedData, SAFETY_BLOCK };
