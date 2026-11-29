#!/usr/bin/env node
/**
 * 《知势 ActionLens》上线前安全与完整性一键排雷脚本
 * ------------------------------------------------
 * 用法：
 *   node scripts/preflight_prod.js          # 默认模式：检查当前环境配置完整度与代码/数据健康度
 *   node scripts/preflight_prod.js --prod   # 公网严查模式：按线上生产红线阻断高危项（如本人足迹未关、缺核心密钥、本地回调等）
 *
 * 安全铁律：
 *   严禁在终端、日志或任何输出中打印真实密钥明文（仅输出 SET (len=N) 或 EMPTY）。
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const APP_ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(APP_ROOT, 'data');
const SRC_DIR = path.join(APP_ROOT, 'src');
const KANSHAN_DIR = path.join(APP_ROOT, 'public', 'assets', 'kanshan');
const ENV_PATH = path.join(APP_ROOT, '.env');

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log('用法: node scripts/preflight_prod.js [--prod]');
  process.exit(0);
}

const IS_PROD = process.argv.includes('--prod');

// 与 src/server.js 一致：仅在外部环境变量未显式注入时加载本地 .env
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

let passCount = 0;
let warnCount = 0;
let failCount = 0;

function pass(msg) {
  passCount += 1;
  console.log(`  [PASS] ${msg}`);
}

function warn(msg) {
  warnCount += 1;
  console.log(`  [WARN] ${msg}`);
}

function fail(msg) {
  failCount += 1;
  console.log(`  [FAIL] ${msg}`);
}

/**
 * 密钥脱敏状态：只输出布尔状态与长度，绝不输出任何明文字符
 */
function secretStatus(raw) {
  const val = String(raw || '').trim();
  return val.length > 0 ? `SET (len=${val.length})` : 'EMPTY';
}

/**
 * 安全展示 URL（剥离可能误填的账号密码、Query 参数与 Hash）
 */
function safeUrlDisplay(raw) {
  const val = String(raw || '').trim();
  if (!val) return 'EMPTY';
  try {
    const u = new URL(val);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch (_e) {
    return '<INVALID_URL_FORMAT>';
  }
}

function isValidZhihuUrl(raw) {
  const val = String(raw || '').trim();
  if (!val) return false;
  try {
    const u = new URL(val);
    return u.protocol === 'https:' && (u.hostname === 'zhihu.com' || u.hostname.endsWith('.zhihu.com'));
  } catch (_e) {
    return false;
  }
}

function isLocalOrPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return (
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '[::1]' ||
    h.startsWith('127.') ||
    h.startsWith('10.') ||
    h.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    h.endsWith('.local')
  );
}

function collectJsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectJsFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out;
}

