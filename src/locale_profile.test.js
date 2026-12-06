'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  SUPPORTED_PLACES,
  DEFAULT_NOT_PRODUCT_HINT,
  resolveSupportedPlace,
  checkProductPlaceConflict,
  precheckProductInput,
  loadLocaleCulture,
  loadPlaceSearchAndArticles,
  buildCultureTrace,
  isObviouslyThinProduct,
  validateAnalysis,
  loadCultureShowcase,
  matchCultureShowcase,
} = require('./locale_culture');
const { createLocaleService } = require('./locale_service');

const DATA_DIR = path.join(__dirname, '..', 'data');
const CULTURE_FILE = path.join(DATA_DIR, 'locale_culture.json');
const PROFILES_FILE = path.join(DATA_DIR, 'locale_profiles.json');
const SHOWCASE_FILE = path.join(DATA_DIR, 'locale_showcase.json');

test('loadLocaleCulture loads axes and 日本/台湾/越南 culture objects without mutating source text', () => {
  const rawDisk = JSON.parse(fs.readFileSync(CULTURE_FILE, 'utf8'));
  const store = loadLocaleCulture(CULTURE_FILE);

  assert.equal(store.getAxes().length, 6);
  assert.deepEqual(store.getAxes(), rawDisk.axes);

  for (const place of SUPPORTED_PLACES) {
    const c = store.getPlaceCulture(place);
    assert.ok(c);
    assert.deepEqual(c, rawDisk.places[place], `${place} culture must match disk text verbatim`);
    assert.equal(c.points.length, 6);
    c.tone = '篡改测试';
    assert.equal(
      store.getPlaceCulture(place).tone,
      rawDisk.places[place].tone,
      'getPlaceCulture must return defensive clones'
    );
  }

  const meta = loadPlaceSearchAndArticles(PROFILES_FILE);
  for (const place of SUPPORTED_PLACES) {
    const m = meta.get(place);
    assert.ok(m.searches.length >= 3 && m.searches.length <= 6);
    assert.ok(m.articles.length >= 8 && m.articles.length <= 14);
    const trace = buildCultureTrace(place, m.searches, m.articles);
    assert.ok(trace.some((t) => t.kind === '搜索'));
    assert.ok(trace.some((t) => t.kind === '读到'));
    assert.ok(trace.some((t) => t.kind === '归类'));
  }
});

test('resolveSupportedPlace and isObviouslyThinProduct classify places and thin vs enough inputs', () => {
  assert.equal(resolveSupportedPlace('日本'), '日本');
  assert.equal(resolveSupportedPlace(' 台湾 '), '台湾');
  assert.equal(resolveSupportedPlace('中国台湾'), '台湾');
  assert.equal(resolveSupportedPlace('越南'), '越南');
  assert.equal(resolveSupportedPlace('泰国'), '');
  assert.equal(resolveSupportedPlace('美国'), '');
  assert.equal(resolveSupportedPlace(''), '');
  assert.equal(resolveSupportedPlace(undefined), '');

  assert.equal(isObviouslyThinProduct('咖啡店', '日本'), true);
  assert.equal(isObviouslyThinProduct('健身房', '台湾'), true);
  assert.equal(isObviouslyThinProduct('我想在日本开一家咖啡店', '日本'), true);
  assert.equal(isObviouslyThinProduct('去越南卖电动摩托车', '越南'), true);

  assert.equal(
    isObviouslyThinProduct('在东京开一家社区手冲咖啡店，主打上班族早餐和会员月卡', '日本'),
    false
  );
  assert.equal(
    isObviouslyThinProduct('在台北推一款记账 App，免费基础版加每月 60 元订阅', '台湾'),
    false
  );
  assert.equal(
    isObviouslyThinProduct('在胡志明市卖电动摩托车，主打年轻上班族', '越南'),
    false
  );
});

