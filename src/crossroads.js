const fs = require('node:fs');
const { pruneRow } = require('./crossroads_filter');
const { buildEcho } = require('./collection_echo');
const { diagnoseViaSlice } = require('./core/via/diagnosisEngine');
const { triageDilemma } = require('./triage');
const path = require('node:path');
const { loadConditions, attachConditions } = require('./conditions');

function loadCrossroads(file) {
  let rows = [];
  try { rows = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const byId = new Map();
  const catalog = [];
  const conditions = loadConditions(path.join(path.dirname(file), 'crossroads_conditions.json'));
  for (const row of rows) {
    pruneRow(row);
    if (!row.headline || !row.mechanism || !row.step?.text || !row.travelers[row.step.fromIndex]) continue;
    row.fork = conditions.get(row.id) || null;
    byId.set(row.id, row);
    const roads = row.roads.map(route => route.label);
    const counts = roads.map((label, road) => row.travelers.filter(item => item.road === road).length);
    if (roads.length >= 2 && counts.every(count => count >= 2)) catalog.push({ id: row.id, title: row.title, sentence: row.sentence, roads, counts });
  }
  return { byId, catalog };
}

async function matchCrossroad(text, catalog, llm) {
  const res = await triageDilemma(text, catalog, llm);
  if (!res || res.kind !== 'library') return null;
  return { id: res.id, choiceQuote: res.choiceQuote, quote: res.quote, headline: res.headline, mechanism: res.mechanism };
}

function libraryStats(row) {
  const stats = row.buildStats;
  const counts = [stats?.candidates];
  if (stats?.expansion != null) counts.push(stats.expansion.candidates);
  if (!counts.every(value => Number.isSafeInteger(value) && value >= 0)) return null;
  const read = counts.reduce((total, count) => total + count, 0);
  return read >= row.travelers.length ? { read, kept: row.travelers.length } : null;
}

async function librarySlice(row, base, reading, footprint) {
  const echo = buildEcho(row, footprint);
  const stats = libraryStats(row);
  const diagnosis = await diagnoseViaSlice({dilemmaText:base.dilemmaText});
  const fork = attachConditions(row.fork, row.travelers);
  return { ...base, conditions:fork.conditions, values:fork.values, diagnosis:{ ...diagnosis, engineSource:reading ? 'model_reading' : 'library', quote:reading?.quote || '',
    headline:reading?.headline || row.headline, mechanism:reading?.mechanism || row.mechanism,
    crossroad:{roads:row.roads.map(route => route.label)}, counterIntuitiveRx:row.step.text },
    ...(reading ? {matched:{id:row.id,title:row.title}} : {}), roads:row.roads, pattern:row.pattern, prescriptions:fork.travelers,
    step:row.step, voicesStatus:'ready', prescriptionSource:'library', echo, footprintUsed:Boolean(echo),
    ...(stats ? {libraryStats:stats} : {}), receipt:null };
}

module.exports = { loadCrossroads, matchCrossroad, triageDilemma, librarySlice };
