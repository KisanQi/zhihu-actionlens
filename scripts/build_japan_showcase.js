#!/usr/bin/env node
/**
 * Offline builder for `data/locale_showcase.json` (4 Japan preset questions):
 *   - 记账 App
 *   - 预制菜订阅
 *   - 宠物用品电商
 *   - 咖啡店
 *
 * Runs the full category-search + joint extraction/planning + deterministic validation
 * pipeline against the deepened Japan profile in `data/locale_profiles.json`.
 *
 * Guardrails:
 *   - Rate limit <= 1.4 req/s (750ms spacing = 1.33 req/s)
 *   - Shares task search budget (`japanPresetTaskSearches <= 40`) in `data/_locale_work/_meta.json`
 *   - Caches all search & round results in `data/_locale_work/showcase_日本.json`
 *   - Quality gate: >= 3 non-"资料不足" feasibility facets (up to 3 search+LLM rounds per product);
 *     concrete actionable `reason` / `why` / `change` / `step` (tonight doable action).
 */

'use strict';

require('./_env');

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createLLM } = require('../src/adapters/llm/llmClient');
const { searchRawItems } = require('../src/adapters/zhihu/zhihuClient');
const { isExcluded } = require('../src/crossroads_filter');
const {
  DIMENSIONS,
  TRAIT_GROUPS,
  FIXED_PLACES_ORDER,
  FIXED_PLACE_PORTRAITS,
  FEASIBILITY_FACETS,
  FEASIBILITY_VERDICTS,
  TONE_AXES,
  countChars,
  normalizeUrl,
  stripHtml,
  cleanTitle,
  cleanAuthorName,
  normalizeProductKeywords,
  validateProductQueries,
  buildLocaleQueries,
  buildProductQueries,
  traitIdPrefix,
  hasForbiddenWording,
  hasFitForbiddenWording,
  computeTraitWeight,
  isTraitKeywordGrounded,
  hasOnlyGroundedNumbers,
  isValidQuote,
  selectArticles,
  prepareKnownProfileWithProductCandidates,
  computeArticleCoverage,
  filterRelevantArticles,
  hydrateRawTraitsByIndex,
  summarizeTraits,
  validateAdaptations,
  validateFeasibility,
  validateToneShifts,
  validateProductIntro,
  validateFit,
  resolveTone,
  loadLocaleProfiles,
  normalizeShowcaseProductKey,
  attachArticleTitles,
  resolvePaceFromSummary,
  resolveConnectedStep,
  buildLocaleTrace,
} = require('../src/locale_profile');
const { mapRawKeysToVerifiedTraitIds } = require('../src/locale_service');

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const WORK_DIR = path.join(DATA_DIR, '_locale_work');
const META_FILE = path.join(WORK_DIR, '_meta.json');
const PROFILES_FILE = path.join(DATA_DIR, 'locale_profiles.json');
const SHOWCASE_WORK_FILE = path.join(WORK_DIR, 'showcase_日本.json');
const SHOWCASE_OUT_FILE = path.join(DATA_DIR, 'locale_showcase.json');

const PLACE = '日本';
const MAX_TASK_SEARCHES = 20;
const MAX_TOTAL_SEARCHES = 80;
const MIN_SEARCH_GAP_MS = 750; // 1.33 req/s <= 1.4 req/s
const MAX_ROUNDS_PER_PRODUCT = 3;
const MAX_LLM_ATTEMPTS_PER_ROUND = 3;
const SHOWCASE_SCHEMA_VERSION = 2;

const SHOWCASE_PRODUCTS = Object.freeze([
  {
    product: '记账 App',
    commonToneVariantNote: '专业高效（仅记录常见变体备查，按要求不预置）',
    headlineStyleHint: '用“有……基础，但要先解决……”句式点明小票对账习惯与订阅退订/隐私顾虑',
    retryKeywordRounds: [
      ['家计簿', '信用卡账单', '电子支付'],
      ['手机记账', '个人隐私', '自动扣费'],
    ],
  },
  {
    product: '预制菜订阅',
    commonToneVariantNote: '温暖家常（仅记录常见变体备查，按要求不预置）',
    headlineStyleHint: '用“门槛在……，值得先小范围验证”句式点明垃圾分类/复热指引门槛与晚归备餐场景',
    retryKeywordRounds: [
      ['冷冻便当', '宅食配送', '超市半成品'],
      ['便当外带', '食品包装', '食材产地'],
    ],
  },
  {
    product: '宠物用品电商',
    commonToneVariantNote: '温暖治愈（仅记录常见变体备查，按要求不预置）',
    headlineStyleHint: '用“公寓养宠痛点明确，落地前须兼顾……”句式点明室内防抓隔音需求与耗材比价习惯',
    extraInitialQueries: ['日本 养猫 养狗 花费 规矩', '日本 养宠 公寓 宠物垃圾'],
    retryKeywordRounds: [
      ['养猫养狗', '猫粮宠物店', '养宠开销'],
      ['宠物公寓', '宠物垃圾', '宠物食品'],
    ],
  },
  {
    product: '咖啡店',
    commonToneVariantNote: '安静复古（仅记录常见变体备查，按要求不预置）',
    headlineStyleHint: '用“独坐与外带场景契合，关键在……”句式点明安静独处场景与分寸感/自助结账细节',
    extraInitialQueries: ['日本 开咖啡店 成本 价格', '日本 便利店 咖啡 星巴克 消费'],
    excludeTitleRe: /女仆咖啡|执事咖啡|猫咖|猫咪咖啡|动物咖啡/,
    retryKeywordRounds: [
      ['喫茶店', '开咖啡店', '手冲外带'],
      ['咖啡豆价格', '独立咖啡馆', '早高峰咖啡'],
    ],
  },
  {
    product: '拼豆店',
    commonToneVariantNote: '安静手作治愈（仅记录常见变体备查，按要求不预置）',
    presetKeywords: ['拼豆', '手作', '手工DIY'],
    extraInitialQueries: ['日本 手工 体验店 预约 杂货'],
    maxRounds: 1,
    allowScarceProductEvidence: true,
    productFactNote:
      '拼豆是将彩色塑料小颗粒按图案拼插在底板上、经熨烫定型做成挂件或摆件的手工 DIY，门店通常按时长、豆量或图样套餐收费并售卖材料包。严禁编造任何日本拼豆市场规模/销量/价格数据！适配分析须如实围绕日本画像里的特点（预约、安静边界、细节顺手、礼节、现金/自助结账等）展开。',
    headlineStyleHint:
      '如实反映知乎直接涉及日本拼豆店的资料多少：若直接记述偏少，headline 必须明确体现“本地拼豆店直接资料不足，先补充调研（或结合预约与安静习惯小步验证）”，与前4个产品的句式完全区分开！',
    retryKeywordRounds: [],
  },
]);

const VAGUE_CLICHE_RE = /做好本地化|加强本地化|优化用户体验|提升服务质量|深入调研市场|符合当地习惯即可/;

function loadJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function saveJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

let nextSlotAt = 0;
async function waitRateSlot() {
  const now = Date.now();
  const scheduled = Math.max(now, nextSlotAt);
  nextSlotAt = scheduled + MIN_SEARCH_GAP_MS;
  if (scheduled > now) {
    await new Promise((r) => setTimeout(r, scheduled - now));
  }
}

function makeLlm() {
  process.env.LLM_REASONING_EFFORT ||= 'low';
  const llm = createLLM({
    clientIp: 'build-japan-showcase',
    rateLimits: {},
    cache: {},
    bypassBudget: true,
  });
  if (!llm) throw new Error('LLM is not configured in .env');
  return llm;
}

function buildKeywordMessages(product, place) {
  return [
    {
      role: 'system',
      content: `把用户的出海产品归纳成2~3个简短品类关键词，用于在知乎检索「${place}」当地与该品类相关的消费习惯、价格支付与踩坑经验（如"预制菜订阅"->["预制菜","便当","外卖"]；"记账 App"->["记账","理财","存钱"]；"咖啡店"->["咖啡店","咖啡","喫茶店"]；"宠物用品电商"->["宠物用品","养宠","宠物店"]）。要求：每词2~6字，不含地点名「${place}」，不写泛词"出海/当地/App"。只输出单行JSON：{"keywords":["",""]}`,
    },
    { role: 'user', content: JSON.stringify({ product, place }) },
  ];
}

