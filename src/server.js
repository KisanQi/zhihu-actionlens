/**
 * Zero-dependency full-stack HTTP & API server
 * --------------------------------------------
 * - No external npm dependencies
 * - JSON file persistence (`data/runtime_store.json`), no external DB
 * - HttpOnly session cookies; OAuth tokens and footprint detail never reach browser JS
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

const { matchDualViaProfiles } = require('./core/via/diagnosisEngine');
const { getActiveTheme } = require('./themes/skinConfig');
const { loadCrossroads, matchCrossroad, librarySlice } = require('./crossroads');
const { PRESET_SHOWCASES, MOCK_ZHIHU_PERSONAS, findPreset } = require('./adapters/zhihu/presets');
const { createLLM, isLLMConfigured } = require('./adapters/llm/llmClient');
const { queriesFromWords } = require('./core/via/insightEngine');
const { runReading, runVoices, finishVoices, isCrisis, getPresetSlice, SAFETY_BLOCK } = require('./pipeline');
const {
  searchZhihuCandidates,
  isRealOAuthConfigured,
  buildAuthorizeUrl,
  exchangeCodeForToken,
  fetchOAuthUserProfile,
  fetchAuthorizedBehaviorFootprint,
} = require('./adapters/zhihu/zhihuClient');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const DATA_DIR = path.join(__dirname, '..', 'data');
const crossroads = loadCrossroads(process.env.CROSSROADS_FILE || path.join(DATA_DIR, 'crossroads.json'));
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
      // Keep the JSON small: old slices, yesterday's counters and stale cache go
      const cutoff = Date.now() - 14 * 24 * 3600 * 1000;
      for (const [k, v] of Object.entries(runtimeStore.slices)) {
        if (v.createdAt < cutoff) delete runtimeStore.slices[k];
      }
      const today = new Date().toISOString().slice(0, 10);
      for (const k of Object.keys(runtimeStore.rateLimits)) {
        if (!k.startsWith(today)) delete runtimeStore.rateLimits[k];
      }
      const cacheCutoff = Date.now() - 7 * 24 * 3600 * 1000;
      for (const [k, v] of Object.entries(runtimeStore.cache)) {
        if (!v || v.ts < cacheCutoff) delete runtimeStore.cache[k];
      }
      fs.writeFileSync(STORE_PATH, JSON.stringify(runtimeStore, null, 2), 'utf8');
    } catch (_err) {
      // Ignore read-only filesystem edge cases in serverless environments
    }
  }, 800);
}

// Server-side session map (OAuth tokens and footprint detail stay on the server)
const sessions = new Map();
// Stage-2 work in flight, keyed by sliceId
const pendingVoices = new Map();

const DEV_SELF_FOOTPRINT = process.env.ZHIHU_DEV_SELF_FOOTPRINT === '1';

function isLoopbackRequest(req) {
  const addr = String((req.socket && req.socket.remoteAddress) || '');
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(addr)) return false;
  const origin = req.headers.origin;
  if (origin) {
    try {
      const host = new URL(origin).hostname;
      if (host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]') return false;
    } catch (_e) {
      return false;
    }
  }
  return true;
}

function hasFootprintData(fp) {
  if (!fp || typeof fp !== 'object') return false;
  return Boolean(
    (fp.collections && fp.collections.length) ||
    (fp.favlists && fp.favlists.length) ||
    (fp.followees && fp.followees.length) ||
    (fp.recentTopics && fp.recentTopics.length)
  );
}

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

function toPublicUser(profile, footprint, authMode) {
  return {
    uid: profile.uid,
    fullname: profile.fullname,
    headline: profile.headline,
    avatar_path: profile.avatar_path,
    favlists: footprint.favlists || [],
    followees: footprint.followees || [],
    collectionCount: (footprint.collections || []).length,
    defaultDilemma: profile.defaultDilemma || '',
    authMode,
  };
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

// Join the voices branch into a slice (with rules fallbacks for any gap).
function applyVoices(slice, voices) {
  const done = finishVoices(voices, slice.diagnosis);
  slice.prescriptions = done.prescriptions;
  slice.step = done.step;
  slice.prescriptionSource = done.prescriptionSource;
  slice.diagnosis.sameKind = done.sameKind || '';
  slice.voicesStatus = 'ready';
  scheduleSaveStore();
}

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
      llmConfigured: isLLMConfigured(),
    });
  }

  // 2. Public app config
  if (req.method === 'GET' && pathname === '/api/config') {
    const sess = getSession(req);
    return sendJson(res, 200, {
      theme: getActiveTheme(),
      crossroads: crossroads.catalog,
      presets: PRESET_SHOWCASES.map(({ id, badge, title, dilemmaText }) => ({ id, badge, title, dilemmaText })),
      mockPersonas: MOCK_ZHIHU_PERSONAS.map(({ id, fullname, headline, avatar_path, favlists, followees, defaultDilemma }) => ({
        id, fullname, headline, avatar_path, favlists, followees, defaultDilemma,
      })),
      oauthRealReady: isRealOAuthConfigured(),
      devSelfReady: DEV_SELF_FOOTPRINT && isLoopbackRequest(req),
      llmReady: isLLMConfigured(),
      maxInputChars: Number(process.env.MAX_INPUT_CHARS || 180),
      currentUser: sess ? sess.publicUser : null,
    });
  }

  // 3. Zhihu OAuth login & callback
  if (req.method === 'GET' && pathname === '/api/auth/zhihu/login') {
    if (!isRealOAuthConfigured()) {
      res.writeHead(302, { Location: '/?oauth_notice=mock_available' });
      return res.end();
    }
    res.writeHead(302, { Location: buildAuthorizeUrl() });
    return res.end();
  }

  if (req.method === 'GET' && pathname === '/api/auth/zhihu/callback') {
    // Live quirk: Zhihu sends `authorization_code`; accept `code` as well
    const authCode = parsedUrl.searchParams.get('authorization_code') || parsedUrl.searchParams.get('code');
    if (!authCode || !isRealOAuthConfigured()) {
      res.writeHead(302, { Location: '/?oauth_error=missing_code' });
      return res.end();
    }
    try {
      const { accessToken } = await exchangeCodeForToken(authCode);
      const profile = await fetchOAuthUserProfile(accessToken);
      const footprint = await fetchAuthorizedBehaviorFootprint(accessToken);
      setSessionCookie(res, {
        oauthAccessToken: accessToken,
        footprint,
        publicUser: toPublicUser(profile, footprint, 'zhihu_oauth'),
      });
      res.writeHead(302, { Location: '/?oauth_success=1' });
      return res.end();
    } catch (_err) {
      res.writeHead(302, { Location: '/?oauth_error=exchange_failed' });
      return res.end();
    }
  }

  // 4. Sample footprint (labelled as a sample in the UI)
  if (req.method === 'POST' && pathname === '/api/auth/mock') {
    const body = await readJsonBody(req);
    const persona = MOCK_ZHIHU_PERSONAS.find((p) => p.id === body.personaId) || MOCK_ZHIHU_PERSONAS[0];
    const footprint = {
      favlists: persona.favlists,
      followees: persona.followees,
      recentTopics: persona.recentTopics,
      collections: [],
    };
    const publicUser = toPublicUser(persona, footprint, 'mock_persona');
    setSessionCookie(res, { oauthAccessToken: null, footprint, publicUser });
    return sendJson(res, 200, { ok: true, currentUser: publicUser });
  }

  // 4b. Local development only: the developer's own footprint via the Access Secret
  if (req.method === 'POST' && pathname === '/api/auth/dev-self') {
    if (!DEV_SELF_FOOTPRINT || !isLoopbackRequest(req)) return sendJson(res, 404, { ok: false, error: 'Not Found' });
    const footprint = await fetchAuthorizedBehaviorFootprint(null, { allowSelf: true });
    const profile = {
      uid: 'dev_self',
      fullname: '我的知乎足迹',
      headline: '本机开发模式 · 读取开发者本人账号',
      avatar_path: '/assets/kanshan/idle.gif',
    };
    const publicUser = toPublicUser(profile, footprint, 'dev_self');
    setSessionCookie(res, { oauthAccessToken: null, footprint, publicUser });
    return sendJson(res, 200, { ok: true, currentUser: publicUser });
  }

  if (req.method === 'POST' && pathname === '/api/auth/logout') {
    clearSessionCookie(req, res);
    return sendJson(res, 200, { ok: true });
  }

  // 4c. While the model reads, show that real Zhihu answers are already being found.
  // Same queries as stage 2, so this costs no extra search requests.
  if (req.method === 'POST' && pathname === '/api/peek') {
    const body = await readJsonBody(req);
    const text = String(body.dilemmaText || '').trim().slice(0, Number(process.env.MAX_INPUT_CHARS || 180));
    if (text.length < 4 || isCrisis(text)) return sendJson(res, 200, { ok: true, count: 0, titles: [] });
    const found = await searchZhihuCandidates(queriesFromWords(text), runtimeStore.cache, 20);
    return sendJson(res, 200, {
      ok: true,
      count: found.items.length,
      titles: found.items.slice(0, 4).map((it) => it.title),
    });
  }

  // 5. Stage 1: read the user's own words (fast). Stage 2 starts in the background.
  if (req.method === 'POST' && pathname === '/api/diagnose') {
    const body = await readJsonBody(req);
    const maxChars = Number(process.env.MAX_INPUT_CHARS || 180);
    const sess = getSession(req);
    const preset = body.presetId ? findPreset(body.presetId) : null;
    const sliceId = crypto.randomBytes(5).toString('hex');
    const explicitNick = String(body.nickname || '').trim().slice(0, 18);
    const useSession = !body.ignoreSession && !preset;
    const allowSessionName = useSession && sess && (sess.publicUser.authMode === 'zhihu_oauth' || (!body.crossroadId && sess.publicUser.authMode === 'mock_persona'));
    const sessionName = allowSessionName
      ? String(sess.publicUser.fullname || '').replace(/（模拟知乎足迹）$/, '')
      : '';
    const ownerName = explicitNick || sessionName || '匿名探索者';

    // Presets ship pre-computed from the real pipeline: instant and free.
    const shipped = preset ? getPresetSlice(preset.id) : null;
    if (shipped) {
      const slice = { ...shipped, sliceId, ownerName, createdAt: Date.now(), voicesStatus: 'ready', footprintUsed: false, receipt: null };
      runtimeStore.slices[sliceId] = slice;
      scheduleSaveStore();
      return sendJson(res, 200, { ok: true, slice });
    }

    const picked = !preset && body.crossroadId ? crossroads.byId.get(body.crossroadId) : null;
    if (!preset && body.crossroadId && !picked) return sendJson(res, 404, {ok:false,error:'这个路口暂未入库'});
    const dilemmaText = String(preset ? preset.dilemmaText : (body.dilemmaText || picked?.sentence || '')).trim().slice(0, maxChars);
    const rawScaleScores = body.rawScaleScores && typeof body.rawScaleScores === 'object' ? body.rawScaleScores : null;
    if (dilemmaText.length < 4 && !rawScaleScores) {
      return sendJson(res, 400, { ok: false, error: '先写一句眼下卡住你的事' });
    }
    const rawFp = useSession && sess && sess.footprint ? sess.footprint : null;
    const footprint = hasFootprintData(rawFp) ? rawFp : null;
    const behaviorTopics = preset ? preset.behaviorTopics : (footprint ? footprint.recentTopics : []);
    const safetySlice = { sliceId, ownerName, createdAt: Date.now(), dilemmaText, safety: SAFETY_BLOCK };
    if (isCrisis(dilemmaText)) {
      return sendJson(res, 200, { ok: true, slice: safetySlice });
    }
    const llm = picked ? null : createLLM({ clientIp: getClientIp(req), rateLimits: runtimeStore.rateLimits, cache: runtimeStore.cache });
    const reading = !picked && !preset && !rawScaleScores && dilemmaText ? await matchCrossroad(dilemmaText, crossroads.catalog, llm) : null;
    if (picked || reading) {
      const row = picked || crossroads.byId.get(reading.id);
      const slice = await librarySlice(row, {sliceId, ownerName, createdAt:Date.now(), dilemmaText:picked ? row.sentence : dilemmaText}, reading);
      runtimeStore.slices[sliceId] = slice;
      scheduleSaveStore();
      return sendJson(res, 200, {ok:true,slice});
    }

    // Both branches start now. The reading answers this request; the voices
    // keep running and are collected by /api/voices.
    const voicesJob = dilemmaText
      ? runVoices(
        { dilemmaText, footprint, queries: preset ? preset.voiceQueries : null, minVotes: preset ? 50 : 0 },
        llm,
        runtimeStore.cache
      ).catch(() => null)
      : Promise.resolve(null);
    const read = await runReading(
      {
        dilemmaText,
        quickChoices: preset ? preset.quickChoices : (body.quickChoices || {}),
        behaviorTopics,
        rawScaleScores,
        footprint,
      },
      llm
    );
    if (read.safety) {
      return sendJson(res, 200, { ok: true, slice: safetySlice });
    }

    const slice = {
      sliceId,
      ownerName,
      createdAt: Date.now(),
      dilemmaText,
      diagnosis: read.diagnosis,
      prescriptions: [],
      step: null,
      prescriptionSource: '',
      voicesStatus: 'pending',
      footprintUsed: Boolean(footprint),
      receipt: null,
    };
    runtimeStore.slices[sliceId] = slice;
    scheduleSaveStore();

    pendingVoices.set(sliceId, voicesJob.then((voices) => {
      applyVoices(slice, voices);
      pendingVoices.delete(sliceId);
      return slice;
    }));

    return sendJson(res, 200, { ok: true, slice });
  }

  // 5b. Stage 2: wait for the real Zhihu voices and the 15-minute step
  if (req.method === 'POST' && pathname === '/api/voices') {
    const body = await readJsonBody(req);
    const slice = runtimeStore.slices[body.sliceId];
    if (!slice || !slice.diagnosis) return sendJson(res, 404, { ok: false, error: '这张底片不存在或已过期' });
    if (pendingVoices.has(slice.sliceId)) await pendingVoices.get(slice.sliceId);
    if (slice.voicesStatus !== 'ready') {
      // Server restarted mid-flight: finish with the rules fallback rather than hang.
      const voices = await runVoices({ dilemmaText: slice.dilemmaText }, null, runtimeStore.cache).catch(() => null);
      applyVoices(slice, voices);
    }
    return sendJson(res, 200, { ok: true, slice });
  }

  // 5c. Receipt: the user says they did the step
  if (req.method === 'POST' && pathname === '/api/receipt') {
    const body = await readJsonBody(req);
    const slice = runtimeStore.slices[body.sliceId];
    if (!slice || !slice.diagnosis) return sendJson(res, 404, { ok: false, error: '这张底片不存在或已过期' });
    const nick = String(body.nickname || '').trim().slice(0, 18);
    if (nick) slice.ownerName = nick;
    slice.receipt = { doneAt: Date.now(), note: String(body.note || '').trim().slice(0, 60) };
    scheduleSaveStore();
    return sendJson(res, 200, { ok: true, slice });
  }

  // 6. Shared slice summary for a two-person invite (`?invite=<sliceId>`)
  if (req.method === 'GET' && pathname.startsWith('/api/slice/')) {
    const sliceId = pathname.split('/').pop();
    const found = runtimeStore.slices[sliceId];
    if (!found || !found.diagnosis) {
      return sendJson(res, 404, { ok: false, error: '这张底片不存在或已过期' });
    }
    const roadTitle = Array.isArray(found.roads) && found.roads.length
      ? found.roads.map((r) => r && r.label).filter(Boolean).join(' / ')
      : ((found.diagnosis.crossroad && Array.isArray(found.diagnosis.crossroad.roads))
        ? found.diagnosis.crossroad.roads.filter(Boolean).join(' / ')
        : '');
    return sendJson(res, 200, {
      ok: true,
      inviter: {
        sliceId: found.sliceId,
        ownerName: found.ownerName,
        archetypeTitle: roadTitle || found.diagnosis.manualCard.archetypeTitle,
        overused: found.diagnosis.overused,
        suppressed: found.diagnosis.suppressed,
      },
    });
  }

  // 7. Two-person reading
  if (req.method === 'POST' && pathname === '/api/dual-match') {
    const body = await readJsonBody(req);
    const inviterSlice = runtimeStore.slices[body.inviterSliceId];
    const partnerSlice = runtimeStore.slices[body.partnerSliceId];

    if (!inviterSlice || !partnerSlice || !inviterSlice.diagnosis || !partnerSlice.diagnosis) {
      return sendJson(res, 404, { ok: false, error: '合盘需要的两张底片不完整，请重新生成' });
    }

    const matchResult = matchDualViaProfiles(
      inviterSlice.diagnosis,
      partnerSlice.diagnosis,
      inviterSlice.ownerName,
      partnerSlice.ownerName
    );
    const shared = await searchZhihuCandidates([matchResult.sharedTopicQuery], runtimeStore.cache, 2);

    return sendJson(res, 200, {
      ok: true,
      match: matchResult,
      sharedTopics: shared.items.map(({ title, url }) => ({ title, url })),
    });
  }

  // 8. Static frontend assets (`public/`)
  const relPath = pathname === '/' ? '/index.html' : pathname;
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
