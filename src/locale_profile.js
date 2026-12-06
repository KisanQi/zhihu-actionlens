/**
 * Pure functions for building and verifying place-level localization profiles
 * from Zhihu lived-experience summaries:
 *   - candidate filtering (place mention + lived-experience signal, rejecting macro/geopolitics)
 *   - model relevance filtering (`relevant: true/false`, `< 3` -> `thin`)
 *   - verbatim quote verification (6–40 chars, exact substring)
 *   - per-trait multi-author support aggregation (>= 2 distinct verified authors on the SAME trait -> "多篇")
 *   - top-level `summary` verification (<= 3 items, 12–24 chars, >= 2 traitIds across >= 2 distinct articles)
 *   - non-essentialist & non-absolutist phrasing ("据这几篇文章……" / "更可能……", never "X人就是……" / "一定" / "必然")
 *   - grounded number verification on `reason` / `why` against referenced trait source text
 *   - deterministic `feasibility` (`verdict`, `headline`, 4 fixed `facets`) and `toneShift` (<= 6 items, 2–4 char unique axes, 2–10 char colloquial `from`/`to`)
 *   - adaptation `how` traitId validation and connected `step` resolution
 */

const fs = require('node:fs');
const path = require('node:path');

const DIMENSIONS = Object.freeze([
  '节奏',
  '风险与安全感',
  '体验还是功能',
  '消费与付款习惯',
  '敏感话题',
  '社交方式',
]);

const TRAIT_GROUPS = Object.freeze([
  '社会',
  '工作',
  '生活',
]);

const FIT_FALLBACK = Object.freeze({
  headline: '这批资料还不足以判断，先补充调研',
  goodFor: [],
  watchOut: [],
  firstStep: '',
});

const SHOWCASE_PRODUCT_KEY_ALIASES = Object.freeze({
  '拼豆': '拼豆店',
});

const FEASIBILITY_FACETS = Object.freeze([
  '需求匹配',
  '付款与价格',
  '沟通与服务方式',
  '敏感与禁忌',
]);

const FEASIBILITY_LEVELS = Object.freeze([
  '顺风',
  '需调整',
  '有阻力',
  '资料不足',
]);

const FIXED_PLACES_ORDER = Object.freeze(['日本', '台湾', '越南']);

const FIXED_PLACE_PORTRAITS = Object.freeze({
  '台湾': Object.freeze({
    tone: '慢热重感受',
    portrait: '步调慢、重感受：买的是氛围和被照顾的感觉，功能其次；政治话题和用词一碰就敏感。',
    dimSummary: Object.freeze({
      '节奏': '步调慢，不赶时间，生活讲小确幸。',
      '风险与安全感': '在意食安和产地，信得过才买。',
      '体验还是功能': '氛围和服务感受，排在功能参数前面。',
      '消费与付款习惯': '便利店什么都能办，小额现金很常见。',
      '敏感话题': '政治立场和地名称谓，公开场合尽量不碰。',
      '社交方式': '客气有礼，讲人情味。',
    }),
  }),
  '日本': Object.freeze({
    tone: '严谨保守',
    portrait: '节奏快但很保守：新东西要先给足安全感和保障，严谨比创新更能打动人。',
    dimSummary: Object.freeze({
      '节奏': '通勤和工作节奏快，守时、按流程、提前预约。',
      '风险与安全感': '要说明清楚、有保障，才肯试新东西。',
      '体验还是功能': '细节和品控做到位，比新奇更重要。',
      '消费与付款习惯': '每笔钱都细算，认口碑和老字号。',
      '敏感话题': '当众异议、打听隐私都是忌讳。',
      '社交方式': '讲距离感，不给别人添麻烦。',
    }),
  }),
  '越南': Object.freeze({
    tone: '悠闲先享受',
    portrait: '步调很慢，下午常常就闲下来；习惯先享受后付钱，分期和借贷消费很普遍。',
    dimSummary: Object.freeze({
      '节奏': '节奏很慢，咖啡馆一坐一下午。',
      '风险与安全感': '出门防抢，对新品牌先观望。',
      '体验还是功能': '街头生活和口味体验最重要。',
      '消费与付款习惯': '分期、先买后付很普遍，也爱讲价。',
      '敏感话题': '南海与对华话题容易引发情绪。',
      '社交方式': '称呼看年龄和关系，聚餐爱唱K。',
    }),
  }),
});

const FEASIBILITY_VERDICTS = Object.freeze({
  READY_TO_DO: '直接能做',
  ADJUST_THEN_TRY: '调整后可以试',
  DO_NOT_DO: '先别做',
});

const HEADLINE_TEMPLATES = Object.freeze({
  '直接能做': '据这几篇文章，多项日常习惯较为契合，可按当地习惯推进落地。',
  '调整后可以试': '据这几篇文章，核心方向无明显硬伤，微调细节后更可能跑通。',
  '先别做': '据这几篇文章，部分环节存在明显冲突或线索不足，建议先缓一缓。',
});

const DEFAULT_INSUFFICIENT_REASON = '据这几篇文章，暂缺与该方面直接相关的核验记述。';

const TONE_AXES = Object.freeze([
  '距离感',
  '提示方式',
  '表达',
  '开场白',
  '规则感',
  '价格',
  '细节',
  '节奏',
  '热情程度',
]);

const ARTICLE_SCOPES = Object.freeze([
  'culture',
  'product',
]);

const GENERIC_NON_PRODUCT_WORDS = new Set([
  '出海', '海外', '国外', '全球', '当地', '本地', '市场', '地区', '国家', '城市',
  '文化', '生活', '生活习惯', '人文', '风情', '日常', '体验', '感受',
  '产品', '项目', '业务', '品牌', '公司', '团队', '我们', '自己',
  '打算', '准备', '试试', '尝试', '上线', '进入', '进军', '落地', '推广', '开店', '开首店',
  '方向', '方案', '消费习惯', '注意事项', '踩坑', '避坑', '需求',
  'app', '网站', '软件', '工具', '平台', '系统', '小程序', '服务',
]);

const DIMENSION_SCOPE = Object.freeze({
  '节奏': '日常作息、办事效率、生活快慢、上下班与闲暇步调',
  '风险与安全感': '对规则、流程、保障、确定性、兜底或变动的在意程度',
  '体验还是功能': '更看重服务细节、氛围感受、人情体验，还是实用效率与参数功能',
  '消费与付款习惯': '花钱观念、储蓄或预支分期、现金/电子支付、价格敏感与订阅习惯',
  '敏感话题': '日常交流或公开表达中避讳、谨慎或容易踩雷的议题（政治、身份、隐私等）',
  '社交方式': '人际边界、礼貌分寸、熟人/陌生人交往距离、聚会与沟通习惯',
});