function buildShowcaseJointMessages(
  place,
  spec,
  cultureTraits,
  productArticles,
  productKeywords,
  usedFitHeadlines = []
) {
  const { product, productFactNote = '', headlineStyleHint = '' } = spec;
  const dimNames = DIMENSIONS.join('、');
  const groupNames = TRAIT_GROUPS.join('|');
  const facetNames = FEASIBILITY_FACETS.join('、');
  const axisNames = TONE_AXES.join('、');
  const firstCid = cultureTraits[0]?.id || 'jp_t1';
  const secondCid = cultureTraits[1]?.id || firstCid;
  const kwHint = productKeywords.length ? `（检索品类词：${productKeywords.join('、')}）` : '';
  const existingCultureKws = cultureTraits.map((t) => t.keyword).filter(Boolean).join('、');
  const usedHeadlineLine = usedFitHeadlines.length
    ? `\n   - 已用过的其他产品 fit.headline（严禁雷同或套同一句式）：${usedFitHeadlines.map((h) => `"${h}"`).join('、')}`
    : '';
  const factLine = productFactNote ? `\n【产品事实约束】：${productFactNote}` : '';

  const system = `你是资深日本本地化产品顾问与纪实资料整理员。下方提供：
- \`cultureTraits\`：已逐字核验的「${place}」深度文化与生活特征（\`scope:"culture"\`，含 id / keyword / group / dimension / text / quote）
- \`productArticles\`：针对「${product}」${kwHint}检索到的知乎品类候选摘要（\`scope:"product"\`，下标 \`0..${Math.max(0, productArticles.length - 1)}\`）${factLine}

请针对「${product}」进入「${place}」，严格输出单行或标准 JSON（不解释）：
1. \`pRel\`：长度等于 \`productArticles.length\` 的布尔数组 \`[true, false, ...]\`（若 \`productArticles\` 为空填 \`[]\`）。仅当文章确实涉及「${place}」当地与「${product}」（或其直接所属手工/零售/餐饮/工具场景）相关的真实消费、服务、规定或避坑经验时标 \`true\`；无关或二次元女仆娱乐店标 \`false\`。
2. \`pTraits\`：若 \`pRel\` 有 \`true\` 篇，从中提取 **1 到 4 条**直接相关的品类特征（若无 \`true\` 篇填 \`[]\`；若有 >=2 篇 \`true\` 请跨至少 2 篇不同文章提取）：
   - \`k\` 为 \`"p1"\`..\`"p4"\`；\`d\` 取自（${dimNames}）；\`g\` 严格取自（${groupNames}）；
   - \`kw\` 为 **2~4 个汉字**凝练关键词（至少一半汉字出现在该条 \`t\` 或 \`s\` 原话里，且严禁与已有文化关键词 [${existingCultureKws}] 或其他 pTraits 重复！）；
   - \`s\` 为 \`[[文章下标i, "从该篇summary原封不动逐字连续复制8~32字原话"]]\`（标点用词一字不改）；
   - \`t\` 为 12~26 字客观具体陈述。
3. \`tone\`：概括「${product}」常见的默认调性（4~10 字）。
4. \`productIntro\`：\`{"text": "2~3句话（45~85字，严格<=90字），面向不了解它的人说清楚「${product}」是什么、通常怎么用或怎么赚钱"}\`：
   - 来自通用常识，**严禁编造任何具体数据、百分比、品牌名、销量或具体价格数字**！
5. \`fit\`：**核心适配叙述** \`{"headline": "", "goodFor": [...], "watchOut": [...], "firstStep": ""}\`：
   - \`headline\`：**<=36 字**的一句谨慎判断。**严禁出现“可以直接试”“直接试”“一定”“必然”“稳”“没问题”等绝对词**（连单字“稳”都不要出现，可用“踏实/常见/持续”替代）！${headlineStyleHint ? `口径要求：${headlineStyleHint}。` : ''}${usedHeadlineLine}
   - \`goodFor\`：**2 到 3 条** \`{"text": "<=48字", "traitIds": ["p1或jp_tX"]}\`，说明「${product}」和当地哪些特点对得上。
   - \`watchOut\`：**2 到 3 条** \`{"text": "<=48字", "traitIds": ["p2或jp_tY"]}\`，说明要留意什么、为什么（对应哪个特点）。
   - **关键词高亮硬校验（极重要）**：\`goodFor\` 和 \`watchOut\` 的每一条 \`text\` 里，**必须原封不动包含它所引用特征（\`traitIds\`）的 \`keyword\`（文化特征看 \`keyword\` 字段，品类特征看你写的 \`kw\` 字段）**！否则该条会被代码直接丢弃！且严禁出现特征原文以外的数字！
   - \`firstStep\`：一句今晚就能动手做完的具体小事（**<=38 字**，以“今晚”开头，不出现任何禁用词或未核实数字）。
6. 兼容旧字段（保持精炼准确）：
   - \`feas\`：\`{"h":"<=24字总结","f":[固定4项：${facetNames}]}\`，有依据填 \`{"facet":"...","l":"顺风|需调整|有阻力","r":"14~32字具体依据(禁原文外数字)","k":["p1或${firstCid}"]}\`，无直接依据诚实填 \`{"facet":"...","l":"资料不足","r":"据这几篇文章，暂缺与该方面直接相关的核验记述。","k":[]}\`。
   - \`shifts\`：5~6 条「${product}」调性微调推子，\`a\` 为 2~4 汉字调性维度名且各条不重复（优先选：${axisNames}，勿写具体商品物件名），\`{"a":"维度名","f":"2~10字口语原取向","t":"2~10字口语新取向（贴合${product}，如主动攀谈->等客人开口，勿照搬跨品类物件）","w":"14~36字依据（只据所引特征原文事实，禁编造原文没有的事或数字）","k":["${firstCid}"]}\`。
   - \`how\`：3 条具体改法 \`[{"c":"18~38字具体改法","k":"${firstCid}"}]\`；\`step\`：以“今晚”开头的 18~38 字行动（自然包含所承接轴或方面词）；\`anchor\`：所承接轴或方面名。

红线：全文严禁出现“${place}人就是”“${place}人都是”“当地人就是”“可以直接试”“一定”“必然”“稳”“没问题”！

只输出 JSON：
{"pRel":[true],"pTraits":[{"k":"p1","d":"消费与付款习惯","g":"生活","kw":"拍小票","t":"","s":[[0,""]]}],"tone":"","productIntro":{"text":""},"fit":{"headline":"","goodFor":[{"text":"","traitIds":["p1"]}],"watchOut":[{"text":"","traitIds":["${firstCid}"]}],"firstStep":"今晚..."},"feas":{"h":"","f":[{"facet":"需求匹配","l":"顺风","r":"","k":["p1"]},{"facet":"付款与价格","l":"需调整","r":"","k":["${firstCid}"]},{"facet":"沟通与服务方式","l":"需调整","r":"","k":["${secondCid}"]},{"facet":"敏感与禁忌","l":"资料不足","r":"据这几篇文章，暂缺与该方面直接相关的核验记述。","k":[]}]},"shifts":[{"a":"距离感","f":"主动攀谈","t":"等客人开口","w":"","k":["${firstCid}"]},{"a":"提示方式","f":"语音提醒","t":"屏上标明操作","w":"","k":["${secondCid}"]}],"how":[{"c":"","k":"${firstCid}"},{"c":"","k":"${secondCid}"},{"c":"","k":"${firstCid}"}],"step":"今晚...","anchor":"距离感"}`;

  const user = {
    place,
    product,
    cultureTraits: cultureTraits.map((t) => ({
      id: t.id,
      keyword: t.keyword,
      group: t.group,
      scope: 'culture',
      dimension: t.dimension,
      support: t.support,
      text: t.text,
      quote: t.quote,
    })),
    productArticles: productArticles.map((a, i) => ({
      i,
      scope: 'product',
      authorName: a.authorName,
      title: a.title,
      summary: String(a.summary || '').slice(0, 520),
    })),
  };

  return [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify(user) },
  ];
}