test('validateAnalysis enforces all bounds, enums, point indices 0..5, verb-led titles, anti-cliché, and detail branches', () => {
  const validEnough = {
    ask: '在东京社区开主打上班族早餐与月卡的手冲咖啡店',
    detail: 'enough',
    needs: {
      core: '早高峰快速拿到品质稳定的手冲咖啡且月费透明划算',
      primary: 'personal',
      personal: ['通勤路上3分钟内取走热咖啡', '月卡计费透明随时可查剩余次数'],
      business: [],
      government: [],
    },
    verdict: '调整后可以试',
    issues: [
      { text: '早高峰手冲出杯若超时几分钟会让赶电车的上班族直接流失', point: 0 },
      { text: '新店缺乏熟人口碑时顾客不会一上来就买预付月卡', point: 1 },
      { text: '月卡自动续费与解约规则若不写明容易引发警惕和差评', point: 3 },
    ],
    improvements: [
      {
        title: '改推手机预约到店即取',
        from: '到店现点现冲排队等5分钟',
        to: '早高峰提前15分钟手机下单，按预约分钟数装杯封盖放取餐架',
        because: '电车按分钟准点，干等会直接扣分',
        point: 0,
      },
      {
        title: '先推3杯体验卡再卖月卡',
        from: '开业直接主推包月预付卡',
        to: '收银台先卖含税980日元3杯次卡，附退卡说明单建立信任',
        because: '对新店保守观望，有保障才肯试',
        point: 1,
      },
      {
        title: '标清含税单杯价与解约日',
        from: '菜单标不含税价且隐藏续费',
        to: '价目表并排印含税价与月卡单杯折算价，到期前3天推送解约入口',
        because: '每笔花销细算，厌恶隐藏收费',
        point: 3,
      },
    ],
    watchouts: [],
    missing: [],
  };

  const okEnough = validateAnalysis(validEnough);
  assert.equal(okEnough.ok, true, okEnough.errors.join('; '));

  // Point out of range (6) -> fail
  const badPoint = structuredClone(validEnough);
  badPoint.issues[0].point = 6;
  assert.equal(validateAnalysis(badPoint).ok, false);

  // Hollow cliché ("提升服务") -> fail
  const badCliche = structuredClone(validEnough);
  badCliche.improvements[0].to = '全面提升服务并注重体验';
  assert.equal(validateAnalysis(badCliche).ok, false);

  // Improvements < 3 when enough -> fail
  const tooFewImps = structuredClone(validEnough);
  tooFewImps.improvements = tooFewImps.improvements.slice(0, 2);
  assert.equal(validateAnalysis(tooFewImps).ok, false);

  // Valid thin payload
  const validThin = {
    ask: '在日本开一家咖啡店',
    detail: 'thin',
    needs: {
      core: '日常通勤提神或安静独处歇脚的一杯稳定出品咖啡',
      primary: 'personal',
      personal: ['快速买到出品稳定的日常咖啡', '安静不被打扰的独坐空间'],
      business: [],
      government: [],
    },
    verdict: '调整后可以试',
    issues: [
      { text: '新品牌没有在地口碑支撑时路过客很难主动进店尝试', point: 1 },
      { text: '菜单若未标明含税总价与加料明细容易让顾客产生戒心', point: 3 },
    ],
    improvements: [],
    watchouts: [
      '明确做通勤快取还是社区慢坐，早高峰等杯超时会直接掉客',
      '所有饮品与加料须醒目标注含税价，保留现金与交通卡收款',
      '店员迎客点到为止，避免过度热情攀谈打扰独坐客人',
    ],
    missing: ['目标客群', '单杯价格区间', '选址与店型', '外带或堂食占比'],
  };

  const okThin = validateAnalysis(validThin, { expectedDetail: 'thin' });
  assert.equal(okThin.ok, true, okThin.errors.join('; '));

  // Non-empty improvements when thin -> fail
  const badThinHasImp = structuredClone(validThin);
  badThinHasImp.improvements = validEnough.improvements;
  assert.equal(validateAnalysis(badThinHasImp).ok, false);

  // Fewer than 3 watchouts when thin -> fail
  const badThinWatchouts = structuredClone(validThin);
  badThinWatchouts.watchouts = badThinWatchouts.watchouts.slice(0, 2);
  assert.equal(validateAnalysis(badThinWatchouts).ok, false);
});

