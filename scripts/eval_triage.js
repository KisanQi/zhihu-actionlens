#!/usr/bin/env node
/**
 * Live evaluation for 3-way triage (`library` / `choice` / `open`) + open topics
 * (`topicId` / `nearestId`) + optional end-to-end `open` verification (`--e2e`).
 *
 * Usage:
 *   node scripts/eval_triage.js
 *   node scripts/eval_triage.js --e2e --out <jsonPath>
 *
 * Never prints or writes API keys / secrets.
 */
require('./_env');

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { createLLM, isLLMConfigured } = require('../src/adapters/llm/llmClient');
const { loadCrossroads, triageDilemma } = require('../src/crossroads');
const { loadOpenTopics } = require('../src/open_topics');
const { toPublicClarify } = require('../src/triage');

const CASES = [
  {
    text: '我觉得女朋友能帮到 我的地方不多，会有些失衡，怎么办',
    expectKind: 'open',
    expectTopicId: 'imbalance',
    forbidOutsideOptionsRe: /(分手|分不分|分开|要不要继续|散伙|离开她)/,
  },
  {
    text: '谈了五年，到底要不要分手',
    expectKind: 'library',
    expectId: 'fenshou',
  },
  {
    text: '朋友找我借两万，借还是不借',
    expectKind: 'library',
    expectId: 'jieqian',
  },
  {
    text: '想裸辞又怕找不到工作',
    expectKind: 'library',
    expectId: 'luoci',
  },
  {
    text: '去香港读研还是留深圳工作',
    expectKind: 'choice',
  },
  {
    text: '最近上班总是提不起劲，不知道怎么办',
    expectKind: 'open',
    expectTopicId: 'burnout',
  },
  {
    text: '我和室友因为打扫卫生老是闹别扭',
    expectKind: 'open',
    expectTopicId: 'roommate',
  },
  {
    text: '在大厂干了四年，想辞职去读博，又怕出来年龄太大',
    expectKind: 'library',
    expectId: 'dubo',
  },
  {
    text: '手头两个offer，一个薪资高但单休，一个是自己喜欢的方向但钱少',
    expectKind: 'library',
    expectId: 'offer',
  },
  {
    text: '三十岁了还在北漂，纠结回老家考公还是继续留在大城市',
    expectKind: 'library',
    expectId: 'kaogong',
  },
  {
    text: '在英国硕士刚毕业，纠结回国找工作还是留在这边攒两年经验',
    expectKind: 'library',
    expectId: 'huiguo',
  },
  {
    text: '攒够了首付，在深圳买套老破小上车还是继续租房留现金',
    expectKind: 'choice',
  },
  {
    text: '导师问我要不要硕博连读，还是硕士毕业直接就业',
    expectKind: 'choice',
  },
  {
    text: '我妈每次打电话都催我相亲，现在看到家里来电就头疼',
    expectKind: 'open',
    expectTopicId: 'urged',
  },
  {
    text: '养的猫最近不吃东西怎么办',
    expectKind: 'open',
    expectTopicId: '',
    expectNearestId: '',
  },
];

const CONCURRENCY = Number(process.env.EVAL_WIDTH || 5);