async function runQueriesWithCache(queries, prodState, meta) {
  prodState.requests ||= {};
  prodState.candidates ||= {};
  meta.keywordFitTaskSearches ||= 0;

  let executed = 0;
  for (const q of queries) {
    if (prodState.requests[q]?.ok) continue;
    if (meta.keywordFitTaskSearches >= MAX_TASK_SEARCHES) {
      console.warn(`[BUDGET CAP] Task search budget reached (${meta.keywordFitTaskSearches}/${MAX_TASK_SEARCHES}), skipping "${q}"`);
      break;
    }
    if (meta.totalSearchCalls >= MAX_TOTAL_SEARCHES) {
      console.warn(`[BUDGET CAP] Total search budget reached (${meta.totalSearchCalls}/${MAX_TOTAL_SEARCHES}), skipping "${q}"`);
      break;
    }
    if (meta.quotaStopped) {
      throw new Error(`Quota stopped: ${meta.quotaError}`);
    }

    await waitRateSlot();
    meta.totalSearchCalls += 1;
    meta.keywordFitTaskSearches += 1;
    executed += 1;
    saveJson(META_FILE, meta);

    let res;
    try {
      res = await searchRawItems(q, undefined, { throwOnQuota: true, count: 10 });
    } catch (err) {
      if (err && err.isQuota) {
        meta.quotaStopped = true;
        meta.quotaError = err.message;
        saveJson(META_FILE, meta);
      }
      throw err;
    }

    let kept = 0;
    for (const raw of Array.isArray(res?.items) ? res.items : []) {
      const rawUrl = String(raw?.Url ?? raw?.url ?? '').trim();
      if (!rawUrl) continue;
      const uKey = normalizeUrl(rawUrl);
      const summary = stripHtml(raw?.ContentText ?? raw?.summary ?? '');
      const title = cleanTitle(raw?.Title ?? raw?.title ?? '');
      const prev = prodState.candidates[uKey];
      const nextQueries = [...new Set([...(prev?.queries || []), q])];
      kept += 1;
      if (!prev || summary.length > (prev.summary || '').length) {
        prodState.candidates[uKey] = {
          url: rawUrl,
          title,
          summary,
          authorName: String(raw?.AuthorName ?? prev?.authorName ?? '').trim(),
          authorBadge: String(raw?.AuthorBadgeText ?? prev?.authorBadge ?? '').trim(),
          voteUpCount: Number(raw?.VoteUpCount ?? prev?.voteUpCount ?? 0) || 0,
          queries: nextQueries,
        };
      } else {
        prodState.candidates[uKey] = {
          ...prev,
          queries: nextQueries,
        };
      }
    }

    prodState.requests[q] = {
      ok: Boolean(res?.live),
      returned: Array.isArray(res?.items) ? res.items.length : 0,
      recorded: kept,
      at: new Date().toISOString(),
    };
    console.log(
      `[SHOWCASE SEARCH] ${PLACE} | "${q}" -> returned=${prodState.requests[q].returned} (taskSearches=${meta.keywordFitTaskSearches}/${MAX_TASK_SEARCHES})`
    );
  }
  return executed;
}

function hydrateAndVerifyShowcaseAttempt(
  rawInput,
  prepared,
  place,
  spec,
  executedQueries,
  usedFitHeadlines = new Set()
) {
  const { product, allowScarceProductEvidence = false } = spec;
  if (!rawInput || typeof rawInput !== 'object') return null;

  const {
    cultureArticles,
    cultureTraits,
    cultureSummary,
    newProductCandidates,
  } = prepared;

  const pRel = rawInput.pRel ?? rawInput.productRelevance ?? rawInput.articleRelevance;
  if (newProductCandidates.length > 0 && !Array.isArray(pRel)) return null;

  let keptProductArticles = [];
  let verifiedProductTraits = [];
  let prodKeyMap = new Map();
  let prodFallbackMap = new Map();
  let droppedProdArticles = 0;
  let droppedProdTraits = 0;

  const prefix = traitIdPrefix(place);
  let maxNum = 0;
  for (const t of cultureTraits) {
    const m = String(t.id || '').match(/^jp_t(\d+)$/);
    if (m && Number(m[1]) > maxNum) maxNum = Number(m[1]);
  }
  const startIdx = Math.max(maxNum, cultureTraits.length) + 1;

  if (newProductCandidates.length > 0) {
    const relOut = filterRelevantArticles(newProductCandidates, pRel);
    droppedProdArticles = relOut.dropped.length;
    keptProductArticles = relOut.articles.map((a) => ({
      title: a.title,
      url: a.url,
      authorName: a.authorName,
      scope: 'product',
    }));

    const rawPTraits = Array.isArray(rawInput.pTraits ?? rawInput.productTraits)
      ? (rawInput.pTraits ?? rawInput.productTraits).map((t, idx) => ({
        key: t?.key ?? t?.k ?? `p${idx + 1}`,
        dimension: t?.dimension ?? t?.d,
        keyword: t?.keyword ?? t?.kw,
        group: t?.group ?? t?.g,
        text: t?.text ?? t?.t,
        supports: Array.isArray(t?.supports)
          ? t.supports
          : Array.isArray(t?.s)
            ? t.s.map((sup) => (Array.isArray(sup) ? { i: sup[0], quote: sup[1] } : sup))
            : [],
      }))
      : [];

    if (relOut.articles.length > 0 && rawPTraits.length > 0) {
      const hydratedPTraits = hydrateRawTraitsByIndex(
        newProductCandidates,
        relOut.keptIndexSet,
        rawPTraits
      );
      const extractedProd = summarizeTraits(relOut.articles, hydratedPTraits, {
        place,
        idPrefix: prefix,
        startIndex: startIdx,
        existingKeywords: cultureTraits.map((t) => t.keyword).filter(Boolean),
      });
      if (extractedProd.keywordFallbacks > 0 || extractedProd.groupFallbacks > 0) {
        return null;
      }
      verifiedProductTraits = extractedProd.traits.map((t) => ({ ...t, scope: 'product' }));
      prodKeyMap = extractedProd.keyMap;
      prodFallbackMap = mapRawKeysToVerifiedTraitIds(hydratedPTraits, verifiedProductTraits);
      droppedProdTraits = extractedProd.dropped.length;
    }
  }

  const combinedTraits = [...cultureTraits, ...verifiedProductTraits];
  const validIds = new Set(combinedTraits.map((t) => t.id));
  const resolveRef = (ref) => {
    const s = String(ref || '').trim();
    if (!s) return '';
    return prodKeyMap.get(s) || prodFallbackMap.get(s) || (validIds.has(s) ? s : '');
  };
  const mapIds = (arr) =>
    (Array.isArray(arr) ? arr : []).map((x) => resolveRef(x) || `missing:${String(x ?? '')}`);

  const rawFeas = rawInput.feas ?? rawInput.feasibility;
  const rawFacets = rawFeas?.f ?? rawFeas?.facets;
  if (!rawFeas || !Array.isArray(rawFacets)) return null;

  const hydratedFeasibility = {
    headline: rawFeas.h ?? rawFeas.headline,
    facets: rawFacets.map((f, idx) => ({
      facet: f?.facet ?? FEASIBILITY_FACETS[idx] ?? '',
      level: f?.l ?? f?.level,
      reason: f?.r ?? f?.reason,
      traitIds: mapIds(f?.k ?? f?.traitIds ?? f?.traitKeys),
    })),
  };

  const rawShifts = Array.isArray(rawInput.shifts ?? rawInput.toneShift)
    ? (rawInput.shifts ?? rawInput.toneShift)
    : [];
  const hydratedShifts = rawShifts.map((ts) => ({
    axis: ts?.a ?? ts?.axis,
    from: ts?.f ?? ts?.from,
    to: ts?.t ?? ts?.to,
    why: ts?.w ?? ts?.why,
    traitIds: mapIds(ts?.k ?? ts?.traitIds ?? ts?.traitKeys),
  }));

  const rawHow = Array.isArray(rawInput.how) ? rawInput.how : [];
  const hydratedHow = rawHow.map((h) => ({
    change: h?.c ?? h?.change,
    traitId: resolveRef(h?.k ?? h?.traitId ?? h?.traitKey),
  }));

  const checkedProductIntro = validateProductIntro(rawInput.productIntro ?? rawInput.intro, {
    product,
    place,
  });
  if (checkedProductIntro.usedFallback) {
    return null;
  }

  const rawFit = rawInput.fit;
  if (!rawFit || typeof rawFit !== 'object') return null;
  const hydratedFit = {
    headline: rawFit.headline ?? rawFit.h,
    goodFor: (Array.isArray(rawFit.goodFor ?? rawFit.g) ? (rawFit.goodFor ?? rawFit.g) : []).map((x) => ({
      text: x?.text ?? x?.t,
      traitIds: mapIds(x?.traitIds ?? x?.traitKeys ?? x?.k),
    })),
    watchOut: (Array.isArray(rawFit.watchOut ?? rawFit.w) ? (rawFit.watchOut ?? rawFit.w) : []).map((x) => ({
      text: x?.text ?? x?.t,
      traitIds: mapIds(x?.traitIds ?? x?.traitKeys ?? x?.k),
    })),
    firstStep: rawFit.firstStep ?? rawFit.s,
  };
  const checkedFit = validateFit(hydratedFit, combinedTraits, { place });
  if (
    checkedFit.degraded ||
    checkedFit.usedFallbackHeadline ||
    checkedFit.dropped.length > 0 ||
    checkedFit.fit.goodFor.length < 1 ||
    checkedFit.fit.watchOut.length < 1 ||
    !checkedFit.fit.firstStep.startsWith('今晚') ||
    usedFitHeadlines.has(checkedFit.fit.headline)
  ) {
    return null;
  }

  const tone = resolveTone('', rawInput.tone, product, place);
  const checkedFeasibility = validateFeasibility(hydratedFeasibility, combinedTraits, { place });
  const checkedToneShift = validateToneShifts(hydratedShifts, combinedTraits, { place, limit: 6 });
  const checkedHow = validateAdaptations(hydratedHow, combinedTraits, { place, limit: 3 });

  if (checkedHow.adaptations.length < 3 || checkedToneShift.toneShift.length < 5) {
    return null;
  }
  const distinctProdUrls = new Set(verifiedProductTraits.map((t) => normalizeUrl(t.url)));
  if (!allowScarceProductEvidence && keptProductArticles.length >= 2 && distinctProdUrls.size < 2) {
    return null;
  }

  const step = resolveConnectedStep(rawInput.step, {
    stepAnchor: rawInput.anchor ?? rawInput.stepAnchor,
    toneShift: checkedToneShift.toneShift,
    feasibility: checkedFeasibility.feasibility,
    droppedFacets: checkedFeasibility.dropped,
    place,
  });

  if (!step || !step.startsWith('今晚')) return null;
  // Reject generic fallback template so showcase always has a bespoke tonight action
  if (step.includes('改出一版首屏标题与核心说明文案') || step.includes('核对改造清单')) {
    return null;
  }

  // Reject vague clichés across active reasons / whys / changes
  const activeTexts = [
    ...checkedFeasibility.feasibility.facets
      .filter((f) => f.level !== '资料不足')
      .map((f) => f.reason),
    ...checkedToneShift.toneShift.map((s) => s.why),
    ...checkedHow.adaptations.map((h) => h.change),
    ...checkedFit.fit.goodFor.map((g) => g.text),
    ...checkedFit.fit.watchOut.map((w) => w.text),
    checkedFit.fit.firstStep,
    step,
  ];
  if (activeTexts.some((txt) => VAGUE_CLICHE_RE.test(txt))) {
    return null;
  }

  const finalArticles = [...cultureArticles, ...keptProductArticles];
  const enrichedTraits = attachArticleTitles(combinedTraits, finalArticles);
  const cultureQueries = buildLocaleQueries(place);
  const trace = buildLocaleTrace(place, cultureQueries, finalArticles, enrichedTraits, cultureSummary, {
    productQueries: executedQueries.slice(0, 3),
    productTimedOut: false,
  });
  const coverage = computeArticleCoverage(finalArticles);
  const pace = resolvePaceFromSummary(cultureSummary, combinedTraits, place);
  const nonInsufficientCount = checkedFeasibility.feasibility.facets.filter(
    (f) => f.level !== '资料不足'
  ).length;

  const payload = {
    source: 'showcase',
    place,
    tone,
    pace,
    summary: cultureSummary,
    articles: finalArticles,
    coverage,
    traits: enrichedTraits,
    productIntro: checkedProductIntro.productIntro,
    fit: checkedFit.fit,
    feasibility: checkedFeasibility.feasibility,
    toneShift: checkedToneShift.toneShift,
    how: checkedHow.adaptations,
    step,
    trace,
  };

  return {
    payload,
    nonInsufficientCount,
    productTraitsCount: verifiedProductTraits.length,
    stats: {
      droppedProdArticles,
      droppedProdTraits,
      droppedFit: checkedFit.dropped.length,
      droppedFacets: checkedFeasibility.dropped.length,
      droppedToneShift: checkedToneShift.dropped.length,
      droppedHow: checkedHow.dropped.length,
      usedFallbackHeadline: checkedFeasibility.usedFallbackHeadline,
    },
  };
}

