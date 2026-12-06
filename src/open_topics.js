const fs = require('node:fs');
const { isExcluded } = require('./crossroads_filter');
const { buildEcho } = require('./collection_echo');
const { diagnoseViaSlice } = require('./core/via/diagnosisEngine');

function loadOpenTopics(file) {
  let rows = [];
  try {
    rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const byId = new Map();
  const catalog = [];
  if (!Array.isArray(rows)) return { byId, catalog };

  for (const rawRow of rows) {
    if (!rawRow || typeof rawRow !== 'object') continue;
    const travelers = Array.isArray(rawRow.travelers)
      ? rawRow.travelers.filter((t) => t && t.url && !isExcluded(t.url))
      : [];
    if (
      !rawRow.id ||
      !rawRow.title ||
      !rawRow.scope ||
      !Array.isArray(rawRow.approaches) ||
      rawRow.approaches.length < 1 ||
      !rawRow.aspectQuestion ||
      !Array.isArray(rawRow.aspects) ||
      rawRow.aspects.length < 2 ||
      travelers.length < 1 ||
      !rawRow.step?.text
    ) {
      continue;
    }
    const fromIndex = rawRow.step.sourceUrl
      ? travelers.findIndex((t) => t.url === rawRow.step.sourceUrl)
      : rawRow.step.fromIndex;
    if (!Number.isInteger(fromIndex) || fromIndex < 0 || !travelers[fromIndex]) continue;

    const row = {
      ...rawRow,
      travelers,
      step: { ...rawRow.step, fromIndex },
    };
    byId.set(row.id, row);
    catalog.push({
      id: row.id,
      title: row.title,
      scope: row.scope,
      aspectQuestion: row.aspectQuestion,
      aspects: row.aspects,
    });
  }
  return { byId, catalog };
}

function topicClarifyFocus(topic) {
  return {
    id: 'focus',
    text: topic.aspectQuestion,
    options: topic.aspects.map((label, idx) => ({
      id: `f${idx + 1}`,
      label,
      aspectIndex: idx,
      query: `${topic.title} ${label}`,
    })),
  };
}

function buildNearest(nearestId, crossroadsById) {
  if (!nearestId || !crossroadsById || typeof crossroadsById.get !== 'function') return null;
  const row = crossroadsById.get(nearestId);
  if (!row || !Array.isArray(row.roads)) return null;
  return {
    id: row.id,
    title: row.title,
    roads: row.roads.map((r) => (typeof r === 'string' ? r : r.label)).filter(Boolean),
  };
}

async function openTopicSlice(topic, base, reading, { selectedAspectIndex = -1, answers = [], footprint = null } = {}) {
  const keptApproaches = [];
  const oldToNewRoad = new Map();
  for (let r = 0; r < topic.approaches.length; r += 1) {
    if (topic.travelers.some((t) => t.road === r)) {
      oldToNewRoad.set(r, keptApproaches.length);
      keptApproaches.push(topic.approaches[r]);
    }
  }

  const hasValidAspect = Number.isInteger(selectedAspectIndex) && selectedAspectIndex >= 0 && selectedAspectIndex < topic.aspects.length;
  const aspectLabel = hasValidAspect ? topic.aspects[selectedAspectIndex] : '';

  const prescriptions = topic.travelers.map((t) => {
    const matchedAspect = aspectLabel && Array.isArray(t.aspects)
      ? t.aspects.find((a) => a && a.aspect === selectedAspectIndex && a.quote)
      : null;
    const road = oldToNewRoad.has(t.road) ? oldToNewRoad.get(t.road) : -1;
    const item = {
      title: t.title,
      url: t.url,
      authorName: t.authorName,
      authorBadge: t.authorBadge || '',
      voteUpCount: t.voteUpCount || 0,
      excerpt: t.excerpt,
      road,
      choice: t.choice || '',
      outcome: t.outcome || '',
      elapsed: t.elapsed || '',
      regret: t.regret || '',
    };
    if (matchedAspect) {
      item.near = { label: aspectLabel, quote: matchedAspect.quote };
    }
    return item;
  });

  // Stable sort: travelers who explicitly talked about the selected aspect come first.
  prescriptions.sort((a, b) => (b.near ? 1 : 0) - (a.near ? 1 : 0));

  const sortedFromIdx = topic.step.sourceUrl
    ? prescriptions.findIndex((p) => p.url === topic.step.sourceUrl)
    : topic.step.fromIndex;
  const step = {
    ...topic.step,
    fromIndex: sortedFromIdx >= 0 ? sortedFromIdx : topic.step.fromIndex,
  };

  const candCount = topic.buildStats?.candidates;
  const stats = Number.isSafeInteger(candCount) && candCount >= prescriptions.length
    ? { read: candCount, kept: prescriptions.length }
    : null;

  const echo = buildEcho(
    {
      id: topic.id,
      title: topic.title,
      sentence: base.dilemmaText || topic.sentence,
      roads: keptApproaches,
      queries: Array.isArray(topic.queries) ? topic.queries : [],
    },
    footprint
  );

  const diagnosis = await diagnoseViaSlice({ dilemmaText: base.dilemmaText });
  return {
    ...base,
    mode: 'open',
    topic: { id: topic.id, title: topic.title },
    answers,
    diagnosis: {
      ...diagnosis,
      engineSource: reading ? 'model_reading' : 'library',
      quote: reading?.quote || '',
      headline: reading?.headline || topic.title,
      mechanism: reading?.mechanism || '',
      crossroad: { roads: keptApproaches },
      counterIntuitiveRx: step.text,
    },
    roads: keptApproaches.map((label) => ({ label })),
    pattern: topic.pattern || '',
    prescriptions,
    step,
    voicesStatus: 'ready',
    prescriptionSource: 'library',
    echo,
    footprintUsed: Boolean(echo),
    ...(stats ? { libraryStats: stats } : {}),
    receipt: null,
  };
}

module.exports = {
  loadOpenTopics,
  topicClarifyFocus,
  buildNearest,
  openTopicSlice,
};