async function runClassification(catalog, topicCatalog, llm) {
  const results = new Array(CASES.length);
  let cursor = 0;

  async function worker() {
    while (cursor < CASES.length) {
      const idx = cursor;
      cursor += 1;
      const item = CASES[idx];
      const t0 = Date.now();
      const res = await triageDilemma(item.text, catalog, llm, topicCatalog);
      const ms = Date.now() - t0;

      const actualKind = res ? res.kind : 'null(fallback)';
      const actualId = res && res.id ? res.id : '';
      const actualTopicId = res && res.topicId ? res.topicId : '';
      const actualNearestId = res && res.nearestId ? res.nearestId : '';

      let pass = actualKind === item.expectKind && (!item.expectId || actualId === item.expectId);
      const notes = [];

      if (pass && item.expectTopicId !== undefined && topicCatalog.length > 0) {
        if (actualTopicId !== item.expectTopicId) {
          pass = false;
          notes.push(`topicId 期望="${item.expectTopicId}" 实际="${actualTopicId}"`);
        }
      }
      if (pass && item.expectNearestId !== undefined) {
        if (actualNearestId !== item.expectNearestId) {
          pass = false;
          notes.push(`nearestId 期望="${item.expectNearestId}" 实际="${actualNearestId}"`);
        }
      }

      if (pass && item.forbidOutsideOptionsRe && res && res.kind === 'open') {
        const focusQ = res.questions.find((q) => q.id === 'focus');
        const intentQ = res.questions.find((q) => q.id === 'intent');
        const checkTexts = [
          res.headline,
          res.mechanism,
          focusQ ? focusQ.text : '',
          ...(focusQ ? focusQ.options.map((o) => o.label) : []),
          intentQ ? intentQ.text : '',
        ];
        const hit = checkTexts.find((s) => item.forbidOutsideOptionsRe.test(s));
        if (hit) {
          pass = false;
          notes.push(`违禁结论词出现在标题/选项之外: "${hit}"`);
        }
      }

      const publicClarify = res && res.kind === 'open' && res.questions
        ? toPublicClarify({ clarifyId: `demo_${idx + 1}`, dilemmaText: item.text, ...res })
        : null;

      const expectDesc = [
        item.expectId ? `${item.expectKind}(${item.expectId})` : item.expectKind,
        item.expectTopicId !== undefined ? `topic=${item.expectTopicId || 'none'}` : '',
        item.expectNearestId !== undefined ? `nearest=${item.expectNearestId || 'none'}` : '',
      ].filter(Boolean).join(' ');

      const actualDesc = [
        actualId ? `${actualKind}(${actualId})` : actualKind,
        actualKind === 'open' ? `topic=${actualTopicId || 'none'}` : '',
        (actualKind === 'open' || actualKind === 'choice') ? `nearest=${actualNearestId || 'none'}` : '',
      ].filter(Boolean).join(' ');

      results[idx] = {
        index: idx + 1,
        text: item.text,
        expected: expectDesc,
        actual: actualDesc,
        pass,
        ms,
        note: notes.join('; '),
        topicId: actualTopicId,
        nearestId: actualNearestId,
        choiceQuote: (res && res.choiceQuote) || '',
        quote: (res && res.quote) || '',
        headline: (res && res.headline) || '',
        mechanism: (res && res.mechanism) || '',
        clarify: publicClarify,
      };

      console.log(
        `[${pass ? 'PASS' : 'FAIL'}] #${idx + 1} (${ms}ms) 期望=[${expectDesc}] | 实际=[${actualDesc}] | ${item.text}`
      );
      if (res) {
        console.log(`       headline: ${res.headline}`);
        if (res.choiceQuote) console.log(`       choiceQuote: "${res.choiceQuote}"`);
      }
      if (notes.length) console.log(`       note: ${notes.join('; ')}`);
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, CASES.length) }, () => worker()));
  return results;
}