function verifyShowcasePayload(
  spec,
  payload,
  rawCultureArticlesByUrl,
  rawProductCandidatesByUrl = new Map()
) {
  const product = typeof spec === 'string' ? spec : spec.product;
  const place = payload.place || '日本';
  const allowScarceProductEvidence = Boolean(
    spec && typeof spec === 'object' && spec.allowScarceProductEvidence
  );
  assert.equal(payload.source, 'showcase');
  assert.ok(FIXED_PLACES_ORDER.includes(place), `unexpected showcase place: ${place}`);
  assert.ok(countChars(payload.tone) >= 2 && countChars(payload.tone) <= 40);
  assert.ok(typeof payload.portrait === 'string' && payload.portrait.length > 0);
  assert.ok(payload.dimSummary && typeof payload.dimSummary === 'object');
  assert.ok(Array.isArray(payload.summary) && payload.summary.length >= 3 && payload.summary.length <= 5);
  assert.ok(Array.isArray(payload.articles) && payload.articles.length >= 8);
  assert.equal(
    payload.coverage.culture + payload.coverage.product,
    payload.articles.length,
    `${place}/${product}: coverage mismatch`
  );
  if (!allowScarceProductEvidence && rawProductCandidatesByUrl.size > 0) {
    assert.ok(payload.coverage.product >= 1, `${place}/${product}: expected >= 1 product article`);
  }

  const traitById = new Map(payload.traits.map((t) => [t.id, t]));
  const artUrls = new Set(payload.articles.map((a) => normalizeUrl(a.url)));
  const seenKeywords = new Set();

  for (const t of payload.traits) {
    assert.ok(DIMENSIONS.includes(t.dimension));
    assert.ok(TRAIT_GROUPS.includes(t.group), `${place}/${product}: invalid group on ${t.id}`);
    assert.ok(/^[\u4e00-\u9fa5]{2,4}$/.test(t.keyword || ''), `${place}/${product}: invalid keyword "${t.keyword}" on ${t.id}`);
    assert.equal(isTraitKeywordGrounded(t.keyword, t, { place }), true, `${place}/${product}: ungrounded keyword "${t.keyword}"`);
    assert.equal(seenKeywords.has(t.keyword), false, `${place}/${product}: duplicate keyword "${t.keyword}"`);
    seenKeywords.add(t.keyword);
    assert.equal(t.weight, computeTraitWeight(t.supports), `${place}/${product}: weight mismatch on ${t.id}`);
    assert.ok(t.text.startsWith('据这几篇文章'));
    assert.equal(hasForbiddenWording(t.text, place), false);
    for (const s of t.supports) {
      const uKey = normalizeUrl(s.url);
      assert.ok(artUrls.has(uKey), `${place}/${product}: trait ${t.id} url not in articles`);
      const srcArt = rawCultureArticlesByUrl.get(uKey) || rawProductCandidatesByUrl.get(uKey);
      if (srcArt?.summary) {
        assert.equal(isValidQuote(s.quote, srcArt.summary), true, `${place}/${product}: quote check failed on ${t.id}`);
      }
    }
  }

  // Verify productIntro
  assert.ok(payload.productIntro && payload.productIntro.source === 'model');
  assert.ok(countChars(payload.productIntro.text) >= 15 && countChars(payload.productIntro.text) <= 90);
  assert.equal(validateProductIntro(payload.productIntro, { product, place }).usedFallback, false);

  // Verify fit
  assert.ok(payload.fit && typeof payload.fit === 'object');
  assert.ok(countChars(payload.fit.headline) >= 6 && countChars(payload.fit.headline) <= 36);
  assert.equal(hasFitForbiddenWording(payload.fit.headline, place), false);
  assert.ok(payload.fit.goodFor.length >= 1 && payload.fit.goodFor.length <= 3);
  assert.ok(payload.fit.watchOut.length >= 1 && payload.fit.watchOut.length <= 3);
  assert.ok(countChars(payload.fit.firstStep) >= 6 && countChars(payload.fit.firstStep) <= 40);
  assert.equal(hasFitForbiddenWording(payload.fit.firstStep, place), false);
  for (const item of [...payload.fit.goodFor, ...payload.fit.watchOut]) {
    assert.ok(countChars(item.text) >= 4 && countChars(item.text) <= 50);
    assert.equal(hasFitForbiddenWording(item.text, place), false);
    assert.ok(item.traitIds.length >= 1 && item.traitIds.every((id) => traitById.has(id)));
    assert.ok(item.traitIds.some((id) => item.text.includes(traitById.get(id).keyword)));
  }

  const allowedVerdicts = Object.values(FEASIBILITY_VERDICTS);
  assert.ok(
    allowedVerdicts.includes(payload.feasibility.verdict),
    `${place}/${product}: invalid verdict "${payload.feasibility.verdict}"`
  );
  assert.equal(payload.feasibility.facets.length, 4);
  for (const f of payload.feasibility.facets) {
    assert.equal(hasForbiddenWording(f.reason, place), false);
    if (f.level !== '资料不足') {
      assert.ok(f.traitIds.length >= 1);
      const cited = f.traitIds.map((id) => traitById.get(id));
      assert.ok(cited.every(Boolean));
      assert.equal(hasOnlyGroundedNumbers(f.reason, cited), true);
    }
  }

  assert.ok(payload.toneShift.length >= 5 && payload.toneShift.length <= 6);
  const seenShiftAxes = new Set();
  for (const ts of payload.toneShift) {
    assert.ok(/^[\u4e00-\u9fa5]{2,4}$/.test(ts.axis), `${place}/${product}: invalid toneShift axis "${ts.axis}"`);
    assert.equal(seenShiftAxes.has(ts.axis), false, `${place}/${product}: duplicate toneShift axis "${ts.axis}"`);
    seenShiftAxes.add(ts.axis);
    assert.ok(countChars(ts.from) >= 2 && countChars(ts.from) <= 10, `${place}/${product}: invalid from "${ts.from}"`);
    assert.ok(countChars(ts.to) >= 2 && countChars(ts.to) <= 10, `${place}/${product}: invalid to "${ts.to}"`);
    const cited = ts.traitIds.map((id) => traitById.get(id));
    assert.ok(cited.length >= 1 && cited.every(Boolean));
    assert.equal(hasForbiddenWording(ts.why, place), false);
    assert.equal(hasOnlyGroundedNumbers(ts.why, cited), true);
  }

  assert.equal(payload.how.length, 3);
  for (const h of payload.how) {
    assert.ok(traitById.has(h.traitId));
    assert.equal(hasForbiddenWording(h.change, place), false);
  }

  assert.ok(payload.step.startsWith('今晚') && countChars(payload.step) >= 14);
}

