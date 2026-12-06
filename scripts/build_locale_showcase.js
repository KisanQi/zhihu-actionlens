#!/usr/bin/env node
/**
 * Offline builder for `data/locale_showcase.json` (6 three-part presets across 日本 / 台湾 / 越南):
 *   - 日本: `咖啡店` (thin); `在东京开一家社区手冲咖啡店，主打上班族早餐和会员月卡` (enough)
 *   - 台湾: `咖啡店` (thin); `在台北推一款记账 App，免费基础版加每月 60 元订阅` (enough)
 *   - 越南: `咖啡店` (thin); `在胡志明市卖电动摩托车，主打年轻上班族` (enough)
 */

'use strict';

require('./_env');

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const llmClient = require('../src/adapters/llm/llmClient');
const { createLocaleService } = require('../src/locale_service');
const { SUPPORTED_PLACES, validateAnalysis } = require('../src/locale_culture');

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const OUT_FILE = path.join(DATA_DIR, 'locale_showcase.json');

const PRESET_SPECS = Object.freeze([
  { place: '日本', product: '咖啡店', expectedDetail: 'thin' },
  {
    place: '日本',
    product: '在东京开一家社区手冲咖啡店，主打上班族早餐和会员月卡',
    expectedDetail: 'enough',
  },
  { place: '台湾', product: '咖啡店', expectedDetail: 'thin' },
  {
    place: '台湾',
    product: '在台北推一款记账 App，免费基础版加每月 60 元订阅',
    expectedDetail: 'enough',
  },
  { place: '越南', product: '咖啡店', expectedDetail: 'thin' },
  {
    place: '越南',
    product: '在胡志明市卖电动摩托车，主打年轻上班族',
    expectedDetail: 'enough',
  },
]);

function saveJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

async function main() {
  if (!llmClient.isLLMConfigured()) {
    throw new Error('LLM is not configured in .env');
  }

  const svc = createLocaleService({
    localeCultureFile: path.join(DATA_DIR, 'locale_culture.json'),
    localeProfilesFile: path.join(DATA_DIR, 'locale_profiles.json'),
    localeShowcaseFile: path.join(DATA_DIR, '__building_none__.json'),
    llmClient: {
      createLLM: (opts) => llmClient.createLLM({ ...opts, bypassBudget: true }),
    },
    requestDeadlineMs: 90000,
    llmAttemptTimeoutMs: 45000,
  });

  const out = {};
  for (const p of SUPPORTED_PLACES) {
    out[p] = [];
  }

  for (const spec of PRESET_SPECS) {
    let chosen = null;
    for (let round = 1; round <= 3; round += 1) {
      svc.analysisCache.clear();
      const res = await svc.handleLocaleRequest({
        place: spec.place,
        product: spec.product,
      });
      if (res.status !== 200 || !res.payload?.analysis) {
        console.warn(
          `[PRESET WARN] ${spec.place} | "${spec.product}" round=${round} status=${res.status}`,
          res.stats?.validationErrors || ''
        );
        continue;
      }
      const checked = validateAnalysis(res.payload.analysis, {
        pointsCount: res.payload.culture.points.length,
        expectedDetail: spec.expectedDetail,
      });
      if (!checked.ok) {
        console.warn(
          `[PRESET WARN] ${spec.place} | "${spec.product}" round=${round} expectedDetail mismatch:`,
          checked.errors
        );
        continue;
      }
      chosen = res.payload;
      console.log(
        `[PRESET OK] ${spec.place} | "${spec.product}" -> detail=${chosen.analysis.detail}, verdict=${chosen.analysis.verdict}, elapsed=${res.stats.elapsedMs}ms, attempts=${res.stats.llmAttempts}`
      );
      break;
    }

    assert.ok(chosen, `Failed to build preset for ${spec.place} / "${spec.product}"`);
    out[spec.place].push(chosen);
  }

  saveJson(OUT_FILE, out);
  console.log(`\n[DONE] Wrote 6 presets across 3 places to ${OUT_FILE}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[BUILD LOCALE SHOWCASE ERROR]', err);
    process.exitCode = 1;
  });
}

module.exports = { PRESET_SPECS };
