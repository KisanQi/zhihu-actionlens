/**
 * Runtime service for `GET /api/locale/places` and `POST /api/locale`
 * (`tasks/agy_结果页三段式.md`):
 *   - Only opens `日本` / `台湾` / `越南`; other/missing places return `400 { error: 'place_not_open' }`
 *   - `GET /api/locale/places`: returns `{ axes, places: [{ place, tone, portrait, axes, searches, articles, culture }] }`
 *   - `POST /api/locale`:
 *       1) Instant showcase hit when `place` matches and whitespace-stripped `product` matches
 *       2) 30-minute `place + product` in-memory cache
 *       3) Live LLM generation fed with `locale_culture.json` (`portrait` + 6 `points`), validated strictly;
 *          retries once on LLM/validation failure, otherwise returns `502 { error: 'llm' }`.
 */

'use strict';

const path = require('node:path');
const {
  SUPPORTED_PLACES,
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
  validateAnalysis,
  buildCultureAnalysisMessages,
  loadCultureShowcase,
  matchCultureShowcase,
} = require('./locale_culture');

const ANALYSIS_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const ANALYSIS_CACHE_MAX_ENTRIES = 200;
const DEFAULT_REQUEST_DEADLINE_MS = 43000;
const DEFAULT_LLM_ATTEMPT_TIMEOUT_MS = 28000;
const DEFAULT_MIN_RETRY_REMAINING_MS = 1200;

const DEFAULT_DATA_DIR = path.join(__dirname, '..', 'data');

function cloneJson(val) {
  return typeof structuredClone === 'function'
    ? structuredClone(val)
    : JSON.parse(JSON.stringify(val));
}

function setBoundedCacheEntry(map, key, value, maxEntries = ANALYSIS_CACHE_MAX_ENTRIES) {
  if (map.size >= maxEntries && !map.has(key)) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, { ...value, ts: Date.now() });
}

function getFreshCacheEntry(map, key, ttlMs = ANALYSIS_CACHE_TTL_MS) {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts >= ttlMs) {
    map.delete(key);
    return null;
  }
  return hit;
}

function buildAnalysisCacheKey(place, product) {
  const p = resolveSupportedPlace(place);
  const compactProd = normalizeNoSpace(product);
  if (!p || !compactProd) return '';
  return `${p}::${compactProd}`;
}