async function buildSingleShowcaseProduct(
  spec,
  jpKnown,
  rawCultureByUrl,
  workState,
  meta,
  forceRebuild,
  usedFitHeadlines
) {
  const { product, retryKeywordRounds, commonToneVariantNote } = spec;
  const maxRounds = spec.maxRounds || MAX_ROUNDS_PER_PRODUCT;
  const minTargetFacets = spec.allowScarceProductEvidence ? 1 : 3;
  const normKey = normalizeShowcaseProductKey(product);
  const currentSig = `v${SHOWCASE_SCHEMA_VERSION}:${jpKnown.articles.length}:${jpKnown.traits.length}:${jpKnown.traits.map((t) => t.keyword).join(',')}`;
  workState.products ||= {};
  const prodState = workState.products[normKey] || {
    product,
    normKey,
    commonToneVariantNote,
    requests: {},
    candidates: {},
    rounds: [],
  };
  workState.products[normKey] = prodState;

  if (
    !forceRebuild &&
    prodState.bestResult?.payload?.fit &&
    prodState.bestResult?.payload?.productIntro &&
    prodState.bestResult?.nonInsufficientCount >= minTargetFacets &&
    prodState.profileSignature === currentSig &&
    !usedFitHeadlines.has(prodState.bestResult.payload.fit.headline)
  ) {
    console.log(
      `[SHOWCASE CACHED] "${product}" (${normKey}) -> fit.headline="${prodState.bestResult.payload.fit.headline}"`
    );
    return prodState.bestResult;
  }

  const llm = makeLlm();
  let bestCandidate = null;
  const allKeywordsUsed = [];
  const allQueriesExecuted = [];
  prodState.rounds = [];

  for (let round = 1; round <= maxRounds; round += 1) {
    let roundKeywords = [];
    if (round === 1) {
      if (Array.isArray(spec.presetKeywords) && spec.presetKeywords.length > 0) {
        roundKeywords = normalizeProductKeywords(spec.presetKeywords, product, PLACE);
      } else {
        let kwRaw = null;
        try {
          kwRaw = await llm(buildKeywordMessages(product, PLACE), { temperature: 0, maxTokens: 150 });
        } catch (_e) {
          kwRaw = null;
        }
        roundKeywords = normalizeProductKeywords(kwRaw?.keywords, product, PLACE);
      }
    } else {
      const fallbackExtra = retryKeywordRounds[round - 2] || [];
      roundKeywords = normalizeProductKeywords(fallbackExtra, product, PLACE);
    }

    for (const k of roundKeywords) {
      if (!allKeywordsUsed.includes(k)) allKeywordsUsed.push(k);
    }

    const roundQueries = [
      ...buildProductQueries(PLACE, roundKeywords, { product }),
      ...(round === 1 && Array.isArray(spec.extraInitialQueries) ? spec.extraInitialQueries : []),
    ];
    const baseValidation = validateProductQueries(roundQueries.slice(0, 3), PLACE, roundKeywords);
    assert.equal(baseValidation.ok, true, `Invalid product queries for ${product}: ${JSON.stringify(baseValidation)}`);

    await runQueriesWithCache(roundQueries, prodState, meta);
    for (const q of roundQueries) {
      if (!allQueriesExecuted.includes(q)) allQueriesExecuted.push(q);
    }
    saveJson(SHOWCASE_WORK_FILE, workState);

    const candidatePool = Object.values(prodState.candidates).filter(
      (c) => !(spec.excludeTitleRe && spec.excludeTitleRe.test(String(c.title || '')))
    );
    const { selected: selectedProd, rejected } = selectArticles(candidatePool, PLACE, {
      maxCount: 6,
      isExcludedFn: isExcluded,
      scope: 'product',
      productKeywords: allKeywordsUsed,
    });

    const prepared = prepareKnownProfileWithProductCandidates(jpKnown, selectedProd, {
      maxTotal: 22,
      maxNewProduct: 6,
      place: PLACE,
    });

    let roundBest = null;
    for (let attempt = 1; attempt <= MAX_LLM_ATTEMPTS_PER_ROUND; attempt += 1) {
      const freshLlm = makeLlm();
      const raw = await freshLlm(
        buildShowcaseJointMessages(
          PLACE,
          spec,
          prepared.cultureTraits,
          prepared.newProductCandidates,
          allKeywordsUsed,
          [...usedFitHeadlines]
        ),
        { temperature: attempt === 1 ? 0.22 : 0.35, maxTokens: 3800, timeoutMs: 110000 }
      );
      const checked = hydrateAndVerifyShowcaseAttempt(
        raw,
        prepared,
        PLACE,
        spec,
        allQueriesExecuted,
        usedFitHeadlines
      );
      if (!checked) {
        console.log(`[SHOWCASE LLM] "${product}" round=${round} attempt=${attempt} failed structural/fit/actionability check`);
        continue;
      }
      console.log(
        `[SHOWCASE LLM] "${product}" round=${round} attempt=${attempt} -> fit.headline="${checked.payload.fit.headline}", pTraits=${checked.productTraitsCount}`
      );
      if (!roundBest || checked.nonInsufficientCount > roundBest.nonInsufficientCount) {
        roundBest = checked;
      }
      if (
        checked.nonInsufficientCount >= minTargetFacets &&
        (spec.allowScarceProductEvidence || checked.productTraitsCount >= 2)
      ) {
        break;
      }
    }

    prodState.rounds.push({
      round,
      keywords: roundKeywords,
      queries: roundQueries,
      candidatePoolSize: candidatePool.length,
      selectedProductCount: selectedProd.length,
      rejected,
      nonInsufficientCount: roundBest ? roundBest.nonInsufficientCount : 0,
      fitHeadline: roundBest ? roundBest.payload.fit.headline : null,
      verdict: roundBest ? roundBest.payload.feasibility.verdict : null,
      at: new Date().toISOString(),
    });

    if (roundBest && (!bestCandidate || roundBest.nonInsufficientCount > bestCandidate.nonInsufficientCount)) {
      bestCandidate = roundBest;
    }

    saveJson(SHOWCASE_WORK_FILE, workState);

    if (bestCandidate && bestCandidate.nonInsufficientCount >= minTargetFacets) {
      break;
    }
    if (round < maxRounds) {
      console.log(
        `[SHOWCASE RETRY] "${product}" round=${round} had nonInsuff=${bestCandidate?.nonInsufficientCount || 0}/4 (<${minTargetFacets}), supplementing category queries...`
      );
    }
  }

  if (!bestCandidate) {
    throw new Error(`Failed to build valid showcase payload for "${product}" after ${maxRounds} round(s)`);
  }

  const rawProdByUrl = new Map(
    Object.values(prodState.candidates).map((c) => [normalizeUrl(c.url), c])
  );
  verifyShowcasePayload(spec, bestCandidate.payload, rawCultureByUrl, rawProdByUrl);

  prodState.profileSignature = currentSig;
  prodState.bestResult = {
    ...bestCandidate,
    roundsUsed: prodState.rounds.length,
    belowThreshold: bestCandidate.nonInsufficientCount < minTargetFacets,
    at: new Date().toISOString(),
  };
  saveJson(SHOWCASE_WORK_FILE, workState);
  return prodState.bestResult;
}

