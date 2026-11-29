/**
 * Build the data that ships with the app (`npm run build:presets`):
 *   data/preset_cache.json — the demo moments run once through the real chain
 *                            (model + live Zhihu search), so they open instantly
 *   data/voices_pool.json  — real Zhihu answers per strength, used only when
 *                            live search is unreachable
 * Nothing here is invented: every answer comes from the Zhihu Open Platform.
 *   node scripts/build_presets.js          # presets + pool
 *   node scripts/build_presets.js presets  # presets only
 */
require('./_env');
const fs = require('fs');
const path = require('path');
const { VIA_STRENGTHS } = require('../src/core/via/taxonomy');
const { diagnoseViaSlice } = require('../src/core/via/diagnosisEngine');
const { createLLM } = require('../src/adapters/llm/llmClient');
const { searchZhihuCandidates } = require('../src/adapters/zhihu/zhihuClient');
const { PRESET_SHOWCASES, PARTNER_PRESETS } = require('../src/adapters/zhihu/presets');
const { runReading, runVoices, finishVoices } = require('../src/pipeline');

const DATA_DIR = path.join(__dirname, '..', 'data');

async function buildPresets() {
  const cache = {};
  const llm = createLLM({ clientIp: 'build', rateLimits: {}, cache, bypassBudget: true });
  if (!llm) throw new Error('LLM is not configured; presets must come from the real chain');

  const presets = {};
  for (const preset of [...PRESET_SHOWCASES, ...PARTNER_PRESETS]) {
    const input = { dilemmaText: preset.dilemmaText, quickChoices: preset.quickChoices, behaviorTopics: preset.behaviorTopics };
    const [read, rawVoices] = await Promise.all([
      runReading(input, llm),
      runVoices({ dilemmaText: preset.dilemmaText, queries: preset.voiceQueries, minVotes: 50 }, llm, cache).catch(() => null),
    ]);
    if (read.safety || read.diagnosis.engineSource !== 'model_reading') {
      throw new Error(`${preset.id}: the model did not produce a reading; not shipping a fallback as a preset`);
    }
    const voices = finishVoices(rawVoices, read.diagnosis);
    if (!voices.prescriptions.some((p) => p.move) || !voices.step.sourceAuthor) {
      throw new Error(`${preset.id}: no model-picked voices or unsigned step; run again`);
    }
    read.diagnosis.sameKind = voices.sameKind || '';
    presets[preset.id] = {
      dilemmaText: preset.dilemmaText,
      diagnosis: read.diagnosis,
      prescriptions: voices.prescriptions,
      step: voices.step,
      prescriptionSource: 'zhihu_preset_cache',
    };
    console.log(`[preset] ${preset.id}: ${read.diagnosis.headline}`);
    voices.prescriptions.forEach((p) => console.log(`    ▲${p.voteUpCount} ${p.authorName}｜${p.move}`));
    console.log(`    step: ${voices.step.text}（${voices.step.sourceAuthor}）`);
  }
  const out = { builtAt: new Date().toISOString(), model: process.env.LLM_MODEL, presets };
  fs.writeFileSync(path.join(DATA_DIR, 'preset_cache.json'), JSON.stringify(out, null, 2));
  console.log(`wrote preset_cache.json (${Object.keys(presets).length} presets)`);
}

async function buildPool() {
  const cache = {};
  const byStrength = {};
  for (const s of VIA_STRENGTHS) {
    // The rules engine carries one broad, symptom-level query per strength.
    const d = await diagnoseViaSlice({}, { forced: { hot: s.id } });
    const found = await searchZhihuCandidates([d.zhihuSearchQueries[0]], cache, 10);
    const keep = found.items
      .filter((it) => it.voteUpCount >= 30)
      .sort((a, b) => b.voteUpCount - a.voteUpCount)
      .slice(0, 3)
      .map(({ title, authorName, authorBadge, authorityLevel, voteUpCount, excerpt, commentHighlight, url }) => ({
        title, authorName, authorBadge, authorityLevel, voteUpCount, excerpt, commentHighlight, url,
      }));
    byStrength[s.id] = keep;
    console.log(`[pool] ${s.zhName}: ${keep.length} 条（${keep.map((k) => `▲${k.voteUpCount}`).join(' ')}）`);
  }
  fs.writeFileSync(path.join(DATA_DIR, 'voices_pool.json'), JSON.stringify({ builtAt: new Date().toISOString(), byStrength }, null, 2));
  console.log('wrote voices_pool.json');
}

(async () => {
  const only = process.argv[2];
  if (only !== 'pool') await buildPresets();
  if (only !== 'presets') await buildPool();
})().catch((err) => {
  console.error('[build failed]', err.message);
  process.exit(1);
});