test('createLocaleService enforces place_not_open, retries once on invalid LLM output, caches 30m, and omits legacy fields', async () => {
  let llmCalls = 0;
  let mode = 'invalid_once_then_valid';
  const rateLimits = {};

  const mockLlm = {
    createLLM: ({ rateLimits: rl, bypassBudget }) => async (messages) => {
      llmCalls += 1;
      if (!bypassBudget) {
        rl.counted = (rl.counted || 0) + 1;
      }
      const usr = JSON.parse(messages[1].content);
      assert.ok(usr.culture && Array.isArray(usr.culture.points) && usr.culture.points.length === 6);

      if (mode === 'always_invalid') {
        return {
          ask: '超长错误返回',
          detail: 'enough',
          needs: { core: '缺字段', primary: 'invalid', personal: [], business: [], government: [] },
          verdict: '随便试试',
          issues: [],
          improvements: [],
          watchouts: [],
          missing: [],
        };
      }
      if (mode === 'invalid_once_then_valid' && llmCalls === 1) {
        // First attempt returns point: 9 (invalid) -> must trigger 1 automatic retry
        return {
          ask: '在台北推记账免费加月订工具',
          detail: 'enough',
          needs: {
            core: '随手记清现金开销并看懂每月结余',
            primary: 'personal',
            personal: ['快速记录超商与摊位现金支出'],
            business: [],
            government: [],
          },
          verdict: '调整后可以试',
          issues: [
            { text: '点位越界测试', point: 9 },
            { text: '第二条问题', point: 2 },
          ],
          improvements: [],
          watchouts: [],
          missing: [],
        };
      }

      return {
        ask: '面向台北上班族推出按月订阅制手工便当配送',
        detail: 'enough',
        needs: {
          core: '工作日中午吃到有温度、食材让人放心的热便当',
          primary: 'personal',
          personal: ['中午准时拿到顺口有温度的餐盒', '清楚了解菜色来源与计费划算度'],
          business: ['公司行政集中订购团餐省去天天统计'],
          government: [],
        },
        verdict: '调整后可以试',
        issues: [
          { text: '只讲营养参数不讲厨房故事与贴心细节很难打动复购', point: 1 },
          { text: '消费者爱比CP值且先翻Google与PTT评价才会订月卡', point: 2 },
          { text: '宣传文案若涉及敏感地名称谓容易引发社群争议', point: 5 },
        ],
        improvements: [
          {
            title: '随餐附主厨手写小卡',
            from: '只贴冷冰冰的热量营养表',
            to: '餐盒附今日配菜小故事卡，雨天多送一小碗热汤',
            because: '重人情味，被照顾的细节最打动人',
            point: 1,
          },
          {
            title: '开放超商缴费与单周试吃',
            from: '仅限绑信用卡一次扣整月餐费',
            to: '推出3餐试吃包并支持7-11或全家条码现金缴费与集点送小菜',
            because: '习惯先看口碑比CP值，超商缴费普及',
            point: 3,
          },
          {
            title: '彻查官网与菜单地名用词',
            from: '直接复用其他地区宣传模板',
            to: '上线前由台北本地同事逐字审校菜单产地、节日与地图称谓',
            because: '公开文案涉及政治与地名称谓极敏感',
            point: 5,
          },
        ],
        watchouts: [],
        missing: [],
      };
    },
  };

  const svc = createLocaleService({
    localeCultureFile: CULTURE_FILE,
    localeProfilesFile: PROFILES_FILE,
    localeShowcaseFile: path.join(DATA_DIR, '__none__.json'),
    llmClient: mockLlm,
  });

  // 1) GET /api/locale/places structure
  const placesPayload = svc.getLocalePlaces();
  assert.equal(placesPayload.axes.length, 6);
  assert.deepEqual(
    placesPayload.places.map((p) => p.place),
    ['日本', '台湾', '越南']
  );
  for (const item of placesPayload.places) {
    assert.ok(item.tone && item.portrait);
    assert.equal(typeof item.axes.pace, 'number');
    assert.ok(Array.isArray(item.searches) && item.searches.length >= 3);
    assert.ok(Array.isArray(item.articles) && item.articles.length >= 8);
    assert.equal(item.culture.points.length, 6);
  }

  // 2) Unsupported or missing place -> 400 { error: 'place_not_open' }
  const notOpen1 = await svc.handleLocaleRequest({ product: '咖啡店', place: '泰国' });
  assert.equal(notOpen1.status, 400);
  assert.deepEqual(notOpen1.payload, { error: 'place_not_open' });

  const notOpen2 = await svc.handleLocaleRequest({ product: '我想去美国开奶茶店' });
  assert.equal(notOpen2.status, 400);
  assert.deepEqual(notOpen2.payload, { error: 'place_not_open' });
  assert.equal(llmCalls, 0);

  // 3) Invalid product length -> 400 { error: 'invalid_product' }
  const badProd = await svc.handleLocaleRequest({ product: '水', place: '台湾' });
  assert.equal(badProd.status, 400);
  assert.deepEqual(badProd.payload, { error: 'invalid_product' });

  // 4) Validation failure retries once and succeeds; returns clean 3-part schema without legacy keys
  const userText = '在台北做面向写字楼上班族的包月手工便当配送';
  const okRes = await svc.handleLocaleRequest({ product: userText, place: '台湾' }, { rateLimits });
  assert.equal(okRes.status, 200);
  assert.equal(llmCalls, 2, 'retried once after first validation failure');
  assert.equal(rateLimits.counted, 1, 'internal retry must not double-charge rateLimits');

  const p = okRes.payload;
  assert.equal(p.place, '台湾');
  assert.equal(p.product, userText);
  assert.equal(p.culture.points.length, 6);
  assert.equal(p.axesDef.length, 6);
  assert.ok(Array.isArray(p.articles) && p.articles.length >= 8);
  assert.ok(Array.isArray(p.trace) && p.trace.length >= 10);
  assert.equal(p.analysis.detail, 'enough');
  assert.equal(p.analysis.improvements.length, 3);
  for (const oldKey of ['traits', 'feasibility', 'toneShift', 'how', 'step', 'fit', 'story', 'summary', 'pace']) {
    assert.equal(p[oldKey], undefined, `legacy field "${oldKey}" must not be returned`);
  }

  // 5) 30-minute cache hit on same place + whitespace-insensitive product
  const cachedRes = await svc.handleLocaleRequest(
    { product: '  在台北做面向写字楼上班族的包月手工便当配送  ', place: '台湾' },
    { rateLimits }
  );
  assert.equal(cachedRes.status, 200);
  assert.equal(cachedRes.stats.cacheHit, true);
  assert.equal(llmCalls, 2, '30m cache must skip LLM call');

  // 6) Persistent validation failure after retry -> 502 { error: 'llm' }
  mode = 'always_invalid';
  const failRes = await svc.handleLocaleRequest(
    { product: '在东京卖商用清洁机器人租赁给连锁酒店', place: '日本' },
    { rateLimits }
  );
  assert.equal(failRes.status, 502);
  assert.deepEqual(failRes.payload, { error: 'llm' });
  assert.equal(llmCalls, 4, 'attempted twice (initial + 1 retry) before returning 502');
});