function buildToneShiftRefreshMessages(place, product, tone, traits) {
  const axisNames = TONE_AXES.join('、');
  const system = `你是资深「${place}」出海产品本地化顾问。前端会把每条 toneShift 画成一根“从 from 推到 to”的调性微调推子。
请严格依据下方已逐字核验的「${place}」特征列表（traits，含 id / scope / dimension / keyword / text / quote），针对在「${place}」开一家「${product}」（当前调性：「${tone}」），输出 **6 条** toneShift（单行或标准 JSON，不解释）：
1. 每条结构：\`{"axis":"","from":"","to":"","why":"","traitIds":[""]}\`
2. \`axis\`：2~4 个汉字的**调性维度名**，**6 条的 axis 互不重复**。请优先从（${axisNames}）中选择与「${product}」调性最贴切的维度（必须包含“距离感”以承接现有迎客行动；不要用“早餐”“器皿”“酱包”这类具体名词当维度名）。
3. \`from\` / \`to\`：都控制在 **2~10 字**（建议 4~8 字），口语化、贴合「${product}」自身体验的推子两端（比如「主动攀谈」→「等客人开口」、「语音提醒」→「屏上标明操作」），**严禁把文化特征里的跨品类物件（如书包、热狗酱、看病、买房）写进咖啡店的 from/to**，\`from\` 与 \`to\` 严禁相同。
4. \`why\`：1 句话（14~38 字），只依据 \`traitIds\` 所指特征里的原文事实说明原因（不要编造原文未提的咖啡店事实或任何原文外数字），禁写空洞套话。
5. \`traitIds\`：非空数组（1~2 个 id），**必须是下方 traits 里真实存在的 id**，优先覆盖 \`scope:"product"\` 特征及与门店接待、点单、定价、器皿、作息、分类直接相关的特征。
红线：严禁出现“${place}人就是”“${place}人都是”“当地人就是”“可以直接试”“一定”“必然”“稳”“没问题”！

只输出 JSON：{"toneShift":[{"axis":"距离感","from":"主动攀谈","to":"等客人开口","why":"","traitIds":["jp_t19"]}]}`;

  const user = {
    place,
    product,
    tone,
    traits: traits.map((t) => ({
      id: t.id,
      scope: t.scope || 'culture',
      dimension: t.dimension,
      keyword: t.keyword,
      text: t.text,
      quote: t.quote,
      supports: (t.supports || []).map((s) => s.quote),
    })),
  };

  return [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify(user) },
  ];
}

async function refreshShowcaseToneShiftOnly(targetProduct) {
  const showcase = loadJson(SHOWCASE_OUT_FILE, null);
  if (!showcase || !showcase[PLACE]) {
    throw new Error(`Missing ${PLACE} in ${SHOWCASE_OUT_FILE}`);
  }
  const normKey = normalizeShowcaseProductKey(targetProduct);
  const entry = showcase[PLACE][normKey];
  if (!entry || !Array.isArray(entry.traits)) {
    throw new Error(`Missing showcase entry for ${PLACE} / ${normKey}`);
  }

  const jpWork = loadJson(path.join(WORK_DIR, '日本.json'), { articles: [] });
  const rawCultureByUrl = new Map((jpWork.articles || []).map((a) => [normalizeUrl(a.url), a]));
  const workState = loadJson(SHOWCASE_WORK_FILE, { place: PLACE, products: {} });
  const prodCandidates = workState.products?.[normKey]?.candidates || {};
  const rawProdByUrl = new Map(Object.values(prodCandidates).map((c) => [normalizeUrl(c.url), c]));

  let bestToneShift = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const llm = makeLlm();
    const raw = await llm(
      buildToneShiftRefreshMessages(PLACE, targetProduct, entry.tone || '', entry.traits),
      { temperature: attempt === 1 ? 0.2 : 0.35, maxTokens: 1800, timeoutMs: 90000 }
    );
    const list = Array.isArray(raw?.toneShift) ? raw.toneShift : Array.isArray(raw?.shifts) ? raw.shifts : [];
    const hydrated = list.map((ts) => ({
      axis: ts?.axis ?? ts?.a,
      from: ts?.from ?? ts?.f,
      to: ts?.to ?? ts?.t,
      why: ts?.why ?? ts?.w,
      traitIds: ts?.traitIds ?? ts?.traitKeys ?? ts?.k,
    }));
    const checked = validateToneShifts(hydrated, entry.traits, { place: PLACE, limit: 6 });
    const hasCliche = checked.toneShift.some((s) => VAGUE_CLICHE_RE.test(s.why));
    console.log(
      `[REFRESH TONESHIFT] "${targetProduct}" attempt=${attempt} -> valid=${checked.toneShift.length}, dropped=${checked.dropped.length}`
    );
    if (!hasCliche && checked.toneShift.length >= 6) {
      bestToneShift = checked.toneShift;
      break;
    }
    if (!hasCliche && checked.toneShift.length >= 5 && (!bestToneShift || checked.toneShift.length > bestToneShift.length)) {
      bestToneShift = checked.toneShift;
    }
  }

  if (!bestToneShift || bestToneShift.length < 5) {
    throw new Error(`Failed to generate 5~6 valid toneShift items for ${PLACE} / ${targetProduct}`);
  }

  const updatedEntry = {
    ...entry,
    toneShift: bestToneShift,
  };
  const spec = SHOWCASE_PRODUCTS.find((s) => normalizeShowcaseProductKey(s.product) === normKey) || targetProduct;
  verifyShowcasePayload(spec, updatedEntry, rawCultureByUrl, rawProdByUrl);

  showcase[PLACE][normKey] = updatedEntry;
  saveJson(SHOWCASE_OUT_FILE, showcase);
  console.log(
    `[DONE] Updated ONLY toneShift (${bestToneShift.length} items) for ${PLACE} / ${normKey} in ${SHOWCASE_OUT_FILE}`
  );
}

