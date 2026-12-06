/**
 * Three-part locale culture & feasibility module (`tasks/agy_结果页三段式.md`):
 *   - Loads fixed `data/locale_culture.json` (axes + 日本/台湾/越南 culture objects) without modifying text
 *   - Enforces supported places (`日本` / `台湾` / `越南`), otherwise `place_not_open`
 *   - Builds LLM prompt for structured 3-part `analysis` (needs -> issues -> improvements / thin watchouts+missing)
 *   - Deterministically validates all lengths, enums, `point` indices (0..5), verb-led titles, and anti-cliché rules
 *   - Loads & matches `data/locale_showcase.json` by exact `place` + whitespace-stripped `product`
 */

'use strict';

const fs = require('node:fs');

const SUPPORTED_PLACES = Object.freeze(['日本', '台湾', '越南']);
const SUPPORTED_PLACE_SET = new Set(SUPPORTED_PLACES);

const ALLOWED_DETAILS = Object.freeze(['enough', 'thin', 'offtopic']);
const ALLOWED_PRIMARIES = Object.freeze(['personal', 'business', 'government']);
const ALLOWED_VERDICTS = Object.freeze(['直接能做', '调整后可以试', '先别做']);

const DEFAULT_NOT_PRODUCT_HINT = '这里只分析要在当地落地的产品或服务，比如“在东京开一家咖啡店”。';

const THREE_PLACE_KEYWORDS = Object.freeze([
  { place: '日本', words: ['日本', '东京', '大阪', '京都', '福冈', '名古屋', '北海道', '冲绳'] },
  { place: '台湾', words: ['台湾', '台北', '台中', '台南', '高雄', '新竹'] },
  { place: '越南', words: ['越南', '胡志明市', '胡志明', '西贡', '河内', '岘港', '海防'] },
]);

const UNOPENED_PLACE_WORDS = Object.freeze([
  '印度尼西亚',
  '马来西亚',
  '澳大利亚',
  '新加坡',
  '菲律宾',
  '吉隆坡',
  '雅加达',
  '马尼拉',
  '洛杉矶',
  '旧金山',
  '加拿大',
  '温哥华',
  '多伦多',
  '意大利',
  '西班牙',
  '俄罗斯',
  '墨西哥',
  '阿联酋',
  '泰国',
  '曼谷',
  '清迈',
  '普吉',
  '韩国',
  '首尔',
  '釜山',
  '印尼',
  '美国',
  '纽约',
  '英国',
  '伦敦',
  '法国',
  '巴黎',
  '德国',
  '柏林',
  '澳洲',
  '悉尼',
  '墨尔本',
  '印度',
  '中东',
  '迪拜',
  '沙特',
  '巴西',
  '香港',
  '澳门',
  '大陆',
  '内地',
  '北京',
  '上海',
  '广州',
  '深圳',
  '杭州',
  '成都',
]);

const HOLLOW_CLICHE_RE =
  /注重体验|提升体验|提升服务|优化服务|加强本地化|做好本地化|优化用户体验|提升服务质量|深入调研市场|做好市场调研|尊重当地文化|符合当地习惯即可/;

