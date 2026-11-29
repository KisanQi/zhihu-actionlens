/**
 * Offline smoke test (`npm run smoke`).
 * Runs with the model and Zhihu keys blanked, so it checks the plumbing and
 * every fallback path without spending tokens or depending on the network:
 *   presets · rules fallback · two-stage voices · safety screen · receipt ·
 *   two-person reading · 213-item scale compatibility · static assets
 * Live quality is checked separately by `node scripts/eval_sentences.js`.
 */

process.env.LLM_API_KEY = '';
process.env.ZHIHU_ACCESS_SECRET = '';
process.env.ZHIHU_DEV_SELF_FOOTPRINT = '';

const assert = require('assert');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { VIA_STRENGTHS } = require('../src/core/via/taxonomy');
const { server } = require('../src/server');

async function run() {
  assert.strictEqual(VIA_STRENGTHS.length, 24, 'Must contain all 24 VIA strengths');

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body, headers = {}) => {
    const resp = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    return { resp, json: await resp.json() };
  };

  try {
    // 1. Health & config
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.strictEqual(health.ok, true);
    assert.strictEqual(health.theme, 'kanshan');
    assert.strictEqual(health.llmConfigured, false, 'smoke test must run with the model off');
    const cfg = await (await fetch(`${base}/api/config`)).json();
    assert.strictEqual(cfg.presets.length, 3);
    assert.strictEqual(cfg.devSelfReady, false);
    console.log('[PASS] health & config');

    const libraryRow = cfg.crossroads[0];
    assert.ok(libraryRow && cfg.crossroads.every(row => row.counts.length === row.roads.length && row.counts.every(count => count >= 2)));
    const instant = Date.now();
    const { slice: library } = (await post('/api/diagnose', {crossroadId:libraryRow.id})).json;
    assert.ok(Date.now() - instant < 1000, 'library lookup must return within one second');
    assert.strictEqual(library.voicesStatus, 'ready');
    assert.strictEqual(library.prescriptionSource, 'library');
    assert.strictEqual(library.diagnosis.engineSource, 'library');
    assert.strictEqual(library.diagnosis.quote, '');
    assert.strictEqual(library.dilemmaText, libraryRow.sentence);
    assert.deepStrictEqual(library.diagnosis.crossroad.roads, libraryRow.roads);
    assert.deepStrictEqual(library.roads.map(route => route.label), libraryRow.roads);
    assert.ok(library.diagnosis.headline && library.diagnosis.mechanism && library.diagnosis.overused.id && library.diagnosis.overused.stateMood && library.diagnosis.suppressed.id);
    assert.strictEqual(typeof library.pattern, 'string');
    assert.strictEqual(library.prescriptions.length, libraryRow.counts.reduce((sum,count) => sum+count,0));
    assert.ok(library.step.text && library.step.firstMinute && library.prescriptions.every(item => item.url && item.outcome));
    assert.strictEqual(library.step.text, library.diagnosis.counterIntuitiveRx);
    assert.strictEqual(library.step.sourceUrl, library.prescriptions[library.step.fromIndex].url);
    assert.deepStrictEqual((await post('/api/voices', {sliceId:library.sliceId})).json.slice,library);
    console.log('[PASS] instant library slice, attribution and voices');

    const previous = process.env.CROSSROADS_FILE;
    process.env.CROSSROADS_FILE = path.join(os.tmpdir(), `missing-crossroads-${crypto.randomUUID()}.json`);
    delete require.cache[require.resolve('../src/server')];
    const missing = require('../src/server').server;
    if (previous === undefined) delete process.env.CROSSROADS_FILE; else process.env.CROSSROADS_FILE = previous;
    await new Promise(resolve => missing.listen(0, '127.0.0.1', resolve));
    try {
      const response = await fetch(`http://127.0.0.1:${missing.address().port}/api/config`);
      assert.strictEqual(response.status, 200);
      assert.deepStrictEqual((await response.json()).crossroads, []);
    } finally { missing.close(); }
    console.log('[PASS] server starts without library');

    // 2. Preset: shipped result if built, otherwise rules; either way a full slice
    const t0 = Date.now();
    const preset = (await post('/api/diagnose', { presetId: 'preset_collector', nickname: '测试选手A' })).json;
    assert.strictEqual(preset.ok, true);
    assert.ok(preset.slice.sliceId && preset.slice.diagnosis.headline);
    const presetReady = preset.slice.voicesStatus === 'ready'
      ? preset.slice
      : (await post('/api/voices', { sliceId: preset.slice.sliceId })).json.slice;
    assert.ok(presetReady.step && presetReady.step.text, 'preset must end with a step');
    console.log(`[PASS] preset in ${Date.now() - t0}ms (${preset.slice.diagnosis.engineSource}) -> ${preset.slice.diagnosis.headline}`);

    // 3. Free text with the model off: rules fallback, then stage 2 completes
    const mock = await post('/api/auth/mock', { personaId: 'persona_gentle' });
    const cookie = mock.resp.headers.get('set-cookie');
    assert.ok(cookie && cookie.includes('via_sid='), 'Must set HttpOnly session cookie');
    const free = (await post(
      '/api/diagnose',
      { dilemmaText: '别人找我帮忙总是不好意思拒绝，回消息删改半天很内耗' },
      { Cookie: cookie.split(';')[0] }
    )).json;
    assert.strictEqual(free.ok, true);
    assert.strictEqual(free.slice.diagnosis.engineSource, 'rules_fallback');
    assert.strictEqual(free.slice.footprintUsed, true, 'Must note the sample footprint');
    assert.strictEqual(free.slice.voicesStatus, 'pending');
    const freeReady = (await post('/api/voices', { sliceId: free.slice.sliceId })).json.slice;
    assert.strictEqual(freeReady.voicesStatus, 'ready');
    assert.ok(freeReady.step.text, 'rules fallback must still give a step');
    assert.strictEqual(freeReady.step.sourceAuthor, '', 'no author may be credited when nothing was retrieved');
    console.log(`[PASS] rules fallback -> ${free.slice.diagnosis.overused.zhName} / ${freeReady.prescriptionSource} / step ok`);

    // 4. Safety: explicit self-harm wording never reaches the engine
    const crisis = (await post('/api/diagnose', { dilemmaText: '我真的不想活了，撑不下去' })).json;
    assert.ok(crisis.slice.safety && crisis.slice.safety.lines.length >= 1);
    assert.strictEqual(crisis.slice.diagnosis, undefined);
    console.log('[PASS] safety screen');

    // 5. Too-short input is refused
    const short = await post('/api/diagnose', { dilemmaText: '烦' });
    assert.strictEqual(short.resp.status, 400);
    console.log('[PASS] short input refused');

    // 6. Receipt
    const receipt = (await post('/api/receipt', { sliceId: freeReady.sliceId, nickname: '测试搭档B', note: '写出来没那么难' })).json;
    assert.strictEqual(receipt.slice.ownerName, '测试搭档B');
    assert.ok(receipt.slice.receipt.doneAt > 0);
    console.log('[PASS] receipt');

    // 7. Two-person reading
    const dual = (await post('/api/dual-match', { inviterSliceId: preset.slice.sliceId, partnerSliceId: freeReady.sliceId })).json;
    assert.strictEqual(dual.ok, true);
    assert.ok(dual.match.synergyScore > 0);
    const inviter = await (await fetch(`${base}/api/slice/${preset.slice.sliceId}`)).json();
    assert.strictEqual(inviter.inviter.ownerName, '测试选手A');
    console.log(`[PASS] two-person reading -> ${dual.match.chemistryTitle} (${dual.match.synergyScore})`);

    // 8. Standard 213-item scale scores still drive the rules engine
    const scale = (await post('/api/diagnose', {
      rawScaleScores: {
        'Appreciation of Beauty／欣赏美与卓越': 4.85,
        'Originality/Creativity／创造力': 4.60,
        'Industry/Perseverance/Persistence／毅力': 2.10,
      },
      dilemmaText: '觉得初稿不够完美一直在改配色',
    })).json;
    assert.strictEqual(scale.slice.diagnosis.overused.id, 'appreciation_of_beauty');
    console.log(`[PASS] scale scores -> ${scale.slice.diagnosis.overused.ipipKey}`);

    // 9. Static assets
    const gif = await fetch(`${base}/assets/kanshan/coding.gif`);
    assert.strictEqual(gif.status, 200);
    assert.strictEqual(gif.headers.get('content-type'), 'image/gif');
    const dev = await post('/api/auth/dev-self', {});
    assert.strictEqual(dev.resp.status, 404, 'dev-only footprint route must be off by default');
    console.log('[PASS] static assets, dev route closed');

    console.log('\nALL SMOKE TESTS PASSED');
  } finally {
    server.close();
  }
}

run().catch((err) => {
  console.error('[SMOKE TEST FAILED]', err);
  process.exit(1);
});