function buildFixedProfileProductShowcaseMessages(place, product, knownProfile, usedFitHeadlines = []) {
  const facetNames = FEASIBILITY_FACETS.join('、');
  const axisNames = TONE_AXES.join('、');
  const traits = knownProfile.traits || [];
  const firstId = traits[0]?.id || 't1';
  const secondId = traits[1]?.id || firstId;
  const thirdId = traits[2]?.id || secondId;
  const usedLine = usedFitHeadlines.length
    ? `\n- 已用于其他地点的 fit.headline（请避免同句式雷同）：${usedFitHeadlines.map((h) => `"${h}"`).join('、')}`
    : '';

  const system = `你是资深出海产品本地化顾问。下方提供「${place}」固定文化画像（含当地定调 portrait、dimSummary，以及全部已逐字核验的 ${traits.length} 条特征 traits，含 id / keyword / weight / dimension / text / quote）。
请针对在「${place}」开一家「${product}」，严格基于固定画像输出单行或标准 JSON（不解释）：
1. \`productIntro\`：\`{"text": "2~3句话（45~85字，<=90字）向陌生人说清「${product}」是什么、怎么用或怎么赚钱，禁编任何具体数字、价格、销量或品牌名"}\`。
2. \`feasibility\`：\`{"headline":"<=26字可行性一句话结论","facets":[固定4项：${facetNames}]}\`：
   - 每项 \`{"facet":"...","level":"顺风|需调整|有阻力|资料不足","reason":"14~36字具体依据（禁原文外数字）","traitIds":["${firstId}"]}\`；
   - 仅当「${product}」核心商业模式与当地习惯正面硬冲突、微调也难做时才标 \`"有阻力"\`（系统将判为 \`"先别做"\`）；有差异或忌讳但能靠调整菜单/空间/话术/支付适配的标 \`"需调整"\`；天然契合的标 \`"顺风"\`（无阻力且顺风>=2、需调整<=1时系统判为 \`"直接能做"\`，其余判为 \`"调整后可以试"\`）；
   - 优先引用 \`weight\` 为 3 或 2 的核心特征，且至少 3 项不为 \`"资料不足"\`！\`headline\` 不得与对应结论矛盾。
3. \`toneShift\`：输出 **6 条**「${product}」调性微调推子 \`[{"axis":"2~4汉字调性维度名","from":"2~10字口语原取向","to":"2~10字口语新取向","why":"14~38字依据","traitIds":["${firstId}"]}]\`：
   - \`axis\`：6 条互不重复，优先从（${axisNames}）中选择调性维度名，**不要用“早餐”“器皿”“酱包”这类具体物件名词当维度名**；
   - \`from\` / \`to\`：2~10 字口语化推子两端，贴合开「${product}」的真实场景（如「主动攀谈」→「等客人开口」），**严禁把文化特征里的跨品类物件（如买房、看病、书包、热狗酱、摩托车头盔等）生搬进咖啡店推子文案**；
   - \`why\`：只写 \`traitIds\` 所指特征原文能支撑的事实，严禁编造原文没有的事或数字。
4. \`how\`：输出 **3 条**针对「${product}」的具体可落地改法 \`[{"change":"18~38字具体改法","traitId":"${firstId}"}]\`，\`traitId\` 必为真实 id。
5. \`step\` 与 \`stepAnchor\`：\`step\` 为以“今晚”开头的 18~38 字具体行动（自然呼应某条 \`toneShift\` 或 \`feasibility\`）；\`stepAnchor\` 填所承接的 \`axis\` 或 \`facet\` 名。
6. \`fit\`：\`{"headline":"<=34字谨慎判断（禁可以直接试/一定/必然/稳/没问题）","goodFor":2~3条{"text":"<=46字对得上的特点，必一字不差包含所引特征keyword！","traitIds":["${firstId}"]},"watchOut":2~3条{"text":"<=46字要留意什么及原因，必一字不差包含所引特征keyword！","traitIds":["${secondId}"]},"firstStep":"<=36字以今晚开头的具体行动"}\`（**每一条 goodFor/watchOut 的 text 必须原封不动嵌入所引特征的 keyword**！）。${usedLine}

红线：全文严禁出现“${place}人就是”“${place}人都是”“当地人就是”“可以直接试”“一定”“必然”“稳”“没问题”及特征原文以外的数字！

只输出 JSON：
{"productIntro":{"text":""},"feasibility":{"headline":"","facets":[{"facet":"需求匹配","level":"顺风","reason":"","traitIds":["${firstId}"]},{"facet":"付款与价格","level":"需调整","reason":"","traitIds":["${secondId}"]},{"facet":"沟通与服务方式","level":"需调整","reason":"","traitIds":["${thirdId}"]},{"facet":"敏感与禁忌","level":"需调整","reason":"","traitIds":["${firstId}"]}]},"toneShift":[{"axis":"距离感","from":"主动攀谈","to":"等客人开口","why":"","traitIds":["${firstId}"]}],"how":[{"change":"","traitId":"${firstId}"},{"change":"","traitId":"${secondId}"},{"change":"","traitId":"${thirdId}"}],"step":"今晚...","stepAnchor":"距离感","fit":{"headline":"","goodFor":[{"text":"","traitIds":["${firstId}"]}],"watchOut":[{"text":"","traitIds":["${secondId}"]}],"firstStep":"今晚..."}}`;

  const user = {
    place,
    product,
    tone: knownProfile.tone,
    portrait: knownProfile.portrait,
    dimSummary: knownProfile.dimSummary,
    traits: traits.map((t) => ({
      id: t.id,
      keyword: t.keyword,
      weight: t.weight,
      group: t.group,
      dimension: t.dimension,
      support: t.support,
      text: t.text,
      quote: t.quote,
    })),
  };

  return [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify(user) },
  ];
}