function checkGitAndIgnoreRules() {
  console.log('\n1. Git 与容器打包防泄密护栏');
  const gitignorePath = path.join(APP_ROOT, '.gitignore');
  if (!fs.existsSync(gitignorePath)) {
    fail('.gitignore 文件不存在！');
  } else {
    const rules = fs
      .readFileSync(gitignorePath, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/\\/g, '/').replace(/^\/+/, ''))
      .filter((l) => l && !l.startsWith('#'));

    const hasEnvRule = rules.includes('.env') || rules.includes('*.env');
    const hasStoreRule = rules.includes('data/runtime_store.json') || rules.includes('runtime_store.json');

    if (hasEnvRule && hasStoreRule) {
      pass('.gitignore 已包含 .env 与 data/runtime_store.json 忽略规则');
    } else {
      fail(`.gitignore 缺少关键忽略项（.env=${hasEnvRule}, data/runtime_store.json=${hasStoreRule}）`);
    }
  }

  const dockerignorePath = path.join(APP_ROOT, '.dockerignore');
  if (!fs.existsSync(dockerignorePath)) {
    warn('.dockerignore 文件不存在，构建 Docker 镜像前建议补齐');
  } else {
    const drules = fs
      .readFileSync(dockerignorePath, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/\\/g, '/').replace(/^\/+/, ''))
      .filter((l) => l && !l.startsWith('#'));
    const requiredDockerIgnores = ['.git', '.env', '.env.*', 'node_modules', 'data/runtime_store.json', 'data/eval_*.json', '*.log'];
    const missing = requiredDockerIgnores.filter((item) => !drules.includes(item));
    if (missing.length === 0) {
      pass('.dockerignore 已完整排除 .git / .env* / node_modules / runtime_store / eval_* / *.log');
    } else {
      fail(`.dockerignore 缺少必要排除规则: ${missing.join(', ')}`);
    }
  }

  const gitDir = path.join(APP_ROOT, '.git');
  if (fs.existsSync(gitDir)) {
    try {
      const tracked = execFileSync('git', ['ls-files'], { cwd: APP_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
        .split(/\r?\n/)
        .map((s) => s.trim().replace(/\\/g, '/'))
        .filter(Boolean);

      const leakedEnv = tracked.filter(
        (f) => f === '.env' || f.endsWith('/.env') || (/^\.env\..+/.test(path.basename(f)) && path.basename(f) !== '.env.example')
      );
      const leakedStore = tracked.filter((f) => f === 'data/runtime_store.json');

      if (leakedEnv.length > 0) {
        fail(`Git 正在跟踪敏感环境文件: ${leakedEnv.join(', ')}！请立即执行 git rm --cached <file>`);
      } else if (leakedStore.length > 0) {
        fail('Git 正在跟踪运行期文件 data/runtime_store.json！请执行 git rm --cached data/runtime_store.json');
      } else {
        pass(`git ls-files 核验通过（共 ${tracked.length} 个跟踪文件，绝无 .env 或 runtime_store.json 混入）`);
      }
    } catch (err) {
      warn(`无法执行 git ls-files（${err.message.split('\n')[0]}），请手动确认 .env 未入库`);
    }
  } else if (IS_PROD && fs.existsSync(ENV_PATH)) {
    warn('当前无 .git 目录（疑似容器环境），检测到本地存在 .env 文件；请确认非镜像构建期误打入');
  } else {
    pass('容器独立运行环境（无 .git 目录，且未残留本地 .env 文件）');
  }
}

function checkDevFootprintSafetyLock() {
  console.log('\n2. 开发者私人足迹安全锁 (ZHIHU_DEV_SELF_FOOTPRINT)');
  const rawVal = String(process.env.ZHIHU_DEV_SELF_FOOTPRINT || '').trim().toLowerCase();
  const isClosed = rawVal === '' || rawVal === '0' || rawVal === 'false' || rawVal === 'off';
  if (isClosed) {
    pass('ZHIHU_DEV_SELF_FOOTPRINT 已安全关闭（/api/auth/dev-self 锁定返回 404）');
  } else if (IS_PROD) {
    fail(
      'ZHIHU_DEV_SELF_FOOTPRINT 未关闭！公网开启会让任意访客通过 /api/auth/dev-self 读取开发者本人私人收藏夹与关注列表，必须清空或设为 0'
    );
  } else {
    warn(
      'ZHIHU_DEV_SELF_FOOTPRINT 当前处于开启调试态（本机可用本人足迹）；上线公网前必须清空或设为 0，否则会泄露开发者私人收藏夹'
    );
  }
}

function checkShippedDataAndAssets() {
  console.log('\n3. 随包核心数据与刘看山素材完整性');

  // 3.1 crossroads_exclude.json & crossroads.json
  const excludePath = path.join(DATA_DIR, 'crossroads_exclude.json');
  const crossroadsPath = path.join(DATA_DIR, 'crossroads.json');
  if (!fs.existsSync(excludePath)) {
    fail('缺少随包剔除名单 data/crossroads_exclude.json（会导致 src/crossroads_filter.js 启动报错）');
  } else if (!fs.existsSync(crossroadsPath)) {
    fail('缺少随包路口库 data/crossroads.json');
  } else {
    try {
      const { loadCrossroads } = require('../src/crossroads');
      const { byId, catalog } = loadCrossroads(crossroadsPath);
      const issues = [];
      let totalTravelers = 0;

      if (catalog.length < 11) {
        issues.push(`上架路口数仅 ${catalog.length} 个（要求 ≥ 11）`);
      }

      for (const item of catalog) {
        const row = byId.get(item.id);
        if (!row || !Array.isArray(row.travelers) || row.travelers.length === 0) {
          issues.push(`路口 [${item.id}] 缺少有效 travelers`);
          continue;
        }
        totalTravelers += row.travelers.length;

        row.travelers.forEach((t, idx) => {
          if (!isValidZhihuUrl(t.url)) {
            issues.push(`路口 [${item.id}] travelers[${idx}] URL 非法知乎链接`);
          }
          if (typeof t.outcome !== 'string' || !t.outcome.trim()) {
            issues.push(`路口 [${item.id}] travelers[${idx}] outcome 为空`);
          }
        });

        const fi = row.step ? row.step.fromIndex : -1;
        if (!row.step || !String(row.step.text || '').trim()) {
          issues.push(`路口 [${item.id}] step.text 为空`);
        } else if (!Number.isInteger(fi) || fi < 0 || fi >= row.travelers.length || !row.travelers[fi]) {
          issues.push(`路口 [${item.id}] step.fromIndex (${fi}) 未指向有效 travelers 条目`);
        } else if (row.step.sourceUrl && row.travelers[fi].url !== row.step.sourceUrl) {
          issues.push(`路口 [${item.id}] step.sourceUrl 与 travelers[fromIndex].url 不一致`);
        }
      }

      if (issues.length > 0) {
        fail(`data/crossroads.json 校验未通过: ${issues.slice(0, 5).join('；')}${issues.length > 5 ? `（共 ${issues.length} 处）` : ''}`);
      } else {
        pass(
          `data/crossroads.json 核验通过：上架 ${catalog.length} 个路口（≥11），共 ${totalTravelers} 位过来人，URL / outcome / step.fromIndex 全部合法`
        );
      }
    } catch (err) {
      fail(`加载 data/crossroads.json 失败: ${err.message}`);
    }
  }

  // 3.2 preset_cache.json
  const presetPath = path.join(DATA_DIR, 'preset_cache.json');
  if (!fs.existsSync(presetPath)) {
    fail('缺少预计算缓存 data/preset_cache.json');
  } else {
    try {
      const { PRESET_SHOWCASES, PARTNER_PRESETS } = require('../src/adapters/zhihu/presets');
      const parsed = JSON.parse(fs.readFileSync(presetPath, 'utf8'));
      const presetsMap = parsed && parsed.presets ? parsed.presets : {};
      const missingShowcases = PRESET_SHOWCASES.map((p) => p.id).filter((id) => {
        const p = presetsMap[id];
        return (
          !p ||
          !p.diagnosis ||
          !String(p.diagnosis.headline || '').trim() ||
          !Array.isArray(p.prescriptions) ||
          p.prescriptions.length === 0 ||
          !p.step ||
          !String(p.step.text || '').trim()
        );
      });
      const hasPartner = PARTNER_PRESETS.every((p) => Boolean(presetsMap[p.id]));

      if (missingShowcases.length > 0) {
        fail(`data/preset_cache.json 缺少或残缺预设: ${missingShowcases.join(', ')}`);
      } else {
        pass(
          `data/preset_cache.json 核验通过：${PRESET_SHOWCASES.length} 个核心预设齐全秒开${hasPartner ? '（含合盘示例搭档）' : ''}`
        );
      }
    } catch (err) {
      fail(`解析 data/preset_cache.json 失败: ${err.message}`);
    }
  }

  // 3.3 voices_pool.json
  const poolPath = path.join(DATA_DIR, 'voices_pool.json');
  if (!fs.existsSync(poolPath)) {
    fail('缺少离线兜底回答池 data/voices_pool.json');
  } else {
    try {
      const parsed = JSON.parse(fs.readFileSync(poolPath, 'utf8'));
      const byStrength = parsed && parsed.byStrength && typeof parsed.byStrength === 'object' ? parsed.byStrength : {};
      const strengthKeys = Object.keys(byStrength);
      let answerCount = 0;
      let badUrlCount = 0;
      for (const k of strengthKeys) {
        const arr = Array.isArray(byStrength[k]) ? byStrength[k] : [];
        answerCount += arr.length;
        for (const item of arr) {
          if (!isValidZhihuUrl(item.url)) badUrlCount += 1;
        }
      }
      if (strengthKeys.length === 0 || answerCount === 0) {
        fail('data/voices_pool.json 为空，断网/限流时无法提供真实回答兜底');
      } else if (badUrlCount > 0) {
        fail(`data/voices_pool.json 存在 ${badUrlCount} 条非法知乎 URL`);
      } else {
        pass(`data/voices_pool.json 核验通过：覆盖 ${strengthKeys.length} 项优势、共 ${answerCount} 条真实知乎回答缓存`);
      }
    } catch (err) {
      fail(`解析 data/voices_pool.json 失败: ${err.message}`);
    }
  }

  // 3.4 public/assets/kanshan/ 6 个 GIF
  const requiredGifs = ['coding.gif', 'dribble.gif', 'idle.gif', 'sleepy.gif', 'wander.gif', 'wave.gif'];
  if (!fs.existsSync(KANSHAN_DIR)) {
    fail('缺少刘看山素材目录 public/assets/kanshan/');
  } else {
    const badGifs = [];
    let totalBytes = 0;
    for (const name of requiredGifs) {
      const p = path.join(KANSHAN_DIR, name);
      if (!fs.existsSync(p)) {
        badGifs.push(`${name} (缺失)`);
        continue;
      }
      const st = fs.statSync(p);
      if (!st.isFile() || st.size === 0) {
        badGifs.push(`${name} (空文件)`);
        continue;
      }
      const fd = fs.openSync(p, 'r');
      const header = Buffer.alloc(6);
      fs.readSync(fd, header, 0, 6, 0);
      fs.closeSync(fd);
      const sig = header.toString('ascii');
      if (sig !== 'GIF87a' && sig !== 'GIF89a') {
        badGifs.push(`${name} (非合法 GIF 文件头)`);
        continue;
      }
      totalBytes += st.size;
    }

    if (badGifs.length > 0) {
      fail(`public/assets/kanshan/ GIF 校验失败: ${badGifs.join(', ')}`);
    } else {
      pass(
        `public/assets/kanshan/ 6 枚官方动态 GIF 全部存在且非空（合计 ${(totalBytes / (1024 * 1024)).toFixed(2)} MiB）`
      );
    }
  }
}

function checkEnvAndRateLimits() {
  console.log('\n4. 环境变量凭证与防刷爆账单阈值（密钥脱敏，绝不回显明文）');

  // 4.1 ZHIHU_ACCESS_SECRET
  const zhihuSecret = String(process.env.ZHIHU_ACCESS_SECRET || '').trim();
  if (zhihuSecret.length > 0) {
    pass(`ZHIHU_ACCESS_SECRET: ${secretStatus(zhihuSecret)}`);
  } else if (IS_PROD) {
    fail(`ZHIHU_ACCESS_SECRET: ${secretStatus(zhihuSecret)}（公网生产模式必填，否则实时检索与 OAuth 足迹不可用）`);
  } else {
    warn(`ZHIHU_ACCESS_SECRET: ${secretStatus(zhihuSecret)}（未设置时将降级使用随包真实回答池）`);
  }

  // 4.2 LLM_API_KEY
  const llmKey = String(process.env.LLM_API_KEY || '').trim();
  const llmBase = safeUrlDisplay(process.env.LLM_API_BASE_URL || 'https://api.deepseek.com/v1');
  const llmModel = String(process.env.LLM_MODEL || 'deepseek-chat').trim();
  if (llmKey.length > 0) {
    pass(`LLM_API_KEY: ${secretStatus(llmKey)} | 接口=${llmBase} | 模型=${llmModel}`);
  } else if (IS_PROD) {
    fail(`LLM_API_KEY: ${secretStatus(llmKey)}（公网生产模式必填，否则自由输入将退回规则引擎）`);
  } else {
    warn(`LLM_API_KEY: ${secretStatus(llmKey)}（未设置时自由输入将退回规则引擎）`);
  }

  // 4.3 MAX_LLM_CALLS_PER_IP_PER_DAY & MAX_LLM_CALLS_PER_DAY
  const rawPerIp = process.env.MAX_LLM_CALLS_PER_IP_PER_DAY;
  const rawPerDay = process.env.MAX_LLM_CALLS_PER_DAY;
  const maxPerIp = rawPerIp === undefined || String(rawPerIp).trim() === '' ? 60 : Number(rawPerIp);
  const maxPerDay = rawPerDay === undefined || String(rawPerDay).trim() === '' ? 3000 : Number(rawPerDay);

  if (!Number.isFinite(maxPerIp) || maxPerIp <= 0 || !Number.isFinite(maxPerDay) || maxPerDay <= 0) {
    fail(
      `大模型限流阈值非法: MAX_LLM_CALLS_PER_IP_PER_DAY=${rawPerIp}, MAX_LLM_CALLS_PER_DAY=${rawPerDay}（必须为正整数）`
    );
  } else if (maxPerIp > maxPerDay) {
    warn(`单 IP 日限额 (${maxPerIp}) 大于全局日上限 (${maxPerDay})，请核对配置`);
  } else if (maxPerIp > 30 || maxPerDay > 1000) {
    warn(
      `账单防刷提醒: 当前 MAX_LLM_CALLS_PER_IP_PER_DAY=${maxPerIp}（建议 ≤30），MAX_LLM_CALLS_PER_DAY=${maxPerDay}（建议 ≤1000）。线上 Token 费用自理，公网部署建议收紧至 30 / 800 并设好平台余额上限`
    );
  } else {
    pass(`账单防刷限流阈值合理: 单 IP ≤ ${maxPerIp} 次/日，全局 ≤ ${maxPerDay} 次/日`);
  }

  // 4.4 知乎 OAuth 凭证与回调地址检查
  const oauthId = String(process.env.ZHIHU_OAUTH_APP_ID || '').trim();
  const oauthKey = String(process.env.ZHIHU_OAUTH_APP_KEY || '').trim();
  const redirectUri = String(process.env.ZHIHU_OAUTH_REDIRECT_URI || '').trim();
  const hasAnyOAuthSecret = oauthId.length > 0 || oauthKey.length > 0;
  const hasFullOAuth = oauthId.length > 0 && oauthKey.length > 0 && redirectUri.length > 0;

  if (hasAnyOAuthSecret && !hasFullOAuth) {
    fail(
      `知乎 OAuth 配置残缺: APP_ID=${secretStatus(oauthId)}, APP_KEY=${secretStatus(oauthKey)}, REDIRECT_URI=${safeUrlDisplay(redirectUri)}`
    );
  } else if (hasFullOAuth) {
    let parsedRedirect = null;
    try {
      parsedRedirect = new URL(redirectUri);
    } catch (_e) {
      parsedRedirect = null;
    }

    if (!parsedRedirect) {
      fail('ZHIHU_OAUTH_REDIRECT_URI 不是合法的 URL 格式');
    } else if (parsedRedirect.pathname !== '/api/auth/zhihu/callback') {
      fail(
        `ZHIHU_OAUTH_REDIRECT_URI 路径错误 (${parsedRedirect.pathname})，必须精确为 /api/auth/zhihu/callback`
      );
    } else if (parsedRedirect.protocol !== 'https:' || isLocalOrPrivateHost(parsedRedirect.hostname)) {
      const msg = `已启用真实知乎 OAuth (APP_ID=${secretStatus(oauthId)}, APP_KEY=${secretStatus(oauthKey)})，但回调地址为非公网 HTTPS (${safeUrlDisplay(redirectUri)})`;
      if (IS_PROD) {
        fail(`${msg}！线上必须改为 https://<公网域名>/api/auth/zhihu/callback`);
      } else {
        warn(`${msg}；上线公网前请改为 https://<公网域名>/api/auth/zhihu/callback`);
      }
    } else {
      pass(
        `知乎真实 OAuth 就绪: APP_ID=${secretStatus(oauthId)}, APP_KEY=${secretStatus(oauthKey)}, REDIRECT_URI=${safeUrlDisplay(redirectUri)}`
      );
    }
  } else {
    warn(
      `知乎真实 OAuth 暂未启用 (APP_ID=${secretStatus(oauthId)}, APP_KEY=${secretStatus(oauthKey)})：当前自动提供模拟足迹；12.05 10:00 建项领凭证后请回填，并将 ZHIHU_OAUTH_REDIRECT_URI 设为 https://<公网域名>/api/auth/zhihu/callback`
    );
  }

  // 4.5 参赛皮肤检查
  const theme = String(process.env.APP_THEME || 'kanshan').trim();
  if (theme === 'kanshan') {
    pass('APP_THEME=kanshan（参赛皮肤已启用，刘看山陪跑素材正常展示）');
  } else {
    warn(`APP_THEME=${theme}（非 kanshan 参赛皮肤，刘看山元素将被隐藏；赛期建议保持 kanshan）`);
  }
}

function checkSourceSyntax() {
  console.log('\n5. 核心源码语法解析校验 (src/**/*.js)');
  if (!fs.existsSync(SRC_DIR)) {
    fail('未找到 src/ 目录！');
    return;
  }

  const jsFiles = collectJsFiles(SRC_DIR);
  const syntaxErrors = [];

  for (const file of jsFiles) {
    try {
      execFileSync(process.execPath, ['--check', file], { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      const rel = path.relative(APP_ROOT, file).replace(/\\/g, '/');
      const stderr = String(err.stderr || err.message || '').trim().split(/\r?\n/)[0];
      syntaxErrors.push(`${rel}: ${stderr}`);
    }
  }

  if (syntaxErrors.length > 0) {
    fail(`源码语法校验失败:\n    - ${syntaxErrors.join('\n    - ')}`);
  } else {
    pass(`src/ 下全部 ${jsFiles.length} 个 .js 源码文件通过 Node (${process.version}) 语法解析校验`);
  }
}

function main() {
  const modeLabel = IS_PROD ? 'PROD 公网生产严查模式 (--prod)' : 'DEFAULT 本地/预检模式';
  console.log('================================================================');
  console.log(`《知势 ActionLens》上线前安全自检 | 模式: ${modeLabel}`);
  console.log(`Node: ${process.version} | 项目根目录: ${APP_ROOT}`);
  console.log('================================================================');

  checkGitAndIgnoreRules();
  checkDevFootprintSafetyLock();
  checkShippedDataAndAssets();
  checkEnvAndRateLimits();
  checkSourceSyntax();

  console.log('\n----------------------------------------------------------------');
  console.log(`自检汇总: ${passCount} PASS | ${warnCount} WARN | ${failCount} FAIL`);
  if (failCount > 0) {
    console.log('结论: ❌ 存在阻断项 [FAIL]，请按上方提示逐条修复后再发布上线！');
    console.log('----------------------------------------------------------------');
    process.exitCode = 1;
  } else if (warnCount > 0) {
    console.log('结论: ⚠️ 核心检查通过（0 FAIL），上线公网前请逐条核对上方 [WARN] 提醒。');
    console.log('----------------------------------------------------------------');
    process.exitCode = 0;
  } else {
    console.log('结论: ✅ 全项绿灯通过，可安全发布上线！');
    console.log('----------------------------------------------------------------');
    process.exitCode = 0;
  }
}

main();