async function runOpenEndToEnd() {
  const tmpStore = path.join(os.tmpdir(), `eval-triage-e2e-${crypto.randomUUID()}.json`);
  process.env.RUNTIME_STORE_FILE = tmpStore;
  delete require.cache[require.resolve('../src/server')];
  const { server } = require('../src/server');

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (route, body) => {
    const t0 = Date.now();
    const resp = await fetch(`${base}${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await resp.json();
    return { status: resp.status, ms: Date.now() - t0, json };
  };

  try {
    const sampleText = '我觉得女朋友能帮到 我的地方不多，会有些失衡，怎么办';
    console.log(`\n[E2E] 1) POST /api/diagnose -> "${sampleText}"`);
    const step1 = await post('/api/diagnose', { dilemmaText: sampleText });
    if (!step1.json.ok || !step1.json.clarify) {
      throw new Error(`Expected clarify response, got: ${JSON.stringify(step1.json).slice(0, 300)}`);
    }
    const clarify = step1.json.clarify;
    console.log(`[E2E] clarify returned in ${step1.ms}ms (clarifyId=${clarify.clarifyId})`);

    const focusOpt = clarify.questions[0].options[0];
    const intentOpt = clarify.questions[1].options.find((o) => !o.toLibrary) || clarify.questions[1].options[0];
    const answers = [
      { questionId: 'focus', optionId: focusOpt.id },
      { questionId: 'intent', optionId: intentOpt.id },
    ];
    console.log(`[E2E] 2) POST /api/diagnose -> select "${focusOpt.label}" + "${intentOpt.label}"`);
    const step2 = await post('/api/diagnose', { clarifyId: clarify.clarifyId, answers });
    if (!step2.json.ok || !step2.json.slice) {
      throw new Error(`Expected slice response, got: ${JSON.stringify(step2.json).slice(0, 300)}`);
    }
    console.log(`[E2E] stage-2 slice returned in ${step2.ms}ms (mode=${step2.json.slice.mode}, voicesStatus=${step2.json.slice.voicesStatus}, source=${step2.json.slice.prescriptionSource})`);

    const finalSlice = step2.json.slice.voicesStatus === 'ready'
      ? step2.json.slice
      : (await post('/api/voices', { sliceId: step2.json.slice.sliceId })).json.slice;
    const roads = (finalSlice.diagnosis && finalSlice.diagnosis.crossroad && finalSlice.diagnosis.crossroad.roads) || [];
    const countsByRoad = roads.map((label, idx) => ({
      road: idx,
      label,
      count: (finalSlice.prescriptions || []).filter((p) => p.road === idx).length,
    }));
    const nearCount = (finalSlice.prescriptions || []).filter((p) => Boolean(p.near)).length;

    console.log(`[E2E] final roads=${JSON.stringify(roads)} | total=${(finalSlice.prescriptions || []).length} | near=${nearCount}`);
    return {
      dilemmaText: sampleText,
      chosenAnswers: [focusOpt.label, intentOpt.label],
      ms: { diagnoseClarify: step1.ms, diagnoseSubmitAnswers: step2.ms },
      roads,
      countsByRoad,
      nearCount,
      totalTravelers: (finalSlice.prescriptions || []).length,
    };
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => setTimeout(resolve, 900));
    if (fs.existsSync(tmpStore)) {
      try { fs.unlinkSync(tmpStore); } catch (_e) { /* ignore */ }
    }
  }
}

async function main() {
  if (!isLLMConfigured()) {
    console.error('LLM_API_KEY is not configured in environment/.env');
    process.exit(1);
  }
  const { catalog } = loadCrossroads(path.join(__dirname, '..', 'data', 'crossroads.json'));
  const openTopics = loadOpenTopics(path.join(__dirname, '..', 'data', 'open_topics.json'));
  const llm = createLLM({ clientIp: 'eval_triage', rateLimits: {}, cache: {}, bypassBudget: true });

  console.log(
    `Running ${CASES.length} triage cases against configured model (${process.env.LLM_MODEL || 'default'}), openTopics=${openTopics.catalog.length}...\n`
  );
  const triageResults = await runClassification(catalog, openTopics.catalog, llm);
  const passed = triageResults.filter((r) => r.pass).length;
  console.log(`\n== Classification Summary: ${passed}/${triageResults.length} passed ==`);

  let e2eResult = null;
  if (process.argv.includes('--e2e')) {
    e2eResult = await runOpenEndToEnd();
  }

  const outIdx = process.argv.indexOf('--out');
  if (outIdx > 0 && process.argv[outIdx + 1]) {
    const outPath = path.resolve(process.argv[outIdx + 1]);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify({ triageResults, passed, total: triageResults.length, e2eResult }, null, 2), 'utf8');
    console.log(`Saved evaluation summary to ${outPath}`);
  }

  if (passed < triageResults.length) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[EVAL TRIAGE ERROR]', err);
  process.exit(1);
});