async function buildThreePlacesCafeShowcase() {
  const product = '咖啡店';
  const normKey = normalizeShowcaseProductKey(product);
  const loaded = loadLocaleProfiles(PROFILES_FILE);
  const out = {};
  const usedFitHeadlines = [];

  for (const place of FIXED_PLACES_ORDER) {
    const known = loaded.byPlace.get(place);
    if (!known || known.articles.length < 8 || known.traits.length < 14) {
      throw new Error(
        `Fixed profile for ${place} not ready in ${PROFILES_FILE} (articles=${known?.articles?.length || 0}, traits=${known?.traits?.length || 0})`
      );
    }
    const workJson = loadJson(path.join(WORK_DIR, `${place}.json`), { articles: [] });
    const rawCultureByUrl = new Map((workJson.articles || []).map((a) => [normalizeUrl(a.url), a]));
    const fixedMeta = FIXED_PLACE_PORTRAITS[place];
    const fixedArticles = known.articles.map((a) => ({
      title: a.title,
      url: a.url,
      authorName: a.authorName,
      scope: 'culture',
    }));
    const enrichedTraits = attachArticleTitles(
      known.traits.map((t) => ({ ...t, scope: 'culture' })),
      fixedArticles
    );
    const validIds = new Set(enrichedTraits.map((t) => t.id));
    const mapIds = (arr) =>
      (Array.isArray(arr) ? arr : []).map((x) => {
        const s = String(x || '').trim();
        return validIds.has(s) ? s : `missing:${s}`;
      });

    let chosenPayload = null;
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const llm = makeLlm();
      const raw = await llm(
        buildFixedProfileProductShowcaseMessages(place, product, known, usedFitHeadlines),
        { temperature: attempt === 1 ? 0.2 : 0.35, maxTokens: 3200, timeoutMs: 110000 }
      );
      if (!raw || typeof raw !== 'object') continue;

      const checkedIntro = validateProductIntro(raw.productIntro ?? raw.intro, { product, place });
      if (checkedIntro.usedFallback) continue;

      const rawFeas = raw.feasibility ?? raw.feas;
      if (!rawFeas || !Array.isArray(rawFeas.facets ?? rawFeas.f)) continue;
      const hydratedFeas = {
        headline: rawFeas.headline ?? rawFeas.h,
        facets: (rawFeas.facets ?? rawFeas.f).map((f, idx) => ({
          facet: f?.facet ?? FEASIBILITY_FACETS[idx] ?? '',
          level: f?.level ?? f?.l,
          reason: f?.reason ?? f?.r,
          traitIds: mapIds(f?.traitIds ?? f?.k),
        })),
      };
      const checkedFeas = validateFeasibility(hydratedFeas, enrichedTraits, { place });
      const nonInsuff = checkedFeas.feasibility.facets.filter((f) => f.level !== '资料不足').length;
      if (nonInsuff < 3 || checkedFeas.dropped.length > 0) {
        console.log(`[CAFE SHOWCASE] ${place} attempt=${attempt}: nonInsuff=${nonInsuff}, droppedFacets=${checkedFeas.dropped.length}`);
        continue;
      }

      const rawShifts = Array.isArray(raw.toneShift ?? raw.shifts) ? (raw.toneShift ?? raw.shifts) : [];
      const hydratedShifts = rawShifts.map((ts) => ({
        axis: ts?.axis ?? ts?.a,
        from: ts?.from ?? ts?.f,
        to: ts?.to ?? ts?.t,
        why: ts?.why ?? ts?.w,
        traitIds: mapIds(ts?.traitIds ?? ts?.k),
      }));
      const checkedShifts = validateToneShifts(hydratedShifts, enrichedTraits, { place, limit: 6 });
      if (checkedShifts.toneShift.length < 6) {
        console.log(`[CAFE SHOWCASE] ${place} attempt=${attempt}: toneShift=${checkedShifts.toneShift.length} (<6), dropped=${checkedShifts.dropped.length}`);
        continue;
      }

      const rawHow = Array.isArray(raw.how) ? raw.how : [];
      const hydratedHow = rawHow.map((h) => ({
        change: h?.change ?? h?.c,
        traitId: validIds.has(String(h?.traitId ?? h?.k ?? '').trim())
          ? String(h?.traitId ?? h?.k).trim()
          : '',
      }));
      const checkedHow = validateAdaptations(hydratedHow, enrichedTraits, { place, limit: 3 });
      if (checkedHow.adaptations.length < 3) continue;

      const rawFit = raw.fit;
      if (!rawFit || typeof rawFit !== 'object') continue;
      const hydratedFit = {
        headline: rawFit.headline ?? rawFit.h,
        goodFor: (Array.isArray(rawFit.goodFor ?? rawFit.g) ? (rawFit.goodFor ?? rawFit.g) : []).map((x) => ({
          text: x?.text ?? x?.t,
          traitIds: mapIds(x?.traitIds ?? x?.k),
        })),
        watchOut: (Array.isArray(rawFit.watchOut ?? rawFit.w) ? (rawFit.watchOut ?? rawFit.w) : []).map((x) => ({
          text: x?.text ?? x?.t,
          traitIds: mapIds(x?.traitIds ?? x?.k),
        })),
        firstStep: rawFit.firstStep ?? rawFit.s,
      };
      const checkedFit = validateFit(hydratedFit, enrichedTraits, { place });
      if (
        checkedFit.degraded ||
        checkedFit.usedFallbackHeadline ||
        checkedFit.dropped.length > 0 ||
        checkedFit.fit.goodFor.length < 1 ||
        checkedFit.fit.watchOut.length < 1 ||
        !checkedFit.fit.firstStep.startsWith('今晚') ||
        usedFitHeadlines.includes(checkedFit.fit.headline)
      ) {
        console.log(`[CAFE SHOWCASE] ${place} attempt=${attempt}: fit failed (degraded=${checkedFit.degraded}, dropped=${checkedFit.dropped.length})`);
        continue;
      }

      const step = resolveConnectedStep(raw.step, {
        stepAnchor: raw.stepAnchor ?? raw.anchor,
        toneShift: checkedShifts.toneShift,
        feasibility: checkedFeas.feasibility,
        droppedFacets: checkedFeas.dropped,
        place,
      });
      if (!step || !step.startsWith('今晚') || step.includes('改出一版首屏标题与核心说明文案')) {
        continue;
      }

      const allTexts = [
        ...checkedFeas.feasibility.facets.filter((f) => f.level !== '资料不足').map((f) => f.reason),
        ...checkedShifts.toneShift.map((s) => s.why),
        ...checkedHow.adaptations.map((h) => h.change),
        ...checkedFit.fit.goodFor.map((g) => g.text),
        ...checkedFit.fit.watchOut.map((w) => w.text),
        checkedFit.fit.firstStep,
        step,
      ];
      if (allTexts.some((txt) => VAGUE_CLICHE_RE.test(txt))) continue;

      const fixedSearches =
        Array.isArray(known.searches) && known.searches.length > 0
          ? known.searches
          : buildLocaleQueries(place);
      const trace = buildLocaleTrace(place, fixedSearches, fixedArticles, enrichedTraits, known.summary, {
        productQueries: [],
        productTimedOut: false,
      });
      const coverage = computeArticleCoverage(fixedArticles);
      const pace = resolvePaceFromSummary(known.summary, enrichedTraits, place);

      const candidatePayload = {
        source: 'showcase',
        place,
        tone: known.tone || fixedMeta.tone,
        portrait: known.portrait || fixedMeta.portrait,
        dimSummary: known.dimSummary || { ...fixedMeta.dimSummary },
        pace,
        summary: known.summary,
        articles: fixedArticles,
        coverage,
        traits: enrichedTraits,
        productIntro: checkedIntro.productIntro,
        fit: checkedFit.fit,
        feasibility: checkedFeas.feasibility,
        toneShift: checkedShifts.toneShift,
        how: checkedHow.adaptations,
        step,
        trace,
      };
      verifyShowcasePayload({ product, allowScarceProductEvidence: true }, candidatePayload, rawCultureByUrl);
      chosenPayload = candidatePayload;
      console.log(
        `[CAFE SHOWCASE] ${place} / ${product} OK on attempt=${attempt} -> verdict="${candidatePayload.feasibility.verdict}", toneShift=${candidatePayload.toneShift.length}`
      );
      break;
    }

    if (!chosenPayload) {
      throw new Error(`Failed to build showcase for ${place} / ${product}`);
    }
    out[place] = { [normKey]: chosenPayload };
    usedFitHeadlines.push(chosenPayload.fit.headline);
  }

  saveJson(SHOWCASE_OUT_FILE, out);
  console.log(`\n[DONE] Wrote 3-place "${product}" showcase to ${SHOWCASE_OUT_FILE}`);
}

async function main() {
  if (process.argv.includes('--three-places-cafe')) {
    await buildThreePlacesCafeShowcase();
    return;
  }
  const onlyIdx = process.argv.indexOf('--only-tone-shift');
  if (onlyIdx >= 0) {
    const targetProduct = process.argv[onlyIdx + 1] || '咖啡店';
    await refreshShowcaseToneShiftOnly(targetProduct);
    return;
  }
  const forceRebuild = process.argv.includes('--force');
  const loaded = loadLocaleProfiles(PROFILES_FILE);
  const jpKnown = loaded.byPlace.get(PLACE);
  if (!jpKnown || jpKnown.articles.length < 10 || jpKnown.traits.length < 14) {
    throw new Error(
      `Deep Japan profile not ready in ${PROFILES_FILE} (articles=${jpKnown?.articles?.length || 0}, traits=${jpKnown?.traits?.length || 0})`
    );
  }

  const jpWork = loadJson(path.join(WORK_DIR, '日本.json'), { articles: [] });
  const rawCultureByUrl = new Map(
    (jpWork.articles || []).map((a) => [normalizeUrl(a.url), a])
  );

  const meta = loadJson(META_FILE, {
    totalSearchCalls: 0,
    japanPresetTaskSearches: 0,
    keywordFitTaskSearches: 0,
    quotaStopped: false,
    quotaError: '',
  });
  const workState = loadJson(SHOWCASE_WORK_FILE, { place: PLACE, products: {} });

  const japanShowcaseMap = {};
  const usedFitHeadlines = new Set();
  for (const spec of SHOWCASE_PRODUCTS) {
    const res = await buildSingleShowcaseProduct(
      spec,
      jpKnown,
      rawCultureByUrl,
      workState,
      meta,
      forceRebuild,
      usedFitHeadlines
    );
    const normKey = normalizeShowcaseProductKey(spec.product);
    japanShowcaseMap[normKey] = res.payload;
    usedFitHeadlines.add(res.payload.fit.headline);
  }

  assert.equal(
    usedFitHeadlines.size,
    SHOWCASE_PRODUCTS.length,
    `Expected ${SHOWCASE_PRODUCTS.length} distinct fit headlines, got ${usedFitHeadlines.size}`
  );

  const out = {
    [PLACE]: japanShowcaseMap,
  };
  saveJson(SHOWCASE_OUT_FILE, out);
  console.log(
    `\n[DONE] Wrote ${SHOWCASE_OUT_FILE} (${Object.keys(japanShowcaseMap).length} presets, taskSearches=${meta.keywordFitTaskSearches}/${MAX_TASK_SEARCHES}, totalSearches=${meta.totalSearchCalls}/${MAX_TOTAL_SEARCHES})`
  );
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[BUILD JAPAN SHOWCASE ERROR]', err);
    process.exitCode = 1;
  });
}

module.exports = {
  SHOWCASE_PRODUCTS,
  verifyShowcasePayload,
};
