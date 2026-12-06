/**
 * Zhihu Open Platform & S3 Hackathon OAuth adapter
 * ------------------------------------------------
 * Protocol rules verified against `zhihu-cli-skill` v0.7.5:
 *   1. `zhihu_search` with `Bearer <ZHIHU_ACCESS_SECRET>` + `X-Request-Timestamp` (Unix seconds)
 *   2. S3 OAuth callback accepts BOTH `?authorization_code=` (live quirk) and `?code=`
 *   3. Lossless int64 `uid` string extraction BEFORE JSON.parse
 *   4. `code: 20000` or a valid payload counts as success
 * Search results are real items only. There is no invented fallback content:
 * when Zhihu is unreachable the caller gets an empty list.
 */

const crypto = require('crypto');

const ZHIHU_DEV_BASE = 'https://developer.zhihu.com';
const ZHIHU_OAUTH_BASE = 'https://openapi.zhihu.com';

async function fetchWithTimeout(url, options = {}, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function getZhihuHeaders(accessSecret, oauthToken = null) {
  const headers = {
    Authorization: `Bearer ${accessSecret}`,
    'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
    'Content-Type': 'application/json',
  };
  if (oauthToken) {
    headers['X-OAuth-Token'] = oauthToken;
  }
  return headers;
}

function stripHtmlTags(str = '') {
  return String(str)
    .replace(/<\/?em>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\[[一-龥a-zA-Z0-9_]{1,8}\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeSearchItem(item, query) {
  const text = stripHtmlTags(item.ContentText || '');
  return {
    title: stripHtmlTags(item.Title || '').replace(/\s*-\s*知乎$/, ''),
    authorName: item.AuthorName || '知乎用户',
    authorBadge: item.AuthorBadgeText || '',
    authorityLevel: String(item.AuthorityLevel || ''),
    voteUpCount: Number(item.VoteUpCount || 0),
    excerpt: text.length > 150 ? `${text.slice(0, 150)}…` : text,
    excerptLong: text.slice(0, 900),
    commentHighlight:
      Array.isArray(item.CommentInfoList) && item.CommentInfoList[0]?.Content
        ? stripHtmlTags(item.CommentInfoList[0].Content).slice(0, 75)
        : '',
    url: item.Url || '',
    query,
  };
}

// Zhihu search allows roughly two requests a second per Access Secret and
// answers `Code 30001 rate limit exceeded` beyond that. All searches share
// one slot clock so concurrent users queue instead of failing.
const SEARCH_MIN_GAP_MS = 640;
let nextSearchSlot = 0;
async function takeSearchSlot() {
  const now = Date.now();
  const at = Math.max(now, nextSearchSlot);
  nextSearchSlot = at + SEARCH_MIN_GAP_MS;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

// Identical queries already on the wire share one request.
const searchesInFlight = new Map();

function searchOnce(query, cacheStore) {
  const accessSecret = (process.env.ZHIHU_ACCESS_SECRET || '').trim();
  const q = String(query || '').trim();
  if (!q || !accessSecret) return Promise.resolve({ items: [], live: false });
  const cacheKey = `zhsearch3:${crypto.createHash('md5').update(q).digest('hex')}`;
  const hit = cacheStore[cacheKey];
  if (hit && Date.now() - hit.ts < 6 * 3600 * 1000) return Promise.resolve({ items: hit.items, live: true });
  if (searchesInFlight.has(cacheKey)) return searchesInFlight.get(cacheKey);
  const job = fetchSearch(q, cacheKey, accessSecret, cacheStore).finally(() => searchesInFlight.delete(cacheKey));
  searchesInFlight.set(cacheKey, job);
  return job;
}

async function fetchSearch(q, cacheKey, accessSecret, cacheStore) {
  const result = await searchRawItems(q, accessSecret);
  if (!result.live) return result;
  const items = result.items.map((it) => normalizeSearchItem(it, q)).filter((it) => it.title && it.url);
  cacheStore[cacheKey] = { ts: Date.now(), items };
  return { items, live: true };
}

async function searchRawItems(q, accessSecret = (process.env.ZHIHU_ACCESS_SECRET || '').trim(), opts = {}) {
  if (!q || !accessSecret) return { items: [], live: false };
  const url = new URL(`${ZHIHU_DEV_BASE}/api/v1/content/zhihu_search`);
  url.searchParams.set('Query', q);
  url.searchParams.set('Count', String(opts.count || 10));

  for (let attempt = 0; attempt < 4; attempt += 1) {
    await takeSearchSlot();
    try {
      const resp = await fetchWithTimeout(
        url.toString(),
        { method: 'GET', headers: getZhihuHeaders(accessSecret) },
        opts.timeoutMs || 6500
      );
      const body = await resp.json().catch(() => null);
      if (body && body.Code === 0 && body.Data && Array.isArray(body.Data.Items)) {
        return { items: body.Data.Items, live: true };
      }
      if (body && body.Code === 30001) {
        continue; // QPS rate limit: wait next slot and retry, do not treat as daily quota exhaustion
      }
      const errCode = body ? body.Code : resp.status;
      const errMsg = body ? (body.Message || body.msg || '') : resp.statusText;
      if (
        opts.throwOnQuota &&
        (/quota|limit|余额|配额|次数/i.test(String(errMsg)) || resp.status === 429 || errCode === 30002 || errCode === 10003)
      ) {
        const quotaErr = new Error(`Zhihu quota/limit error: code=${errCode} msg=${errMsg}`);
        quotaErr.isQuota = true;
        throw quotaErr;
      }
      break;
    } catch (err) {
      if (err && err.isQuota) throw err;
      break; // network trouble surfaces as an empty, non-live result
    }
  }
  return { items: [], live: false };
}

/**
 * Run the queries and merge them into one de-duplicated candidate list for the
 * model to choose from. Order is kept: the first query is the user's whole
 * sentence, and Zhihu's own ranking for it is the best relevance signal we have.
 */
async function searchZhihuCandidates(queries = [], cacheStore = {}, limit = 12) {
  const results = await Promise.all(queries.filter(Boolean).slice(0, 3).map((q) => searchOnce(q, cacheStore)));
  const live = results.some((r) => r.live);
  const byUrl = new Map();
  for (const r of results) {
    for (const it of r.items) {
      const key = it.url.split('?')[0];
      if (!byUrl.has(key) && it.excerptLong.length >= 40) byUrl.set(key, it);
    }
  }
  return { items: [...byUrl.values()].slice(0, limit), live };
}

/**
 * Hackathon OAuth helpers
 */
function isRealOAuthConfigured() {
  return Boolean(
    (process.env.ZHIHU_OAUTH_APP_ID || '').trim() &&
    (process.env.ZHIHU_OAUTH_APP_KEY || '').trim() &&
    (process.env.ZHIHU_OAUTH_REDIRECT_URI || '').trim()
  );
}

function buildAuthorizeUrl() {
  const appId = process.env.ZHIHU_OAUTH_APP_ID.trim();
  const redirectUri = process.env.ZHIHU_OAUTH_REDIRECT_URI.trim();
  return `${ZHIHU_OAUTH_BASE}/authorize?redirect_uri=${encodeURIComponent(redirectUri)}&app_id=${encodeURIComponent(appId)}&response_type=code`;
}

async function exchangeCodeForToken(authCode) {
  const form = new URLSearchParams();
  form.set('app_id', process.env.ZHIHU_OAUTH_APP_ID.trim());
  form.set('app_key', process.env.ZHIHU_OAUTH_APP_KEY.trim());
  form.set('grant_type', 'authorization_code');
  form.set('redirect_uri', process.env.ZHIHU_OAUTH_REDIRECT_URI.trim());
  // Callback sends `authorization_code`, token endpoint expects `code`
  form.set('code', authCode);

  const resp = await fetchWithTimeout(`${ZHIHU_OAUTH_BASE}/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  }, 5000);

  const text = await resp.text();
  const data = JSON.parse(text);
  const token = data.access_token || data?.data?.access_token;
  if (!token) {
    throw new Error('Failed to obtain OAuth access_token');
  }
  return {
    accessToken: token,
    expiresIn: Number(data.expires_in || data?.data?.expires_in || 3600),
  };
}

async function fetchOAuthUserProfile(oauthAccessToken) {
  const resp = await fetchWithTimeout(`${ZHIHU_OAUTH_BASE}/user`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${oauthAccessToken}` },
  }, 4500);

  const rawText = await resp.text();
  // Losslessly extract 64-bit `uid` as a string BEFORE JSON.parse
  const uidMatch = rawText.match(/"uid"\s*:\s*"?(\d+)"?/);
  const losslessUid = uidMatch ? uidMatch[1] : '';

  const parsed = JSON.parse(rawText);
  const u = parsed.uid !== undefined || parsed.fullname ? parsed : (parsed.data || {});
  if (!losslessUid && !u.fullname && !u.hash_id) {
    throw new Error('Invalid OAuth user payload');
  }

  return {
    uid: losslessUid || String(u.hash_id || 'zhihu_user'),
    fullname: u.fullname || '知乎实名用户',
    headline: u.headline || u.description || '知乎社区探索者',
    avatar_path: u.avatar_path || '/assets/kanshan/wave.gif',
  };
}

/**
 * Read favlists / followees / recent collections for the authorised user.
 * `allowSelf` lets local development read the developer's own account with
 * the Access Secret alone (no X-OAuth-Token). Never enable that in production.
 */
async function fetchAuthorizedBehaviorFootprint(oauthAccessToken, { allowSelf = false } = {}) {
  const accessSecret = (process.env.ZHIHU_ACCESS_SECRET || '').trim();
  const empty = { favlists: [], followees: [], recentTopics: [], collections: [] };
  if (!accessSecret || (!oauthAccessToken && !allowSelf)) return empty;

  const get = async (path) => {
    try {
      const resp = await fetchWithTimeout(`${ZHIHU_DEV_BASE}/api/v1/user/${path}`, {
        headers: getZhihuHeaders(accessSecret, oauthAccessToken || null),
      }, 4500);
      const d = await resp.json();
      return d?.Data?.Items || [];
    } catch (_e) {
      return [];
    }
  };
  const [favs, fols, cols] = await Promise.all([
    get('favlists?Limit=10'),
    get('followees?Limit=12'),
    get('collections?Limit=50'),
  ]);

  const favlists = favs.map((i) => i.Title).filter(Boolean);
  const followees = fols.map((i) => i.Fullname).filter(Boolean);
  const collections = cols
    .filter((i) => i.Title && i.Url)
    .map((i) => {
      const text = stripHtmlTags(i.Summary || '');
      const author = i.Author || {};
      return {
        title: stripHtmlTags(i.Title),
        authorName: author.Fullname || author.Name || '知乎用户',
        authorBadge: '',
        authorityLevel: '',
        voteUpCount: Number(i.LikeCount || 0),
        excerpt: text.length > 150 ? `${text.slice(0, 150)}…` : text,
        excerptLong: text.slice(0, 260),
        commentHighlight: '',
        url: i.Url,
        fromFavorites: true,
        favTime: Number(i.FavTime || i.CreatedAt || 0),
      };
    });
  const recentTopics = [
    ...favlists,
    ...fols.map((i) => i.Headline).filter(Boolean),
    ...collections.map((c) => c.title),
  ];

  return {
    favlists: favlists.slice(0, 6),
    followees: followees.slice(0, 6),
    recentTopics: recentTopics.slice(0, 12),
    // All of them: what the list keeps coming back to needs more than a handful.
    collections: collections.slice(0, 50),
  };
}

module.exports = {
  searchRawItems,
  searchZhihuCandidates,
  isRealOAuthConfigured,
  buildAuthorizeUrl,
  exchangeCodeForToken,
  fetchOAuthUserProfile,
  fetchAuthorizedBehaviorFootprint,
};
