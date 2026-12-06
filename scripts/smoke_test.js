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
const { server, openTopics, localeService } = require('../src/server');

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

    // 10. Open triage -> clarify -> second submit (skip & answers: open mode + toLibrary)
    const llmClient = require('../src/adapters/llm/llmClient');
    const zhihuClient = require('../src/adapters/zhihu/zhihuClient');
    const origCreateLLM = llmClient.createLLM;
    const origSearchZhihu = zhihuClient.searchZhihuCandidates;
    try {
      let triageCalls = 0;
      let voicesCalls = 0;
      let lastSearchQueries = null;
      const openText = '我觉得女朋友能帮到 我的地方不多，会有些失衡，怎么办';

      zhihuClient.searchZhihuCandidates = async (queries) => {
        lastSearchQueries = queries;
        return {
          live: true,
          items: [
            {
              title: '恋爱里觉得付出失衡怎么处理？',
              authorName: '过来人甲',
              voteUpCount: 88,
              excerpt: '我当时也是觉得失衡。一年后我们把日常开销和家务重新摊开商量，心里舒服多了。',
              excerptLong: '我当时也是觉得失衡。一年后我们把日常开销和家务重新摊开商量，心里舒服多了。',
              url: 'https://www.zhihu.com/question/10001/answer/20001',
            },
            {
              title: '伴侣帮不上忙是什么体验？',
              authorName: '过来人乙',
              voteUpCount: 52,
              excerpt: '以前总指望对方帮衬，半年后我把事业重心收回到自己身上，关系反而轻松了。',
              excerptLong: '以前总指望对方帮衬，半年后我把事业重心收回到自己身上，关系反而轻松了。',
              url: 'https://www.zhihu.com/question/10001/answer/20002',
            },
            {
              title: '长期失衡的感情后来怎样了？',
              authorName: '过来人丙',
              voteUpCount: 34,
              excerpt: '谈了两年实在磨合不来，三个月前和平分开了，现在各自过得挺踏实。',
              excerptLong: '谈了两年实在磨合不来，三个月前和平分开了，现在各自过得挺踏实。',
              url: 'https://www.zhihu.com/question/10001/answer/20003',
            },
          ],
        };
      };

      llmClient.createLLM = () => async (messages) => {
        const sys = String((messages[0] && messages[0].content) || '');
        if (sys.includes('你要先读懂用户眼下的一句话属于哪一类')) {
          triageCalls += 1;
          return {
            risk: false,
            kind: 'open',
            id: '',
            choiceQuote: '',
            quote: '会有些失衡',
            headline: '说到「会有些失衡」，你在意的是这段关系里像一个人在使劲。',
            mechanism: '你期待两个人能互相搭把手，眼下觉得她帮不上多少，憋着别扭又不知从哪开口。',
            questions: [
              {
                id: 'focus',
                text: '这种失衡，主要在哪一块？',
                options: [
                  { id: 'f1', label: '钱和开销', query: '情侣 经济开销失衡 经历' },
                  { id: 'f2', label: '事业与成长', query: '恋爱 成长步调不一致 怎么办' },
                  { id: 'f3', label: '日常分担', query: '情侣 家务日常分担失衡 后来' },
                ],
              },
              {
                id: 'intent',
                text: '你现在更接近哪一种？',
                options: [
                  { id: 'i1', label: '想办法改善' },
                  { id: 'i2', label: '在考虑要不要分开', crossroadId: 'fenshou' },
                  { id: 'i3', label: '还说不清' },
                ],
              },
            ],
          };
        }
        voicesCalls += 1;
        return {
          roads: ['把话摊开商量', '收回过高期待', '分开了'],
          sameKind: '在关系里感到失衡的人',
          picks: [
            { i: 0, road: 0, choice: '摊开商量分工', outcome: '一年后我们把日常开销和家务重新摊开商量，心里舒服多了。', elapsed: '一年后', regret: '不后悔', move: '把开销和家务摊开重商量', why: '你也在意日常失衡' },
            { i: 1, road: 1, choice: '把重心收回自己', outcome: '半年后我把事业重心收回到自己身上，关系反而轻松了。', elapsed: '半年后', regret: '不后悔', move: '不再指望伴侣替自己搭桥', why: '回应你觉得帮不到你的落差' },
            { i: 2, road: 2, choice: '和平分开', outcome: '三个月前和平分开了，现在各自过得挺踏实。', elapsed: '三个月前', regret: '不后悔', move: '磨合无果后体面结束', why: '让你看到另一种后来' },
          ],
          step: {
            text: '拿张纸写下最近两次让你觉得失衡的具体小事，标出你真正希望她搭把手的那一个动作，今晚先自己看清。',
            from: 0,
            firstMinute: '写下最近一次觉得失衡的具体事',
          },
        };
      };

      // 10a. First POST /api/diagnose -> clarify
      const firstOpen = (await post('/api/diagnose', { dilemmaText: openText })).json;
      assert.strictEqual(firstOpen.ok, true);
      assert.ok(firstOpen.clarify && firstOpen.clarify.clarifyId);
      assert.strictEqual(firstOpen.clarify.dilemmaText, openText);
      assert.strictEqual(firstOpen.clarify.quote, '会有些失衡');
      assert.strictEqual(firstOpen.clarify.questions.length, 2);
      assert.strictEqual(firstOpen.clarify.questions[0].options[0].query, undefined, 'server query must not leak');
      assert.strictEqual(firstOpen.clarify.questions[1].options[1].toLibrary, true);
      assert.strictEqual(firstOpen.clarify.questions[1].options[1].crossroadId, undefined, 'crossroadId must not leak');
      assert.strictEqual(triageCalls, 1);

      // 10b. Unknown clarifyId -> 404
      const expired = await post('/api/diagnose', { clarifyId: 'expired_missing_id', skip: true });
      assert.strictEqual(expired.resp.status, 404);
      assert.strictEqual(expired.json.error, '这次追问过期了，请重新提交原话');

      // 10c. Second submit (skip: true) -> open mode slice + 3-way grouped /api/voices
      const skipped = (await post('/api/diagnose', { clarifyId: firstOpen.clarify.clarifyId, skip: true })).json;
      assert.strictEqual(skipped.ok, true);
      assert.strictEqual(triageCalls, 1, 'second submit must not re-run reading model');
      assert.strictEqual(skipped.slice.mode, 'open');
      assert.deepStrictEqual(skipped.slice.answers, []);
      assert.deepStrictEqual(skipped.slice.diagnosis.crossroad.roads, []);
      assert.strictEqual(skipped.slice.diagnosis.headline, firstOpen.clarify.headline);
      assert.strictEqual(skipped.slice.voicesStatus, 'pending');
      const skippedVoices = (await post('/api/voices', { sliceId: skipped.slice.sliceId })).json.slice;
      assert.strictEqual(skippedVoices.voicesStatus, 'ready');
      assert.deepStrictEqual(skippedVoices.diagnosis.crossroad.roads, ['把话摊开商量', '收回过高期待', '分开了']);
      assert.deepStrictEqual(skippedVoices.prescriptions.map((p) => p.road), [0, 1, 2]);

      // 10d. Second submit (answers -> open option i1) -> uses focus query + answers labels
      const answeredOpen = (await post('/api/diagnose', {
        clarifyId: firstOpen.clarify.clarifyId,
        answers: [
          { questionId: 'focus', optionId: 'f1' },
          { questionId: 'intent', optionId: 'i1' },
        ],
      })).json;
      assert.strictEqual(answeredOpen.slice.mode, 'open');
      assert.deepStrictEqual(answeredOpen.slice.answers, ['钱和开销', '想办法改善']);
      await post('/api/voices', { sliceId: answeredOpen.slice.sliceId });
      assert.strictEqual(lastSearchQueries[0], '情侣 经济开销失衡 经历');
      assert.ok(lastSearchQueries.length <= 2);
      assert.ok(voicesCalls >= 2);

      // 10e. Second submit (answers -> toLibrary option i2) -> library slice with user's words & clarify reading
      const answeredLib = (await post('/api/diagnose', {
        clarifyId: firstOpen.clarify.clarifyId,
        answers: [
          { questionId: 'focus', optionId: 'f1' },
          { questionId: 'intent', optionId: 'i2' },
        ],
      })).json;
      assert.strictEqual(answeredLib.slice.matched.id, 'fenshou');
      assert.strictEqual(answeredLib.slice.prescriptionSource, 'library');
      assert.strictEqual(answeredLib.slice.voicesStatus, 'ready');
      assert.strictEqual(answeredLib.slice.dilemmaText, openText);
      assert.strictEqual(answeredLib.slice.diagnosis.quote, firstOpen.clarify.quote);
      assert.strictEqual(answeredLib.slice.diagnosis.headline, firstOpen.clarify.headline);
      assert.strictEqual(answeredLib.slice.diagnosis.mechanism, firstOpen.clarify.mechanism);
      assert.deepStrictEqual(answeredLib.slice.answers, ['钱和开销', '在考虑要不要分开']);
      assert.strictEqual(triageCalls, 1, 'toLibrary branch must not call LLM');
      console.log('[PASS] open triage -> clarify -> skip & answers (open + toLibrary)');

      // 11. Open topic hit -> aspectQuestion override, instant ready slice, near sorting, plus nearest fallback
      const hadImbalance = openTopics.byId.get('imbalance');
      const hadCatIdx = openTopics.catalog.findIndex((c) => c.id === 'imbalance');
      const mockTopic = {
        id: 'imbalance',
        title: '在关系里觉得不平衡',
        sentence: openText,
        scope: '亲密关系失衡',
        approaches: ['摊开谈清分工', '体面分开了'],
        aspectQuestion: '这种不平衡，主要在哪一块？（主题库）',
        aspects: ['钱和日常开销', '家务生活分担', '情绪陪伴支持'],
        travelers: [
          {
            title: '家务分工经历',
            url: 'https://www.zhihu.com/question/90/answer/901',
            authorName: '亲历者A',
            authorBadge: '',
            voteUpCount: 25,
            excerpt: '把家务写下来分工。',
            road: 0,
            choice: '写清单分工',
            outcome: '按照清单执行三个月后，家里气氛轻松了很多。',
            elapsed: '三个月后',
            regret: '不后悔',
            aspects: [{ aspect: 1, quote: '家务全是我一个人在收拾' }],
          },
          {
            title: '开销分摊经历',
            url: 'https://www.zhihu.com/question/90/answer/902',
            authorName: '亲历者B',
            authorBadge: '',
            voteUpCount: 60,
            excerpt: '因为花钱失衡分开。',
            road: 1,
            choice: '和平分手',
            outcome: '分开半年后存下了两万块，整个人不再内耗。',
            elapsed: '半年后',
            regret: '不后悔',
            aspects: [{ aspect: 0, quote: '每次房租和吃饭都是我掏钱' }],
          },
        ],
        step: {
          text: '花15分钟列一下最近三次失衡的具体事，不急着下结论。',
          firstMinute: '写下最近一次失衡的事',
          fromIndex: 0,
          sourceAuthor: '亲历者A',
          sourceTitle: '家务分工经历',
          sourceUrl: 'https://www.zhihu.com/question/90/answer/901',
        },
        pattern: '',
        queries: ['恋爱花钱不对等后来'],
        buildStats: { candidates: 120 },
      };
      openTopics.byId.set('imbalance', mockTopic);
      if (hadCatIdx >= 0) openTopics.catalog.splice(hadCatIdx, 1);
      openTopics.catalog.push({
        id: mockTopic.id,
        title: mockTopic.title,
        scope: mockTopic.scope,
        aspectQuestion: mockTopic.aspectQuestion,
        aspects: mockTopic.aspects,
      });

      try {
        let modeSwitch = 'topic';
        llmClient.createLLM = () => async () => {
          if (modeSwitch === 'topic') {
            return {
              risk: false,
              kind: 'open',
              topicId: 'imbalance',
              nearestId: 'fenshou',
              quote: '会有些失衡',
              headline: '说到「会有些失衡」，你在意的是单向使劲。',
              mechanism: '你希望两个人互相搭把手，现在觉得落差明显。',
              questions: [
                { id: 'focus', text: '将被主题库替换', options: [] },
                {
                  id: 'intent',
                  text: '你现在更接近哪一种？',
                  options: [
                    { id: 'i1', label: '想找她聊聊' },
                    { id: 'i2', label: '在考虑要不要分开', crossroadId: 'fenshou' },
                    { id: 'i3', label: '还说不清' },
                  ],
                },
              ],
            };
          }
          if (modeSwitch === 'choice_nearest') {
            return {
              risk: false,
              kind: 'choice',
              nearestId: 'offer',
              quote: '去香港读研',
              headline: '你在「去香港读研」和留深圳工作之间权衡。',
              mechanism: '继续深造和直接攒经验各有机会成本。',
              roads: ['去香港读研', '留深圳工作'],
              zhihuSearchQueries: ['香港读研还是深圳工作后来'],
            };
          }
          return {
            risk: false,
            kind: 'open',
            topicId: '',
            nearestId: 'luoci',
            quote: '不太想干',
            headline: '「不太想干」说明你被杂事磨得没劲了。',
            mechanism: '每天应付琐碎流程，精力被一点点抽干。',
            questions: [
              {
                id: 'focus',
                text: '哪一块最磨人？',
                options: [
                  { id: 'f1', label: '流程繁琐', query: '工作流程繁琐心累我后来' },
                  { id: 'f2', label: '跨部门扯皮', query: '跨部门扯皮内耗我后来' },
                  { id: 'f3', label: '突发杂活多', query: '职场杂活多我后来' },
                ],
              },
              {
                id: 'intent',
                text: '你现在更接近哪一种？',
                options: [
                  { id: 'i1', label: '想梳理手头事' },
                  { id: 'i2', label: '还说不清' },
                ],
              },
            ],
          };
        };

        const topicClarify = (await post('/api/diagnose', { dilemmaText: openText })).json.clarify;
        assert.strictEqual(topicClarify.questions[0].text, '这种不平衡，主要在哪一块？（主题库）');
        assert.deepStrictEqual(topicClarify.questions[0].options.map((o) => o.label), ['钱和日常开销', '家务生活分担', '情绪陪伴支持']);

        const voicesBefore = voicesCalls;
        const topicReady = (await post('/api/diagnose', {
          clarifyId: topicClarify.clarifyId,
          answers: [
            { questionId: 'focus', optionId: 'f1' },
            { questionId: 'intent', optionId: 'i1' },
          ],
        })).json.slice;
        assert.strictEqual(voicesCalls, voicesBefore, 'topic hit must not trigger live pickVoices');
        assert.strictEqual(topicReady.mode, 'open');
        assert.deepStrictEqual(topicReady.topic, { id: 'imbalance', title: '在关系里觉得不平衡' });
        assert.strictEqual(topicReady.voicesStatus, 'ready');
        assert.strictEqual(topicReady.prescriptionSource, 'library');
        assert.deepStrictEqual(topicReady.roads, [{ label: '摊开谈清分工' }, { label: '体面分开了' }]);
        assert.strictEqual(topicReady.prescriptions[0].authorName, '亲历者B');
        assert.strictEqual(topicReady.prescriptions[0].near.label, '钱和日常开销');
        assert.strictEqual(topicReady.step.fromIndex, 1);

        // Live open fallback (no topic hit) carries `nearest`
        modeSwitch = 'live_nearest';
        const nearClarify = (await post('/api/diagnose', { dilemmaText: '手头杂事太多最近不太想干，怎么办' })).json.clarify;
        const nearSlice = (await post('/api/diagnose', { clarifyId: nearClarify.clarifyId, skip: true })).json.slice;
        assert.strictEqual(nearSlice.mode, 'open');
        assert.strictEqual(nearSlice.voicesStatus, 'pending');
        assert.strictEqual(nearSlice.nearest.id, 'luoci');
        assert.ok(Array.isArray(nearSlice.nearest.roads) && nearSlice.nearest.roads.length === 2);

        // Live choice mode also carries `nearest` when nearestId matches a crossroad
        modeSwitch = 'choice_nearest';
        const choiceNearSlice = (await post('/api/diagnose', { dilemmaText: '去香港读研还是留深圳工作' })).json.slice;
        assert.strictEqual(choiceNearSlice.voicesStatus, 'pending');
        assert.strictEqual(choiceNearSlice.nearest.id, 'offer');
        assert.ok(Array.isArray(choiceNearSlice.nearest.roads) && choiceNearSlice.nearest.roads.length === 2);
        console.log('[PASS] open topic hit (instant ready + near sort) & nearest fallback (open + choice)');
      } finally {
        const idx = openTopics.catalog.findIndex((c) => c.id === 'imbalance');
        if (idx >= 0) openTopics.catalog.splice(idx, 1);
        if (hadImbalance) {
          openTopics.byId.set('imbalance', hadImbalance);
          openTopics.catalog.push({
            id: hadImbalance.id,
            title: hadImbalance.title,
            scope: hadImbalance.scope,
            aspectQuestion: hadImbalance.aspectQuestion,
            aspects: hadImbalance.aspects,
          });
        } else {
          openTopics.byId.delete('imbalance');
        }
      }
    } finally {
      llmClient.createLLM = origCreateLLM;
      zhihuClient.searchZhihuCandidates = origSearchZhihu;
    }

    // 12. GET /api/locale/places & POST /api/locale (3-part schema: culture -> feasibility -> improvements, 6 presets, place_not_open)
    const chuhaiHtml = await (await fetch(`${base}/chuhai.html`)).text();
    assert.ok(chuhaiHtml.includes('/api/locale'));
    assert.ok(!chuhaiHtml.includes('const DATA='), 'chuhai.html must not contain hardcoded fake DATA');

    const placesResp = await fetch(`${base}/api/locale/places`);
    assert.strictEqual(placesResp.status, 200);
    const placesJson = await placesResp.json();
    assert.ok(Array.isArray(placesJson.axes) && placesJson.axes.length === 6, 'top-level axes required');
    assert.ok(Array.isArray(placesJson.places), 'places must be an array');
    assert.deepStrictEqual(
      placesJson.places.map((p) => p.place),
      ['日本', '台湾', '越南'],
      'GET /api/locale/places must return 日本, 台湾, 越南 in exact order'
    );
    for (const p of placesJson.places) {
      assert.ok(typeof p.tone === 'string' && p.tone.length >= 2);
      assert.ok(typeof p.portrait === 'string' && p.portrait.length >= 10);
      assert.ok(p.axes && typeof p.axes.pace === 'number');
      assert.ok(Array.isArray(p.searches) && p.searches.length >= 3 && p.searches.length <= 6);
      assert.ok(Array.isArray(p.articles) && p.articles.length >= 8 && p.articles.length <= 14);
      assert.ok(p.articles.every((a) => a.title && a.url && typeof a.authorName === 'string'));
      assert.ok(p.culture && Array.isArray(p.culture.points) && p.culture.points.length === 6);
    }

    const origCreateLLM2 = llmClient.createLLM;
    const { validateAnalysis } = require('../src/locale_culture');
    try {
      let llmCalls = 0;
      let llmMode = 'ok';

      llmClient.createLLM = () => async (messages) => {
        llmCalls += 1;
        if (llmMode === 'always_fail') return null;
        if (llmMode === 'fail_once' && llmCalls === 1) {
          // Invalid point index 8 triggers 1 automatic validation retry
          return {
            ask: '在越南做外卖饮品店',
            detail: 'enough',
            needs: { core: '测试重试', primary: 'personal', personal: ['测试'], business: [], government: [] },
            verdict: '调整后可以试',
            issues: [{ text: '下标越界应触发重试', point: 8 }, { text: '第二条问题', point: 1 }],
            improvements: [],
            watchouts: [],
            missing: [],
          };
        }
        const usr = JSON.parse(messages[1].content);
        if (usr.product === '今天天气怎么样') {
          return {
            detail: 'offtopic',
            hint: '这里只分析当地产品与生意落地，可试试“在东京卖防风折叠伞”。',
          };
        }
        if (usr.product === '健身房') {
          return {
            ask: '在日本开一家健身房',
            detail: 'thin',
            needs: {
              core: '在规律作息中安全私密地完成日常锻炼',
              primary: 'personal',
              personal: ['上下班顺路快速完成器械锻炼', '不被推销私教打扰地自在运动'],
              business: [],
              government: [],
            },
            verdict: '调整后可以试',
            issues: [
              { text: '新品牌健身房无口碑背书时很难让顾客直接签长期年卡', point: 1 },
              { text: '会员自动扣费与退会违约金不透明极易引发线上差评', point: 3 },
            ],
            improvements: [],
            watchouts: [
              '明确做24小时自助馆还是私教馆，选址差异很大',
              '月费含税价与退会截止日须醒目写在报名首屏',
              '器械区制定清晰消毒与静音守则，避免搭话推销',
            ],
            missing: ['目标客群', '月费价格区间', '场馆面积与形态', '收费模式'],
          };
        }
        return {
          ask: '在胡志明市面向年轻白领开精品越南冰咖啡外送店',
          detail: 'enough',
          needs: {
            core: '下午困倦或同事闲聊时随时点到浓甜冰爽且划算的咖啡',
            primary: 'personal',
            personal: ['午休后快速喝到浓甜带劲的大杯冰咖啡', '电子钱包或货到付现结账省心'],
            business: ['办公室下午茶拼单配送准时算账清楚'],
            government: [],
          },
          verdict: '调整后可以试',
          issues: [
            { text: '主打清淡美式会水土不服，当地日常偏爱浓甜加冰的重口味', point: 3 },
            { text: '下午时段聚单多但骑手交接若算错杯数或附加费易丢复购', point: 2 },
          ],
          improvements: [
            {
              title: '主推炼乳浓冰咖与分装冰杯',
              from: '主推浅烘美式且冰块融化冲淡口感',
              to: '首屏主推越式炼乳浓咖，外送采用咖啡液与满杯冰分装',
              because: '日常习惯每天喝又浓又甜的冰咖啡',
              point: 3,
            },
            {
              title: '开通MoMo钱包与骑手收现',
              from: '仅支持线上绑信用卡先付后送',
              to: '支持货到付现及MoMo付款，袋外钉逐杯明细单供核对',
              because: '现金与电子钱包并行，结账看重核对数量',
              point: 2,
            },
            {
              title: '设Zalo群下午茶拼单满减',
              from: '只投早高峰单杯原价广告',
              to: '下午2点在Zalo推办公室3杯免运费与先享后付券',
              because: '下午常闲坐喝咖啡聊天，Zalo沟通最普及',
              point: 0,
            },
          ],
          watchouts: [],
          missing: [],
        };
      };

      // 12a. Unsupported or missing place -> 400 { error: 'place_not_open' }
      const badPlace1 = await post('/api/locale', { product: '咖啡店', place: '泰国' });
      assert.strictEqual(badPlace1.resp.status, 400);
      assert.strictEqual(badPlace1.json.error, 'place_not_open');

      const badPlace2 = await post('/api/locale', { product: '我做一款习惯打卡工具想试试' });
      assert.strictEqual(badPlace2.resp.status, 400);
      assert.strictEqual(badPlace2.json.error, 'place_not_open');

      // 12b. Short product -> 400 { error: 'invalid_product' }
      const badProd = await post('/api/locale', { product: '短', place: '日本' });
      assert.strictEqual(badProd.resp.status, 400);
      assert.strictEqual(badProd.json.error, 'invalid_product');

      // 12b-2. Mentioned unopened region / 3-place mismatch -> 400; cheap precheck -> 422 (0 LLM calls)
      const bangkokRes = await post('/api/locale', { place: '日本', product: '在曼谷开咖啡店' });
      assert.strictEqual(bangkokRes.resp.status, 400);
      assert.deepStrictEqual(bangkokRes.json, { error: 'place_not_open', mentioned: '曼谷' });

      const mismatchRes = await post('/api/locale', { place: '日本', product: '在台北开一家早餐店' });
      assert.strictEqual(mismatchRes.resp.status, 400);
      assert.deepStrictEqual(mismatchRes.json, { error: 'place_mismatch', mentioned: '台湾', place: '日本' });

      const precheck1 = await post('/api/locale', { place: '日本', product: '！！！！' });
      assert.strictEqual(precheck1.resp.status, 422);
      assert.strictEqual(precheck1.json.error, 'not_product');
      assert.strictEqual(typeof precheck1.json.hint, 'string');

      const precheck2 = await post('/api/locale', { place: '台湾', product: '1234' });
      assert.strictEqual(precheck2.resp.status, 422);
      assert.strictEqual(precheck2.json.error, 'not_product');
      assert.strictEqual(llmCalls, 0, 'place conflicts and cheap prechecks must not invoke LLM');

      // 12c. Six showcase presets hit (<200ms, 0 LLM calls even when llmMode='always_fail')
      localeService.reloadShowcase();
      llmMode = 'always_fail';
      const showcaseSpecs = [
        { place: '日本', product: '咖啡店', detail: 'thin' },
        { place: '日本', product: '在东京开一家社区手冲咖啡店，主打上班族早餐和会员月卡', detail: 'enough' },
        { place: '台湾', product: '咖啡店', detail: 'thin' },
        { place: '台湾', product: '在台北推一款记账 App，免费基础版加每月 60 元订阅', detail: 'enough' },
        { place: '越南', product: '咖啡店', detail: 'thin' },
        { place: '越南', product: '在胡志明市卖电动摩托车，主打年轻上班族', detail: 'enough' },
      ];
      for (const sc of showcaseSpecs) {
        const scStart = Date.now();
        const scHit = await post('/api/locale', { place: sc.place, product: ` ${sc.product} ` });
        const scElapsed = Date.now() - scStart;
        assert.strictEqual(scHit.resp.status, 200);
        assert.ok(scElapsed < 200, `Expected showcase hit <200ms for ${sc.place}/${sc.product}, got ${scElapsed}ms`);
        assert.strictEqual(scHit.json.place, sc.place);
        assert.strictEqual(scHit.json.product, sc.product);
        assert.ok(scHit.json.culture && scHit.json.culture.points.length === 6);
        assert.ok(Array.isArray(scHit.json.axesDef) && scHit.json.axesDef.length === 6);
        assert.ok(Array.isArray(scHit.json.articles) && scHit.json.articles.length >= 8);
        assert.ok(Array.isArray(scHit.json.trace) && scHit.json.trace.length >= 10);
        assert.strictEqual(scHit.json.analysis.detail, sc.detail);
        assert.strictEqual(validateAnalysis(scHit.json.analysis, { expectedDetail: sc.detail }).ok, true);
        assert.strictEqual(scHit.json.traits, undefined, 'legacy traits field must be omitted');
        assert.strictEqual(scHit.json.feasibility, undefined, 'legacy feasibility field must be omitted');
        assert.strictEqual(scHit.json.toneShift, undefined, 'legacy toneShift field must be omitted');
      }
      assert.strictEqual(llmCalls, 0, 'showcase presets must execute 0 LLM calls');

      // 12d. Live enough request (with 1 automatic validation retry) + 30m place+product cache
      localeService.analysisCache.clear();
      llmMode = 'fail_once';
      const liveEnough = await post('/api/locale', {
        place: '越南',
        product: '在胡志明市面向写字楼白领做精品冰咖啡外送店',
      });
      assert.strictEqual(liveEnough.resp.status, 200);
      assert.strictEqual(llmCalls, 2, 'LLM retried once after invalid point index on attempt 1');
      assert.strictEqual(liveEnough.json.analysis.detail, 'enough');
      assert.strictEqual(liveEnough.json.analysis.improvements.length, 3);
      assert.strictEqual(validateAnalysis(liveEnough.json.analysis, { expectedDetail: 'enough' }).ok, true);

      const callsBeforeCache = llmCalls;
      const cachedEnough = await post('/api/locale', {
        place: '越南',
        product: '在胡志明市面向写字楼白领做精品冰咖啡外送店',
      });
      assert.strictEqual(cachedEnough.resp.status, 200);
      assert.strictEqual(llmCalls, callsBeforeCache, '30m analysisCache must prevent repeat LLM call');

      // 12e. Live thin request ("健身房" -> improvements=[], watchouts 3..4, missing 2..4)
      llmMode = 'ok';
      const liveThin = await post('/api/locale', { place: '日本', product: '健身房' });
      assert.strictEqual(liveThin.resp.status, 200);
      assert.strictEqual(liveThin.json.analysis.detail, 'thin');
      assert.deepStrictEqual(liveThin.json.analysis.improvements, []);
      assert.strictEqual(liveThin.json.analysis.watchouts.length, 3);
      assert.strictEqual(liveThin.json.analysis.missing.length, 4);

      // 12e-2. LLM offtopic -> 422 { error: 'not_product', hint }
      const offRes = await post('/api/locale', { place: '日本', product: '今天天气怎么样' });
      assert.strictEqual(offRes.resp.status, 422);
      assert.strictEqual(offRes.json.error, 'not_product');
      assert.ok(offRes.json.hint.includes('防风折叠伞'));

      // 12f. Persistent LLM failure -> 502 { error: 'llm' }
      llmMode = 'always_fail';
      const failRes = await post('/api/locale', { place: '日本', product: '在大阪开一家24小时自助洗衣店' });
      assert.strictEqual(failRes.resp.status, 502);
      assert.strictEqual(failRes.json.error, 'llm');

      console.log('[PASS] /api/locale/places & /api/locale (3-part schema, 6 showcase presets <200ms, thin/enough validation, 1-retry, 30m cache, place_not_open & 502)');
    } finally {
      llmClient.createLLM = origCreateLLM2;
    }

    console.log('\nALL SMOKE TESTS PASSED');
  } finally {
    server.close();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  }
}

run().catch((err) => {
  console.error('[SMOKE TEST FAILED]', err);
  process.exit(1);
});
