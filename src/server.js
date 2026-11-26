/**
 * Zero-Dependency Full-Stack HTTP & API Server
 * --------------------------------------------
 * AI Works & CloudBase Ready:
 *   - No external npm dependencies (0s install, zero native binary build issues)
 *   - Lightweight JSON file persistence (`data/runtime_store.json`) — no external DB needed
 *   - HttpOnly session cookies for OAuth tokens (secrets never touch browser JS)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Load `.env` automatically if present
const ENV_PATH = path.join(__dirname, '..', '.env');
if (fs.existsSync(ENV_PATH)) {
  const lines = fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  }
}

const { diagnoseViaSlice, matchDualViaProfiles, QUICK_MICRO_QUESTIONS } = require('./core/via/diagnosisEngine');
const { getActiveTheme } = require('./themes/skinConfig');
const { PRESET_SHOWCASES, MOCK_ZHIHU_PERSONAS } = require('./adapters/zhihu/curatedPrescriptions');
const {
  searchZhihuPrescriptions,
  isRealOAuthConfigured,
  buildAuthorizeUrl,
  exchangeCodeForToken,
  fetchOAuthUserProfile,
  fetchAuthorizedBehaviorFootprint,
  createProtectedLLMCaller,
} = require('./adapters/zhihu/zhihuClient');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const DATA_DIR = path.join(__dirname, '..', 'data');
const STORE_PATH = path.join(DATA_DIR, 'runtime_store.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Lightweight JSON persistence + in-memory session store
let runtimeStore = { slices: {}, cache: {}, rateLimits: {} };
if (fs.existsSync(STORE_PATH)) {
  try {
    runtimeStore = { ...runtimeStore, ...JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) };
  } catch (_e) {
    // Start fresh if corrupted
  }
}

let saveTimer = null;
function scheduleSaveStore() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      // Prune slices older than 14 days to keep JSON tiny
      const cutoff = Date.now() - 14 * 24 * 3600 * 1000;
      for (const [k, v] of Object.entries(runtimeStore.slices)) {
        if (v.createdAt < cutoff) delete runtimeStore.slices[k];
      }
      fs.writeFileSync(STORE_PATH, JSON.stringify(runtimeStore, null, 2), 'utf8');
    } catch (_err) {
      // Ignore read-only filesystem edge cases in serverless environments
    }
  }, 800);
}

// Server-side session map (OAuth tokens stay strictly on server!)
const sessions = new Map();

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

function getSession(req) {
  const sid = parseCookies(req).via_sid;
  if (!sid || !sessions.has(sid)) return null;
  const sess = sessions.get(sid);
  if (sess.expiresAt < Date.now()) {
    sessions.delete(sid);
    return null;
  }
  return { sid, ...sess };
}

function setSessionCookie(res, sessionData) {
  const sid = crypto.randomBytes(18).toString('hex');
  sessions.set(sid, {
    ...sessionData,
    expiresAt: Date.now() + 2 * 3600 * 1000,
  });
  res.setHeader('Set-Cookie', `via_sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200`);
}

function clearSessionCookie(req, res) {
  const sid = parseCookies(req).via_sid;
  if (sid) sessions.delete(sid);
  res.setHeader('Set-Cookie', 'via_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 32 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket.remoteAddress || '127.0.0.1';
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

async function handleRequest(req, res) {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  // 1. Health check
  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      theme: getActiveTheme().id,
      zhihuApiConfigured: Boolean((process.env.ZHIHU_ACCESS_SECRET || '').trim()),
      zhihuOAuthConfigured: isRealOAuthConfigured(),
      llmConfigured: Boolean((process.env.LLM_API_KEY || '').trim()),
    });
  }

  // 2. Public App Config & Presets
  if (req.method === 'GET' && pathname === '/api/config') {
    const sess = getSession(req);
    return sendJson(res, 200, {
      theme: getActiveTheme(),
      microQuestions: QUICK_MICRO_QUESTIONS,
      presets: PRESET_SHOWCASES,
      mockPersonas: MOCK_ZHIHU_PERSONAS.map(({ id, fullname, headline, avatar_path, favlists, followees, defaultDilemma }) => ({
        id,
        fullname,
        headline,
        avatar_path,
        favlists,
        followees,
        defaultDilemma,
      })),
      oauthRealReady: isRealOAuthConfigured(),
      currentUser: sess ? sess.publicUser : null,
    });
  }

  // 3. Zhihu OAuth Login & Callback (Quirk-proof!)
  if (req.method === 'GET' && pathname === '/api/auth/zhihu/login') {
    if (!isRealOAuthConfigured()) {
      res.writeHead(302, { Location: '/?oauth_notice=mock_available' });
      return res.end();
    }
    res.writeHead(302, { Location: buildAuthorizeUrl() });
    return res.end();
  }

  if (req.method === 'GET' && pathname === '/api/auth/zhihu/callback') {
    // Quirk #1: Support both `authorization_code` (verified Zhihu live behavior) and `code`
    const authCode = parsedUrl.searchParams.get('authorization_code') || parsedUrl.searchParams.get('code');
    if (!authCode || !isRealOAuthConfigured()) {
      res.writeHead(302, { Location: '/?oauth_error=missing_code' });
      return res.end();
    }
    try {
      const { accessToken } = await exchangeCodeForToken(authCode);
      const profile = await fetchOAuthUserProfile(accessToken);
      const footprint = await fetchAuthorizedBehaviorFootprint(accessToken);
      const publicUser = {
        uid: profile.uid,
        fullname: profile.fullname,
        headline: profile.headline,
        avatar_path: profile.avatar_path,
        favlists: footprint.favlists,
        followees: footprint.followees,
        recentTopics: footprint.recentTopics,
        authMode: 'zhihu_oauth',
      };
      setSessionCookie(res, { oauthAccessToken: accessToken, publicUser });
      res.writeHead(302, { Location: '/?oauth_success=1' });
      return res.end();
    } catch (_err) {
      res.writeHead(302, { Location: '/?oauth_error=exchange_failed' });
      return res.end();
    }
  }

  // 4. Mock Zhihu Persona Login (1-click OAuth Footprint Demo for judges & pre-Dec-5 testing)
  if (req.method === 'POST' && pathname === '/api/auth/mock') {
    const body = await readJsonBody(req);
    const persona = MOCK_ZHIHU_PERSONAS.find((p) => p.id === body.personaId) || MOCK_ZHIHU_PERSONAS[0];
    const publicUser = {
      uid: persona.uid,
      fullname: persona.fullname,
      headline: persona.headline,
      avatar_path: persona.avatar_path,
      favlists: persona.favlists,
      followees: persona.followees,
      recentTopics: persona.recentTopics,
      defaultDilemma: persona.defaultDilemma,
      authMode: 'mock_persona',
    };
    setSessionCookie(res, { oauthAccessToken: null, publicUser });
    return sendJson(res, 200, { ok: true, currentUser: publicUser });
  }

  if (req.method === 'POST' && pathname === '/api/auth/logout') {
    clearSessionCookie(req, res);
    return sendJson(res, 200, { ok: true });
  }

  // 5. Core P0 Endpoint: VIA Overuse × Conflict Slice + Zhihu Human Prescriptions
  if (req.method === 'POST' && pathname === '/api/diagnose') {
    const body = await readJsonBody(req);
    const maxChars = Number(process.env.MAX_INPUT_CHARS || 180);
    const sess = getSession(req);

    // Check if user clicked one of the 3 zero-token instant presets or demo partner
    const preset = body.presetId ? PRESET_SHOWCASES.find((p) => p.id === body.presetId) : null;
    const isDemoPartner = Boolean(body.ignoreSession || (body.nickname && ['行动派猛人', '高共情搭子', '同款审慎派'].includes(body.nickname)));
    const dilemmaText = String(preset ? preset.dilemmaText : (body.dilemmaText || '')).slice(0, maxChars);
    const quickChoices = preset ? preset.quickChoices : (body.quickChoices || {});
    const userFootprintTopics = (!isDemoPartner && sess?.publicUser?.recentTopics) ? sess.publicUser.recentTopics : [];
    const behaviorTopics = preset
      ? preset.behaviorTopics
      : [...userFootprintTopics, ...(Array.isArray(body.behaviorTopics) ? body.behaviorTopics : [])];

    // Presets & demo partners NEVER burn paid LLM tokens
    const llmCall = (preset || isDemoPartner)
      ? null
      : createProtectedLLMCaller(getClientIp(req), runtimeStore.rateLimits, runtimeStore.cache);

    const diagnosis = await diagnoseViaSlice(
      {
        dilemmaText,
        quickChoices,
        behaviorTopics,
        rawScaleScores: body.rawScaleScores || null,
      },
      { llmCall }
    );

    const { items: prescriptions, sourceMode } = await searchZhihuPrescriptions(
      diagnosis.zhihuSearchQueries,
      diagnosis.overused.stateMood,
      runtimeStore.cache
    );

    const sliceId = crypto.randomBytes(5).toString('hex');
    const explicitNick = String(body.nickname || '').trim().slice(0, 18);
    const ownerName = explicitNick || sess?.publicUser?.fullname?.replace(/（模拟知乎足迹）$/, '') || '匿名探索者';

    const savedSlice = {
      sliceId,
      ownerName,
      createdAt: Date.now(),
      dilemmaText,
      diagnosis,
      prescriptions,
      prescriptionSource: sourceMode,
      footprintUsed: Boolean(sess?.publicUser),
    };

    runtimeStore.slices[sliceId] = savedSlice;
    scheduleSaveStore();

    return sendJson(res, 200, { ok: true, slice: savedSlice });
  }

  // 6. Retrieve Shared Slice for Dual-Match Invite (`?invite=<sliceId>`)
  if (req.method === 'GET' && pathname.startsWith('/api/slice/')) {
    const sliceId = pathname.split('/').pop();
    const found = runtimeStore.slices[sliceId];
    if (!found) {
      return sendJson(res, 404, { ok: false, error: '该分享切片不存在或已过期' });
    }
    return sendJson(res, 200, {
      ok: true,
      inviter: {
        sliceId: found.sliceId,
        ownerName: found.ownerName,
        archetypeTitle: found.diagnosis.manualCard.archetypeTitle,
        overused: found.diagnosis.overused,
        suppressed: found.diagnosis.suppressed,
      },
    });
  }

  // 7. Lightweight B Endpoint: Dual-Profile Chemistry & Friction Match
  if (req.method === 'POST' && pathname === '/api/dual-match') {
    const body = await readJsonBody(req);
    const inviterSlice = runtimeStore.slices[body.inviterSliceId];
    const partnerSlice = runtimeStore.slices[body.partnerSliceId];

    if (!inviterSlice || !partnerSlice) {
      return sendJson(res, 404, { ok: false, error: '合盘所需切片数据不完整，请重新生成' });
    }

    const matchResult = matchDualViaProfiles(
      inviterSlice.diagnosis,
      partnerSlice.diagnosis,
      inviterSlice.ownerName,
      partnerSlice.ownerName
    );

    const { items: sharedTopics, sourceMode } = await searchZhihuPrescriptions(
      [matchResult.sharedTopicQuery],
      'default',
      runtimeStore.cache
    );

    return sendJson(res, 200, {
      ok: true,
      match: matchResult,
      sharedTopics: sharedTopics.slice(0, 2),
      topicSource: sourceMode,
    });
  }

  // 8. Serve Static Frontend Assets (`public/`)
  let relPath = pathname === '/' ? '/index.html' : pathname;
  // Prevent directory traversal
  const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (filePath.startsWith(PUBLIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.gif' || ext === '.jpg' ? 'public, max-age=86400' : 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  // SPA fallback to index.html
  const indexHtml = path.join(PUBLIC_DIR, 'index.html');
  if (fs.existsSync(indexHtml)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(indexHtml).pipe(res);
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not Found' });
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    console.error('[Server Error]', err);
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, error: '服务繁忙，请稍后再试' });
    }
  });
});

const PORT = Number(process.env.PORT || 3210);
if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`[ActionLens] Server running at http://localhost:${PORT} (theme=${getActiveTheme().id})`);
  });
}

module.exports = { server };