test('Six showcase presets in data/locale_showcase.json pass validation and match strictly by place + no-space product', async () => {
  const showcase = loadCultureShowcase(SHOWCASE_FILE);
  assert.equal(showcase.list.length, 6, 'expected 6 showcase presets total (2 per place)');

  const expectedSpecs = [
    { place: '日本', product: '咖啡店', detail: 'thin' },
    { place: '日本', product: '在东京开一家社区手冲咖啡店，主打上班族早餐和会员月卡', detail: 'enough' },
    { place: '台湾', product: '咖啡店', detail: 'thin' },
    { place: '台湾', product: '在台北推一款记账 App，免费基础版加每月 60 元订阅', detail: 'enough' },
    { place: '越南', product: '咖啡店', detail: 'thin' },
    { place: '越南', product: '在胡志明市卖电动摩托车，主打年轻上班族', detail: 'enough' },
  ];

  let llmCalled = 0;
  const svc = createLocaleService({
    localeCultureFile: CULTURE_FILE,
    localeProfilesFile: PROFILES_FILE,
    localeShowcaseFile: SHOWCASE_FILE,
    llmClient: {
      createLLM: () => async () => {
        llmCalled += 1;
        return null;
      },
    },
  });

  for (const spec of expectedSpecs) {
    const start = Date.now();
    // Test whitespace-stripped matching (e.g. extra spaces)
    const spacedProduct = `  ${spec.product.replace('App', ' App ')}  `;
    const res = await svc.handleLocaleRequest({ place: spec.place, product: spacedProduct });
    const elapsed = Date.now() - start;

    assert.equal(res.status, 200);
    assert.equal(res.stats.source, 'showcase');
    assert.ok(elapsed < 100, `showcase hit took ${elapsed}ms`);
    assert.equal(res.payload.place, spec.place);
    assert.equal(res.payload.product, spacedProduct.replace(/\s+/g, ' ').trim());
    assert.equal(res.payload.analysis.detail, spec.detail);
    assert.equal(
      validateAnalysis(res.payload.analysis, { expectedDetail: spec.detail }).ok,
      true
    );
  }
  assert.equal(llmCalled, 0, 'showcase hits must never call LLM');

  // Non-identical product (e.g. "日本 咖啡店" or "咖啡店 给学生") must NOT match showcase
  assert.equal(matchCultureShowcase('日本', '日本 咖啡店', showcase), null);
  assert.equal(matchCultureShowcase('日本', '咖啡店 给学生', showcase), null);
  assert.equal(matchCultureShowcase('泰国', '咖啡店', showcase), null);
});