const LEADING_NON_WORD_RE = /^[\s\d０-９①②③④⑤⑥⑦⑧⑨⑩.、:：;；,，!！?？\-—·•*#「『【（(]+/;

// Common non-verb noun prefixes that indicate a noun label instead of a verb-led action title
const NOUN_LABEL_PREFIX_RE = /^(?:关于|针对|对于|价格方面|服务方面|营销方面|包装方面|渠道方面|支付方面|门店方面|产品方面|文案方面|话术方面)/;

function countChars(str) {
  return [...String(str ?? '').trim()].length;
}

function normalizeText(str) {
  return String(str ?? '').replace(/\s+/g, ' ').trim();
}

function normalizeNoSpace(str) {
  return String(str ?? '').replace(/\s+/g, '');
}

function cloneJson(val) {
  return typeof structuredClone === 'function'
    ? structuredClone(val)
    : JSON.parse(JSON.stringify(val));
}

/**
 * Resolve `place` strictly to one of `['日本', '台湾', '越南']`.
 * Returns `''` for any unsupported or missing place so caller returns `400 { error: 'place_not_open' }`.
 */
function resolveSupportedPlace(rawPlace) {
  const s = normalizeText(rawPlace);
  if (!s) return '';
  if (SUPPORTED_PLACE_SET.has(s)) return s;
  if (s === '中国台湾' || s === '台湾省' || s === '中国台湾省') return '台湾';
  return '';
}

/**
 * Load `data/locale_culture.json` without modifying any text.
 */
function loadLocaleCulture(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`locale_culture.json not found: ${filePath}`);
  }
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const axes = Array.isArray(raw?.axes) ? raw.axes : [];
  if (axes.length !== 6) {
    throw new Error(`Expected 6 axes in locale_culture.json, got ${axes.length}`);
  }
  const byPlace = new Map();
  for (const place of SUPPORTED_PLACES) {
    const entry = raw?.places?.[place];
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Missing place "${place}" in locale_culture.json`);
    }
    if (!Array.isArray(entry.points) || entry.points.length !== 6) {
      throw new Error(`Expected 6 points for "${place}" in locale_culture.json`);
    }
    byPlace.set(place, cloneJson(entry));
  }

  return {
    axes: cloneJson(axes),
    byPlace,
    getAxes() {
      return cloneJson(axes);
    },
    getPlaceCulture(place) {
      const hit = byPlace.get(place);
      return hit ? cloneJson(hit) : null;
    },
  };
}

/**
 * Load per-place `searches` and `articles` (`{ title, authorName, url }`) from `data/locale_profiles.json`
 * for the loading animation and `trace` / `articles` fields.
 */
function loadPlaceSearchAndArticles(profilesFilePath) {
  const byPlace = new Map();
  if (!profilesFilePath || !fs.existsSync(profilesFilePath)) {
    for (const p of SUPPORTED_PLACES) {
      byPlace.set(p, {
        searches: [`${p} 文化 生活习惯`, `${p} 生活节奏 消费习惯`, `${p} 社交 禁忌`],
        articles: [],
      });
    }
    return byPlace;
  }

  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(profilesFilePath, 'utf8'));
  } catch (_err) {
    parsed = null;
  }

  const list = Array.isArray(parsed?.places) ? parsed.places : [];
  for (const place of SUPPORTED_PLACES) {
    const found = list.find((item) => item?.place === place);
    const searches = Array.isArray(found?.searches) && found.searches.length > 0
      ? found.searches.map((q) => normalizeText(q)).filter(Boolean)
      : [`${place} 文化 生活习惯`, `${place} 生活节奏 消费习惯`, `${place} 社交 禁忌`];
    const articles = (Array.isArray(found?.articles) ? found.articles : [])
      .map((a) => ({
        title: normalizeText(a?.title),
        authorName: normalizeText(a?.authorName),
        url: normalizeText(a?.url),
      }))
      .filter((a) => a.title && a.url);
    byPlace.set(place, { searches, articles });
  }
  return byPlace;
}

/**
 * Build deterministic `trace` entries from fixed `searches` and `articles`.
 */
function buildCultureTrace(place, searches = [], articles = []) {
  const trace = [];
  for (const q of Array.isArray(searches) ? searches : []) {
    if (q) {
      trace.push({ kind: '搜索', text: `“${q}”`, tag: '知乎搜索' });
    }
  }
  for (const a of Array.isArray(articles) ? articles : []) {
    if (a?.title) {
      trace.push({
        kind: '读到',
        text: `《${a.title}》`,
        tag: a.authorName ? `知乎 · ${a.authorName}` : '知乎回答',
      });
    }
  }
  trace.push({
    kind: '归类',
    text: `对照${place} 6 项文化特征完成可行性与改进分析`,
    tag: '文化画像核对',
  });
  return trace;
}

/**
 * Check `product` for unopened regions or 3-place mismatch (`tasks/agy_异常输入约束.md` Part A):
 *   - If `product` mentions one of the 3 supported places (city/region) that differs from `place`
 *     (and does not also mention `place`), returns `{ error: 'place_mismatch', mentioned, place }`.
 *   - If `product` mentions an unopened region/city and NO 3-place term, returns
 *     `{ error: 'place_not_open', mentioned }`.
 *   - Otherwise returns `null`.
 */
function checkProductPlaceConflict(place, product) {
  const text = normalizeText(product);
  if (!text) return null;

  const threePlaceHits = [];
  for (const group of THREE_PLACE_KEYWORDS) {
    for (const w of group.words) {
      const idx = text.indexOf(w);
      if (idx >= 0) {
        threePlaceHits.push({ place: group.place, word: w, idx, len: w.length });
      }
    }
  }
  threePlaceHits.sort((a, b) => a.idx - b.idx || b.len - a.len);

  const mentionedThreePlaces = [];
  for (const h of threePlaceHits) {
    if (!mentionedThreePlaces.includes(h.place)) {
      mentionedThreePlaces.push(h.place);
    }
  }

  if (mentionedThreePlaces.length > 0) {
    if (!mentionedThreePlaces.includes(place)) {
      return {
        error: 'place_mismatch',
        mentioned: mentionedThreePlaces[0],
        place,
      };
    }
    return null;
  }

  let bestUnopened = null;
  for (const w of UNOPENED_PLACE_WORDS) {
    const idx = text.indexOf(w);
    if (idx < 0) continue;
    if (
      !bestUnopened ||
      idx < bestUnopened.idx ||
      (idx === bestUnopened.idx && w.length > bestUnopened.word.length)
    ) {
      bestUnopened = { word: w, idx };
    }
  }

  if (bestUnopened) {
    return {
      error: 'place_not_open',
      mentioned: bestUnopened.word,
    };
  }

  return null;
}

/**
 * Cheap precheck without calling LLM (`tasks/agy_异常输入约束.md` Part B.1):
 *   1) Stripped of whitespace, consists solely of digits / punctuation / symbols (no Unicode letters)
 *   2) A single character accounts for >= 80% of non-whitespace characters
 *   3) Contains no Chinese characters AND no English word of >= 3 letters
 * Returns `{ error: 'not_product', hint }` if rejected, or `null` if allowed to proceed.
 */
function precheckProductInput(product) {
  const compact = normalizeNoSpace(product);
  if (!compact) {
    return { error: 'not_product', hint: DEFAULT_NOT_PRODUCT_HINT };
  }

  // 1) Only digits / punctuation / symbols (no letters of any script)
  if (!/\p{L}/u.test(compact)) {
    return { error: 'not_product', hint: DEFAULT_NOT_PRODUCT_HINT };
  }

  // 2) Single character repeated >= 80%
  const chars = [...compact];
  const freq = new Map();
  let maxCount = 0;
  for (const ch of chars) {
    const next = (freq.get(ch) || 0) + 1;
    freq.set(ch, next);
    if (next > maxCount) maxCount = next;
  }
  if (chars.length > 0 && maxCount / chars.length >= 0.8) {
    return { error: 'not_product', hint: DEFAULT_NOT_PRODUCT_HINT };
  }

  // 3) Neither any Chinese character nor any >=3-letter English word
  const hasChinese = /[\u4e00-\u9fff]/.test(compact);
  const hasEnglishWord = /[a-zA-Z]{3,}/.test(compact);
  if (!hasChinese && !hasEnglishWord) {
    return { error: 'not_product', hint: DEFAULT_NOT_PRODUCT_HINT };
  }

  return null;
}

/**
 * Detect when user input is obviously ONLY a bare category (e.g. "咖啡店", "开咖啡店", "我想在日本开一家健身房")
 * with zero target-group, pricing, business-model, scale, or positioning details.
 */
function isObviouslyThinProduct(product, place = '') {
  const raw = normalizeText(product);
  if (!raw) return true;
  // Any explicit numbers/prices or multi-clause detail markers indicate potential specifics
  if (/\d|[，,；;：:]/.test(raw)) return false;
  // Questions / chatty sentences / consumer-preference inquiries let the LLM decide freely
  if (/你是谁|天气|几号|星期几|几点|写一篇|写篇|写作文|翻译|代码|笑话|故事|1\+1|喜欢|偏好|习惯|什么样的|什么口味/.test(raw)) {
    return false;
  }
  if (
    /主打|面向|针对|专为|专做|服务于|客群|上班族|白领|学生|大学生|儿童|亲子|母婴|宠物|宝妈|年轻人|老人|长者|游客|企业|商户|餐馆|中小|工厂|政府|订阅|月卡|年卡|会员|免费|分期|月供|按月|按次|抽佣|加盟|连锁|快闪|外卖|外带|社区|高端|平价|精品|手作|手冲|预约|批发|SaaS|B2B|B2C|ToB|ToC/i.test(
      raw
    )
  ) {
    return false;
  }

  let core = raw;
  if (place) {
    core = core.split(place).join('');
  }
  core = core
    .replace(/中国台湾|台湾省|日本|台湾|越南|东京|大阪|京都|台北|高雄|台中|胡志明市?|河内/g, '')
    .replace(
      /^(?:我们?|公司|团队)?(?:想|打算|准备|计划|要)?(?:去|在|到|拿去|拿到)?/g,
      ''
    )
    .replace(
      /^(?:开一家|开一个|开一间|开家|开间|开个|开|做一款|做一个|做一家|做个|做|推一款|推一个|推|卖一款|卖|搞一家|搞一个|搞|上线一款|上线|经营一家|经营)/g,
      ''
    )
    .replace(/(?:试试|看看|行不行|怎么样|好不好做|能做吗|可行吗)[？?！!。.]*$/g, '')
    .trim();

  return countChars(core) <= 6;
}

function isVerbLedTitle(title) {
  const s = normalizeText(title);
  if (!s) return false;
  if (LEADING_NON_WORD_RE.test(s)) return false;
  if (NOUN_LABEL_PREFIX_RE.test(s)) return false;
  return true;
}

/**
 * Validate and normalize `analysis` object strictly against the 3-part spec:
 *   - ask: <=30 chars
 *   - detail: 'enough' | 'thin' (and matches expectedDetail if specified)
 *   - needs: { core <=30, primary in personal|business|government, each list 0..2 items <=20, primary list >=1 }
 *   - verdict: '直接能做' | '调整后可以试' | '先别做'
 *   - issues: 2..3 items of { text <=40, point in 0..5 }
 *   - detail === 'enough': improvements 3..5 items of { title <=14 verb-led, from <=16, to <=30 (!==from), because <=24, point in 0..5 }, missing === []
 *   - detail === 'thin': improvements === [], watchouts 3..4 items <=30, missing 2..4 items <=20
 */
function validateAnalysis(
  rawInput,
  { pointsCount = 6, expectedDetail = '', allowOfftopic = true } = {}
) {
  const errors = [];
  const src =
    rawInput && typeof rawInput === 'object' && rawInput.analysis && typeof rawInput.analysis === 'object'
      ? rawInput.analysis
      : rawInput;

  if (!src || typeof src !== 'object' || Array.isArray(src)) {
    return { ok: false, analysis: null, errors: ['analysis is not an object'] };
  }

  const detail = normalizeText(src.detail);
  if (!ALLOWED_DETAILS.includes(detail)) {
    return {
      ok: false,
      analysis: null,
      errors: [`detail must be "enough", "thin", or "offtopic" (got "${detail}")`],
    };
  }

  if (detail === 'offtopic') {
    if (expectedDetail && !allowOfftopic) {
      return {
        ok: false,
        analysis: null,
        errors: [`detail must be "${expectedDetail}" for this input (got "offtopic")`],
      };
    }
    const hint = normalizeText(src.hint);
    const hintLen = countChars(hint);
    if (hintLen < 1 || hintLen > 40) {
      return {
        ok: false,
        analysis: null,
        errors: [`offtopic hint length must be 1..40 chars (got ${hintLen})`],
      };
    }
    return {
      ok: true,
      errors: [],
      analysis: {
        detail: 'offtopic',
        hint,
      },
    };
  }

  if (expectedDetail && detail !== expectedDetail) {
    errors.push(`detail must be "${expectedDetail}" for this input (got "${detail}")`);
  }

  const ask = normalizeText(src.ask);
  const askLen = countChars(ask);
  if (askLen < 2 || askLen > 30) {
    errors.push(`ask length must be 2..30 chars (got ${askLen})`);
  }

  // needs
  const rawNeeds = src.needs;
  let normalizedNeeds = null;
  if (!rawNeeds || typeof rawNeeds !== 'object' || Array.isArray(rawNeeds)) {
    errors.push('needs must be an object');
  } else {
    const core = normalizeText(rawNeeds.core);
    const coreLen = countChars(core);
    if (coreLen < 2 || coreLen > 30) {
      errors.push(`needs.core length must be 2..30 chars (got ${coreLen})`);
    }
    const primary = normalizeText(rawNeeds.primary);
    if (!ALLOWED_PRIMARIES.includes(primary)) {
      errors.push(`needs.primary must be personal|business|government (got "${primary}")`);
    }

    const bucketOut = {};
    for (const key of ALLOWED_PRIMARIES) {
      const arr = rawNeeds[key];
      if (!Array.isArray(arr)) {
        errors.push(`needs.${key} must be an array`);
        bucketOut[key] = [];
        continue;
      }
      if (arr.length > 2) {
        errors.push(`needs.${key} must have 0..2 items (got ${arr.length})`);
      }
      const cleaned = [];
      for (let i = 0; i < arr.length; i += 1) {
        const txt = normalizeText(arr[i]);
        const len = countChars(txt);
        if (len < 1 || len > 20) {
          errors.push(`needs.${key}[${i}] length must be 1..20 chars (got ${len})`);
        }
        cleaned.push(txt);
      }
      bucketOut[key] = cleaned;
    }

    if (ALLOWED_PRIMARIES.includes(primary) && (!bucketOut[primary] || bucketOut[primary].length === 0)) {
      errors.push(`needs.${primary} must have at least 1 item when primary="${primary}"`);
    }

    normalizedNeeds = {
      core,
      primary,
      personal: bucketOut.personal,
      business: bucketOut.business,
      government: bucketOut.government,
    };
  }

  // verdict
  const verdict = normalizeText(src.verdict);
  if (!ALLOWED_VERDICTS.includes(verdict)) {
    errors.push(`verdict must be 直接能做|调整后可以试|先别做 (got "${verdict}")`);
  }

  // issues (2..3 items, text <=40, point 0..5)
  const rawIssues = src.issues;
  const issues = [];
  if (!Array.isArray(rawIssues) || rawIssues.length < 2 || rawIssues.length > 3) {
    errors.push(`issues must be an array of 2..3 items (got ${Array.isArray(rawIssues) ? rawIssues.length : 'non-array'})`);
  } else {
    for (let i = 0; i < rawIssues.length; i += 1) {
      const it = rawIssues[i];
      const text = normalizeText(it?.text);
      const len = countChars(text);
      const point = Number(it?.point);
      if (len < 4 || len > 40) {
        errors.push(`issues[${i}].text length must be 4..40 chars (got ${len})`);
      }
      if (HOLLOW_CLICHE_RE.test(text)) {
        errors.push(`issues[${i}].text contains hollow cliché`);
      }
      if (!Number.isInteger(point) || point < 0 || point >= pointsCount) {
        errors.push(`issues[${i}].point must be integer 0..${pointsCount - 1} (got ${it?.point})`);
      }
      issues.push({ text, point });
    }
  }

  const improvements = [];
  const watchouts = [];
  const missing = [];

  if (detail === 'enough') {
    const rawImps = src.improvements;
    if (!Array.isArray(rawImps) || rawImps.length < 3 || rawImps.length > 5) {
      errors.push(
        `improvements must have 3..5 items when detail="enough" (got ${Array.isArray(rawImps) ? rawImps.length : 'non-array'})`
      );
    } else {
      for (let i = 0; i < rawImps.length; i += 1) {
        const imp = rawImps[i];
        const title = normalizeText(imp?.title);
        const from = normalizeText(imp?.from);
        const to = normalizeText(imp?.to);
        const because = normalizeText(imp?.because);
        const point = Number(imp?.point);

        const titleLen = countChars(title);
        const fromLen = countChars(from);
        const toLen = countChars(to);
        const becauseLen = countChars(because);

        if (titleLen < 2 || titleLen > 14) {
          errors.push(`improvements[${i}].title length must be 2..14 chars (got ${titleLen})`);
        }
        if (!isVerbLedTitle(title)) {
          errors.push(`improvements[${i}].title must start with a verb ("${title}")`);
        }
        if (fromLen < 2 || fromLen > 16) {
          errors.push(`improvements[${i}].from length must be 2..16 chars (got ${fromLen})`);
        }
        if (toLen < 4 || toLen > 30) {
          errors.push(`improvements[${i}].to length must be 4..30 chars (got ${toLen})`);
        }
        if (from && to && normalizeNoSpace(from) === normalizeNoSpace(to)) {
          errors.push(`improvements[${i}].from and to must contrast clearly`);
        }
        if (HOLLOW_CLICHE_RE.test(to) || HOLLOW_CLICHE_RE.test(title)) {
          errors.push(`improvements[${i}] contains hollow cliché`);
        }
        if (becauseLen < 4 || becauseLen > 24) {
          errors.push(`improvements[${i}].because length must be 4..24 chars (got ${becauseLen})`);
        }
        if (!Number.isInteger(point) || point < 0 || point >= pointsCount) {
          errors.push(`improvements[${i}].point must be integer 0..${pointsCount - 1} (got ${imp?.point})`);
        }
        improvements.push({ title, from, to, because, point });
      }
    }

    const rawWatchouts = src.watchouts === undefined ? [] : src.watchouts;
    if (!Array.isArray(rawWatchouts) || rawWatchouts.length > 4) {
      errors.push('watchouts must be an array of 0..4 items when detail="enough"');
    } else {
      for (let i = 0; i < rawWatchouts.length; i += 1) {
        const w = normalizeText(rawWatchouts[i]);
        const len = countChars(w);
        if (len < 2 || len > 30) {
          errors.push(`watchouts[${i}] length must be 2..30 chars (got ${len})`);
        }
        if (HOLLOW_CLICHE_RE.test(w)) {
          errors.push(`watchouts[${i}] contains hollow cliché`);
        }
        watchouts.push(w);
      }
    }

    const rawMissing = src.missing === undefined ? [] : src.missing;
    if (!Array.isArray(rawMissing) || rawMissing.length !== 0) {
      errors.push('missing must be [] when detail="enough"');
    }
  } else if (detail === 'thin') {
    const rawImps = src.improvements;
    if (!Array.isArray(rawImps) || rawImps.length !== 0) {
      errors.push('improvements must be [] when detail="thin"');
    }

    const rawWatchouts = src.watchouts;
    if (!Array.isArray(rawWatchouts) || rawWatchouts.length < 3 || rawWatchouts.length > 4) {
      errors.push(
        `watchouts must have 3..4 items when detail="thin" (got ${Array.isArray(rawWatchouts) ? rawWatchouts.length : 'non-array'})`
      );
    } else {
      for (let i = 0; i < rawWatchouts.length; i += 1) {
        const w = normalizeText(rawWatchouts[i]);
        const len = countChars(w);
        if (len < 4 || len > 30) {
          errors.push(`watchouts[${i}] length must be 4..30 chars (got ${len})`);
        }
        if (HOLLOW_CLICHE_RE.test(w)) {
          errors.push(`watchouts[${i}] contains hollow cliché`);
        }
        watchouts.push(w);
      }
    }

    const rawMissing = src.missing;
    if (!Array.isArray(rawMissing) || rawMissing.length < 2 || rawMissing.length > 4) {
      errors.push(
        `missing must have 2..4 items when detail="thin" (got ${Array.isArray(rawMissing) ? rawMissing.length : 'non-array'})`
      );
    } else {
      for (let i = 0; i < rawMissing.length; i += 1) {
        const m = normalizeText(rawMissing[i]);
        const len = countChars(m);
        if (len < 2 || len > 20) {
          errors.push(`missing[${i}] length must be 2..20 chars (got ${len})`);
        }
        missing.push(m);
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, analysis: null, errors };
  }

  return {
    ok: true,
    errors: [],
    analysis: {
      ask,
      detail,
      needs: normalizedNeeds,
      verdict,
      issues,
      improvements,
      watchouts,
      missing,
    },
  };
}

/**
 * Build LLM prompt messages feeding `culture.portrait` + all 6 `culture.points` (`title`/`body`/`habits`).
 */
function buildCultureAnalysisMessages(place, product, culture, { forceThin = false, retryErrors = [] } = {}) {
  const indexedPoints = (culture?.points || []).map((pt, idx) => ({
    point: idx,
    title: pt.title,
    body: pt.body,
    habits: pt.habits,
  }));

  const detailDirective = forceThin
    ? `\n【补充提示】：当前用户输入「${product}」较简短。若它与「在${place}做产品/开店/卖东西/提供服务/做品牌/了解当地消费市场」完全无关（如问天气、问你是谁、写作文、乱码如 asdfgh 等），detail 填 "offtopic" 并只输出 {"detail":"offtopic","hint":"..."}；若与当地产品/生意/消费市场有关，因未提供具体客群、价格、模式或规模细节，detail 填 "thin"（improvements 填 []，watchouts 填 3～4 条，missing 填 2～4 项）！`
    : '';

  const retryDirective =
    Array.isArray(retryErrors) && retryErrors.length > 0
      ? `\n【上次输出未通过长度/结构校验，本次必须严格修正以下问题】：${retryErrors.join('；')}。所有字数请留出 2～4 字余量，切勿超限！`
      : '';

  const system = `你是资深出海产品与当地文化适配顾问。下方提供「${place}」的固定文化画像（portrait + 下标 0～5 的 6 条文化特征 points，含 title / body / habits）。
请针对用户的输入，严格输出纯 JSON 对象（不加代码块、不解释）。

首先判断 detail（三选一："offtopic" | "thin" | "enough"）：
- "offtopic"：**仅当**用户输入与「在${place}做产品/开店/卖东西/提供服务/做品牌/了解当地消费市场」**完全无关**时才使用（例如："今天天气怎么样""你是谁""asdfgh""帮我写作文"等闲聊、身份询问、通用写作或乱码）。
  * 原则：不要过度拦截！只要和在当地卖东西、开店、做产品/服务/品牌、或了解当地某品类消费习惯/口味偏好有关（例如"在大阪卖儿童绘本""${place}人喜欢什么口味的咖啡/手摇饮"），都属于有效输入，**拿不准一律按 thin 或 enough 正常分析**！
  * 当 detail = "offtopic" 时，只需输出：
    {"detail":"offtopic","hint":"≤40字（建议18～36字），友好说明无法回答的原因，并给一个在${place}落地的改问例子"}
    无需输出其他任何字段。

当输入有效（detail 为 "enough" 或 "thin"）时，输出完整 JSON 结构（所有字数上限均含标点，请宁短勿超）：
{
  "ask": "一句话复述用户要做什么或想了解什么品类市场（≤30字，建议10～24字）",
  "detail": "enough 或 thin",
  "needs": {
    "core": "背后的核心需求，一句话说清买方图什么（≤30字，建议12～25字）",
    "primary": "personal 或 business 或 government（最主要的服务对象）",
    "personal": ["≤20字", ...],
    "business": ["≤20字", ...],
    "government": ["≤20字", ...]
  },
  "verdict": "直接能做 或 调整后可以试 或 先别做",
  "issues": [
    { "text": "在该文化下可能碰到的具体问题或注意事项，一句话（≤40字，建议18～34字）", "point": 0 }
  ],
  "improvements": [
    {
      "title": "动作标题（≤14字，必须动词开头，如：把含税价标在杯型旁）",
      "from": "国内或通用常见做法（≤16字）",
      "to": "适配当地的具体做法（≤30字，具体到一线能直接照做）",
      "because": "一句文化原因（≤24字，呼应对应 point）",
      "point": 0
    }
  ],
  "watchouts": ["≤30字", ...],
  "missing": ["目标客群", "价格区间", ...]
}

有效输入的细则：
1. 区分 thin 与 enough：
   - 若用户只给了笼统品类或宽泛市场喜好提问（如"咖啡店""健身房""${place}人喜欢什么样的手摇饮"），没给自己的具体客群、价格、收费模式、规模中的任何一项 → 填 "thin"；
   - 只要给出了客群、价格、模式、规模、具体选址或细分定位中的任意一项或多项 → 填 "enough"。
2. needs：
   - personal / business / government 各自填 0～2 条（每条≤20字）；不涉及的对象必须填 []（不要硬凑无关的政府或企业需求！）；primary 对应的那个数组至少有 1 条。
3. verdict：只允许 "直接能做" / "调整后可以试" / "先别做" 三选一。
4. issues：2～3 条，简洁点出在「${place}」文化下最核心的摩擦或注意点；每条 point 必须是 0～5 的整数（对应下方 points 下标，尽量指向不同下标）。
5. detail = "enough" 时：
   - improvements 输出 3～5 条；每条都必须指向 0～5 的 point 下标；
   - title 必须以动词开头（≤14字，如"设提前预约时段""开通超商代码缴费""主推低首付月供方案"，勿写名词标签）；
   - from 与 to 必须有鲜明对比：from 是在国内或通用的常见做法（≤16字），to 是适配「${place}」的具体可执行动作（≤30字），严禁只是换个说法！
   - watchouts 填 []，missing 填 []。
6. detail = "thin" 时（信息太少，绝不硬编改法）：
   - improvements 必须填 []；
   - watchouts 填 3～4 条（每条≤30字），结合「${place}」文化给出做该品类前要先留意的具体事项；
   - missing 填 2～4 个简短名词（每项 2～10 字，如"目标客群""价格区间""选址商圈""收费模式"），列出用户还缺哪些信息。
7. 严禁空话：全文禁止出现"注重体验""提升服务""加强本地化""做好本地化""优化用户体验""做好市场调研""尊重当地文化"等空洞套话！${detailDirective}${retryDirective}`;

  const user = {
    place,
    product,
    culture: {
      tone: culture?.tone || '',
      portrait: culture?.portrait || '',
      points: indexedPoints,
    },
  };

  return [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify(user) },
  ];
}

/**
 * Load `data/locale_showcase.json` (new 3-part payload format).
 * File format: `{ "日本": [ payload1, payload2 ], "台湾": [...], "越南": [...] }`
 * (also tolerates object map `{ "日本": { key: payload } }`).
 */
function loadCultureShowcase(showcaseFilePath) {
  const byKey = new Map();
  const list = [];
  if (!showcaseFilePath || !fs.existsSync(showcaseFilePath)) {
    return { byKey, list };
  }

  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(showcaseFilePath, 'utf8'));
  } catch (_err) {
    return { byKey, list };
  }

  for (const place of SUPPORTED_PLACES) {
    const rawPlaceEntries = parsed?.[place];
    if (!rawPlaceEntries) continue;
    const entries = Array.isArray(rawPlaceEntries)
      ? rawPlaceEntries
      : typeof rawPlaceEntries === 'object'
        ? Object.values(rawPlaceEntries)
        : [];
    for (const item of entries) {
      if (!item || typeof item !== 'object') continue;
      if (item.place !== place || typeof item.product !== 'string' || !item.analysis) continue;
      const check = validateAnalysis(item.analysis, {
        pointsCount: Array.isArray(item.culture?.points) ? item.culture.points.length : 6,
        allowOfftopic: false,
      });
      if (!check.ok) continue;
      const key = `${place}::${normalizeNoSpace(item.product)}`;
      const cloned = cloneJson(item);
      byKey.set(key, cloned);
      list.push(cloned);
    }
  }

  return { byKey, list };
}

/**
 * Match showcase strictly when `place` is identical AND `product` with all whitespace stripped is identical.
 */
function matchCultureShowcase(place, product, showcase) {
  if (!showcase?.byKey) return null;
  const p = resolveSupportedPlace(place);
  const compactProd = normalizeNoSpace(product);
  if (!p || !compactProd) return null;
  const hit = showcase.byKey.get(`${p}::${compactProd}`);
  if (!hit) return null;
  const cloned = cloneJson(hit);
  cloned.product = normalizeText(product);
  return cloned;
}

module.exports = {
  SUPPORTED_PLACES,
  ALLOWED_DETAILS,
  ALLOWED_PRIMARIES,
  ALLOWED_VERDICTS,
  DEFAULT_NOT_PRODUCT_HINT,
  THREE_PLACE_KEYWORDS,
  UNOPENED_PLACE_WORDS,
  HOLLOW_CLICHE_RE,
  countChars,
  normalizeText,
  normalizeNoSpace,
  resolveSupportedPlace,
  checkProductPlaceConflict,
  precheckProductInput,
  loadLocaleCulture,
  loadPlaceSearchAndArticles,
  buildCultureTrace,
  isObviouslyThinProduct,
  isVerbLedTitle,
  validateAnalysis,
  buildCultureAnalysisMessages,
  loadCultureShowcase,
  matchCultureShowcase,
};