function createLocaleService({
  localeCultureFile = path.join(DEFAULT_DATA_DIR, 'locale_culture.json'),
  localeProfilesFile = path.join(DEFAULT_DATA_DIR, 'locale_profiles.json'),
  localeShowcaseFile = path.join(DEFAULT_DATA_DIR, 'locale_showcase.json'),
  llmClient,
  requestDeadlineMs = Number(process.env.LOCALE_REQUEST_DEADLINE_MS || DEFAULT_REQUEST_DEADLINE_MS),
  llmAttemptTimeoutMs = Number(process.env.LOCALE_LLM_ATTEMPT_TIMEOUT_MS || DEFAULT_LLM_ATTEMPT_TIMEOUT_MS),
  minRetryRemainingMs = Number(process.env.LOCALE_MIN_RETRY_REMAINING_MS || DEFAULT_MIN_RETRY_REMAINING_MS),
} = {}) {
  let cultureStore = loadLocaleCulture(localeCultureFile);
  let searchAndArticles = loadPlaceSearchAndArticles(localeProfilesFile);
  let showcase = loadCultureShowcase(localeShowcaseFile);
  const analysisCache = new Map();

  function getLocalePlaces() {
    const axes = cultureStore.getAxes();
    const places = SUPPORTED_PLACES.map((place) => {
      const culture = cultureStore.getPlaceCulture(place);
      const meta = searchAndArticles.get(place) || { searches: [], articles: [] };
      return {
        place,
        tone: culture.tone,
        portrait: culture.portrait,
        axes: { ...culture.axes },
        searches: [...meta.searches],
        articles: meta.articles.map((a) => ({
          title: a.title,
          authorName: a.authorName,
          url: a.url,
        })),
        culture,
      };
    });
    return { axes, places };
  }

  function makeLlm(clientIp, rateLimits, { bypassBudget = false } = {}) {
    process.env.LLM_REASONING_EFFORT ||= 'low';
    if (!llmClient || typeof llmClient.createLLM !== 'function') return null;
    return llmClient.createLLM({
      clientIp,
      rateLimits,
      cache: {},
      bypassBudget,
    });
  }

  async function generateValidatedAnalysis({
    place,
    product,
    culture,
    clientIp,
    rateLimits,
    deadline,
  }) {
    const forceThin = isObviouslyThinProduct(product, place);
    const pointsCount = Array.isArray(culture?.points) ? culture.points.length : 6;
    const maxAttempts = 2;
    let attempts = 0;
    let lastErrors = [];

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const remaining = deadline - Date.now();
      const floorMs = Math.min(800, minRetryRemainingMs);
      if (remaining < floorMs) break;

      const llm = makeLlm(clientIp, rateLimits, { bypassBudget: attempt > 0 });
      if (!llm) {
        return { ok: false, analysis: null, attempts, errors: ['llm_not_configured'] };
      }

      attempts += 1;
      const budgetTimeout = Math.max(400, remaining - 150);
      const timeoutMs =
        attempt === 0 ? Math.min(llmAttemptTimeoutMs, budgetTimeout) : budgetTimeout;

      const messages = buildCultureAnalysisMessages(place, product, culture, {
        forceThin,
        retryErrors: attempt > 0 ? lastErrors : [],
      });

      let raw = null;
      try {
        raw = await llm(messages, {
          temperature: attempt === 0 ? 0.2 : 0.25,
          maxTokens: 2200,
          timeoutMs,
        });
      } catch (_err) {
        raw = null;
      }

      if (!raw) {
        lastErrors = ['llm_empty_or_timeout'];
      } else {
        const checked = validateAnalysis(raw, {
          pointsCount,
          allowOfftopic: true,
        });
        if (checked.ok) {
          return { ok: true, analysis: checked.analysis, attempts, errors: [] };
        }
        lastErrors = checked.errors;
      }

      if (attempt + 1 >= maxAttempts || deadline - Date.now() < minRetryRemainingMs) {
        break;
      }
    }

    return { ok: false, analysis: null, attempts, errors: lastErrors };
  }

  async function handleLocaleRequest(body, { clientIp = '127.0.0.1', rateLimits = {} } = {}) {
    const startedAt = Date.now();
    const deadline = startedAt + requestDeadlineMs;

    const place = resolveSupportedPlace(body?.place);
    if (!place) {
      return { status: 400, payload: { error: 'place_not_open' } };
    }

    const product = normalizeText(body?.product);
    const prodLen = countChars(product);
    if (prodLen < 2 || prodLen > 120) {
      return { status: 400, payload: { error: 'invalid_product' } };
    }

    // A. Unopened region or 3-place mismatch in `product` -> 400
    const placeConflict = checkProductPlaceConflict(place, product);
    if (placeConflict) {
      return { status: 400, payload: placeConflict };
    }

    // B.1 Cheap non-product precheck (0 LLM calls) -> 422
    const precheckErr = precheckProductInput(product);
    if (precheckErr) {
      return { status: 422, payload: precheckErr };
    }

    // 1. Instant showcase preset hit (exact place + whitespace-stripped product match)
    const showcasePayload = matchCultureShowcase(place, product, showcase);
    if (showcasePayload) {
      return {
        status: 200,
        payload: showcasePayload,
        stats: {
          elapsedMs: Date.now() - startedAt,
          source: 'showcase',
          detail: showcasePayload.analysis?.detail || '',
          llmAttempts: 0,
          cacheHit: true,
        },
      };
    }

    // 2. 30-minute place + product cache
    const cacheKey = buildAnalysisCacheKey(place, product);
    const cachedHit = getFreshCacheEntry(analysisCache, cacheKey);
    if (cachedHit && cachedHit.payload) {
      const cloned = cloneJson(cachedHit.payload);
      cloned.product = product;
      return {
        status: 200,
        payload: cloned,
        stats: {
          elapsedMs: Date.now() - startedAt,
          source: 'cache',
          detail: cloned.analysis?.detail || '',
          llmAttempts: 0,
          cacheHit: true,
        },
      };
    }

    // 3. Live LLM analysis against fixed local culture
    const culture = cultureStore.getPlaceCulture(place);
    const axesDef = cultureStore.getAxes();
    const genRes = await generateValidatedAnalysis({
      place,
      product,
      culture,
      clientIp,
      rateLimits,
      deadline,
    });

    if (!genRes.ok || !genRes.analysis) {
      return {
        status: 502,
        payload: { error: 'llm' },
        stats: {
          elapsedMs: Date.now() - startedAt,
          source: 'live',
          llmAttempts: genRes.attempts,
          cacheHit: false,
          error: 'llm',
          validationErrors: genRes.errors,
        },
      };
    }

    // B.2 LLM judged input completely unrelated to landing a product/service -> 422
    if (genRes.analysis.detail === 'offtopic') {
      return {
        status: 422,
        payload: {
          error: 'not_product',
          hint: genRes.analysis.hint,
        },
        stats: {
          elapsedMs: Date.now() - startedAt,
          source: 'live',
          detail: 'offtopic',
          llmAttempts: genRes.attempts,
          cacheHit: false,
        },
      };
    }

    const meta = searchAndArticles.get(place) || { searches: [], articles: [] };
    const articles = meta.articles.map((a) => ({
      title: a.title,
      authorName: a.authorName,
      url: a.url,
    }));
    const trace = buildCultureTrace(place, meta.searches, articles);

    const payload = {
      place,
      product,
      culture,
      axesDef,
      articles,
      trace,
      analysis: genRes.analysis,
    };

    if (cacheKey) {
      setBoundedCacheEntry(analysisCache, cacheKey, { payload });
    }

    return {
      status: 200,
      payload,
      stats: {
        elapsedMs: Date.now() - startedAt,
        source: 'live',
        detail: genRes.analysis.detail,
        llmAttempts: genRes.attempts,
        cacheHit: false,
      },
    };
  }

  return {
    handleLocaleRequest,
    getLocalePlaces,
    analysisCache,
    getCultureStore: () => cultureStore,
    reloadCulture: () => {
      cultureStore = loadLocaleCulture(localeCultureFile);
      searchAndArticles = loadPlaceSearchAndArticles(localeProfilesFile);
      return cultureStore;
    },
    getShowcase: () => showcase,
    reloadShowcase: () => {
      showcase = loadCultureShowcase(localeShowcaseFile);
      return showcase;
    },
  };
}

module.exports = {
  createLocaleService,
  ANALYSIS_CACHE_TTL_MS,
  buildAnalysisCacheKey,
};