const ZHIHU_CONTENT_URL_RE = /^https?:\/\/(?:www|zhuanlan)\.zhihu\.com\/(?:question\/\d+\/answer\/\d+|p\/\d+)(?:[/?#]|$)/i;
const BAD_AUTHOR_NAMES = new Set(['', '知乎用户', '匿名用户', '已注销', '帐号已注销', '账号已注销']);
const INSTITUTION_AUTHOR_RE = /咨询|心理|教育|培训|机构|工作室|事务所|律所|中介|红娘|婚恋|猎头|官方|中心|研究院|学院|报社|出版社|通讯社|通讯录|周刊|观察|实验室|旅行社|旅行签|旅游摄影|移民|留学|置业|日报|传媒|新闻网|财经/;
const INSTITUTION_BADGE_RE = /(?:官方|机构|企业|品牌)(?:帐号|账号|号|认证)|已认证机构/;
const AD_OR_FICTION_BODY_RE = /加我(?:微信|好友)|私信(?:领取|咨询|我)|扫码(?:加群|领取)|训练营|付费(?:故事|阅读|咨询)|最低\s*0\.3\s*元|盐选专栏|本故事纯属虚构|如有雷同|网友@|粉丝投稿|我的来访者|一位来访者|免费评估|点击下方链接/;
const AD_OR_FICTION_TITLE_RE = /小说|虚构|故事会|移民项目|买房攻略|签证办理/;
const MACRO_OR_OFFTOPIC_TITLE_RE = /(?:怎么|如何|何时|能不能|能否|凭什么|为什么不).{0,12}(?:超越|赶超|打败|战胜|取代)|(?:超越|赶超|打败|制裁|吞并).{0,6}(?:美国|日本|中国|欧美|西方)|综合国力|大国博弈|霸权|国运|贸易战|关税战|军事实力|航母|核武|大选|地缘政治|国际局势|GDP/i;
const LOCAL_LIFE_SIGNAL_RE = /生活|习惯|習慣|日常|文化|风情|風情|体验|體驗|感受|消费|消費|物价|物價|超市|便利店|便利商店|餐馆|餐廳|餐厅|咖啡|街头|街頭|街边|邻居|邻里|同事|上班|下班|工作|定居|留学|住|租房|买菜|交通|地铁|捷運|电车|开车|礼仪|礼貌|禮貌|规矩|社交|聚餐|付款|现金|刷卡|小费|医疗|看病|预约|預約|节奏|步调|步調|店家|摊商|攤商|夜市|电商|网购|外卖|点餐|做饭|下厨|饮食|快递|配送|记账|理财|存钱|储蓄|账单|订阅|会员|付费|支付|扫码|开店|门店|创业|行业|客户|用户|宠物|养猫|养狗|手工|手作|杂货|拼豆|雨伞|共享|踩坑|避坑|注意|分期|借钱|借贷|贷款|预支|超前消费|先买后付|慢活|小确幸|人情味|保守|老字号|说明书|售后|品控|工匠|匠人|政治|称谓|摩托车|午休|唱K|卡拉OK|食安|食品安全|产地/;
const STEREOTYPE_RE = /(?:当地|[一-龥]{1,6})人(?:就是|都是|全都|天生|骨子里|一向都是)/;
const ASSERTIVE_WORDING_RE = /一定|必然/;
const FIT_ABSOLUTE_WORDING_RE = /可以直接试|直接试|没问题|没有问题|不成问题|稳|包成|包赚|铁定|绝对可行|完全可行|毫无问题|零风险/;
const LEADING_SOURCE_PREFIX_RE = /^(?:据这几篇文章中的单篇记述|据这几篇文章中的相关记述|据这几篇文章|据这篇文章|据该篇文章|据文中记述|据作者所述)[，、：:\s]*/;

function countChars(str) {
  return typeof str === 'string' ? [...str].length : 0;
}

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeUrl(url = '') {
  return String(url || '').trim().split(/[?#]/)[0].replace(/\/$/, '');
}

function stripHtml(raw = '') {
  return String(raw || '')
    .replace(/<\/?em>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/\[[一-龥a-zA-Z0-9_]{1,8}\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildLocaleQueries(place) {
  const p = String(place || '').trim();
  if (!p) return [];
  return [
    `${p} 文化 生活习惯`,
    `${p} 人文 风情`,
    `${p} 生活 和中国的不同`,
  ];
}

function getPlaceVariantsForStrip(place = '') {
  const p = String(place || '').trim();
  if (!p) return [];
  const base = PLACE_TEXT_VARIANTS[p] || [p];
  return [...new Set([p, ...base])].sort((a, b) => b.length - a.length);
}

/**
 * Pure: clean and validate a single product category keyword, rejecting empty/generic
 * words, standalone place names, or forbidden wording.
 */
function cleanProductKeyword(rawKw, place = '') {
  let kw = String(rawKw || '')
    .replace(/[「」『』"'“”‘’、，,。！？!?;；:：/\\|()（）[\]【】<>《》~～·•]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!kw) return '';

  // Remove space between CJK and short ASCII suffix like "记账 App" -> "记账App" or strip bare "App"
  kw = kw.replace(/([\u4e00-\u9fa5])\s+([A-Za-z0-9]+)/g, '$1$2');
  kw = kw.replace(/([A-Za-z0-9]+)\s+([\u4e00-\u9fa5])/g, '$1$2');

  for (const pv of getPlaceVariantsForStrip(place)) {
    if (!pv) continue;
    if (kw === pv) return '';
    if (kw.startsWith(pv) && countChars(kw.slice(pv.length).trim()) >= 2) {
      kw = kw.slice(pv.length).trim();
    }
    if (kw.endsWith(pv) && countChars(kw.slice(0, -pv.length).trim()) >= 2) {
      kw = kw.slice(0, -pv.length).trim();
    }
  }

  if (countChars(kw) >= 4) {
    kw = kw.replace(/^(?:做|开|推|卖|在|去|到)/, '').trim();
  }
  const len = countChars(kw);
  if (len < 2 || len > 12) return '';
  if (/^\d+$/.test(kw)) return '';
  if (GENERIC_NON_PRODUCT_WORDS.has(kw.toLowerCase())) return '';
  if (place && textMentionsPlace(kw, place) && countChars(kw) <= countChars(place) + 1) return '';
  if (hasForbiddenWording(kw, place)) return '';
  return kw;
}

/**
 * Pure: deterministically derive 1–3 category keywords directly from `product`
 * when LLM keyword extraction is unavailable, times out, or returns < 2 valid items.
 */
function deriveFallbackProductKeywords(product = '', place = '') {
  let s = String(product || '').trim();
  if (!s) return [];

  for (const pv of getPlaceVariantsForStrip(place)) {
    if (pv) {
      s = s.split(pv).join(' ');
    }
  }

  const segments = s
    .split(/[，,。！？!?；;：:、/\\|\r\n]+/)
    .map((seg) =>
      seg
        .replace(/^(?:我(?:们)?(?:的)?(?:在|正在|想|准备|打算|计划)?(?:去|到|在)?\s*(?:做|开|推|卖|有|运营|研发|开发)?(?:一款|一个|一家|一套|一门|个|家|款)?)/, '')
        .replace(/^(?:(?:去|到|在)\s*(?:开|做|卖|推)?(?:一款|一个|一家|一套|一门|个|家|款)?)/, '')
        .replace(/^(?:想(?:先)?(?:拿到|去|到|在|进|进入|进军)|打算(?:去|到|在|进)|准备(?:去|到|在))/, '')
        .replace(/(?:全顺风测试|资料不足测试|测试)$/, '')
        .replace(/(?:试试|试水|上线|开首店|开店|市场|方向|看看|行不行|怎么样|好不好做).*$/, '')
        .trim()
    )
    .filter(Boolean);

  const candidates = [];
  const pushKw = (val) => {
    const cleaned = cleanProductKeyword(val, place);
    if (cleaned && !candidates.some((c) => c.toLowerCase() === cleaned.toLowerCase())) {
      candidates.push(cleaned);
    }
  };

  for (const seg of segments) {
    // Strip trailing generic carrier words to extract core category stem first
    const stem = seg
      .replace(/\s*(?:App|APP|app|小程序|软件|工具|平台|系统|网站|订阅制|订阅|会员|电商|网店|周边|服务|租赁)$/i, '')
      .trim();
    if (stem && stem !== seg) {
      pushKw(stem);
    }
    if (/^([\u4e00-\u9fa5]{2,5})店$/.test(seg)) {
      const m = seg.match(/^([\u4e00-\u9fa5]{2,5})店$/);
      if (m) pushKw(m[1]);
    }
    if (stem.endsWith('用品') && countChars(stem) >= 4) {
      pushKw(stem.slice(0, -2));
    }
    pushKw(seg);
    if (/订阅/.test(seg) && /菜|餐|饭|食/.test(seg)) {
      pushKw('外卖');
      pushKw('做饭');
    } else if (/记账/.test(seg)) {
      pushKw('理财');
      pushKw('存钱');
    } else if (/宠物/.test(seg) && /殡葬|火化|墓/.test(seg)) {
      pushKw('宠物火化');
      pushKw('养宠');
    } else if (/宠物/.test(seg)) {
      pushKw('养宠');
      pushKw('宠物店');
    } else if (/雨伞|共享伞/.test(seg)) {
      pushKw('雨伞');
      pushKw('透明伞');
    }
    if (candidates.length >= 3) break;
  }

  return candidates.slice(0, 3);
}

/**
 * Pure: normalize LLM-extracted category keywords into 1–3 clean category terms,
 * supplementing from `deriveFallbackProductKeywords` when needed.
 */
function normalizeProductKeywords(rawKeywords, product = '', place = '') {
  const rawList = Array.isArray(rawKeywords)
    ? rawKeywords
    : typeof rawKeywords === 'string'
      ? rawKeywords.split(/[、，,;/|]+/)
      : [];

  const out = [];
  const add = (item) => {
    const cleaned = cleanProductKeyword(item, place);
    if (cleaned && !out.some((x) => x.toLowerCase() === cleaned.toLowerCase())) {
      out.push(cleaned);
    }
  };

  for (const item of rawList) {
    add(item);
    if (out.length >= 3) break;
  }

  if (out.length < 2 && product) {
    for (const fb of deriveFallbackProductKeywords(product, place)) {
      add(fb);
      if (out.length >= 3) break;
    }
  }

  return out.slice(0, 3);
}

/**
 * Pure: build 30-minute product search cache key from `place` + `keywords`.
 */
function buildProductSearchCacheKey(place, keywords) {
  const p = cleanExtractedPlace(place) || String(place || '').trim();
  const kws = (Array.isArray(keywords) ? keywords : [])
    .map((k) => cleanProductKeyword(k, p).toLowerCase())
    .filter(Boolean);
  if (!p || !kws.length) return '';
  return `${p}::${[...new Set(kws)].join('|')}`;
}

/**
 * Pure: verify that every generated product search query contains BOTH `place`
 * AND at least one validated product category keyword from `keywords`.
 */
function validateProductQueries(queries, place, keywords = []) {
  const p = String(place || '').trim();
  const validKws = (Array.isArray(keywords) ? keywords : [])
    .map((k) => cleanProductKeyword(k, p))
    .filter(Boolean);

  const valid = [];
  const invalid = [];
  const seen = new Set();

  for (const rawQ of Array.isArray(queries) ? queries : []) {
    const q = String(rawQ || '').replace(/\s+/g, ' ').trim();
    if (!q) {
      invalid.push({ reason: 'empty_query', query: rawQ });
      continue;
    }
    if (!p || !textMentionsPlace(q, p)) {
      invalid.push({ reason: 'missing_place', query: q });
      continue;
    }
    const qLower = q.toLowerCase();
    const hasCategoryKw =
      validKws.length > 0 &&
      validKws.some((kw) => qLower.includes(kw.toLowerCase()));
    if (!hasCategoryKw) {
      invalid.push({ reason: 'missing_product_keyword', query: q });
      continue;
    }
    if (seen.has(qLower)) {
      continue;
    }
    seen.add(qLower);
    valid.push(q);
  }

  return {
    valid: valid.slice(0, 3),
    invalid,
    ok: valid.length > 0 && invalid.length === 0,
  };
}

/**
 * Pure: build up to 3 Zhihu product-category search queries:
 *   1. `{地点} {关键词} 消费习惯`
 *   2. `{地点} {关键词}`
 *   3. `{地点} {关键词} 注意事项` (or `踩坑` to avoid duplicates)
 * Every returned query is guaranteed to contain both `place` and a category keyword.
 */
function buildProductQueries(place, keywords, { product = '' } = {}) {
  const p = String(place || '').trim();
  if (!p) return [];
  const kws = normalizeProductKeywords(keywords, product, p);
  if (!kws.length) return [];

  const k0 = kws[0];
  const k1 = kws[1] || kws[0];
  const k2 = kws[2] || kws[1] || kws[0];

  const candidates = [
    `${p} ${k1} 消费习惯`,
    `${p} ${k0}`,
    `${p} ${k2} 注意事项`,
    `${p} ${k0} 踩坑`,
  ];

  return validateProductQueries(candidates, p, kws).valid;
}

const PLACE_TEXT_VARIANTS = Object.freeze({
  '台湾': ['台湾', '台灣'],
  '印尼': ['印尼', '印度尼西亚'],
  '沙特': ['沙特', '沙特阿拉伯'],
  '马来西亚': ['马来西亚', '大马'],
  '阿联酋': ['阿联酋', '迪拜'],
});

function textMentionsPlace(text, place) {
  if (!place) return true;
  const variants = PLACE_TEXT_VARIANTS[place] || [place];
  return variants.some((v) => text.includes(v));
}

const PLACE_PREFIX_MAP = Object.freeze({
  '日本': 'jp_t',
  '越南': 'vn_t',
  '台湾': 'tw_t',
});

function traitIdPrefix(place = '') {
  return PLACE_PREFIX_MAP[String(place || '').trim()] || 'loc_t';
}

function cleanTitle(raw = '') {
  return stripHtml(raw).replace(/\s*-\s*知乎\s*$/, '').trim();
}

function cleanAuthorName(name = '') {
  const trimmed = String(name || '').trim();
  return BAD_AUTHOR_NAMES.has(trimmed) ? '' : trimmed;
}

function hasStereotypeWording(text, place = '') {
  const s = String(text || '').trim();
  if (!s) return false;
  if (STEREOTYPE_RE.test(s)) return true;
  if (place) {
    const placeRe = new RegExp(`${escapeRegExp(place)}(?:人|当地人)\\s*(?:就是|都是|全都|天生|骨子里)`);
    if (placeRe.test(s)) return true;
  }
  return false;
}

function hasForbiddenWording(text, place = '') {
  const s = String(text || '').trim();
  if (!s) return false;
  if (hasStereotypeWording(s, place)) return true;
  if (ASSERTIVE_WORDING_RE.test(s)) return true;
  return false;
}

function hasFitForbiddenWording(text, place = '') {
  const s = String(text || '').trim();
  if (!s) return false;
  if (hasForbiddenWording(s, place)) return true;
  if (FIT_ABSOLUTE_WORDING_RE.test(s)) return true;
  return false;
}

/**
 * Pure: compute `weight` (1..3) = distinct verified authors supporting the trait, capped at 3.
 */
function computeTraitWeight(supports) {
  const sups = Array.isArray(supports) ? supports : [];
  const distinctAuthors = new Set();
  const distinctUrls = new Set();
  for (const s of sups) {
    const author = cleanAuthorName(s?.authorName || '');
    const uKey = normalizeUrl(s?.url || '');
    if (author) {
      distinctAuthors.add(author);
    } else if (uKey) {
      distinctUrls.add(uKey);
    }
  }
  const count = distinctAuthors.size > 0
    ? distinctAuthors.size
    : Math.min(1, distinctUrls.size || sups.length || 1);
  return Math.min(3, Math.max(1, count));
}

/**
 * Pure: validate `group` strictly in `['社会', '工作', '生活']`, falling back deterministically
 * when the model outputs an invalid or empty group.
 */
function resolveTraitGroup(rawGroup, traitLike = {}) {
  const g = String(rawGroup || '').trim();
  if (TRAIT_GROUPS.includes(g)) {
    return { group: g, usedFallback: false };
  }
  const combined = `${traitLike?.text || ''} ${traitLike?.quote || ''}`;
  if (/上班|下班|加班|职场|公司|同事|开会|会议|工作|老板|上司|兼职|打工|薪资|工资|求职|打卡|汇报|异议/.test(combined)) {
    return { group: '工作', usedFallback: true };
  }
  const dim = String(traitLike?.dimension || '').trim();
  if (
    dim === '社交方式' ||
    dim === '敏感话题' ||
    /邻里|邻居|礼貌|规矩|预约|手续|垃圾|治安|隐私|陌生人|社会|公共|社区/.test(combined)
  ) {
    return { group: '社会', usedFallback: true };
  }
  return { group: '生活', usedFallback: true };
}

function buildTraitKeywordHaystack(traitLike = {}) {
  const body = String(traitLike?.text || '').replace(LEADING_SOURCE_PREFIX_RE, '').trim();
  const quotes = [
    String(traitLike?.quote || '').trim(),
    ...(Array.isArray(traitLike?.supports)
      ? traitLike.supports.map((s) => String(s?.quote || '').trim())
      : []),
  ].filter(Boolean);
  return `${body}\n${quotes.join('\n')}`;
}

/**
 * Pure: check whether `keyword` is 2~4 Chinese characters, non-forbidden, and has >= 50%
 * of its characters appearing in the trait's `text` (excluding source prefix) or any `quote`.
 */
function isTraitKeywordGrounded(rawKeyword, traitLike = {}, { place = '' } = {}) {
  const kw = String(rawKeyword || '')
    .replace(/^[「」『』"'“”‘’\s]+|[「」『』"'“”‘’\s]+$/g, '')
    .trim();
  if (!/^[\u4e00-\u9fa5]{2,4}$/.test(kw)) return false;
  if (hasForbiddenWording(kw, place)) return false;
  const haystack = buildTraitKeywordHaystack(traitLike);
  const chars = [...kw];
  const matched = chars.filter((ch) => haystack.includes(ch)).length;
  return matched * 2 >= chars.length;
}

/**
 * Pure: extract fallback keyword from the first 4 Chinese characters of `text`
 * (excluding leading "据这几篇文章..." prefix), sliding across `text`/`quote` if needed
 * to avoid empty strings or duplicate keywords within the same place.
 */
function extractFallbackTraitKeyword(traitLike = {}, seenKeywords = null) {
  const seen = seenKeywords instanceof Set ? seenKeywords : new Set();
  const body = String(traitLike?.text || '').replace(LEADING_SOURCE_PREFIX_RE, '').trim();
  const bodyCjk = [...(body.match(/[\u4e00-\u9fa5]/g) || [])];
  const primary = bodyCjk.slice(0, 4).join('');
  if (primary.length >= 2 && !seen.has(primary)) {
    return primary;
  }

  const quotesStr = [
    String(traitLike?.quote || ''),
    ...(Array.isArray(traitLike?.supports) ? traitLike.supports.map((s) => String(s?.quote || '')) : []),
  ].join('');
  const pool = [...bodyCjk, ...(quotesStr.match(/[\u4e00-\u9fa5]/g) || [])];
  for (const winLen of [4, 3, 2]) {
    for (let i = 0; i + winLen <= pool.length; i += 1) {
      const cand = pool.slice(i, i + winLen).join('');
      if (cand.length >= 2 && !seen.has(cand)) {
        return cand;
      }
    }
  }
  if (primary.length >= 2) return primary;
  const fallbacks = ['日常细节', '本地习惯', '生活特点', '社会规矩', '消费细节', '交往方式'];
  return fallbacks.find((f) => !seen.has(f)) || '本地特征';
}

/**
 * Pure: validate `rawKeyword` (2~4汉字, >=50% chars in text/quote, unique in `seenKeywords`)
 * or discard and fallback to the first 4 chars of `text` (never empty).
 */
function resolveTraitKeyword(rawKeyword, traitLike = {}, seenKeywords = new Set(), { place = '' } = {}) {
  const seen = seenKeywords instanceof Set ? seenKeywords : new Set();
  const cleaned = String(rawKeyword || '')
    .replace(/^[「」『』"'“”‘’\s]+|[「」『』"'“”‘’\s]+$/g, '')
    .trim();

  if (cleaned && isTraitKeywordGrounded(cleaned, traitLike, { place }) && !seen.has(cleaned)) {
    seen.add(cleaned);
    return { keyword: cleaned, usedFallback: false, reason: '' };
  }

  const reason = !cleaned
    ? 'empty_keyword'
    : !/^[\u4e00-\u9fa5]{2,4}$/.test(cleaned)
      ? 'invalid_keyword_format'
      : seen.has(cleaned)
        ? 'duplicate_keyword'
        : 'insufficient_char_overlap';

  const fallback = extractFallbackTraitKeyword(traitLike, seen);
  seen.add(fallback);
  return { keyword: fallback, usedFallback: true, reason };
}

const CN_DIGITS = Object.freeze({
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
});

const CN_SMALL_UNITS = Object.freeze({
  十: 10,
  百: 100,
  千: 1000,
});

const CN_SECTION_UNITS = Object.freeze({
  万: 10000,
  亿: 100000000,
});

function parseChineseOrArabicNumber(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  if (s.includes('点')) {
    const [intRaw, decRaw, ...rest] = s.split('点');
    if (rest.length > 0 || !decRaw) return null;
    const intVal = intRaw ? parseChineseOrArabicNumber(intRaw) : 0;
    if (intVal === null || ![...decRaw].every((ch) => CN_DIGITS[ch] !== undefined)) return null;
    const decDigits = [...decRaw].map((ch) => CN_DIGITS[ch]).join('');
    const n = Number(`${intVal}.${decDigits}`);
    return Number.isFinite(n) ? n : null;
  }
  if (s === '半') return 0.5;
  // Pure shorthand digits without units, e.g. "八五" in "八五折"
  if ([...s].every((ch) => CN_DIGITS[ch] !== undefined)) {
    const joined = [...s].map((ch) => CN_DIGITS[ch]).join('');
    const n = Number(joined);
    return Number.isFinite(n) ? n : null;
  }

  let total = 0;
  let section = 0;
  let current = 0;
  let lastUnit = 1;
  let sawAny = false;

  for (const ch of s) {
    if (CN_DIGITS[ch] !== undefined) {
      current = CN_DIGITS[ch];
      sawAny = true;
    } else if (CN_SMALL_UNITS[ch] !== undefined) {
      const unit = CN_SMALL_UNITS[ch];
      section += (current === 0 && !sawAny ? 1 : (current === 0 ? 1 : current)) * unit;
      current = 0;
      lastUnit = unit;
      sawAny = true;
    } else if (CN_SECTION_UNITS[ch] !== undefined) {
      const secUnit = CN_SECTION_UNITS[ch];
      section = (section + current) * secUnit;
      total += section;
      section = 0;
      current = 0;
      lastUnit = secUnit;
      sawAny = true;
    } else if (ch === '半') {
      total += section + current + 0.5;
      section = 0;
      current = 0;
      sawAny = true;
    } else {
      return null;
    }
  }

  if (!sawAny) return null;
  // Handle colloquial trailing digit like "三万五" -> 35000 or "两百五" -> 250 when not preceded by 零
  if (current > 0 && lastUnit >= 100 && !/[零〇][一二两三四五六七八九]$/.test(s)) {
    return total + section + current * (lastUnit / 10);
  }
  return total + section + current;
}

const NON_NUMBER_IDIOM_RE = /一成不变|千篇一律|万无一失|举一反三|合二为一|一分为二|接二连三|三五成群|独一无二|一举两得|一石二鸟|百货|百姓|百科|千万别|千万不要|万一|万分|十分|进一步|第一步|看一看|试一试|扫一扫|想一想|聊一聊|问一问|同一种|这一|唯一|统一|单一|专一|逐一|不一|之一|一般|一致|一些|一起|一旦|一类|一种|一下|一边|一向|一律|一共|一直|一贯|一定|一味|一概|一面|一会儿|一时|一生|一带|一系列|在一块|一块儿/g;

/**
 * Extract normalized discrete numeric tokens (prices, percentages, fractions,
 * ratios/discounts/multiples, quantities, hours/times) from Chinese text.
 */
function extractNumberTokens(text) {
  let work = String(text || '');
  const tokens = [];
  const consume = (re, fn) => {
    work = work.replace(re, (...args) => {
      fn(...args);
      return ' ';
    });
  };

  // 1. "百分之X" -> pct:X (must run BEFORE idiom stripping so "之一" isn't eaten)
  consume(/百分之([零〇一二两三四五六七八九十百千万\d.]+)/g, (_m, vRaw) => {
    const v = parseChineseOrArabicNumber(vRaw);
    if (v !== null) tokens.push(`pct:${v}`);
  });

  // 2. "Y分之X" -> frac:X/Y (must run BEFORE idiom stripping so "三分之一" stays intact)
  consume(/([一二两三四五六七八九十百千万\d]+)分之([一二两三四五六七八九十百千万\d]+)/g, (_m, denRaw, numRaw) => {
    const den = parseChineseOrArabicNumber(denRaw);
    const num = parseChineseOrArabicNumber(numRaw);
    if (den !== null && num !== null && den !== 0) {
      if (den === 100) tokens.push(`pct:${num}`);
      else tokens.push(`frac:${num}/${den}`);
    }
  });

  work = work.replace(NON_NUMBER_IDIOM_RE, ' ');

  // 3. Arabic fractions "1/3" (avoiding dates like 12/02 is irrelevant in reason/why, treat X/Y as frac)
  consume(/(?<![\d.])(\d+)\s*\/\s*(\d+)(?![\d.])/g, (_m, numRaw, denRaw) => {
    const num = Number(numRaw);
    const den = Number(denRaw);
    if (den === 100) tokens.push(`pct:${num}`);
    else if (den > 0) tokens.push(`frac:${num}/${den}`);
  });

  // 4. Arabic percentages "18%", "8.5%"
  consume(/(\d+(?:\.\d+)?)\s*%/g, (_m, vRaw) => {
    tokens.push(`pct:${Number(vRaw)}`);
  });

  // 5. Ratios "X成" (1成..10成 -> pct:10..100)
  consume(/([一二两三四五六七八九十\d]+(?:\.\d+)?)成(?![就功本为熟交员立份分长人语全套心意双对群片])/g, (_m, vRaw) => {
    const v = parseChineseOrArabicNumber(vRaw);
    if (v !== null && v > 0 && v <= 10) {
      tokens.push(`pct:${Number((v * 10).toFixed(4))}`);
    }
  });

  // 6. Discounts "X折" (e.g. 七折 -> zhe:70, 八五折 -> zhe:85, 八点五折 -> zhe:85, 8.5折 -> zhe:85)
  consume(/([一二两三四五六七八九\d]+(?:(?:\.|点)[零〇一二三四五六七八九\d]+)?)折(?![腾扣叠算合衷射])/g, (_m, vRaw) => {
    const v = parseChineseOrArabicNumber(vRaw);
    if (v !== null && v > 0) {
      const norm = v < 10 ? Number((v * 10).toFixed(4)) : Number(v.toFixed(4));
      tokens.push(`zhe:${norm}`);
    }
  });

  // 7. Multiples "X倍"
  consume(/([零〇一二两三四五六七八九十百千万半\d]+(?:(?:\.|点)[零〇一二三四五六七八九\d]+)?)倍(?![感增率])/g, (_m, vRaw) => {
    const v = parseChineseOrArabicNumber(vRaw);
    if (v !== null) tokens.push(`mul:${v}`);
  });

  // 8. Standalone Arabic numbers (prices, counts, hours, etc.)
  consume(/\d+(?:\.\d+)?/g, (m) => {
    tokens.push(`num:${Number(m)}`);
  });

  // 9. Chinese currency / price expressions
  consume(
    /([零〇一二两三四五六七八九十百千万亿半]+)(?:块钱|块(?![儿去])|人民币|美金|美元|日元|印尼盾|越南盾|泰铢|新台币|台币|港币|英镑|欧元|元(?![化素旦宵气]))/g,
    (_m, vRaw) => {
      const v = parseChineseOrArabicNumber(vRaw);
      if (v !== null) tokens.push(`num:${v}`);
    }
  );

  // 10. Multi-digit Chinese numbers (>= 10, e.g. 十二, 二十, 一百五, 两千, 三万)
  consume(/(?:[一二两三四五六七八九][十百千万亿][零〇一二两三四五六七八九十百千万]*|十[一二三四五六七八九])/g, (m) => {
    const v = parseChineseOrArabicNumber(m);
    if (v !== null) tokens.push(`num:${v}`);
  });

  // 11. Single-digit Chinese numerals (2..10 or 半) + concrete quantity/time units
  consume(
    /([二两三四五六七八九十半])(?:个小时|小时|分钟|点钟|点半|点(?![单餐菜头评赞缀滴])|天|周|星期|个月|年|首|杯|碗|份|道|家|次|遍|瓶|盒|袋|款|项)/g,
    (_m, vRaw) => {
      const v = parseChineseOrArabicNumber(vRaw);
      if (v !== null) tokens.push(`num:${v}`);
    }
  );

  return [...new Set(tokens)];
}

/**
 * Pure: every numeric token (price, percentage, ratio, count, etc.) appearing in `text`
 * MUST exist in the referenced traits' `quote`, `supports[].quote`, or `text`.
 */
function hasOnlyGroundedNumbers(text, traits) {
  const used = extractNumberTokens(text);
  if (used.length === 0) return true;

  const allowed = new Set();
  for (const t of Array.isArray(traits) ? traits : []) {
    if (!t) continue;
    for (const tok of extractNumberTokens(t.text || '')) allowed.add(tok);
    for (const tok of extractNumberTokens(t.quote || '')) allowed.add(tok);
    for (const s of Array.isArray(t.supports) ? t.supports : []) {
      for (const tok of extractNumberTokens(s?.quote || '')) allowed.add(tok);
    }
  }
  return used.every((tok) => allowed.has(tok));
}

function isValidQuote(quote, sourceText, { minLen = 6, maxLen = 40 } = {}) {
  if (typeof quote !== 'string' || typeof sourceText !== 'string') return false;
  const q = quote.trim();
  if (!q || /[\r\n]/.test(q)) return false;
  const len = countChars(q);
  if (len < minLen || len > maxLen) return false;
  return sourceText.includes(q);
}

function formatProfileText(rawText, place = '', support = '单篇说法') {
  const raw = String(rawText || '').trim();
  if (!raw || hasForbiddenWording(raw, place)) return '';
  const body = raw.replace(LEADING_SOURCE_PREFIX_RE, '').trim();
  if (!body || hasForbiddenWording(body, place)) return '';
  const prefix = support === '多篇' ? '据这几篇文章，' : '据这几篇文章中的单篇记述，';
  const joined = `${prefix}${body}`;
  return /[。！？!?]$/.test(joined) ? joined : `${joined}。`;
}

function scoreCandidate(item, place, productKeywords = []) {
  const title = String(item.title || '');
  const summary = String(item.summary ?? item.body ?? item.excerpt ?? '');
  const text = `${title}\n${summary}`;
  const p = escapeRegExp(place);

  let score = 0;
  const livedRe = new RegExp(
    `(?:在${p}.{0,6}(?:生活|住|工作|留学|定居|待了|呆了|读书|上学|长居|工作生活|娶|嫁|开店|创业|做生意))` +
    `|(?:(?:去|来|到)${p}.{0,6}(?:生活|工作|留学|定居|住|待了|呆了|开店|创业|\\d+年|[一二三四五六七八九十几半]+年))` +
    `|(?:(?:住|待|呆|生活|定居)在${p})` +
    `|(?:我是${p}人|身为${p}人|作为(?:一个|一名)?${p}人|土生土长的${p})` +
    `|(?:${p}(?:同事|室友|房东|邻居|朋友|老公|老婆|伴侣|客户|消费者))`
  );
  if (livedRe.test(text)) score += 6;
  if (/[我俺咱]/.test(summary)) score += 4;
  if (/生活|习惯|日常|文化|节奏|风情|感受|体验|消费|人情|社交|付款|价格|踩坑|注意/.test(text)) score += 2;
  for (const kw of Array.isArray(productKeywords) ? productKeywords : []) {
    const k = String(kw || '').trim().toLowerCase();
    if (!k) continue;
    if (title.toLowerCase().includes(k)) score += 4;
    if (summary.toLowerCase().includes(k)) score += 3;
  }
  if (MACRO_OR_OFFTOPIC_TITLE_RE.test(title)) score -= 8;
  const len = countChars(summary);
  if (len >= 180) score += 1;
  if (len >= 320) score += 1;
  const votes = Math.max(0, Number(item.voteUpCount) || 0);
  score += Math.min(votes, 500) / 1000;
  return score;
}

/**
 * Filter raw Zhihu candidates (removing excluded URLs, institution accounts,
 * ads/fiction, anonymous authors, macro-comparison/geopolitics questions, and
 * short/off-topic texts without place mention or local-life/product signals) and
 * rank first-person local/lived-in experiences first, keeping up to `maxCount`
 * distinct-author items.
 */
function selectArticles(
  candidates,
  place,
  { maxCount = 6, isExcludedFn = null, scope = '', productKeywords = [] } = {}
) {
  const rejected = {
    badUrlOrExcluded: 0,
    emptyOrAnonAuthor: 0,
    institutionOrAd: 0,
    tooShortOrOffTopic: 0,
    duplicateUrlOrAuthor: 0,
  };

  const valid = [];
  const seenUrls = new Set();
  const normKeywords = (Array.isArray(productKeywords) ? productKeywords : [])
    .map((k) => String(k || '').trim().toLowerCase())
    .filter(Boolean);

  for (const raw of Array.isArray(candidates) ? candidates : []) {
    const url = String(raw?.url ?? raw?.Url ?? '').trim();
    const uKey = normalizeUrl(url);
    if (
      !url ||
      !ZHIHU_CONTENT_URL_RE.test(url) ||
      (typeof isExcludedFn === 'function' && (isExcludedFn(url) || isExcludedFn(uKey)))
    ) {
      rejected.badUrlOrExcluded += 1;
      continue;
    }
    if (seenUrls.has(uKey)) {
      rejected.duplicateUrlOrAuthor += 1;
      continue;
    }

    const authorName = cleanAuthorName(raw.authorName ?? raw.AuthorName);
    if (!authorName) {
      rejected.emptyOrAnonAuthor += 1;
      continue;
    }

    const title = cleanTitle(raw.title ?? raw.Title ?? '');
    const summary = stripHtml(raw.summary ?? raw.body ?? raw.excerpt ?? raw.ContentText ?? '');
    const authorBadge = String(raw.authorBadge ?? raw.AuthorBadgeText ?? '').trim();
    const rawVotes = raw.voteUpCount ?? raw.VoteUpCount ?? 0;

    if (
      INSTITUTION_AUTHOR_RE.test(authorName) ||
      INSTITUTION_BADGE_RE.test(authorBadge) ||
      AD_OR_FICTION_TITLE_RE.test(title) ||
      AD_OR_FICTION_BODY_RE.test(summary)
    ) {
      rejected.institutionOrAd += 1;
      continue;
    }

    const combinedText = `${title}\n${summary}`;
    const combinedLower = combinedText.toLowerCase();
    const hasProductSignal =
      normKeywords.length > 0 && normKeywords.some((kw) => combinedLower.includes(kw));

    if (
      !title ||
      countChars(summary) < 60 ||
      MACRO_OR_OFFTOPIC_TITLE_RE.test(title) ||
      (!LOCAL_LIFE_SIGNAL_RE.test(combinedText) && !hasProductSignal) ||
      (place && !textMentionsPlace(combinedText, place))
    ) {
      rejected.tooShortOrOffTopic += 1;
      continue;
    }

    seenUrls.add(uKey);
    const resolvedScope = ARTICLE_SCOPES.includes(scope)
      ? scope
      : (ARTICLE_SCOPES.includes(raw?.scope) ? raw.scope : undefined);
    valid.push({
      title,
      url,
      authorName,
      authorBadge,
      voteUpCount: Number(rawVotes) || 0,
      summary,
      ...(resolvedScope ? { scope: resolvedScope } : {}),
      score: scoreCandidate({ title, summary, voteUpCount: rawVotes }, place, productKeywords),
    });
  }

  valid.sort((a, b) => b.score - a.score || b.voteUpCount - a.voteUpCount);

  const selected = [];
  const seenAuthors = new Set();
  for (const item of valid) {
    if (selected.length >= maxCount) break;
    if (seenAuthors.has(item.authorName)) {
      rejected.duplicateUrlOrAuthor += 1;
      continue;
    }
    seenAuthors.add(item.authorName);
    selected.push(item);
  }

  return { selected, rejected, poolSize: valid.length };
}

/**
 * Pure: merge and deduplicate `culture` and `product` candidate articles up to `maxTotal` (default 8),
 * tagging every article with `scope: 'product' | 'culture'`.
 * If the same URL appears in both lists, it is deduplicated and tagged `scope: 'product'`.
 */
function mergeScopedArticles(cultureArticles, productArticles, { maxTotal = 8 } = {}) {
  const productByUrl = new Map();
  const productDeduped = [];
  for (const raw of Array.isArray(productArticles) ? productArticles : []) {
    const uKey = normalizeUrl(raw?.url || '');
    if (!uKey || productByUrl.has(uKey)) continue;
    const item = { ...raw, scope: 'product' };
    productByUrl.set(uKey, item);
    productDeduped.push(item);
  }

  const cultureDeduped = [];
  const seenCultureUrls = new Set();
  for (const raw of Array.isArray(cultureArticles) ? cultureArticles : []) {
    const uKey = normalizeUrl(raw?.url || '');
    if (!uKey || seenCultureUrls.has(uKey)) continue;
    seenCultureUrls.add(uKey);
    if (productByUrl.has(uKey)) {
      // Overlapping URL already represented in `productDeduped` as `scope: 'product'`
      const existing = productByUrl.get(uKey);
      if ((raw?.summary || '').length > (existing?.summary || '').length) {
        existing.summary = raw.summary;
      }
      continue;
    }
    cultureDeduped.push({ ...raw, scope: 'culture' });
  }

  const productQuota = Math.ceil(maxTotal / 2);
  const cultureQuota = Math.floor(maxTotal / 2);

  const pickedProduct = productDeduped.slice(0, productQuota);
  const pickedCulture = cultureDeduped.slice(0, cultureQuota);

  let remaining = maxTotal - pickedProduct.length - pickedCulture.length;
  if (remaining > 0 && productDeduped.length > pickedProduct.length) {
    const extra = productDeduped.slice(pickedProduct.length, pickedProduct.length + remaining);
    pickedProduct.push(...extra);
    remaining -= extra.length;
  }
  if (remaining > 0 && cultureDeduped.length > pickedCulture.length) {
    const extra = cultureDeduped.slice(pickedCulture.length, pickedCulture.length + remaining);
    pickedCulture.push(...extra);
    remaining -= extra.length;
  }

  // Keep culture context first, followed by product-specific articles (all capped <= maxTotal)
  return [...pickedCulture, ...pickedProduct].slice(0, maxTotal);
}

/**
 * Pure: prepare prebuilt/cached culture profile (`articles`, `traits`, `summary`)
 * alongside newly retrieved `productCandidates` so that:
 *   1. Any culture article whose URL also matched `productCandidates` is marked `scope: 'product'`.
 *   2. Distinct new `productCandidates` are capped so `keptCultureArticles.length + newProductCandidates.length <= maxTotal` (8).
 *   3. If any uncited/least-cited culture article is trimmed to stay `<= maxTotal`, `cultureTraits`
 *      and `cultureSummary` are cleanly pruned to match surviving URLs.
 */
function prepareKnownProfileWithProductCandidates(
  knownProfile,
  productCandidates,
  { maxTotal = 8, maxNewProduct = 3, place = '' } = {}
) {
  const baseArticles = Array.isArray(knownProfile?.articles) ? knownProfile.articles : [];
  const baseTraits = Array.isArray(knownProfile?.traits) ? knownProfile.traits : [];
  const baseSummary = Array.isArray(knownProfile?.summary) ? knownProfile.summary : [];

  const baseUrlSet = new Set(baseArticles.map((a) => normalizeUrl(a?.url || '')).filter(Boolean));
  const overlappingProductUrls = new Set();
  const newProductCandidates = [];
  const seenNewUrls = new Set();

  for (const cand of Array.isArray(productCandidates) ? productCandidates : []) {
    const uKey = normalizeUrl(cand?.url || '');
    if (!uKey) continue;
    if (baseUrlSet.has(uKey)) {
      overlappingProductUrls.add(uKey);
      continue;
    }
    if (seenNewUrls.has(uKey)) continue;
    seenNewUrls.add(uKey);
    if (newProductCandidates.length < maxNewProduct) {
      newProductCandidates.push({ ...cand, scope: 'product' });
    }
  }

  const scopedBaseArticles = baseArticles.map((a) => {
    const uKey = normalizeUrl(a?.url || '');
    return {
      title: a.title,
      url: a.url,
      authorName: a.authorName,
      scope: overlappingProductUrls.has(uKey) ? 'product' : 'culture',
    };
  });

  const maxCultureSlots = Math.max(0, maxTotal - newProductCandidates.length);
  if (scopedBaseArticles.length <= maxCultureSlots) {
    const scopedTraits = baseTraits.map((t) => {
      const sups = Array.isArray(t.supports) && t.supports.length ? t.supports : [{ url: t.url }];
      const hasProd = sups.some((s) => overlappingProductUrls.has(normalizeUrl(s?.url || '')));
      return { ...t, scope: hasProd ? 'product' : 'culture' };
    });
    return {
      cultureArticles: scopedBaseArticles,
      cultureTraits: scopedTraits,
      cultureSummary: baseSummary,
      newProductCandidates,
    };
  }

  // Score base articles so summary-supporting & multi-trait articles are always retained
  const summaryTraitIds = new Set(baseSummary.flatMap((s) => s?.supportIds || []));
  const urlPriority = new Map();
  scopedBaseArticles.forEach((a, idx) => {
    const uKey = normalizeUrl(a.url);
    urlPriority.set(uKey, (a.scope === 'product' ? 100 : 0) - idx * 0.01);
  });
  for (const tr of baseTraits) {
    const sups = Array.isArray(tr.supports) && tr.supports.length ? tr.supports : [{ url: tr.url }];
    const weight = (summaryTraitIds.has(tr.id) ? 25 : 5) + (tr.support === '多篇' ? 4 : 0);
    for (const s of sups) {
      const uKey = normalizeUrl(s?.url || '');
      if (urlPriority.has(uKey)) {
        urlPriority.set(uKey, urlPriority.get(uKey) + weight);
      }
    }
  }

  const keptUrlSet = new Set(
    [...scopedBaseArticles]
      .sort((a, b) => (urlPriority.get(normalizeUrl(b.url)) || 0) - (urlPriority.get(normalizeUrl(a.url)) || 0))
      .slice(0, maxCultureSlots)
      .map((a) => normalizeUrl(a.url))
  );

  const keptCultureArticles = scopedBaseArticles.filter((a) => keptUrlSet.has(normalizeUrl(a.url)));
  const survivingTraits = [];
  for (const tr of baseTraits) {
    const rawSups =
      Array.isArray(tr.supports) && tr.supports.length
        ? tr.supports
        : [{ quote: tr.quote, url: tr.url, authorName: '' }];
    const keptSups = rawSups.filter((s) => keptUrlSet.has(normalizeUrl(s?.url || '')));
    if (!keptSups.length) continue;
    const distinctAuthors = new Set(keptSups.map((s) => s.authorName).filter(Boolean));
    const support = keptSups.length >= 2 && distinctAuthors.size >= 2 ? '多篇' : '单篇说法';
    const hasProd = keptSups.some((s) => overlappingProductUrls.has(normalizeUrl(s?.url || '')));
    survivingTraits.push({
      ...tr,
      text: formatProfileText(tr.text, place, support) || tr.text,
      quote: keptSups[0].quote,
      url: keptSups[0].url,
      supports: keptSups,
      support,
      weight: computeTraitWeight(keptSups),
      scope: hasProd ? 'product' : 'culture',
    });
  }

  const recheckedSummary = validateSummaries(baseSummary, survivingTraits, {
    place,
    maxLen: 36,
    limit: 5,
    preserveSourcePrefix: true,
  }).summaries;

  return {
    cultureArticles: keptCultureArticles,
    cultureTraits: survivingTraits,
    cultureSummary: recheckedSummary,
    newProductCandidates,
  };
}

/**
 * Pure: compute `{ culture: n, product: n }` article coverage counts.
 */
function computeArticleCoverage(articles) {
  let culture = 0;
  let product = 0;
  for (const art of Array.isArray(articles) ? articles : []) {
    if (art?.scope === 'product') product += 1;
    else culture += 1;
  }
  return { culture, product };
}

/**
 * Pure: apply LLM per-article relevance labels (`relevant: true/false`),
 * keeping ONLY `relevant === true` articles. Caller treats `articles.length < 3` as `thin`.
 */
function filterRelevantArticles(articles, rawRelevance) {
  const list = Array.isArray(articles) ? articles : [];
  const relByIndex = new Map();
  const relByUrl = new Map();

  if (Array.isArray(rawRelevance)) {
    rawRelevance.forEach((entry, pos) => {
      if (typeof entry === 'boolean') {
        relByIndex.set(pos, entry);
        return;
      }
      if (!entry || typeof entry !== 'object') return;
      const idx = entry.i ?? entry.index;
      if (idx !== undefined && idx !== null && idx !== '' && Number.isInteger(Number(idx))) {
        relByIndex.set(Number(idx), entry.relevant === true);
      }
      if (entry.url) {
        relByUrl.set(normalizeUrl(entry.url), entry.relevant === true);
      }
    });
  } else if (rawRelevance && typeof rawRelevance === 'object') {
    for (const [k, v] of Object.entries(rawRelevance)) {
      if (Number.isInteger(Number(k))) {
        relByIndex.set(Number(k), v === true || v?.relevant === true);
      } else {
        relByUrl.set(normalizeUrl(k), v === true || v?.relevant === true);
      }
    }
  }

  const kept = [];
  const dropped = [];
  const keptIndexSet = new Set();

  list.forEach((art, idx) => {
    const uKey = normalizeUrl(art?.url || '');
    const isRel = relByIndex.has(idx)
      ? relByIndex.get(idx)
      : (uKey && relByUrl.has(uKey) ? relByUrl.get(uKey) : false);
    if (isRel === true) {
      kept.push(art);
      keptIndexSet.add(idx);
    } else {
      dropped.push({ reason: 'irrelevant_article', index: idx, article: art });
    }
  });

  return { articles: kept, dropped, keptIndexSet };
}

/**
 * Resolve integer article indices `{ i, quote }` against `selectedArticles`,
 * rejecting indices excluded by `keptIndexSet` (`relevant: false`) so index shifts
 * can never mis-map an article after relevance filtering.
 */
function hydrateRawTraitsByIndex(selectedArticles, keptIndexSet, rawTraits) {
  const list = Array.isArray(selectedArticles) ? selectedArticles : [];
  const resolveIdxUrl = (rawIdx, fallbackUrl) => {
    if (rawIdx !== undefined && rawIdx !== null && rawIdx !== '') {
      const idx = Number(rawIdx);
      if (!Number.isInteger(idx) || idx < 0 || idx >= list.length) {
        return '__invalid_article_index__';
      }
      if (keptIndexSet && !keptIndexSet.has(idx)) {
        return '__irrelevant_article__';
      }
      return list[idx].url;
    }
    return String(fallbackUrl || '').trim();
  };

  return (Array.isArray(rawTraits) ? rawTraits : []).map((rt) => {
    if (Array.isArray(rt?.supports)) {
      return {
        ...rt,
        supports: rt.supports.map((s) => ({
          ...s,
          url: resolveIdxUrl(s?.i ?? s?.index, s?.url),
        })),
      };
    }
    return {
      ...rt,
      url: resolveIdxUrl(rt?.i ?? rt?.index, rt?.url),
    };
  });
}

/**
 * Pure: verify each extracted trait's dimension, supporting `{i|url, quote}` items
 * (6–40 chars verbatim substring), and non-stereotype wording; then compute support
 * per individual trait by distinct verified authors:
 *   - >= 2 verified quotes from >= 2 distinct articles by >= 2 distinct named authors -> "多篇"
 *   - otherwise -> "单篇说法"
 */
function summarizeTraits(
  articles,
  rawTraits,
  { place = '', idPrefix = 't', startIndex = 1, existingKeywords = null } = {}
) {
  const byUrl = new Map();
  const byIndex = [];
  for (const [idx, art] of (Array.isArray(articles) ? articles : []).entries()) {
    if (!art?.url) {
      byIndex.push(null);
      continue;
    }
    const uKey = normalizeUrl(art.url);
    let record = byUrl.get(uKey);
    if (!record) {
      record = {
        title: String(art.title || '').trim(),
        url: String(art.url).trim(),
        uKey,
        authorName: cleanAuthorName(art.authorName),
        summary: String(art.summary ?? art.body ?? art.excerpt ?? ''),
        order: idx,
      };
      byUrl.set(uKey, record);
    }
    byIndex.push(record);
  }

  const verified = [];
  const dropped = [];
  let droppedSupports = 0;
  const seenTraitBody = new Set();
  const seenSingleQuoteDim = new Set();

  for (const [rawIdx, raw] of (Array.isArray(rawTraits) ? rawTraits : []).entries()) {
    const dimension = String(raw?.dimension || '').trim();
    const rawText = String(raw?.text || '').trim();
    const rawKey = String(raw?.key ?? raw?.id ?? `k${rawIdx + 1}`).trim();

    if (!DIMENSIONS.includes(dimension)) {
      dropped.push({ reason: 'invalid_dimension', raw });
      continue;
    }
    if (!formatProfileText(rawText, place, '单篇说法')) {
      dropped.push({ reason: 'invalid_text', raw });
      continue;
    }

    const candidateSupports = Array.isArray(raw?.supports)
      ? raw.supports
      : Array.isArray(raw?.quotes)
        ? raw.quotes
        : (raw?.quote !== undefined || raw?.url !== undefined || raw?.i !== undefined)
          ? [{ i: raw?.i, url: raw?.url, quote: raw?.quote }]
          : [];

    if (!candidateSupports.length) {
      dropped.push({ reason: 'empty_supports', raw });
      continue;
    }

    const validSupports = [];
    const seenTraitUrls = new Set();
    let sawUnknownUrl = false;
    let sawInvalidQuote = false;

    for (const sup of candidateSupports) {
      let article = null;
      const rawSupUrl = String(sup?.url || '').trim();
      if (rawSupUrl) {
        article = byUrl.get(normalizeUrl(rawSupUrl)) || null;
      } else if (sup?.i !== undefined && sup?.i !== null && sup?.i !== '') {
        const idx = Number(sup.i);
        article = Number.isInteger(idx) && idx >= 0 && idx < byIndex.length ? byIndex[idx] : null;
      }

      if (!article) {
        sawUnknownUrl = true;
        droppedSupports += 1;
        continue;
      }

      const quote = String(sup?.quote || '').trim();
      if (!isValidQuote(quote, article.summary)) {
        sawInvalidQuote = true;
        droppedSupports += 1;
        continue;
      }

      if (seenTraitUrls.has(article.uKey)) {
        continue;
      }
      seenTraitUrls.add(article.uKey);
      validSupports.push({
        url: article.url,
        uKey: article.uKey,
        title: article.title,
        authorName: article.authorName,
        quote,
        order: article.order,
      });
    }

    if (!validSupports.length) {
      // Restore count so a completely dropped trait isn't double-counted in droppedSupports
      droppedSupports -= candidateSupports.length;
      dropped.push({
        reason: sawInvalidQuote ? 'invalid_quote' : (sawUnknownUrl ? 'unknown_url' : 'invalid_quote'),
        raw,
      });
      continue;
    }

    const normBody = rawText
      .replace(LEADING_SOURCE_PREFIX_RE, '')
      .replace(/[。！？!?\s]+$/g, '')
      .trim();
    const quoteSig = `${dimension}::${validSupports.map((s) => `${s.uKey}#${s.quote}`).sort().join('|')}`;
    if (seenTraitBody.has(normBody) || seenSingleQuoteDim.has(quoteSig)) {
      dropped.push({ reason: 'duplicate_trait', raw });
      continue;
    }
    seenTraitBody.add(normBody);
    seenSingleQuoteDim.add(quoteSig);

    validSupports.sort((a, b) => a.order - b.order);
    const distinctAuthors = new Set(validSupports.map((s) => s.authorName).filter(Boolean));
    const support = validSupports.length >= 2 && distinctAuthors.size >= 2 ? '多篇' : '单篇说法';

    verified.push({
      rawKey,
      dimension,
      rawKeyword: raw?.keyword ?? raw?.kw ?? '',
      rawGroup: raw?.group ?? raw?.g ?? '',
      rawText,
      support,
      supports: validSupports,
      primaryOrder: validSupports[0].order,
    });
  }

  verified.sort((a, b) => {
    const supA = a.support === '多篇' ? 0 : 1;
    const supB = b.support === '多篇' ? 0 : 1;
    if (supA !== supB) return supA - supB;
    if (b.supports.length !== a.supports.length) return b.supports.length - a.supports.length;
    const dimDiff = DIMENSIONS.indexOf(a.dimension) - DIMENSIONS.indexOf(b.dimension);
    if (dimDiff !== 0) return dimDiff;
    return a.primaryOrder - b.primaryOrder;
  });

  const baseIdx = Number.isInteger(startIndex) && startIndex >= 1 ? startIndex : 1;
  const keyMap = new Map();
  const seenKeywords = new Set(
    Array.isArray(existingKeywords)
      ? existingKeywords.filter(Boolean)
      : existingKeywords instanceof Set
        ? [...existingKeywords].filter(Boolean)
        : []
  );
  let keywordFallbacks = 0;
  let groupFallbacks = 0;

  const traits = verified.map((item, idx) => {
    const finalId = `${idPrefix}${baseIdx + idx}`;
    if (item.rawKey && !keyMap.has(item.rawKey)) {
      keyMap.set(item.rawKey, finalId);
    }
    const formattedText = formatProfileText(item.rawText, place, item.support);
    const supports = item.supports.map((s) => ({
      quote: s.quote,
      url: s.url,
      authorName: s.authorName,
    }));
    const kwRes = resolveTraitKeyword(
      item.rawKeyword,
      { text: formattedText, quote: item.supports[0].quote, supports },
      seenKeywords,
      { place }
    );
    if (kwRes.usedFallback) keywordFallbacks += 1;
    const grpRes = resolveTraitGroup(item.rawGroup, {
      dimension: item.dimension,
      text: formattedText,
      quote: item.supports[0].quote,
    });
    if (grpRes.usedFallback) groupFallbacks += 1;
    const weight = computeTraitWeight(supports);

    return {
      id: finalId,
      dimension: item.dimension,
      keyword: kwRes.keyword,
      group: grpRes.group,
      weight,
      text: formattedText,
      quote: item.supports[0].quote,
      url: item.supports[0].url,
      supports,
      support: item.support,
    };
  });

  return {
    traits,
    dropped,
    droppedSupports: Math.max(0, droppedSupports),
    keyMap,
    keywordFallbacks,
    groupFallbacks,
  };
}

/**
 * Pure: validate top-level place summaries (`<= 3` items, concise 12–24 chars,
 * non-stereotype, each backed by `>= 2` existing `supportIds` whose verified
 * quotes span `>= 2` distinct articles).
 */
function validateSummaries(
  rawSummaries,
  traits,
  { place = '', minLen = 10, maxLen = 24, limit = 3, preserveSourcePrefix = false } = {}
) {
  const traitById = new Map(
    (Array.isArray(traits) ? traits : []).filter((t) => t?.id).map((t) => [t.id, t])
  );
  const summaries = [];
  const dropped = [];
  const seenTexts = new Set();

  for (const raw of Array.isArray(rawSummaries) ? rawSummaries : []) {
    const trimmedRaw = String(raw?.text || '').trim();
    const hadSourcePrefix = LEADING_SOURCE_PREFIX_RE.test(trimmedRaw);
    const body = trimmedRaw
      .replace(LEADING_SOURCE_PREFIX_RE, '')
      .replace(/[。；;！？!?]+$/, '')
      .trim();
    const cleaned = preserveSourcePrefix && hadSourcePrefix && body
      ? `据这几篇文章，${body}`
      : body;
    const len = countChars(cleaned);
    const bodyLen = countChars(body);
    if (
      !body ||
      bodyLen < minLen ||
      len > maxLen ||
      hasForbiddenWording(cleaned, place)
    ) {
      dropped.push({ reason: 'invalid_summary_text', raw });
      continue;
    }

    const rawIds = Array.isArray(raw?.supportIds) ? raw.supportIds : [];
    const trimmedIds = rawIds.map((id) => String(id || '').trim()).filter(Boolean);
    if (trimmedIds.length < 2) {
      dropped.push({ reason: 'insufficient_support_ids', raw });
      continue;
    }
    if (trimmedIds.some((id) => !traitById.has(id))) {
      dropped.push({ reason: 'unknown_support_id', raw });
      continue;
    }

    const supportIds = [...new Set(trimmedIds)];
    if (supportIds.length < 2) {
      dropped.push({ reason: 'duplicate_support_ids', raw });
      continue;
    }

    const articleUrls = new Set();
    for (const tid of supportIds) {
      const tr = traitById.get(tid);
      const sups =
        Array.isArray(tr?.supports) && tr.supports.length
          ? tr.supports
          : (tr?.url ? [{ url: tr.url }] : []);
      for (const s of sups) {
        const uKey = normalizeUrl(s?.url || '');
        if (uKey) articleUrls.add(uKey);
      }
    }

    if (articleUrls.size < 2) {
      dropped.push({ reason: 'insufficient_articles', raw });
      continue;
    }

    if (seenTexts.has(cleaned)) {
      dropped.push({ reason: 'duplicate_summary', raw });
      continue;
    }
    seenTexts.add(cleaned);
    summaries.push({ text: cleaned, supportIds });
  }

  return { summaries: summaries.slice(0, limit), dropped };
}

/**
 * Pure: verify each product adaptation points to an existing traitId and
 * avoids stereotype generalizations.
 */
function validateAdaptations(rawAdaptations, traits, { place = '', limit = 3 } = {}) {
  const validIds = new Set((Array.isArray(traits) ? traits : []).map((t) => t?.id).filter(Boolean));
  const adaptations = [];
  const dropped = [];
  const seenChanges = new Set();

  for (const raw of Array.isArray(rawAdaptations) ? rawAdaptations : []) {
    const change = String(raw?.change || '').trim();
    const traitId = String(raw?.traitId || '').trim();
    if (!traitId || !validIds.has(traitId)) {
      dropped.push({ reason: 'unknown_trait_id', raw });
      continue;
    }
    if (countChars(change) < 6 || hasForbiddenWording(change, place)) {
      dropped.push({ reason: 'invalid_change', raw });
      continue;
    }
    if (seenChanges.has(change)) {
      dropped.push({ reason: 'duplicate_change', raw });
      continue;
    }
    seenChanges.add(change);
    adaptations.push({ change, traitId });
  }

  return { adaptations: adaptations.slice(0, limit), dropped };
}

const PLACE_ALIAS_MAP = Object.freeze({
  '中国台湾': '台湾',
  '台湾省': '台湾',
  '台湾地区': '台湾',
  '印度尼西亚': '印尼',
  '沙特阿拉伯': '沙特',
  '美利坚': '美国',
  '大韩民国': '韩国',
  '日本国': '日本',
});

function cleanExtractedPlace(rawPlace = '') {
  let p = String(rawPlace || '').trim();
  if (!p) return '';
  p = p.replace(/^[「『"'\s]+|[」』"'\s]+$/g, '');
  p = p.replace(/(?:市场|地区|那边|当地|方向|国家)$/, '').trim();
  if (PLACE_ALIAS_MAP[p]) p = PLACE_ALIAS_MAP[p];
  const len = countChars(p);
  if (len < 2 || len > 12) return '';
  if (/[，。！？、；：/\\0-9]/.test(p)) return '';
  if (/^(?:海外|国外|全球|欧美|东南亚|外地|国内|中国|未知|无|没有|null|none)$/i.test(p)) return '';
  return p;
}

function indexLocaleWorkBodies(filePath) {
  const bodyByUrl = new Map();
  if (!filePath) return bodyByUrl;
  const workDir = path.join(path.dirname(filePath), '_locale_work');
  if (!fs.existsSync(workDir)) return bodyByUrl;

  const walkWorkNode = (node, depth = 0) => {
    if (!node || depth > 9) return;
    if (Array.isArray(node)) {
      for (const item of node) walkWorkNode(item, depth + 1);
      return;
    }
    if (typeof node !== 'object') return;
    const rawUrl = String(node.Url ?? node.url ?? '').trim();
    const rawTitle = String(node.Title ?? node.title ?? '').trim();
    if (rawUrl && rawTitle) {
      const uKey = normalizeUrl(rawUrl);
      const primary = stripHtml(node.summary ?? node.ContentText ?? node.body ?? node.excerpt ?? '');
      const fallbackText = primary.length > 40
        ? primary
        : Object.values(node)
          .filter((v) => typeof v === 'string' && v.length > 60 && v !== rawUrl)
          .map((v) => stripHtml(v))
          .join('\n');
      if (uKey && fallbackText) {
        const prev = bodyByUrl.get(uKey) || '';
        if (fallbackText.length > prev.length) {
          bodyByUrl.set(uKey, fallbackText);
        }
      }
    }
    for (const val of Object.values(node)) {
      walkWorkNode(val, depth + 1);
    }
  };

  try {
    for (const f of fs.readdirSync(workDir)) {
      if (!f.endsWith('.json') || f.startsWith('_')) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(workDir, f), 'utf8'));
        walkWorkNode(parsed, 0);
      } catch (_e) {
        // Ignore unreadable work cache entry
      }
    }
  } catch (_err) {
    // Ignore missing work directory
  }
  return bodyByUrl;
}

function loadLocaleProfiles(filePath) {
  const byPlace = new Map();
  const list = [];
  const bodyByUrl = indexLocaleWorkBodies(filePath);
  if (!filePath || !fs.existsSync(filePath)) {
    return { byPlace, list, bodyByUrl };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    for (const row of Array.isArray(parsed?.places) ? parsed.places : []) {
      const place = String(row?.place || '').trim();
      if (!place || !Array.isArray(row?.traits) || !Array.isArray(row?.articles)) continue;
      for (const rawArt of row.articles) {
        const uKey = normalizeUrl(rawArt?.url || '');
        const inlineBody = stripHtml(rawArt?.summary ?? rawArt?.text ?? rawArt?.body ?? '');
        if (uKey && inlineBody && inlineBody.length > (bodyByUrl.get(uKey) || '').length) {
          bodyByUrl.set(uKey, inlineBody);
        }
      }
      const seenPlaceKeywords = new Set();
      const traits = row.traits.map((t) => {
        const dimension = String(t?.dimension || '').trim();
        const text = String(t?.text || '').trim();
        const quote = String(t?.quote || '').trim();
        const url = String(t?.url || '').trim();
        const supports = Array.isArray(t?.supports) && t.supports.length
          ? t.supports.map((s) => ({
            quote: String(s?.quote || '').trim(),
            url: String(s?.url || '').trim(),
            authorName: String(s?.authorName || '').trim(),
          })).filter((s) => s.quote && s.url)
          : (quote && url ? [{ quote, url, authorName: '' }] : []);
        const kwRes = resolveTraitKeyword(
          t?.keyword,
          { text, quote, supports },
          seenPlaceKeywords,
          { place }
        );
        const grpRes = resolveTraitGroup(t?.group, { dimension, text, quote });
        const weight = computeTraitWeight(supports);
        return {
          id: String(t?.id || '').trim(),
          dimension,
          keyword: kwRes.keyword,
          group: grpRes.group,
          weight,
          text,
          quote,
          url,
          supports,
          support: t?.support === '多篇' ? '多篇' : '单篇说法',
        };
      });
      const checkedSummaries = validateSummaries(row.summary || [], traits, {
        place,
        maxLen: 38,
        limit: 5,
        preserveSourcePrefix: true,
      });
      const fixedMeta = FIXED_PLACE_PORTRAITS[place] || null;
      const rawSearches = Array.isArray(row.searches)
        ? row.searches.map((q) => String(q || '').trim()).filter(Boolean)
        : [];
      const entry = {
        place,
        tone: String(row.tone || fixedMeta?.tone || '').trim(),
        portrait: String(row.portrait || fixedMeta?.portrait || '').trim(),
        dimSummary:
          row.dimSummary && typeof row.dimSummary === 'object' && !Array.isArray(row.dimSummary)
            ? { ...row.dimSummary }
            : fixedMeta?.dimSummary
              ? { ...fixedMeta.dimSummary }
              : null,
        searches: rawSearches.length > 0 ? rawSearches : buildLocaleQueries(place),
        articles: row.articles.map((a) => ({
          title: String(a?.title || '').trim(),
          url: String(a?.url || '').trim(),
          authorName: String(a?.authorName || '').trim(),
        })),
        traits,
        summary: checkedSummaries.summaries,
        stats: row.stats && typeof row.stats === 'object' ? { ...row.stats } : null,
      };
      byPlace.set(place, entry);
      list.push(entry);
    }
  } catch (_err) {
    // Ignore missing or unreadable profile file at boot
  }
  return { byPlace, list, bodyByUrl };
}

function attachArticleTitles(traits, articles) {
  const titleByUrl = new Map();
  const authorByUrl = new Map();
  for (const art of Array.isArray(articles) ? articles : []) {
    if (art?.url) {
      const uKey = normalizeUrl(art.url);
      titleByUrl.set(uKey, String(art.title || '').trim());
      if (art.authorName) {
        authorByUrl.set(uKey, String(art.authorName).trim());
      }
    }
  }
  const seenKeywords = new Set();
  return (Array.isArray(traits) ? traits : []).map((t) => {
    const rawSupports =
      Array.isArray(t.supports) && t.supports.length
        ? t.supports
        : [{ quote: t.quote, url: t.url, authorName: '' }];
    const supports = rawSupports.map((s) => {
      const sKey = normalizeUrl(s.url);
      return {
        quote: s.quote,
        url: s.url,
        authorName: s.authorName || authorByUrl.get(sKey) || '',
        articleTitle: titleByUrl.get(sKey) || '',
      };
    });
    const kwRes = resolveTraitKeyword(
      t.keyword,
      { text: t.text, quote: t.quote, supports },
      seenKeywords
    );
    const grpRes = resolveTraitGroup(t.group, {
      dimension: t.dimension,
      text: t.text,
      quote: t.quote,
    });
    const weight =
      Number.isInteger(t.weight) && t.weight >= 1 && t.weight <= 3
        ? t.weight
        : computeTraitWeight(supports);
    return {
      id: t.id,
      dimension: t.dimension,
      keyword: kwRes.keyword,
      group: grpRes.group,
      weight,
      text: t.text,
      quote: t.quote,
      articleTitle: titleByUrl.get(normalizeUrl(t.url)) || '',
      url: t.url,
      supports,
      support: t.support,
      ...(t.scope ? { scope: t.scope } : {}),
    };
  });
}

function derivePaceFromTrait(trait, place = '') {
  if (!trait?.text) return '';
  const body = String(trait.text)
    .replace(LEADING_SOURCE_PREFIX_RE, '')
    .replace(/[。！？!?]+$/, '')
    .trim();
  if (!body || hasForbiddenWording(body, place)) return '';
  const firstClause = body.split(/[；;。]/)[0].trim();
  const chars = [...firstClause];
  return chars.length <= 24 ? firstClause : `${chars.slice(0, 23).join('')}…`;
}

/**
 * Pure: guarantee `pace` is grounded in an existing verified trait (never invented,
 * never stereotype wording). Falls back deterministically to the top '节奏' trait
 * (or first verified trait) when LLM omits/mis-references `paceTraitId`.
 */
function resolvePace(rawPace, rawPaceTraitId, traits, place = '') {
  const list = Array.isArray(traits) ? traits : [];
  if (!list.length) return '';
  const byId = new Map(list.map((t) => [t.id, t]));
  const candidate = String(rawPace || '')
    .trim()
    .replace(LEADING_SOURCE_PREFIX_RE, '')
    .replace(/[。！？!?]+$/, '')
    .trim();
  const tid = String(rawPaceTraitId || '').trim();

  if (
    tid &&
    byId.has(tid) &&
    countChars(candidate) >= 3 &&
    countChars(candidate) <= 28 &&
    !hasForbiddenWording(candidate, place)
  ) {
    return candidate;
  }

  const paceTrait = list.find((t) => t.dimension === '节奏') || list[0];
  return derivePaceFromTrait(paceTrait, place);
}

/**
 * Pure: `pace` takes the first verified summary item (`summary[0].text`),
 * falling back to `resolvePace` only if no multi-article summary exists.
 */
function resolvePaceFromSummary(summaries, traits, place = '') {
  if (Array.isArray(summaries) && summaries.length > 0 && summaries[0]?.text) {
    return summaries[0].text;
  }
  return resolvePace('', '', traits, place);
}

/**
 * Resolve optional `tone` input (`<= 40` chars); if omitted, use LLM-summarized `modelTone`
 * (`2..40` chars, non-forbidden) or a safe neutral fallback.
 */
function resolveTone(inputTone, modelTone, product = '', place = '') {
  const userTone = String(inputTone || '').replace(/\s+/g, ' ').trim();
  if (userTone && countChars(userTone) <= 40 && !hasForbiddenWording(userTone, place)) {
    return userTone;
  }
  const mTone = String(modelTone || '')
    .replace(/\s+/g, ' ')
    .replace(/[。！？!?；;]+$/g, '')
    .trim();
  if (countChars(mTone) >= 2 && countChars(mTone) <= 40 && !hasForbiddenWording(mTone, place)) {
    return mTone;
  }
  const p = String(product || '');
  if (/订阅|会员|预制/.test(p)) return '省时便捷订阅';
  if (/记账|效率|工具|管理|App/i.test(p)) return '清晰实用工具';
  if (/咖啡|茶|餐饮|店/.test(p)) return '日常现制体验';
  return '实用清晰';
}

/**
 * Pure: compute `feasibility.verdict` deterministically in code (3 exact branches):
 *   1. `有阻力` >= 1 OR (0 `顺风` && 0 `需调整`) -> "先别做"
 *   2. else `顺风` >= 2 && `需调整` <= 1 -> "直接能做"
 *   3. else -> "调整后可以试"
 */
function computeFeasibilityVerdict(facets) {
  const list = Array.isArray(facets) ? facets : [];
  const frictionCount = list.filter((f) => f?.level === '有阻力').length;
  const adjustCount = list.filter((f) => f?.level === '需调整').length;
  const tailwindCount = list.filter((f) => f?.level === '顺风').length;

  if (frictionCount >= 1 || (tailwindCount === 0 && adjustCount === 0)) {
    return FEASIBILITY_VERDICTS.DO_NOT_DO;
  }
  if (tailwindCount >= 2 && adjustCount <= 1) {
    return FEASIBILITY_VERDICTS.READY_TO_DO;
  }
  return FEASIBILITY_VERDICTS.ADJUST_THEN_TRY;
}

/**
 * Pure: coarse keyword consistency check ensuring LLM `headline` does not contradict `verdict`.
 */
function isHeadlineConsistentWithVerdict(headline, verdict) {
  const h = String(headline || '').trim();
  if (!h) return false;

  if (verdict === FEASIBILITY_VERDICTS.DO_NOT_DO) {
    if (/直接能做|可以直接试|直接(?:试|上|推|铺开|落地|进入|照搬)|完全可行|毫无阻力|没有阻力|无明显阻力|顺风顺水|无需(?:调整|改动)|不用改|全面铺开/.test(h)) {
      return false;
    }
    return /别做|暂缓|先缓|谨慎|阻力|冲突|挑战|门槛|风险|顾虑|受限|不建议|难|不足|暂缺|有限|观望|三思/.test(h);
  }

  if (verdict === FEASIBILITY_VERDICTS.ADJUST_THEN_TRY) {
    if (/无需(?:调整|改动|微调)|不用(?:改|调整)|直接能做|直接(?:照搬|全量铺开)|无法落地|完全不可行|先别做|不宜进入/.test(h)) {
      return false;
    }
    return /调|改|适配|优化|兼顾|配合|结合|契合|可试|可以试|跑通|切入|测试|试水|留意|门槛|解决/.test(h);
  }

  if (verdict === FEASIBILITY_VERDICTS.READY_TO_DO) {
    if (/阻力(?:大|较大|明显)|难以落地|无法落地|先别做|不宜(?:尝试|进入)|资料不足|证据不足|先补充调研|暂缓/.test(h)) {
      return false;
    }
    return true;
  }

  return false;
}

function resolveFeasibilityHeadline(rawHeadline, verdict, traits, place = '') {
  const fallback = HEADLINE_TEMPLATES[verdict] || HEADLINE_TEMPLATES[FEASIBILITY_VERDICTS.DO_NOT_DO];
  const cleaned = String(rawHeadline || '').replace(/\s+/g, ' ').trim();
  const len = countChars(cleaned);
  if (
    len < 4 ||
    len > 30 ||
    /[\r\n]/.test(cleaned) ||
    hasForbiddenWording(cleaned, place) ||
    !hasOnlyGroundedNumbers(cleaned, traits) ||
    !isHeadlineConsistentWithVerdict(cleaned, verdict)
  ) {
    return { headline: fallback, usedFallbackHeadline: true };
  }
  return { headline: cleaned, usedFallbackHeadline: false };
}

/**
 * Pure: validate `feasibility` across the 4 fixed facets:
 *   - `需求匹配`, `付款与价格`, `沟通与服务方式`, `敏感与禁忌`
 *   - non-`资料不足` facets MUST have `>= 1` valid `traitIds`, `reason <= 40` chars,
 *     no forbidden wording, and only numbers grounded in referenced traits;
 *     otherwise the facet entry is dropped/downgraded to `资料不足`.
 *   - `verdict` is always computed in code; `headline` (`<= 30` chars) is checked against `verdict`.
 */
function validateFeasibility(rawFeasibility, traits, { place = '' } = {}) {
  const traitList = Array.isArray(traits) ? traits : [];
  const traitById = new Map(traitList.filter((t) => t?.id).map((t) => [t.id, t]));
  const rawFacets = Array.isArray(rawFeasibility?.facets) ? rawFeasibility.facets : [];

  const validByFacet = new Map();
  const dropped = [];

  for (const raw of rawFacets) {
    const facet = String(raw?.facet || '').trim();
    if (!FEASIBILITY_FACETS.includes(facet)) {
      dropped.push({ reason: 'unknown_facet', raw });
      continue;
    }
    if (validByFacet.has(facet)) {
      dropped.push({ reason: 'duplicate_facet', facet, raw });
      continue;
    }

    const level = String(raw?.level || '').trim();
    if (!FEASIBILITY_LEVELS.includes(level)) {
      dropped.push({ reason: 'invalid_level', facet, raw });
      continue;
    }

    const reason = String(raw?.reason || '').replace(/\s+/g, ' ').trim();
    const rawIds = Array.isArray(raw?.traitIds) ? raw.traitIds : [];
    const trimmedIds = rawIds.map((id) => String(id || '').trim()).filter(Boolean);

    if (level === '资料不足') {
      const keptIds = [...new Set(trimmedIds.filter((id) => traitById.has(id)))];
      const citedTraits = keptIds.map((id) => traitById.get(id));
      const reasonLen = countChars(reason);
      const okReason =
        reasonLen >= 4 &&
        reasonLen <= 40 &&
        !/[\r\n]/.test(reason) &&
        !hasForbiddenWording(reason, place) &&
        hasOnlyGroundedNumbers(reason, citedTraits);
      if (!okReason && reason) {
        dropped.push({ reason: 'invalid_insufficient_reason', facet, raw });
      }
      validByFacet.set(facet, {
        facet,
        level: '资料不足',
        reason: okReason ? reason : DEFAULT_INSUFFICIENT_REASON,
        traitIds: [],
      });
      continue;
    }

    // For 顺风 | 需调整 | 有阻力: require >= 1 traitIds and EVERY id must exist in traits
    if (trimmedIds.length < 1 || trimmedIds.some((id) => !traitById.has(id))) {
      dropped.push({ reason: 'invalid_trait_ids', facet, raw });
      continue;
    }
    const traitIds = [...new Set(trimmedIds)];
    const citedTraits = traitIds.map((id) => traitById.get(id));

    const reasonLen = countChars(reason);
    if (reasonLen < 4 || reasonLen > 40 || /[\r\n]/.test(reason)) {
      dropped.push({ reason: 'invalid_reason_length', facet, raw });
      continue;
    }
    if (hasForbiddenWording(reason, place)) {
      dropped.push({ reason: 'forbidden_wording', facet, raw });
      continue;
    }
    if (!hasOnlyGroundedNumbers(reason, citedTraits)) {
      dropped.push({ reason: 'ungrounded_number', facet, raw });
      continue;
    }

    validByFacet.set(facet, {
      facet,
      level,
      reason,
      traitIds,
    });
  }

  const facets = FEASIBILITY_FACETS.map((facetName) => {
    if (validByFacet.has(facetName)) {
      return validByFacet.get(facetName);
    }
    return {
      facet: facetName,
      level: '资料不足',
      reason: DEFAULT_INSUFFICIENT_REASON,
      traitIds: [],
    };
  });

  const verdict = computeFeasibilityVerdict(facets);
  const activeTraitIds = new Set(facets.flatMap((f) => f.traitIds || []));
  const headlineTraits = activeTraitIds.size > 0
    ? [...activeTraitIds].map((id) => traitById.get(id)).filter(Boolean)
    : traitList;
  const { headline, usedFallbackHeadline } = resolveFeasibilityHeadline(
    rawFeasibility?.headline,
    verdict,
    headlineTraits,
    place
  );

  return {
    feasibility: {
      verdict,
      headline,
      facets,
    },
    dropped,
    usedFallbackHeadline,
  };
}

/**
 * Pure: validate `toneShift` (`<= 6` items):
 *   - `axis` is a 2–4 Chinese-character dimension name, unique across items, non-forbidden
 *   - `traitIds` `>= 1` and all must exist in `traits` (others dropped)
 *   - `from`, `to` each 2–10 chars (distinct, colloquial), `why` 6–60 chars, non-forbidden wording (`X人就是` / `一定` / `必然`)
 *   - numbers in `why` must exist in referenced traits' source text (otherwise dropped)
 */
function validateToneShifts(rawToneShifts, traits, { place = '', limit = 6 } = {}) {
  const traitById = new Map(
    (Array.isArray(traits) ? traits : []).filter((t) => t?.id).map((t) => [t.id, t])
  );
  const toneShifts = [];
  const dropped = [];
  const seenAxes = new Set();

  for (const raw of Array.isArray(rawToneShifts) ? rawToneShifts : []) {
    const axis = String(raw?.axis || '')
      .replace(/^[「」『』"'“”‘’\s]+|[「」『』"'“”‘’\s]+$/g, '')
      .trim();
    if (!/^[\u4e00-\u9fa5]{2,4}$/.test(axis) || hasForbiddenWording(axis, place)) {
      dropped.push({ reason: 'invalid_axis', raw });
      continue;
    }
    if (seenAxes.has(axis)) {
      dropped.push({ reason: 'duplicate_axis', raw });
      continue;
    }

    const rawIds = Array.isArray(raw?.traitIds) ? raw.traitIds : [];
    const trimmedIds = rawIds.map((id) => String(id || '').trim()).filter(Boolean);
    if (trimmedIds.length < 1 || trimmedIds.some((id) => !traitById.has(id))) {
      dropped.push({ reason: 'invalid_trait_ids', raw });
      continue;
    }
    const traitIds = [...new Set(trimmedIds)];
    const citedTraits = traitIds.map((id) => traitById.get(id));

    const from = String(raw?.from || '')
      .replace(/\s+/g, ' ')
      .replace(/^[「」『』"'“”‘’]+|[「」『』"'“”‘’。；;]+$/g, '')
      .trim();
    const to = String(raw?.to || '')
      .replace(/\s+/g, ' ')
      .replace(/^[「」『』"'“”‘’]+|[「」『』"'“”‘’。；;]+$/g, '')
      .trim();
    const why = String(raw?.why || '').replace(/\s+/g, ' ').trim();

    if (
      countChars(from) < 2 ||
      countChars(from) > 10 ||
      countChars(to) < 2 ||
      countChars(to) > 10 ||
      /[\r\n]/.test(from) ||
      /[\r\n]/.test(to) ||
      from === to ||
      countChars(why) < 6 ||
      countChars(why) > 60 ||
      /[\r\n]/.test(why)
    ) {
      dropped.push({ reason: 'invalid_fields', raw });
      continue;
    }

    if (
      hasForbiddenWording(from, place) ||
      hasForbiddenWording(to, place) ||
      hasForbiddenWording(why, place)
    ) {
      dropped.push({ reason: 'forbidden_wording', raw });
      continue;
    }

    if (!hasOnlyGroundedNumbers(why, citedTraits)) {
      dropped.push({ reason: 'ungrounded_number', raw });
      continue;
    }

    seenAxes.add(axis);
    toneShifts.push({ axis, from, to, why, traitIds });
  }

  return { toneShift: toneShifts.slice(0, limit), dropped };
}

function validateStep(rawStep, place = '') {
  const s = String(rawStep || '').replace(/\s+/g, ' ').trim();
  const len = countChars(s);
  if (len < 6 || len > 90) return '';
  if (hasForbiddenWording(s, place)) return '';
  return /[。！？!?]$/.test(s) ? s : `${s}。`;
}

const GENERIC_STEP_BIGRAMS = new Set([
  '今晚', '晚上', '今天', '可以', '一个', '一份', '一版', '一页', '我们', '产品',
  '当地', '用户', '自己', '进行', '根据', '这几', '几篇', '文章', '更可', '可能',
]);

function extractCjkBigrams(str) {
  const clean = String(str || '').replace(/[^\u4e00-\u9fa5]/g, '');
  const out = new Set();
  const chars = [...clean];
  for (let i = 0; i + 1 < chars.length; i += 1) {
    const bg = `${chars[i]}${chars[i + 1]}`;
    if (!GENERIC_STEP_BIGRAMS.has(bg)) out.add(bg);
  }
  return out;
}

/**
 * Pure: guarantee `step` is valid AND connects to a surviving item in `toneShift`
 * or `feasibility` (synthesizing a grounded tonight-action if `rawStep` is missing,
 * invalid, or anchored to a discarded item).
 */
function resolveConnectedStep(
  rawStep,
  { stepAnchor = '', toneShift = [], feasibility = null, droppedFacets = [], place = '' } = {}
) {
  const baseStep = validateStep(rawStep, place);
  const shifts = Array.isArray(toneShift) ? toneShift : [];
  const facets = Array.isArray(feasibility?.facets) ? feasibility.facets : [];
  const activeFacets = facets.filter((f) => f && f.level !== '资料不足');
  const droppedFacetNames = new Set((Array.isArray(droppedFacets) ? droppedFacets : []).map((d) => d?.facet).filter(Boolean));

  const anchor = String(stepAnchor || '').trim();
  let anchorSurvived = true;
  if (anchor) {
    if (FEASIBILITY_FACETS.includes(anchor)) {
      if (droppedFacetNames.has(anchor)) anchorSurvived = false;
    } else if (!shifts.some((s) => s.axis === anchor)) {
      anchorSurvived = false;
    }
  }

  if (baseStep && anchorSurvived) {
    if (shifts.length === 0 && activeFacets.length === 0) {
      return baseStep;
    }
    const stepBigrams = extractCjkBigrams(baseStep);
    const poolTexts = [
      ...shifts.flatMap((s) => [s.axis, s.from, s.to, s.why]),
      ...activeFacets.flatMap((f) => [f.facet, f.reason]),
    ];
    const connected = poolTexts.some((txt) => {
      for (const bg of extractCjkBigrams(txt)) {
        if (stepBigrams.has(bg)) return true;
      }
      return false;
    });
    if (connected) {
      return baseStep;
    }
  }

  // Deterministic fallback directly anchored to surviving toneShift[0] or feasibility
  if (shifts.length > 0) {
    const s0 = shifts[0];
    return validateStep(
      `今晚先按「${s0.axis}」由「${s0.from}」转向「${s0.to}」的方向，改出一版首屏标题与核心说明文案。`,
      place
    );
  }
  if (activeFacets.length > 0) {
    const preferred =
      activeFacets.find((f) => f.level === '有阻力') ||
      activeFacets.find((f) => f.level === '需调整') ||
      activeFacets[0];
    return validateStep(
      `今晚先围绕「${preferred.facet}」（${preferred.level}），列出一页产品现行做法与当地习惯的核对改造清单。`,
      place
    );
  }
  return validateStep(
    '今晚先围绕付款习惯与日常使用场景，整理一份待向当地用户核实的访谈问题清单。',
    place
  );
}

function buildLocaleTrace(
  place,
  queries,
  articles,
  traits,
  summaries = null,
  { productQueries = [], productTimedOut = false } = {}
) {
  const trace = [];
  for (const q of Array.isArray(queries) ? queries : []) {
    trace.push({ kind: '搜索', text: `“${q}”`, tag: '知乎搜索' });
  }
  if (productTimedOut) {
    trace.push({ kind: '提示', text: '品类资料暂缺', tag: '超时跳过' });
  } else {
    for (const pq of Array.isArray(productQueries) ? productQueries : []) {
      trace.push({ kind: '搜索', text: `“${pq}”`, tag: '知乎搜索 · 品类' });
    }
  }
  for (const art of Array.isArray(articles) ? articles : []) {
    const baseTag = art.authorName ? `知乎 · ${art.authorName}` : '知乎文章';
    trace.push({
      kind: '读到',
      text: `《${art.title}》`,
      tag: art.scope === 'product' ? `${baseTag} · 品类` : baseTag,
    });
  }
  const traitCount = Array.isArray(traits) ? traits.length : 0;
  const sumCount = Array.isArray(summaries) ? summaries.length : 0;
  trace.push({
    kind: '归类',
    text: sumCount > 0
      ? `提炼 ${sumCount} 条概括，按 6 维核对 ${traitCount} 条特征原话`
      : `按节奏、安全感、消费习惯、敏感话题等 6 维核对（${traitCount} 条原话）`,
    tag: '原文逐句核对',
  });
  return trace;
}

function buildFallbackProductIntroText(product = '', place = '') {
  let label = String(product || '').replace(/\s+/g, ' ').trim();
  for (const pv of getPlaceVariantsForStrip(place)) {
    if (pv) label = label.split(pv).join(' ').trim();
  }
  label = label
    .replace(/^(?:去|到|在|想|打算|准备)\s*(?:开|做|推|卖)?(?:一家|一款|一个)?/, '')
    .replace(/(?:怎么样|好不好做|行不行|试试).*$/, '')
    .trim();
  if (!label || countChars(label) > 16) {
    label = [...(label || '该产品')].slice(0, 14).join('');
  }
  const text = `${label}是面向日常需求的产品或服务，为用户提供对应功能或线下体验。通常按单次消费、套餐或周期订阅方式获得收入。`;
  return countChars(text) <= 90 ? text : [...text].slice(0, 89).join('') + '。';
}

/**
 * Pure: validate `productIntro` (`{ text, source: 'model' }`, <= 90 chars, 2~3 sentences,
 * no forbidden wording, no invented numbers/prices/sales/market data).
 */
function validateProductIntro(rawIntro, { product = '', place = '' } = {}) {
  const rawText = typeof rawIntro === 'string' ? rawIntro : rawIntro?.text;
  const cleaned = String(rawText || '').replace(/\s+/g, ' ').trim();
  const len = countChars(cleaned);
  const allowedProductNumbers = new Set(extractNumberTokens(product));
  const introNumbers = extractNumberTokens(cleaned);
  const hasInventedNumbers = introNumbers.some((tok) => !allowedProductNumbers.has(tok));
  const hasMarketDataClaim = /销量|市占率|市场规模|年营收|估值|融资|市场份额/.test(cleaned);

  if (
    len >= 10 &&
    len <= 90 &&
    !/[\r\n]/.test(cleaned) &&
    !hasFitForbiddenWording(cleaned, place) &&
    !hasInventedNumbers &&
    !hasMarketDataClaim
  ) {
    return {
      productIntro: { text: cleaned, source: 'model' },
      usedFallback: false,
    };
  }

  return {
    productIntro: {
      text: buildFallbackProductIntroText(product, place),
      source: 'model',
    },
    usedFallback: true,
  };
}

/**
 * Pure: validate `fit` (`{ headline, goodFor, watchOut, firstStep }`):
 *   - `headline`: <= 36 chars, cautious wording, forbids "可以直接试"/"一定"/"必然"/"稳"/"没问题"
 *   - `goodFor`: 0..3 items `{ text (<=50 chars), traitIds }`
 *   - `watchOut`: 0..3 items `{ text (<=50 chars), traitIds }`
 *   - Every `traitId` must exist in `traits[].id` AND `text` must contain at least one cited trait's `keyword`;
 *     otherwise that item is discarded.
 *   - Cannot have both `goodFor` and `watchOut` empty; if all items are discarded, degrades to `FIT_FALLBACK`.
 */
function validateFit(rawFit, traits, { place = '' } = {}) {
  const traitList = Array.isArray(traits) ? traits : [];
  const traitById = new Map(traitList.filter((t) => t?.id).map((t) => [t.id, t]));
  const dropped = [];

  const validateBullets = (rawList, section) => {
    const out = [];
    const seenTexts = new Set();
    for (const raw of Array.isArray(rawList) ? rawList : []) {
      const text = String(raw?.text ?? raw?.t ?? '').replace(/\s+/g, ' ').trim();
      const rawIds = Array.isArray(raw?.traitIds)
        ? raw.traitIds
        : Array.isArray(raw?.traitKeys)
          ? raw.traitKeys
          : Array.isArray(raw?.k)
            ? raw.k
            : [];
      const trimmedIds = rawIds.map((id) => String(id || '').trim()).filter(Boolean);

      if (trimmedIds.length < 1 || trimmedIds.some((id) => !traitById.has(id))) {
        dropped.push({ section, reason: 'invalid_trait_ids', raw });
        continue;
      }
      const len = countChars(text);
      if (len < 4 || len > 50 || /[\r\n]/.test(text)) {
        dropped.push({ section, reason: 'invalid_text_length', raw });
        continue;
      }
      if (hasFitForbiddenWording(text, place)) {
        dropped.push({ section, reason: 'forbidden_wording', raw });
        continue;
      }

      const traitIds = [...new Set(trimmedIds)];
      const citedTraits = traitIds.map((id) => traitById.get(id));
      const hasCitedKeyword = citedTraits.some(
        (t) => typeof t?.keyword === 'string' && t.keyword.length > 0 && text.includes(t.keyword)
      );
      if (!hasCitedKeyword) {
        dropped.push({ section, reason: 'missing_trait_keyword', raw });
        continue;
      }
      if (!hasOnlyGroundedNumbers(text, citedTraits)) {
        dropped.push({ section, reason: 'ungrounded_number', raw });
        continue;
      }
      if (seenTexts.has(text)) {
        dropped.push({ section, reason: 'duplicate_text', raw });
        continue;
      }
      seenTexts.add(text);
      out.push({ text, traitIds });
    }
    return out.slice(0, 3);
  };

  const goodFor = validateBullets(rawFit?.goodFor ?? rawFit?.g, 'goodFor');
  const watchOut = validateBullets(rawFit?.watchOut ?? rawFit?.w, 'watchOut');

  if (goodFor.length === 0 && watchOut.length === 0) {
    return {
      fit: {
        headline: FIT_FALLBACK.headline,
        goodFor: [],
        watchOut: [],
        firstStep: FIT_FALLBACK.firstStep,
      },
      dropped,
      degraded: true,
      usedFallbackHeadline: true,
    };
  }

  const activeIds = new Set([
    ...goodFor.flatMap((x) => x.traitIds),
    ...watchOut.flatMap((x) => x.traitIds),
  ]);
  const activeCitedTraits = [...activeIds].map((id) => traitById.get(id)).filter(Boolean);

  const kwGood = goodFor[0]
    ? (goodFor[0].traitIds.map((id) => traitById.get(id)?.keyword).find(Boolean) || '')
    : '';
  const kwWatch = watchOut[0]
    ? (watchOut[0].traitIds.map((id) => traitById.get(id)?.keyword).find(Boolean) || '')
    : '';

  const rawHeadline = String(rawFit?.headline ?? rawFit?.h ?? '').replace(/\s+/g, ' ').trim();
  const hLen = countChars(rawHeadline);
  let headline = rawHeadline;
  let usedFallbackHeadline = false;
  if (
    hLen < 4 ||
    hLen > 36 ||
    /[\r\n]/.test(rawHeadline) ||
    hasFitForbiddenWording(rawHeadline, place) ||
    !hasOnlyGroundedNumbers(rawHeadline, activeCitedTraits)
  ) {
    dropped.push({
      section: 'headline',
      reason: hasFitForbiddenWording(rawHeadline, place) ? 'forbidden_wording' : 'invalid_headline',
      raw: rawHeadline,
    });
    usedFallbackHeadline = true;
    if (kwGood && kwWatch) {
      headline = `有「${kwGood}」基础，但要先留意「${kwWatch}」`;
    } else if (kwWatch) {
      headline = `门槛在「${kwWatch}」，值得先小范围验证`;
    } else if (kwGood) {
      headline = `契合「${kwGood}」习惯，建议先小范围验证`;
    } else {
      headline = '部分环节有线索，建议先小范围验证';
    }
  }

  const rawFirstStep = String(rawFit?.firstStep ?? rawFit?.s ?? '').replace(/\s+/g, ' ').trim();
  const sLen = countChars(rawFirstStep);
  let firstStep = '';
  if (
    sLen >= 4 &&
    sLen <= 40 &&
    !/[\r\n]/.test(rawFirstStep) &&
    !hasFitForbiddenWording(rawFirstStep, place) &&
    hasOnlyGroundedNumbers(rawFirstStep, activeCitedTraits)
  ) {
    firstStep = !/[。！？!?]$/.test(rawFirstStep) && sLen < 40 ? `${rawFirstStep}。` : rawFirstStep;
  } else {
    if (rawFirstStep) {
      dropped.push({
        section: 'firstStep',
        reason: hasFitForbiddenWording(rawFirstStep, place) ? 'forbidden_wording' : 'invalid_first_step',
        raw: rawFirstStep,
      });
    }
    const anchorKw = kwWatch || kwGood || '核心体验';
    firstStep = `今晚先围绕「${anchorKw}」列出一页小范围验证清单。`;
  }

  return {
    fit: {
      headline,
      goodFor,
      watchOut,
      firstStep,
    },
    dropped,
    degraded: false,
    usedFallbackHeadline,
  };
}

function normalizeShowcaseProductKey(rawProduct = '') {
  const norm = String(rawProduct || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/应用程序|应用/g, 'app');
  return SHOWCASE_PRODUCT_KEY_ALIASES[norm] || norm;
}

function loadLocaleShowcase(filePath) {
  const byPlace = new Map();
  if (!filePath || !fs.existsSync(filePath)) {
    return { byPlace };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return { byPlace };
    for (const [rawPlace, prodObj] of Object.entries(parsed)) {
      const place = cleanExtractedPlace(rawPlace) || String(rawPlace || '').trim();
      if (!place || !prodObj || typeof prodObj !== 'object' || Array.isArray(prodObj)) continue;
      const prodMap = new Map();
      for (const [rawKey, payload] of Object.entries(prodObj)) {
        const normKey = normalizeShowcaseProductKey(rawKey);
        if (normKey && payload && typeof payload === 'object') {
          prodMap.set(normKey, payload);
        }
      }
      if (prodMap.size > 0) {
        byPlace.set(place, prodMap);
      }
    }
  } catch (_err) {
    // Ignore missing or unreadable showcase file at boot
  }
  return { byPlace };
}

function extractPlaceFromShowcaseText(rawProduct = '', showcaseByPlace) {
  const text = String(rawProduct || '').trim();
  if (!text || !(showcaseByPlace instanceof Map) || showcaseByPlace.size === 0) {
    return null;
  }
  for (const place of showcaseByPlace.keys()) {
    const variants = getPlaceVariantsForStrip(place);
    for (const v of variants) {
      if (!v || !text.includes(v)) continue;
      const escV = escapeRegExp(v);
      let stripped = text
        .replace(new RegExp(`[（(\\[【]\\s*${escV}(?:市场|地区)?\\s*[）)\\]】]`, 'g'), ' ')
        .replace(new RegExp(`^(?:${escV}(?:市场|地区)?)[\\s:：·•/|—\\->→]*`), '')
        .replace(new RegExp(`[\\s:：·•/|—\\->→]+(?:${escV}(?:市场|地区)?)$`), '')
        .trim();
      if (stripped === text) {
        // Also support trailing/leading bare place without separator like "记账App日本"
        if (text.endsWith(v) && countChars(text.slice(0, -v.length).trim()) >= 2) {
          stripped = text.slice(0, -v.length).trim();
        }
      }
      return { place, strippedProduct: stripped };
    }
  }
  return null;
}

function matchLocaleShowcase(body, showcaseByPlace) {
  if (!body || !(showcaseByPlace instanceof Map) || showcaseByPlace.size === 0) {
    return null;
  }
  const rawPlace = String(body.place || '').trim();
  const rawProduct = String(body.product || '').trim();
  if (!rawProduct) return null;

  let place = cleanExtractedPlace(rawPlace);
  let candidateProduct = rawProduct;

  if (!place) {
    const extracted = extractPlaceFromShowcaseText(rawProduct, showcaseByPlace);
    if (!extracted) return null;
    place = extracted.place;
    candidateProduct = extracted.strippedProduct;
  }

  const placeMap = showcaseByPlace.get(place);
  if (!placeMap) return null;

  const normKey = normalizeShowcaseProductKey(candidateProduct);
  if (!normKey || !placeMap.has(normKey)) return null;

  const entry = placeMap.get(normKey);
  const inputTone = body.tone !== undefined && body.tone !== null
    ? String(body.tone).replace(/\s+/g, ' ').trim()
    : '';
  const presetTone = String(entry?.tone || '').replace(/\s+/g, ' ').trim();

  // If user explicitly passed a non-empty tone and it differs from the preset's tone -> do NOT hit showcase
  if (inputTone && inputTone !== presetTone) {
    return null;
  }

  const cloned = typeof structuredClone === 'function'
    ? structuredClone(entry)
    : JSON.parse(JSON.stringify(entry));
  cloned.source = 'showcase';
  return { place, key: normKey, payload: cloned };
}

const STORY_REL_VALUES = Object.freeze(['利好', '留意', '背景']);
const STORY_FIT_VALUES = Object.freeze(['适合', '需调整', '难做']);
const STORY_FORBIDDEN_WORDS = Object.freeze([
  '可以直接试',
  '一定',
  '必然',
  '很稳',
  '没问题',
  '肯定能',
]);
const STORY_FORBIDDEN_RE = /可以直接试|一定|必然|很稳|没问题|肯定能/;
const STORY_MIN_KEYWORDS = 8;
const STORY_MAX_KEYWORDS = 16;
const STORY_MIN_THEMES = 2;
const STORY_MAX_THEMES = 4;
const STORY_MIN_FORMATS = 2;
const STORY_MAX_FORMATS = 4;

/**
 * Pure: strip `utm_*` query parameters from Zhihu URLs, matching `build_story_jp_cafe.js` `q()`.
 */
function cleanStoryArticleUrl(rawUrl = '') {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  return s
    .replace(/[?&]utm_[^&#]*/gi, '')
    .replace(/\?&/, '?')
    .replace(/^([^?#]+)&/, '$1?')
    .replace(/[?&]$/, '');
}

/**
 * Pure: extract a contiguous verbatim excerpt (`<= maxChars` characters) from `rawText`,
 * centering around the first product keyword hit when it appears past the opening window
 * so the slice remains a 100% unmodified contiguous substring of `rawText`.
 */
function sliceStoryExcerpt(rawText = '', { maxChars = 600, keywords = [] } = {}) {
  const text = String(rawText || '').trim();
  const chars = [...text];
  if (chars.length <= maxChars) return text;

  const lower = text.toLowerCase();
  let hitCodeUnitIdx = -1;
  for (const kw of Array.isArray(keywords) ? keywords : []) {
    const cleanKw = String(kw || '').trim().toLowerCase();
    if (!cleanKw) continue;
    const idx = lower.indexOf(cleanKw);
    if (idx >= 0 && (hitCodeUnitIdx < 0 || idx < hitCodeUnitIdx)) {
      hitCodeUnitIdx = idx;
    }
  }

  let startCharIdx = 0;
  if (hitCodeUnitIdx > 0) {
    const prefixCharLen = [...text.slice(0, hitCodeUnitIdx)].length;
    if (prefixCharLen > Math.floor(maxChars * 0.6)) {
      startCharIdx = Math.max(0, Math.min(prefixCharLen - 140, chars.length - maxChars));
      // Snap forward slightly to a clean sentence boundary if within 32 chars
      for (let offset = 0; offset <= 32 && startCharIdx + offset + maxChars <= chars.length; offset += 1) {
        if (/[。！？!?；;\s]/.test(chars[startCharIdx + offset])) {
          startCharIdx = startCharIdx + offset + 1;
          break;
        }
      }
    }
  }

  return chars.slice(startCharIdx, startCharIdx + maxChars).join('');
}

function hasStoryForbiddenWording(text, place = '') {
  const s = String(text || '').trim();
  if (!s) return false;
  if (STORY_FORBIDDEN_RE.test(s)) return true;
  if (hasStereotypeWording(s, place)) return true;
  return false;
}

function normalizeDigitCommas(str) {
  let s = String(str || '');
  let prev = '';
  while (s !== prev) {
    prev = s;
    s = s.replace(/(\d),(\d{3})(?!\d)/g, '$1$2');
  }
  return s;
}

function extractArabicNumberStrings(text) {
  const norm = normalizeDigitCommas(text);
  return norm.match(/\d+(?:\.\d+)?/g) || [];
}

function isSingleArabicNumberGrounded(numStr, normalizedHaystack) {
  const escaped = escapeRegExp(numStr);
  const exactRe = new RegExp(`(?<![\\d.])${escaped}(?![\\d.])`);
  if (exactRe.test(normalizedHaystack)) return true;
  if (numStr.includes('.')) {
    const prefixRe = new RegExp(`(?<![\\d.])${escaped}\\d*(?![\\d.])`);
    if (prefixRe.test(normalizedHaystack)) return true;
    const decPlaces = numStr.split('.')[1].length;
    const candMatches = normalizedHaystack.match(/\d+\.\d+/g) || [];
    for (const cand of candMatches) {
      if (cand.split('.')[1].length > decPlaces && Number(cand).toFixed(decPlaces) === numStr) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Pure: check that every Arabic number appearing in `text` exists in `sourceTexts`
 * (the item/format's verified quotes or their source articles' body text).
 */
function areArabicNumbersGrounded(text, sourceTexts) {
  const nums = extractArabicNumberStrings(text);
  if (nums.length === 0) return true;
  const haystack = (Array.isArray(sourceTexts) ? sourceTexts : [])
    .map((s) => normalizeDigitCommas(s))
    .filter(Boolean)
    .join('\n');
  if (!haystack) return false;
  return nums.every((n) => isSingleArabicNumberGrounded(n, haystack));
}

function normalizeStoryCenter(rawCenter, product = '', place = '') {
  const cleanCandidate = (val) => {
    let s = String(val || '').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    for (const pv of getPlaceVariantsForStrip(place)) {
      if (!pv) continue;
      const escPv = escapeRegExp(pv);
      s = s
        .replace(new RegExp(`^(?:我(?:们)?(?:想|打算|准备)?\\s*)?(?:在|去|到)${escPv}(?:的)?\\s*`), '')
        .replace(new RegExp(`^${escPv}(?:的)?\\s*`), '')
        .trim();
    }
    s = s
      .replace(/^(?:我(?:们)?(?:想|打算|准备)\s*)/, '')
      .replace(/(?:怎么样|好不好做|行不行|试试).*$/, '')
      .trim();
    if (/^做(?:一款|一个|一门|一家|套)?/.test(s)) {
      const stripped = s.replace(/^做(?:一款|一个|一门|一家|套)?\s*/, '').trim();
      if (countChars(stripped) >= 2) s = stripped;
    }
    return s;
  };

  const fromRaw = cleanCandidate(rawCenter);
  if (fromRaw && countChars(fromRaw) >= 2 && countChars(fromRaw) <= 18) {
    return fromRaw;
  }
  const fromProd = cleanCandidate(product);
  if (fromProd && countChars(fromProd) >= 2) {
    return countChars(fromProd) <= 18 ? fromProd : [...fromProd].slice(0, 16).join('');
  }
  return '这门生意';
}

function resolveStoryQuotes(rawQuotes, indexedArticles) {
  const quotes = [];
  const distinctUKeys = new Set();
  const articleTexts = [];
  const seenArticleUKeys = new Set();
  const seenQuoteKeys = new Set();
  let droppedCount = 0;

  for (const rq of Array.isArray(rawQuotes) ? rawQuotes : []) {
    const qText = String(typeof rq === 'string' ? rq : (rq?.text ?? rq?.quote ?? '')).trim();
    if (!qText || countChars(qText) < 2) {
      droppedCount += 1;
      continue;
    }
    const hits = indexedArticles.filter((a) => a.text && a.text.includes(qText));
    if (hits.length === 0) {
      droppedCount += 1;
      continue;
    }
    const bestHit = hits.find((h) => !distinctUKeys.has(h.uKey)) || hits[0];
    const dedupeKey = `${bestHit.uKey}::${qText}`;
    if (seenQuoteKeys.has(dedupeKey)) {
      continue;
    }
    seenQuoteKeys.add(dedupeKey);
    distinctUKeys.add(bestHit.uKey);
    if (!seenArticleUKeys.has(bestHit.uKey)) {
      seenArticleUKeys.add(bestHit.uKey);
      articleTexts.push(bestHit.text);
    }
    quotes.push({
      text: qText,
      title: bestHit.title,
      url: bestHit.url,
    });
  }

  return { quotes, distinctUKeys, articleTexts, droppedCount };
}

/**
 * Pure: validate and hydrate `story` output from LLM against retrieved Zhihu articles:
 *   - `quotes[].text` must be an exact verbatim substring of an article's body (trimmed);
 *     attaches `title` & `url` (stripped of `utm_*`). Items with 0 valid quotes are dropped.
 *   - `w` recomputed in code as distinct articles across the item's valid quotes (capped 1..3);
 *     invalid `rel` coerced to `'背景'`; invalid `fit` drops that format.
 *   - Forbidden words in `headline` / `reasoning.conclude` / `formats[].why`
 *     (`可以直接试` / `一定` / `必然` / `很稳` / `没问题` / `肯定能`) reject the entire `story`.
 *   - Arabic numbers in `fact` / `why` must be grounded in the item/format's quotes or source article text;
 *     otherwise that item/format is dropped.
 *   - Requires `headline` non-empty, `>= 8` surviving keywords, `>= 2` surviving themes, and `>= 2` surviving formats.
 */
function validateStory(rawStory, articles, { place = '', product = '' } = {}) {
  const emptyResult = (rejectedReason, dropped = {}, counts = {}) => ({
    story: null,
    rejectedReason,
    dropped: {
      quotes: dropped.quotes || 0,
      itemsNoQuote: dropped.itemsNoQuote || 0,
      itemsBadNumber: dropped.itemsBadNumber || 0,
      itemsInvalid: dropped.itemsInvalid || 0,
      themesEmpty: dropped.themesEmpty || 0,
      formatsInvalidFit: dropped.formatsInvalidFit || 0,
      formatsBadNumber: dropped.formatsBadNumber || 0,
      formatsInvalid: dropped.formatsInvalid || 0,
    },
    counts: {
      rawKeywords: counts.rawKeywords || 0,
      keptKeywords: counts.keptKeywords || 0,
      rawThemes: counts.rawThemes || 0,
      keptThemes: counts.keptThemes || 0,
      rawFormats: counts.rawFormats || 0,
      keptFormats: counts.keptFormats || 0,
    },
  });

  if (!rawStory || typeof rawStory !== 'object' || Array.isArray(rawStory)) {
    return emptyResult('invalid_payload');
  }

  const headline = String(rawStory.headline || '').replace(/\s+/g, ' ').trim();
  if (!headline) {
    return emptyResult('empty_headline');
  }

  const conclude = String(rawStory?.reasoning?.conclude || '').replace(/\s+/g, ' ').trim();
  const rawFormats = Array.isArray(rawStory.formats) ? rawStory.formats : [];

  if (
    hasStoryForbiddenWording(headline, place) ||
    hasStoryForbiddenWording(conclude, place) ||
    rawFormats.some((f) => hasStoryForbiddenWording(f?.why, place))
  ) {
    return emptyResult('forbidden_wording');
  }

  // Index articles by normalized URL (merging texts if the same URL appears twice)
  const byUKey = new Map();
  const indexedArticles = [];
  for (const [idx, art] of (Array.isArray(articles) ? articles : []).entries()) {
    const rawUrl = String(art?.url ?? art?.Url ?? '').trim();
    const title = String(art?.title ?? art?.Title ?? '').trim();
    const text = String(art?.text ?? art?.summary ?? art?.body ?? art?.ContentText ?? '');
    if (!title || !rawUrl || !text) continue;
    const uKey = normalizeUrl(rawUrl) || `idx_${idx}`;
    const existing = byUKey.get(uKey);
    if (existing) {
      if (!existing.text.includes(text)) {
        existing.text = `${existing.text}\n${text}`;
      }
      continue;
    }
    const entry = {
      title,
      url: cleanStoryArticleUrl(rawUrl),
      uKey,
      text,
    };
    byUKey.set(uKey, entry);
    indexedArticles.push(entry);
  }

  const dropped = {
    quotes: 0,
    itemsNoQuote: 0,
    itemsBadNumber: 0,
    itemsInvalid: 0,
    themesEmpty: 0,
    formatsInvalidFit: 0,
    formatsBadNumber: 0,
    formatsInvalid: 0,
  };

  const rawThemes = Array.isArray(rawStory.themes) ? rawStory.themes : [];
  let rawKeywords = 0;
  let totalKeptKeywords = 0;
  const seenKws = new Set();
  const survivingItemSources = new Map();
  const themes = [];

  for (const rawTheme of rawThemes) {
    const themeName = String(rawTheme?.name || '').replace(/\s+/g, ' ').trim();
    const rawItems = Array.isArray(rawTheme?.items) ? rawTheme.items : [];
    if (!themeName) {
      rawKeywords += rawItems.length;
      dropped.itemsInvalid += rawItems.length;
      dropped.themesEmpty += 1;
      continue;
    }

    const keptItems = [];
    for (const rawItem of rawItems) {
      rawKeywords += 1;
      if (totalKeptKeywords >= STORY_MAX_KEYWORDS) {
        continue;
      }
      const kw = String(rawItem?.kw ?? rawItem?.keyword ?? '')
        .replace(/^[「」『』"'“”‘’\s]+|[「」『』"'“”‘’\s]+$/g, '')
        .trim();
      const fact = String(rawItem?.fact || '').replace(/\s+/g, ' ').trim();
      const meaning = String(rawItem?.meaning || '').replace(/\s+/g, ' ').trim();

      if (
        !kw ||
        countChars(kw) < 2 ||
        countChars(kw) > 8 ||
        seenKws.has(kw) ||
        !fact ||
        !meaning
      ) {
        dropped.itemsInvalid += 1;
        continue;
      }

      const qOut = resolveStoryQuotes(rawItem?.quotes, indexedArticles);
      dropped.quotes += qOut.droppedCount;
      if (qOut.quotes.length === 0) {
        dropped.itemsNoQuote += 1;
        continue;
      }

      const itemSources = [...qOut.quotes.map((q) => q.text), ...qOut.articleTexts];
      if (!areArabicNumbersGrounded(fact, itemSources)) {
        dropped.itemsBadNumber += 1;
        continue;
      }

      const w = Math.min(3, Math.max(1, qOut.distinctUKeys.size));
      const rawRel = String(rawItem?.rel || '').trim();
      const rel = STORY_REL_VALUES.includes(rawRel) ? rawRel : '背景';

      seenKws.add(kw);
      survivingItemSources.set(kw, itemSources);
      keptItems.push({
        kw,
        w,
        rel,
        fact,
        meaning,
        quotes: qOut.quotes,
      });
      totalKeptKeywords += 1;
    }

    if (keptItems.length > 0 && themes.length < STORY_MAX_THEMES) {
      themes.push({
        name: themeName,
        items: keptItems,
      });
    } else if (keptItems.length === 0) {
      dropped.themesEmpty += 1;
    }
  }

  const keptKeywords = themes.reduce((acc, t) => acc + t.items.length, 0);
  const activeKws = new Set(themes.flatMap((t) => t.items.map((it) => it.kw)));

  const formats = [];
  for (const rawFmt of rawFormats) {
    const fit = String(rawFmt?.fit || '').trim();
    if (!STORY_FIT_VALUES.includes(fit)) {
      dropped.formatsInvalidFit += 1;
      continue;
    }
    const name = String(rawFmt?.name || '').replace(/\s+/g, ' ').trim();
    const what = String(rawFmt?.what || '').replace(/\s+/g, ' ').trim();
    const why = String(rawFmt?.why || '').replace(/\s+/g, ' ').trim();
    if (!name || !what || !why) {
      dropped.formatsInvalid += 1;
      continue;
    }

    const fmtQOut = resolveStoryQuotes(rawFmt?.quotes, indexedArticles);
    dropped.quotes += fmtQOut.droppedCount;

    const kws = [];
    for (const k of Array.isArray(rawFmt?.kws) ? rawFmt.kws : []) {
      const ck = String(k || '').trim();
      if (ck && activeKws.has(ck) && !kws.includes(ck)) {
        kws.push(ck);
      }
    }
    for (const kw of activeKws) {
      if (why.includes(kw) && !kws.includes(kw)) {
        kws.push(kw);
      }
    }

    const fmtSources = [
      ...fmtQOut.quotes.map((q) => q.text),
      ...fmtQOut.articleTexts,
      ...kws.flatMap((k) => survivingItemSources.get(k) || []),
    ];
    if (!areArabicNumbersGrounded(why, fmtSources)) {
      dropped.formatsBadNumber += 1;
      continue;
    }

    if (formats.length < STORY_MAX_FORMATS) {
      formats.push({
        name,
        what,
        fit,
        why,
        kws,
        ...(fmtQOut.quotes.length > 0 ? { quotes: fmtQOut.quotes } : {}),
      });
    }
  }

  const counts = {
    rawKeywords,
    keptKeywords,
    rawThemes: rawThemes.length,
    keptThemes: themes.length,
    rawFormats: rawFormats.length,
    keptFormats: formats.length,
  };

  if (keptKeywords < STORY_MIN_KEYWORDS) {
    return emptyResult('insufficient_keywords', dropped, counts);
  }
  if (themes.length < STORY_MIN_THEMES) {
    return emptyResult('insufficient_themes', dropped, counts);
  }
  if (formats.length < STORY_MIN_FORMATS) {
    return emptyResult('insufficient_formats', dropped, counts);
  }

  const cleanList = (arr, limit = 5) =>
    (Array.isArray(arr) ? arr : [])
      .map((x) => String(x || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .slice(0, limit);

  const lead = String(rawStory.lead || '').replace(/\s+/g, ' ').trim();
  const center = normalizeStoryCenter(rawStory.center, product, place);
  const saw = cleanList(rawStory?.reasoning?.saw, 5);
  const infer = cleanList(rawStory?.reasoning?.infer, 5);
  const verify = cleanList(rawStory.verify, 5);

  return {
    story: {
      headline,
      lead,
      center,
      themes,
      reasoning: {
        saw,
        infer,
        conclude,
      },
      formats,
      verify,
    },
    rejectedReason: '',
    dropped,
    counts,
  };
}

module.exports = {
  DIMENSIONS,
  DIMENSION_SCOPE,
  TRAIT_GROUPS,
  FIT_FALLBACK,
  SHOWCASE_PRODUCT_KEY_ALIASES,
  FIXED_PLACES_ORDER,
  FIXED_PLACE_PORTRAITS,
  FEASIBILITY_FACETS,
  FEASIBILITY_LEVELS,
  FEASIBILITY_VERDICTS,
  HEADLINE_TEMPLATES,
  TONE_AXES,
  ARTICLE_SCOPES,
  ZHIHU_CONTENT_URL_RE,
  countChars,
  normalizeUrl,
  stripHtml,
  cleanTitle,
  cleanAuthorName,
  cleanExtractedPlace,
  cleanProductKeyword,
  deriveFallbackProductKeywords,
  normalizeProductKeywords,
  buildProductSearchCacheKey,
  validateProductQueries,
  buildLocaleQueries,
  buildProductQueries,
  traitIdPrefix,
  hasStereotypeWording,
  hasForbiddenWording,
  hasFitForbiddenWording,
  computeTraitWeight,
  resolveTraitGroup,
  isTraitKeywordGrounded,
  extractFallbackTraitKeyword,
  resolveTraitKeyword,
  parseChineseOrArabicNumber,
  extractNumberTokens,
  hasOnlyGroundedNumbers,
  isValidQuote,
  formatProfileText,
  scoreCandidate,
  selectArticles,
  mergeScopedArticles,
  prepareKnownProfileWithProductCandidates,
  computeArticleCoverage,
  filterRelevantArticles,
  hydrateRawTraitsByIndex,
  summarizeTraits,
  validateSummaries,
  validateAdaptations,
  computeFeasibilityVerdict,
  isHeadlineConsistentWithVerdict,
  resolveFeasibilityHeadline,
  validateFeasibility,
  validateToneShifts,
  validateProductIntro,
  validateFit,
  resolveTone,
  loadLocaleProfiles,
  normalizeShowcaseProductKey,
  loadLocaleShowcase,
  matchLocaleShowcase,
  attachArticleTitles,
  resolvePace,
  resolvePaceFromSummary,
  validateStep,
  resolveConnectedStep,
  buildLocaleTrace,
  STORY_REL_VALUES,
  STORY_FIT_VALUES,
  STORY_FORBIDDEN_WORDS,
  STORY_FORBIDDEN_RE,
  cleanStoryArticleUrl,
  sliceStoryExcerpt,
  hasStoryForbiddenWording,
  areArabicNumbersGrounded,
  normalizeStoryCenter,
  validateStory,
};
