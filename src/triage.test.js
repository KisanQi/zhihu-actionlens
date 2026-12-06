const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
  triageDilemma,
  validateTriageResult,
  createClarifyStore,
  toPublicClarify,
} = require('./triage');
const { loadCrossroads } = require('./crossroads');
const { openTopicSlice, buildNearest, loadOpenTopics } = require('./open_topics');
const { pickVoices } = require('./core/via/insightEngine');
const { publicVoice, finishVoices } = require('./pipeline');
const { diagnoseViaSlice } = require('./core/via/diagnosisEngine');

const library = loadCrossroads(path.join(__dirname, '../data/crossroads.json'));
const catalog = library.catalog;

const validQuestionsRaw = [
  {
    id: 'focus',
    text: '这种失衡，主要在哪一块？',
    options: [
      { id: 'f1', label: '钱和开销', query: '情侣 经济开销失衡 经历' },
      { id: 'f2', label: '情绪支持', query: '恋爱 情绪价值不对等 怎么办' },
      { id: 'f3', label: '成长步调', query: '情侣 成长速度不一致 后来' },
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
];

test('validateTriageResult accepts valid library match with verbatim choiceQuote', () => {
  const text = '谈了五年，到底要不要分手';
  const res = validateTriageResult({
    risk: false,
    kind: 'library',
    id: 'fenshou',
    choiceQuote: '到底要不要分手',
    quote: '谈了五年',
    headline: '「谈了五年」让你舍不得轻易松手，可心里已经在问去留。',
    mechanism: '五年的习惯和投入都在拉着你，往前走或停下都觉得沉重。',
    questions: [],
  }, text, catalog);

  assert.equal(res.kind, 'library');
  assert.equal(res.id, 'fenshou');
  assert.equal(res.choiceQuote, '到底要不要分手');
  assert.equal(res.quote, '谈了五年');

  // Recovers library match when headline wraps choiceQuote instead of quote
  const jieqianRes = validateTriageResult({
    risk: false,
    kind: 'library',
    id: 'jieqian',
    choiceQuote: '借还是不借',
    quote: '朋友找我借两万',
    headline: '朋友开口借两万，你拿不准「借还是不借」。',
    mechanism: '钱和情分搅在一起，借不借都觉得有负担。',
    questions: [],
  }, '朋友找我借两万，借还是不借', catalog);
  assert.equal(jieqianRes.kind, 'library');
  assert.equal(jieqianRes.id, 'jieqian');
  assert.equal(jieqianRes.quote, '借还是不借');

  // Recovers exact verbatim substring when user input contains an accidental internal space
  const spacedText = '我觉得女朋友能帮到 我的地方不多，会有些失衡，怎么办';
  const spacedRes = validateTriageResult({
    risk: false,
    kind: 'open',
    quote: '能帮到我的地方不多',
    headline: '你觉得「能帮到我的地方不多」，心里有点失衡',
    mechanism: '你期待两个人互相搭把手，落差让你卡住。',
    questions: validQuestionsRaw,
  }, spacedText, catalog);
  assert.equal(spacedRes.kind, 'open');
  assert.equal(spacedRes.quote, '能帮到 我的地方不多');
  assert.ok(spacedText.includes(spacedRes.quote));
  assert.ok(spacedRes.headline.includes(`「${spacedRes.quote}」`));
});

test('validateTriageResult downgrades library to open when choiceQuote is not a substring', () => {
  const text = '我觉得女朋友能帮到 我的地方不多，会有些失衡，怎么办';
  const res = validateTriageResult({
    risk: false,
    kind: 'library',
    id: 'fenshou',
    choiceQuote: '要不要分手', // not in text
    quote: '会有些失衡',
    headline: '「会有些失衡」让你在这段关系里觉得使不上劲。',
    mechanism: '你期待两个人能互相搭把手，眼下的落差让你心里悬着。',
    questions: validQuestionsRaw,
  }, text, catalog);

  assert.equal(res.kind, 'open');
  assert.equal(res.downgradedFromLibrary, true);
  assert.ok(Array.isArray(res.questions));
  assert.equal(res.questions.length, 2);
});

test('triageDilemma fetches open clarify when library is downgraded without questions', async () => {
  const text = '我觉得女朋友能帮到 我的地方不多，会有些失衡，怎么办';
  let calls = 0;
  const fakeLlm = async () => {
    calls += 1;
    if (calls === 1) {
      return {
        risk: false,
        kind: 'library',
        id: 'fenshou',
        choiceQuote: '分还是不分', // hallucinated, not in text
        quote: '会有些失衡',
        headline: '「会有些失衡」让你心里有些落差。',
        mechanism: '你希望彼此能互相支撑，现在却觉得单向用力。',
        questions: [],
      };
    }
    return {
      risk: false,
      kind: 'open',
      quote: '会有些失衡',
      headline: '「会有些失衡」说明你真正在意的是两个人能不能互相搭把手。',
      mechanism: '你感觉自己扛得更多，又还没想清楚这层落差该怎么开口。',
      questions: validQuestionsRaw,
    };
  };

  const res = await triageDilemma(text, catalog, fakeLlm);
  assert.equal(calls, 2);
  assert.equal(res.kind, 'open');
  assert.equal(res.questions[0].id, 'focus');
  assert.equal(res.questions[1].id, 'intent');
});

test('validateTriageResult handles risk, choice, open public projection and rejects malformed open payloads', () => {
  const text = '我和室友因为打扫卫生老是闹别扭';
  assert.deepEqual(validateTriageResult({ risk: true, kind: 'open' }, text, catalog), { kind: 'risk' });

  const choiceRes = validateTriageResult({
    risk: false,
    kind: 'choice',
    quote: '去香港读研',
    headline: '「去香港读研」还是留深工作，你卡在两边代价都真实。',
    mechanism: '一边是学历跳板，一边是眼下稳定的现金流。',
  }, '去香港读研还是留深圳工作', catalog);
  assert.equal(choiceRes.kind, 'choice');

  const openRes = validateTriageResult({
    risk: false,
    kind: 'open',
    quote: '老是闹别扭',
    headline: '因为打扫卫生「老是闹别扭」，消耗你的是每天低头不见抬头见。',
    mechanism: '不说自己憋屈，说了又怕住在一起尴尬。',
    questions: [
      {
        id: 'focus',
        text: '卫生这件事，最让你烦的是哪一点？',
        options: [
          { id: 'f1', label: '公共区乱堆', query: '合租 室友 公共区域卫生 矛盾' },
          { id: 'f2', label: '说了也不改', query: '室友 不讲卫生 沟通无效 经历' },
          { id: 'f3', label: '轮流表形同虚设', query: '室友 值日表 不打扫 怎么办' },
        ],
      },
      {
        id: 'intent',
        text: '你现在更倾向怎么处理？',
        options: [
          { id: 'i1', label: '再定一次规矩' },
          { id: 'i2', label: '考虑换房搬走', crossroadId: 'not_in_library' },
          { id: 'i3', label: '还说不清' },
        ],
      },
    ],
  }, text, catalog);

  assert.equal(openRes.kind, 'open');
  // Unknown crossroadId must be stripped so toLibrary is not emitted when library lacks it
  assert.equal(openRes.questions[1].options[1].crossroadId, null);

  const pub = toPublicClarify({
    clarifyId: 'abc123',
    dilemmaText: text,
    ...openRes,
  });
  assert.equal(pub.questions[0].options[0].query, undefined);
  assert.equal(pub.questions[1].options[1].toLibrary, undefined);
  assert.equal(pub.questions[1].options[1].crossroadId, undefined);

  // Rejects fewer than 3 focus options
  assert.equal(validateTriageResult({
    risk: false,
    kind: 'open',
    quote: '老是闹别扭',
    headline: '「老是闹别扭」让你很烦。',
    mechanism: '住在一起抬头不见低头见。',
    questions: [
      { id: 'focus', text: '哪一块？', options: [{ id: 'f1', label: '太脏', query: '室友太脏' }, { id: 'f2', label: '不沟通', query: '室友不沟通' }] },
      validQuestionsRaw[1],
    ],
  }, text, catalog), null);

  // Rejects focus label > 10 chars
  assert.equal(validateTriageResult({
    risk: false,
    kind: 'open',
    quote: '老是闹别扭',
    headline: '「老是闹别扭」让你很烦。',
    mechanism: '住在一起抬头不见低头见。',
    questions: [
      {
        id: 'focus',
        text: '哪一块？',
        options: [
          { id: 'f1', label: '超过十个字的超长选项标签名', query: '室友卫生' },
          { id: 'f2', label: '说了不听', query: '室友不听' },
          { id: 'f3', label: '作息冲突', query: '室友作息' },
        ],
      },
      validQuestionsRaw[1],
    ],
  }, text, catalog), null);

  // Rejects headline > 40 chars
  assert.equal(validateTriageResult({
    risk: false,
    kind: 'open',
    quote: '老是闹别扭',
    headline: '因为打扫卫生「老是闹别扭」，每天回到房间看到满地垃圾都让你觉得非常疲惫而且不知道该怎么继续相处下去。',
    mechanism: '住在一起抬头不见低头见。',
    questions: validQuestionsRaw,
  }, text, catalog), null);

  // Rejects intent without trailing "还说不清"-style option
  assert.equal(validateTriageResult({
    risk: false,
    kind: 'open',
    quote: '老是闹别扭',
    headline: '「老是闹别扭」让你很烦。',
    mechanism: '住在一起抬头不见低头见。',
    questions: [
      validQuestionsRaw[0],
      { id: 'intent', text: '怎么想？', options: [{ id: 'i1', label: '直接摊牌' }, { id: 'i2', label: '自己忍着' }] },
    ],
  }, text, catalog), null);
});

test('createClarifyStore enforces 500 cap FIFO and resolves answers / skip', () => {
  const store = createClarifyStore(500);
  const parsed = validateTriageResult({
    risk: false,
    kind: 'open',
    quote: '会有些失衡',
    headline: '「会有些失衡」让你开始在意这段关系里的分工。',
    mechanism: '一边不想斤斤计较，一边又觉得长期单向付出很累。',
    questions: validQuestionsRaw,
  }, '我觉得女朋友能帮到我的地方不多，会有些失衡，怎么办', catalog);

  for (let i = 0; i < 505; i += 1) {
    store.save({
      clarifyId: `cid_${i}`,
      dilemmaText: '我觉得女朋友能帮到我的地方不多，会有些失衡，怎么办',
      ...parsed,
    });
  }
  assert.equal(store.size, 500);
  assert.equal(store.get('cid_0'), null);
  assert.equal(store.get('cid_4'), null);
  assert.ok(store.get('cid_5'));
  assert.ok(store.get('cid_504'));

  const pub = toPublicClarify(store.get('cid_504'));
  assert.equal(pub.questions[1].options[1].toLibrary, true);
  assert.equal(pub.questions[1].options[1].crossroadId, undefined);
  assert.equal(pub.questions[0].options[0].query, undefined);

  const skipped = store.resolveSubmission('cid_504', { skip: true });
  assert.deepEqual(skipped.answerLabels, []);
  assert.equal(skipped.toLibraryCrossroadId, null);

  const chosen = store.resolveSubmission('cid_504', {
    answers: [
      { questionId: 'focus', optionId: 'f1' },
      { questionId: 'intent', optionId: 'i2' },
    ],
  });
  assert.deepEqual(chosen.answerLabels, ['钱和开销', '在考虑要不要分开']);
  assert.equal(chosen.focusOption.query, '情侣 经济开销失衡 经历');
  assert.equal(chosen.toLibraryCrossroadId, 'fenshou');
});

test('pickVoices open mode groups by supported approaches, caps at 6, and relaxes publicVoice road index', async () => {
  const candidates = Array.from({ length: 7 }, (_, i) => ({
    title: `回答标题 ${i}`,
    authorName: `答主${i}`,
    voteUpCount: 20 + i,
    excerpt: `这是第 ${i} 位答主的经历。半年后我们重新商量了日常开支，日子终于顺畅了不少。`,
    excerptLong: `这是第 ${i} 位答主的经历。半年后我们重新商量了日常开支，日子终于顺畅了不少。`,
    url: `https://www.zhihu.com/question/100/answer/${i}`,
  }));

  let capturedMessages = null;
  const fakeLlm = async (messages) => {
    capturedMessages = messages;
    return {
      roads: ['把话摊开说', '没人选的空做法', '重新分工'],
      sameKind: '觉得付出不对等的人',
      picks: [
        { i: 0, road: 0, choice: '摊开聊期望', outcome: '半年后我们重新商量了日常开支，日子终于顺畅了不少。', elapsed: '半年后', regret: '不后悔', move: '找周末把账算清', why: '你也在意开销失衡' },
        { i: 1, road: 2, choice: '按收入比例分摊', outcome: '不是原文子串会被清空', elapsed: '半年后', regret: '复杂', move: '建了共同账户', why: '对应你选的钱和开销' },
        { i: 2, road: 2, choice: '家务和开销重分', outcome: '半年后我们重新商量了日常开支，日子终于顺畅了不少。', elapsed: '三年后不存在', regret: '不后悔', move: '各自认领擅长部分', why: '帮你看分工怎么调' },
        { i: 3, road: -1, choice: '先各自攒钱', outcome: '半年后我们重新商量了日常开支，日子终于顺畅了不少。', elapsed: '半年后', regret: '', move: '不混用生活费', why: '另一种折中处理' },
        { i: 4, road: 0, choice: '直接说清委屈', outcome: '半年后我们重新商量了日常开支，日子终于顺畅了不少。', elapsed: '半年后', regret: '不后悔', move: '不攒怨气当面聊', why: '避免一直憋着' },
        { i: 5, road: 2, choice: '换种方式搭伙', outcome: '半年后我们重新商量了日常开支，日子终于顺畅了不少。', elapsed: '半年后', regret: '后悔', move: '试行一个月新分工', why: '低成本试探' },
        { i: 6, road: 0, choice: '第七条应被截断', outcome: '半年后我们重新商量了日常开支，日子终于顺畅了不少。', elapsed: '半年后', regret: '不后悔', move: '多出的一条', why: '验证最多6条' },
      ],
      step: {
        text: '拿张纸写下最近三次让你觉得失衡的具体小事，先自己看清集中在钱还是家务，今晚不急着做决定。',
        from: 0,
        firstMinute: '写下最近一次觉得失衡的事',
      },
    };
  };

  const picked = await pickVoices({
    dilemmaText: '我觉得女朋友能帮到我的地方不多，会有些失衡，怎么办',
    candidates,
    mode: 'open',
    focus: '钱和开销',
    intent: '想办法改善',
  }, fakeLlm);

  assert.ok(capturedMessages[1].content.includes('钱和开销'));
  assert.ok(capturedMessages[1].content.includes('想办法改善'));
  // Unsupported middle approach ('没人选的空做法') must be removed, indices compacted to [0, 1]
  assert.deepEqual(picked.roads, ['把话摊开说', '重新分工']);
  assert.equal(picked.picks.length, 6);
  assert.equal(picked.picks[0].road, 0);
  assert.equal(picked.picks[1].road, 1);
  assert.equal(picked.picks[1].outcome, ''); // failed verifySubstring
  assert.equal(picked.picks[2].elapsed, ''); // failed verifySubstring
  assert.equal(picked.picks[3].road, -1);

  // Verify 3-road relaxation in publicVoice
  const v2 = publicVoice(candidates[0], { road: 2, choice: '分开了' }, 3);
  assert.equal(v2.road, 2);
  assert.equal(publicVoice(candidates[0], { road: 2, choice: '分开了' }, 2).road, -1);

  // Verify finishVoices open mode writes roads on success and keeps [] on model failure
  const diag = await diagnoseViaSlice({ dilemmaText: '我觉得女朋友能帮到我的地方不多，会有些失衡，怎么办' });
  diag.crossroad = { roads: [] };
  finishVoices({
    roads: picked.roads,
    prescriptions: picked.picks.map((p) => publicVoice(candidates[p.i], p, picked.roads.length)),
    step: { text: picked.step.text, firstMinute: picked.step.firstMinute, fromIndex: 0 },
    sameKind: picked.sameKind,
    prescriptionSource: 'zhihu_live_api',
  }, diag, { mode: 'open' });
  assert.deepEqual(diag.crossroad.roads, ['把话摊开说', '重新分工']);

  const diagFail = await diagnoseViaSlice({ dilemmaText: '我觉得女朋友能帮到我的地方不多，会有些失衡，怎么办' });
  diagFail.crossroad = { roads: [] };
  finishVoices(null, diagFail, { mode: 'open' });
  assert.deepEqual(diagFail.crossroad.roads, []);
});

test('open topic hit overrides clarify focus, sorts near travelers first, and validates nearestId', async () => {
  const sampleTopic = {
    id: 'imbalance',
    title: '在关系里觉得不平衡',
    sentence: '我觉得另一半能帮到我的地方不多，心里有些失衡',
    scope: '伴侣相处失衡困扰',
    approaches: ['摊开谈清分工', '空做法无支持', '体面分开了'],
    aspectQuestion: '这种不平衡，主要在哪一块？',
    aspects: ['钱和日常开销', '家务生活分担', '情绪陪伴支持'],
    travelers: [
      {
        title: '来源小步回答（未提钱）',
        url: 'https://www.zhihu.com/question/1/answer/101',
        authorName: '作者甲',
        authorBadge: '',
        voteUpCount: 30,
        excerpt: '我们把家务重新列了清单分工。',
        road: 0,
        choice: '列清单分工',
        outcome: '重新分工半年后，家里再也没因为洗碗吵过架了。',
        elapsed: '半年后',
        regret: '不后悔',
        aspects: [{ aspect: 1, quote: '以前家务全压在我一个人身上' }],
      },
      {
        title: '提到钱的回答A',
        url: 'https://www.zhihu.com/question/1/answer/102',
        authorName: '作者乙',
        authorBadge: '',
        voteUpCount: 80,
        excerpt: '因为开销不对等谈了一次。',
        road: 2,
        choice: '和平分开',
        outcome: '分开一年后各自财务清爽，再也不用算计谁多付了。',
        elapsed: '一年后',
        regret: '不后悔',
        aspects: [{ aspect: 0, quote: '每次出去吃饭房租全是我一个人在掏钱' }],
      },
      {
        title: '提到钱的回答B',
        url: 'https://www.zhihu.com/question/1/answer/103',
        authorName: '作者丙',
        authorBadge: '',
        voteUpCount: 45,
        excerpt: '建了共同小金库。',
        road: 0,
        choice: '建共同账户',
        outcome: '建了共同账户之后，日常买菜交水电再也没心里别扭过。',
        elapsed: '',
        regret: '不后悔',
        aspects: [{ aspect: 0, quote: '开销大头一直在我这边，久了心里失衡' }],
      },
    ],
    step: {
      text: '拿张纸分两栏写下最近三次觉得失衡的小事，只记事实不评价。',
      firstMinute: '写下最近一次觉得失衡的事',
      fromIndex: 0,
      sourceAuthor: '作者甲',
      sourceTitle: '来源小步回答（未提钱）',
      sourceUrl: 'https://www.zhihu.com/question/1/answer/101',
    },
    pattern: '',
    queries: ['恋爱花钱不对等后来'],
    buildStats: { candidates: 240 },
  };

  const topicCatalog = [{
    id: sampleTopic.id,
    title: sampleTopic.title,
    scope: sampleTopic.scope,
    aspectQuestion: sampleTopic.aspectQuestion,
    aspects: sampleTopic.aspects,
  }];

  const text = '我觉得女朋友能帮到 我的地方不多，会有些失衡，怎么办';
  const triaged = validateTriageResult({
    risk: false,
    kind: 'open',
    topicId: 'imbalance',
    nearestId: 'fenshou',
    quote: '会有些失衡',
    headline: '「会有些失衡」让你开始在意这段关系里的不对等。',
    mechanism: '一边不想计较，一边又觉得单向用力很累。',
    questions: [
      { id: 'focus', text: '模型自拟问题应被覆盖', options: [] },
      {
        id: 'intent',
        text: '你现在更接近哪一种？',
        options: [
          { id: 'i1', label: '想找机会聊聊' },
          { id: 'i2', label: '在考虑要不要分开', crossroadId: 'fenshou' },
          { id: 'i3', label: '还说不清' },
        ],
      },
    ],
  }, text, catalog, topicCatalog);

  assert.equal(triaged.kind, 'open');
  assert.equal(triaged.topicId, 'imbalance');
  assert.equal(triaged.nearestId, 'fenshou');
  assert.equal(triaged.questions[0].text, '这种不平衡，主要在哪一块？');
  assert.deepEqual(
    triaged.questions[0].options.map((o) => ({ id: o.id, label: o.label, aspectIndex: o.aspectIndex })),
    [
      { id: 'f1', label: '钱和日常开销', aspectIndex: 0 },
      { id: 'f2', label: '家务生活分担', aspectIndex: 1 },
      { id: 'f3', label: '情绪陪伴支持', aspectIndex: 2 },
    ]
  );

  // Unknown topicId & unknown nearestId are stripped cleanly
  const unmapped = validateTriageResult({
    risk: false,
    kind: 'choice',
    nearestId: 'nonexistent_id',
    quote: '去香港读研',
    headline: '「去香港读研」还是留深圳工作，两边都不易。',
    mechanism: '读研和就业各有代价。',
  }, '去香港读研还是留深圳工作', catalog, topicCatalog);
  assert.equal(unmapped.nearestId, '');

  const nearestObj = buildNearest('fenshou', library.byId);
  assert.equal(nearestObj.id, 'fenshou');
  assert.deepEqual(nearestObj.roads, ['分手', '继续在一起']);
  assert.equal(buildNearest('missing', library.byId), null);

  // Select aspect 0 ('钱和日常开销'): 作者乙 & 作者丙 must get `near` and sort ahead of 作者甲,
  // while step.fromIndex updates to 2 (pointing to 作者甲's URL after re-sorting!)
  const { echo, ...slice } = await openTopicSlice(
    sampleTopic,
    { sliceId: 's1', ownerName: '测试用户', createdAt: 1, dilemmaText: text },
    { quote: triaged.quote, headline: triaged.headline, mechanism: triaged.mechanism },
    { selectedAspectIndex: 0, answers: ['钱和日常开销', '想找机会聊聊'], footprint: null }
  );
  assert.equal(echo, null);
  assert.equal(slice.mode, 'open');
  assert.deepEqual(slice.topic, { id: 'imbalance', title: '在关系里觉得不平衡' });
  assert.equal(slice.voicesStatus, 'ready');
  assert.equal(slice.prescriptionSource, 'library');
  assert.deepEqual(slice.diagnosis.crossroad.roads, ['摊开谈清分工', '体面分开了']);
  assert.deepEqual(slice.roads, [{ label: '摊开谈清分工' }, { label: '体面分开了' }]);
  assert.deepEqual(slice.libraryStats, { read: 240, kept: 3 });
  assert.deepEqual(slice.prescriptions.map((p) => p.authorName), ['作者乙', '作者丙', '作者甲']);
  assert.deepEqual(slice.prescriptions[0].near, { label: '钱和日常开销', quote: '每次出去吃饭房租全是我一个人在掏钱' });
  assert.equal(slice.prescriptions[0].road, 1); // compacted from 2 -> 1
  assert.equal(slice.prescriptions[2].near, undefined);
  assert.equal(slice.step.fromIndex, 2);
  assert.equal(slice.prescriptions[slice.step.fromIndex].url, sampleTopic.step.sourceUrl);

  // Missing file gracefully returns empty openTopics
  const emptyLoaded = loadOpenTopics(path.join(__dirname, '../data/nonexistent_open_topics_test.json'));
  assert.equal(emptyLoaded.catalog.length, 0);
});