test('Light input constraints: unopened place -> 400, 3-place mismatch -> 400, cheap precheck -> 422 (0 LLM), LLM offtopic -> 422, market questions allowed', async () => {
  // Unit checks on helpers
  assert.deepEqual(checkProductPlaceConflict('日本', '在曼谷开咖啡店'), {
    error: 'place_not_open',
    mentioned: '曼谷',
  });
  assert.deepEqual(checkProductPlaceConflict('台湾', '去印度尼西亚卖女装'), {
    error: 'place_not_open',
    mentioned: '印度尼西亚',
  });
  assert.equal(
    checkProductPlaceConflict('日本', '在东京开一家韩国烤肉店'),
    null,
    'simultaneous 3-place keyword (东京) must NOT be blocked by unopened keyword (韩国)'
  );
  assert.deepEqual(checkProductPlaceConflict('日本', '在台北开咖啡店'), {
    error: 'place_mismatch',
    mentioned: '台湾',
    place: '日本',
  });
  assert.equal(checkProductPlaceConflict('日本', '日本人喜欢什么口味的咖啡'), null);
  assert.equal(precheckProductInput('日本人喜欢什么口味的咖啡'), null);
  assert.equal(precheckProductInput('！！！！')?.error, 'not_product');
  assert.equal(precheckProductInput('1234')?.error, 'not_product');
  assert.equal(precheckProductInput('哈哈哈哈哈')?.error, 'not_product');
  assert.equal(precheckProductInput('ab 99 ?!')?.error, 'not_product');

  // validateAnalysis supports detail: "offtopic" with <=40-char hint
  const okOff = validateAnalysis({
    detail: 'offtopic',
    hint: '我只帮分析在当地落地的产品或生意，可试试“在东京开一家早餐饭团店”。',
  });
  assert.equal(okOff.ok, true);
  assert.equal(okOff.analysis.detail, 'offtopic');
  assert.equal(validateAnalysis({ detail: 'offtopic', hint: '' }).ok, false);
  assert.equal(
    validateAnalysis({
      detail: 'offtopic',
      hint: '这是一段故意超过四十个字符长度上限的提示语用来验证offtopic分支长度校验是否严格生效啊啊啊',
    }).ok,
    false
  );

  let llmCalls = 0;
  const svc = createLocaleService({
    localeCultureFile: CULTURE_FILE,
    localeProfilesFile: PROFILES_FILE,
    localeShowcaseFile: SHOWCASE_FILE,
    llmClient: {
      createLLM: () => async (messages) => {
        llmCalls += 1;
        const usr = JSON.parse(messages[1].content);
        if (usr.product === '今天天气怎么样' || usr.product === 'asdfgh') {
          return {
            detail: 'offtopic',
            hint: '这里不查天气或闲聊，可改问“在东京卖便携晴雨伞可行吗”。',
          };
        }
        return {
          ask: '了解日本消费者偏好的咖啡口味以评估饮品切入点',
          detail: 'thin',
          needs: {
            core: '日常通勤或歇脚时喝到顺口稳定的熟悉风味',
            primary: 'personal',
            personal: ['买到烘焙风味稳定且标价清楚的咖啡'],
            business: [],
            government: [],
          },
          verdict: '调整后可以试',
          issues: [
            { text: '新奇特调概念若缺乏清晰口味说明很难打动保守客群', point: 1 },
            { text: '早高峰出品速度慢或每杯风味波动大容易直接丢熟客', point: 2 },
          ],
          improvements: [],
          watchouts: [
            '标明烘焙度、酸苦度与含税价格，减少初次尝试顾虑',
            '固定萃取参数保证每杯风味一致，避免小瑕疵引发差评',
            '区分早高峰外带快取与社区安静堂食两类不同需求',
          ],
          missing: ['目标客群', '门店形态或渠道', '单杯价格区间'],
        };
      },
    },
  });

  // 1) 曼谷 -> 400 place_not_open (0 LLM)
  const rBangkok = await svc.handleLocaleRequest({ place: '日本', product: '在曼谷开咖啡店' });
  assert.equal(rBangkok.status, 400);
  assert.deepEqual(rBangkok.payload, { error: 'place_not_open', mentioned: '曼谷' });
  assert.equal(llmCalls, 0);

  // 2) place=日本 + 台北 -> 400 place_mismatch (0 LLM)
  const rMismatch = await svc.handleLocaleRequest({ place: '日本', product: '想去台北卖手冲咖啡壶' });
  assert.equal(rMismatch.status, 400);
  assert.deepEqual(rMismatch.payload, { error: 'place_mismatch', mentioned: '台湾', place: '日本' });
  assert.equal(llmCalls, 0);

  // 3) "！！！！" and "1234" -> 422 not_product via cheap precheck (0 LLM!)
  for (const junk of ['！！！！', '1234', '   888888   ']) {
    const rJunk = await svc.handleLocaleRequest({ place: '日本', product: junk });
    assert.equal(rJunk.status, 422);
    assert.deepEqual(rJunk.payload, {
      error: 'not_product',
      hint: DEFAULT_NOT_PRODUCT_HINT,
    });
  }
  assert.equal(llmCalls, 0, 'cheap precheck must never invoke LLM');

  // 4) "咖啡店" -> still hits showcase thin (200, 0 LLM)
  const rCafe = await svc.handleLocaleRequest({ place: '日本', product: '咖啡店' });
  assert.equal(rCafe.status, 200);
  assert.equal(rCafe.payload.analysis.detail, 'thin');
  assert.equal(llmCalls, 0);

  // 5) Mock LLM returns offtopic -> 422 not_product + hint
  const rOff = await svc.handleLocaleRequest({ place: '日本', product: '今天天气怎么样' });
  assert.equal(rOff.status, 422);
  assert.equal(rOff.payload.error, 'not_product');
  assert.equal(rOff.payload.hint, '这里不查天气或闲聊，可改问“在东京卖便携晴雨伞可行吗”。');
  assert.equal(llmCalls, 1);

  // 6) "日本人喜欢什么口味的咖啡" -> NOT blocked by precheck, reaches LLM and returns 200
  const rCoffeePref = await svc.handleLocaleRequest({
    place: '日本',
    product: '日本人喜欢什么口味的咖啡',
  });
  assert.equal(rCoffeePref.status, 200);
  assert.equal(rCoffeePref.payload.analysis.detail, 'thin');
  assert.equal(llmCalls, 2);
});
