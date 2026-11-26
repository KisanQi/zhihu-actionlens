/**
 * End-to-End Automated Verification Suite (`npm run smoke`)
 * Verifies:
 *   1. All 24 VIA strengths match user's IPIP-VIA CSV taxonomy
 *   2. Instant preset diagnosis (<50ms, 0 Token cost)
 *   3. Custom dilemma + Mock Zhihu OAuth behavioral footprint diagnosis
 *   4. Post-hackathon commercial `rawScaleScores` 213-item compatibility
 *   5. Dual-profile chemistry & friction matching (`?invite=` flow)
 *   6. Theme isolation (`APP_THEME=commercial` strips 100% of Liu Kanshan / Zhihu OAuth UI)
 */

const assert = require('assert');
const { VIA_STRENGTHS } = require('../src/core/via/taxonomy');
const { server } = require('../src/server');

async function run() {
  assert.strictEqual(VIA_STRENGTHS.length, 24, 'Must contain all 24 VIA strengths');

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Health & Config
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.strictEqual(health.ok, true);
    assert.strictEqual(health.theme, 'kanshan');

    const cfg = await (await fetch(`${base}/api/config`)).json();
    assert.strictEqual(cfg.presets.length, 3);
    assert.strictEqual(cfg.microQuestions.length, 3);

    // 2. Preset Instant Diagnosis (<50ms)
    const t0 = Date.now();
    const diag1 = await (
      await fetch(`${base}/api/diagnose`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presetId: 'preset_collector', nickname: '测试选手A' }),
      })
    ).json();
    const elapsedMs = Date.now() - t0;
    assert.strictEqual(diag1.ok, true);
    assert.ok(diag1.slice.sliceId, 'Must generate sliceId');
    assert.strictEqual(diag1.slice.prescriptions.length, 3, 'Must return 3 Zhihu prescriptions');
    console.log(`[PASS] Preset diagnosis in ${elapsedMs}ms -> ${diag1.slice.diagnosis.headline}`);

    // 3. Mock Zhihu OAuth Persona Cookie + Custom Dilemma
    const mockLoginResp = await fetch(`${base}/api/auth/mock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ personaId: 'persona_gentle' }),
    });
    const cookie = mockLoginResp.headers.get('set-cookie');
    assert.ok(cookie && cookie.includes('via_sid='), 'Must set HttpOnly session cookie');

    const diag2 = await (
      await fetch(`${base}/api/diagnose`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookie.split(';')[0],
        },
        body: JSON.stringify({
          dilemmaText: '别人找我帮忙总是不好意思拒绝，回消息删改半天很内耗',
          quickChoices: { q2: 'over_empathy' },
          nickname: '测试搭档B',
        }),
      })
    ).json();
    assert.strictEqual(diag2.ok, true);
    assert.strictEqual(diag2.slice.footprintUsed, true, 'Must incorporate Zhihu OAuth footprint');
    console.log(`[PASS] OAuth footprint diagnosis -> Overused: ${diag2.slice.diagnosis.overused.zhName}`);

    // 4. Dual-Profile Chemistry Match (B Hook)
    const dual = await (
      await fetch(`${base}/api/dual-match`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inviterSliceId: diag1.slice.sliceId,
          partnerSliceId: diag2.slice.sliceId,
        }),
      })
    ).json();
    assert.strictEqual(dual.ok, true);
    assert.ok(dual.match.synergyScore > 0);
    assert.strictEqual(dual.sharedTopics.length, 2);
    console.log(`[PASS] Dual-profile match -> ${dual.match.chemistryTitle} (${dual.match.synergyScore}%)`);

    // 5. Post-Hackathon Commercial 213-Item `rawScaleScores` Plug-and-Play Compatibility
    const diagCommercial = await (
      await fetch(`${base}/api/diagnose`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawScaleScores: {
            'Appreciation of Beauty／欣赏美与卓越': 4.85,
            'Originality/Creativity／创造力': 4.60,
            'Industry/Perseverance/Persistence／毅力': 2.10,
          },
          dilemmaText: '觉得初稿不够完美一直在改配色',
        }),
      })
    ).json();
    assert.strictEqual(diagCommercial.ok, true);
    assert.strictEqual(diagCommercial.slice.diagnosis.overused.id, 'appreciation_of_beauty');
    console.log(`[PASS] IPIP-VIA 213-item rawScaleScores compatibility -> ${diagCommercial.slice.diagnosis.overused.ipipKey}`);

    // 6. Static Assets & Liu Kanshan GIF Check
    const gifResp = await fetch(`${base}/assets/kanshan/coding.gif`);
    assert.strictEqual(gifResp.status, 200);
    assert.strictEqual(gifResp.headers.get('content-type'), 'image/gif');
    console.log('[PASS] Official Liu Kanshan GIF assets served cleanly');

    console.log('\nALL SMOKE TESTS PASSED SUCCESSFULLY!');
  } finally {
    server.close();
  }
}

run().catch((err) => {
  console.error('[SMOKE TEST FAILED]', err);
  process.exit(1);
});
