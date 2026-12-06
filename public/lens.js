/*
 * ActionLens front end — scene director + report renderer.
 * Talks only to the same-origin JSON API in src/server.js.
 *
 * Flow: portal → focus (one sentence, or claim a moment) → develop → report.
 * The report arrives in two beats: the reading first, then real Zhihu voices
 * and tonight's step, which fill in while the user is still reading.
 */
(function () {
  'use strict';

  // ── tiny helpers ────────────────────────────────
  var $ = function (id) { return document.getElementById(id); };
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
  function marked(s) { return esc(s).replace(/【([^】]+)】/g, '<mark>$1</mark>'); }
  function quoted(s) { return esc(s).replace(/「([^」]+)」/g, '<mark>「$1」</mark>'); }
  function stripMock(name) { return String(name || '').replace(/（模拟知乎足迹）$/, ''); }
  function safeUrl(u) { return /^https?:\/\//i.test(String(u || '')) ? String(u) : '#'; }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function dateStr(ts) { var d = new Date(ts || Date.now()); return d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate()); }
  function fmtVotes(n) { n = Number(n) || 0; return n >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万' : String(n); }
  function clip(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  async function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', credentials: 'same-origin', headers: {} };
    if (opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    var res = await fetch(path, init);
    var data = await res.json().catch(function () { return { ok: false, error: '服务返回了无法解析的内容' }; });
    if (!res.ok || data.ok === false) throw new Error(data.error || '请求失败（' + res.status + '）');
    return data;
  }

  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-on'); }, 2800);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_e) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (_e2) { ok = false; }
      ta.remove();
      return ok;
    }
  }

  // ── state ───────────────────────────────────────
  var S = {
    config: null,
    theme: null,
    user: null,
    inviter: null,
    slice: null,
    scene: 'voice',
    partnerCache: {},
    developing: false,
    stepReady: false,
    nickname: '',
  };

  var field = new window.LightField($('field'));
  field.attach($('roadTags'), $('walkHud'));
  // A road name on the portal is a way in: a ready-made crossroad opens at once,
  // an example sentence is typed into the box for the visitor to edit.
  field.onPick = function (_i, ex) {
    if (S.scene !== 'portal' || !S.config || !ex) return;
    if (ex.id) { field.walkRoad(_i); develop({ crossroadId: ex.id }); return; }
    go('voice', { focus: 'voiceInput' }).then(function () { typeIn(ex.sentence); });
  };
  window.addEventListener('scroll', function () { if (S.scene === 'report') field.setScroll(window.scrollY); }, { passive: true });

  var FIELD_MODE = { portal: 'portal', voice: 'flow', develop: 'develop', ask: 'flow', safety: 'flow', report: 'report' };
  var STEP = { portal: -1, voice: 0, develop: 1, ask: 1, safety: 1, report: 2 };

  var DEMO_PARTNERS = [
    { key: 'builder', name: '行动派猛人', note: '先跑通再说', body: { presetId: 'partner_builder', nickname: '行动派猛人', ignoreSession: true } },
    { key: 'empath', name: '高共情搭子', note: '总在接住别人', body: { presetId: 'preset_empath', nickname: '高共情搭子', ignoreSession: true } },
    { key: 'twin', name: '同款审慎派', note: '和你一样想很多', body: { presetId: 'preset_collector', nickname: '同款审慎派', ignoreSession: true } },
  ];

  // ── scene director ──────────────────────────────
  function updateProgress(name) {
    var idx = STEP[name];
    var items = document.querySelectorAll('#progress li');
    for (var i = 0; i < items.length; i++) {
      items[i].classList.toggle('is-on', i === idx);
      items[i].classList.toggle('is-done', idx > i);
    }
  }

  function go(name, opts) {
    opts = opts || {};
    if (name === 'portal') name = 'voice';           // the home page is the question itself
    if (name === 'voice' && S.scene === 'portal') opts.force = true;
    if (name === S.scene && !opts.force) return Promise.resolve();
    var from = $('scene-' + S.scene);
    var to = $('scene-' + name);
    var leaving = from && from !== to && !from.hidden;
    S.scene = name;
    document.body.dataset.scene = name;
    field.setMode(FIELD_MODE[name]);
    updateProgress(name);
    if (leaving && !opts.instant) from.classList.add('is-out');
    return wait(leaving && !opts.instant ? 440 : 0).then(function () {
      if (leaving) {
        from.hidden = true;
        from.classList.remove('is-out', 'is-in');
      }
      to.hidden = false;
      to.classList.remove('is-in');
      var rise = to.querySelectorAll('[data-rise]');
      for (var i = 0; i < rise.length; i++) rise[i].style.setProperty('--i', i);
      void to.offsetWidth; // restart transitions
      to.classList.add('is-in');
      try { window.scrollTo({ top: 0, behavior: 'instant' }); } catch (_e) { window.scrollTo(0, 0); }
      if (opts.focus) {
        setTimeout(function () { var f = $(opts.focus); if (f) f.focus({ preventScroll: true }); }, 520);
      }
    });
  }

  // ── boot ────────────────────────────────────────
  async function init() {
    bindStatic();
    go('portal', { force: true, instant: true });
    var params = new URLSearchParams(location.search);
    try {
      S.config = await api('/api/config');
    } catch (err) {
      toast('配置加载失败，请刷新重试');
      return;
    }
    S.theme = S.config.theme || {};
    S.user = S.config.currentUser || null;
    applyTheme();
    renderMoments();
    if ((S.config.crossroads || []).length) {
      field.setExamples(S.config.crossroads.map(function (c) { return { id: c.id, roads: c.roads, sentence: c.sentence }; }));
    }
    loadLeaning();
    renderFootprintBtn();

    var invite = params.get('invite');
    if (invite) loadInviter(invite);
    handleOAuthParams(params);
  }

  function applyTheme() {
    var t = S.theme;
    document.title = (t.appTitle || '知势 ActionLens');
    $('portalFoot').textContent = t.badgeText || '';
    $('compliance').textContent = t.ipComplianceNote || '';
    $('footprintBtn').hidden = !t.enableZhihuOAuth;
    var max = S.config.maxInputChars || 180;
    $('voiceInput').maxLength = max;
    $('voiceCount').textContent = '0 / ' + max;
    if (t.shareCircleUrl) {
      $('circleLink').href = t.shareCircleUrl;
      $('circleLink').hidden = false;
    }
  }

  function handleOAuthParams(params) {
    var changed = false;
    if (params.has('oauth_success')) { toast('知乎足迹已连接，会作为旁证一起参与判断'); params.delete('oauth_success'); changed = true; }
    if (params.has('oauth_error')) { toast('知乎授权没有完成，可以先不连接，直接说一句'); params.delete('oauth_error'); changed = true; }
    if (params.has('oauth_notice')) {
      params.delete('oauth_notice'); changed = true;
      toast('真实知乎授权暂未开放，可以先用示例足迹');
      setTimeout(openAuth, 400);
    }
    if (changed) {
      var q = params.toString();
      history.replaceState(null, '', location.pathname + (q ? '?' + q : ''));
    }
  }

  function loadInviter(id) {
    return api('/api/slice/' + encodeURIComponent(id)).then(function (data) {
      S.inviter = data.inviter;
      var el = $('portalInvite');
      el.textContent = '「' + S.inviter.ownerName + '」站在「' + S.inviter.archetypeTitle + '」· 邀你一起看';
      el.hidden = false;
    }).catch(function () {
      toast('这条邀请已过期，你仍然可以先显影一张自己的');
    });
  }

  // ── static bindings ─────────────────────────────
  function bindStatic() {
    $('enterBtn').addEventListener('click', function () {
      if (!S.config) { toast('正在连接服务，请稍候'); return; }
      go('voice', { focus: 'voiceInput' });
    });
    $('brandBtn').addEventListener('click', function () { if (!S.developing) go('portal'); });
    $('footprintBtn').addEventListener('click', openAuth);

    document.addEventListener('keydown', function (e) {
      if (S.scene === 'portal' && S.config && e.key === 'Enter' && (document.activeElement === document.body || !document.activeElement)) {
        go('voice', { focus: 'voiceInput' });
      }
    });

    document.querySelectorAll('[data-back]').forEach(function (b) {
      b.addEventListener('click', function () { go(b.getAttribute('data-back')); });
    });

    $('homeChips').addEventListener('click', function (e) {
      if (e.target.closest('#homeMore')) { var c = $('claim'); c.hidden = !c.hidden; if (!c.hidden) c.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' }); return; }
      var chip = e.target.closest('.home-chip');
      if (chip) develop({ crossroadId: chip.getAttribute('data-crossroad') });
    });
    kanshan.init();
    $('moments').addEventListener('click', function (e) {
      var card = e.target.closest('.moment, .xroad');
      if (!card) return;
      if (card.getAttribute('data-crossroad')) develop({ crossroadId: card.getAttribute('data-crossroad') });
      else develop({ presetId: card.getAttribute('data-preset') });
    });

    var voice = $('voiceInput');
    voice.addEventListener('input', onVoiceInput);
    voice.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submitVoice(); }
    });
    $('developBtn').addEventListener('click', submitVoice);
    $('askForm').addEventListener('change', function () { $('askGo').disabled = askAnswers().length < ((S.clarify || {}).questions || []).length; });
    $('askForm').addEventListener('submit', function (e) { e.preventDefault(); submitAsk(false); });
    $('askSkip').addEventListener('click', function () { submitAsk(true); });
    $('cond').addEventListener('click', onCondClick);
    $('nearest').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-crossroad]');
      if (btn) develop({ crossroadId: btn.getAttribute('data-crossroad') });
    });
    $('borrow').addEventListener('click', onBorrowClick);

    // report
    // Pointing at a road lights it everywhere: the fork, its lane, the field behind.
    function lightRoad(i) {
      field.highlight(i);
      $('scene-report').setAttribute('data-lit', i >= 0 ? String(i) : '');
    }
    function roadOf(e) { var el = e.target.closest && e.target.closest('[data-road]'); return el ? Number(el.getAttribute('data-road')) : -1; }
    ['fork', 'voices'].forEach(function (id) {
      $(id).addEventListener('pointerover', function (e) { lightRoad(roadOf(e)); });
      $(id).addEventListener('pointerleave', function () { lightRoad(-1); });
      $(id).addEventListener('focusin', function (e) { lightRoad(roadOf(e)); });
      $(id).addEventListener('focusout', function () { lightRoad(-1); });
    });
    function jumpToLane(e) {
      var road = e.target.closest('.fork-road');
      if (!road || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      var lane = document.querySelector('.lane[data-road="' + road.getAttribute('data-road') + '"]') || $('ch-voices');
      lane.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    }
    $('travFilter').addEventListener('click', onFilterClick);
    $('voices').addEventListener('click', function (e) {
      var b = e.target.closest('[data-more]');
      if (!b) return;
      var lane = b.closest('.lane');
      lane.classList.remove('is-folded');
      observeReveal(lane);
      b.remove();
    });
    $('giveBack').addEventListener('click', function (e) { if (e.target.closest('[data-action="ics"]')) downloadIcs(); });
    $('fork').addEventListener('click', jumpToLane);
    $('fork').addEventListener('keydown', jumpToLane);
    $('timerBtn').addEventListener('click', toggleTimer);
    $('doneBtn').addEventListener('click', openReceiptForm);
    $('receiptOpen').addEventListener('click', openReceiptForm);
    $('receiptForm').addEventListener('submit', submitReceipt);
    $('savePng').addEventListener('click', savePng);
    $('copyManual').addEventListener('click', async function () {
      var ok = await copyText(receiptText());
      toast(ok ? '已复制，可以直接贴成一条知乎想法' : '复制失败，请手动选择文字');
    });
    $('copyInvite').addEventListener('click', async function () {
      var ok = await copyText(inviteUrl());
      toast(ok ? '邀请链接已复制，发给你想放在一起看的人' : '复制失败，请手动复制链接');
    });
    $('partners').addEventListener('click', function (e) {
      var b = e.target.closest('.partner');
      if (b) runDemoPartner(b);
    });
    $('matchPill').addEventListener('click', function () {
      $('matchPill').hidden = true;
      $('ch-dual').hidden = false;
      $('ch-dual').open = true;
      $('ch-dual').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    });
    $('restartBtn').addEventListener('click', function () {
      $('voiceInput').value = '';
      onVoiceInput();
      go('voice', { focus: 'voiceInput' });
    });
    bindManualTilt();
  }

  // ── focus: moments (presets) ────────────────────
  function renderMoments() {
    var lib = S.config.crossroads || [];
    if (lib.length) {
      // Ready-made crossroads: real travelers already found for every road.
      // A ledger of forks: every road drawn as a branch, every traveler a lantern on it.
      var people = 0;
      $('moments').className = 'xroads';
      $('moments').innerHTML = lib.map(function (c) {
        var counts = c.counts || [];
        people += counts.reduce(function (a, b) { return a + b; }, 0);
        var roads = (c.roads || []).slice(0, 2);
        return '<button type="button" class="xroad" data-crossroad="' + esc(c.id) + '" aria-label="' + esc(roads.join(' 还是 ')) + '">' +
          '<svg class="xr-fork" viewBox="0 0 46 64" aria-hidden="true"><path d="M0 32H12C24 32 26 14 46 14"/><path d="M12 32C24 32 26 50 46 50"/><circle cx="12" cy="32" r="2.4"/></svg>' +
          '<span class="xr-roads">' + roads.map(function (r, k) {
            var n = counts[k] || 0;
            return '<span class="xr-road r' + k + '"><b>' + esc(r) + '</b><i class="xr-lamps" style="--n:' + Math.min(30, n) + '"></i><em>' + n + '</em></span>';
          }).join('') + '</span>' +
          '<span class="xr-go" aria-hidden="true">→</span>' +
          '</button>';
      }).join('');
      $('claimCount').textContent = lib.length + ' 个路口 · ' + people + ' 位走过的人';
      $('homeChips').innerHTML = lib.slice(0, 4).map(function (c) {
        return '<button type="button" class="home-chip" data-crossroad="' + esc(c.id) + '">' + esc((c.roads || []).slice(0, 2).join(' / ')) + '</button>';
      }).join('<i aria-hidden="true"></i>') + '<button type="button" class="home-more" id="homeMore">全部 ' + lib.length + ' 个路口</button>';
      return;
    }
    $('moments').innerHTML = (S.config.presets || []).map(function (p, i) {
      var label = String(p.badge || '').split('·').pop().trim();
      return '<button type="button" class="moment" data-preset="' + esc(p.id) + '">' +
        '<span class="moment-no">' + pad2(i + 1) + '</span>' +
        '<span class="moment-badge">' + esc(label) + '</span>' +
        '<span class="moment-title">' + esc(p.title) + '</span>' +
        '<span class="moment-go"><span>认领这一幕</span><span aria-hidden="true">→</span></span>' +
        '</button>';
    }).join('');
  }

  // ── Liu Kanshan keeps you company on the home page ──
  var kanshan = (function () {
    var img, say, t1 = 0, t2 = 0, mood = '';
    function set(gif, line) {
      if (!img) return;
      if (mood !== gif) { mood = gif; img.src = '/assets/kanshan/' + gif + '.gif'; }
      if (line && say.textContent !== line) { say.classList.remove('is-on'); void say.offsetWidth; say.textContent = line; say.classList.add('is-on'); }
    }
    function rest() { clearTimeout(t2); t2 = setTimeout(function () { set('sleepy', '我先眯一会儿，你想好了叫我'); }, 30000); }
    return {
      init: function () {
        img = $('kanshanImg'); say = $('kanshanSay'); if (!img) return;
        say.classList.add('is-on');
        setTimeout(function () { if (mood === '' || mood === 'wave') set('idle'); }, 2600);
        $('developBtn').addEventListener('mouseenter', function () { if (!$('developBtn').disabled) set('dribble', '走，我们去看看'); });
        rest();
      },
      typing: function (ready) {
        set('coding', ready ? '可以了，点「开始对照」' : '嗯，接着说……');
        clearTimeout(t1); t1 = setTimeout(function () { set('idle'); }, 1600);
        rest();
      }
    };
  })();

  // ── focus: one sentence ─────────────────────────
  function onVoiceInput() {
    var v = $('voiceInput').value;
    var n = v.length;
    kanshan.typing(v.trim().length >= 4);
    var max = (S.config && S.config.maxInputChars) || 180;
    $('voiceCount').textContent = n + ' / ' + max;
    $('voiceMeter').style.width = Math.min(100, (n / max) * 100) + '%';
    var ready = v.trim().length >= 4;
    field.setCharge(Math.min(1, n / 36));
    if (n > lastVoiceLen) field.pulse();          // every stroke sends a light up the road
    lastVoiceLen = n;
    var guess = guessRoads(v);                    // the fork grows out of their own words
    field.setRoads(guess);
    $('developBtn').disabled = !ready;
    $('voiceHint').innerHTML = !ready ? '也可以写上你的顾虑：收入、成长、离家远近、怕后悔……'
      : guess ? '听起来是在「<b>' + esc(guess[0]) + '</b>」和「<b>' + esc(guess[1]) + '</b>」之间。按回车，去找走过的人。'
      : n < 24 ? '可以了。把两边各是什么写出来会更准。' : '够具体了。按回车，去找走过的人。';
  }

  // A quick local guess at the two roads, only to draw the fork while typing.
  // The real reading is done by the model after submit.
  var lastVoiceLen = 0;
  function tidyRoad(s) {
    s = String(s || '').replace(/^(我|是|在|到底|究竟|应该|不知道|纠结|犹豫|该|要|去|选|选择|想|还|就|先)+/, '').replace(/(呢|吗|吧|啊|好)+$/, '');
    return s.length >= 2 ? clip(s, 10) : '';
  }
  function guessRoads(text) {
    var t = String(text || '').replace(/\s+/g, ''), m, a, b;
    var C = '[^，。,.!！?？；;、]';
    if ((m = t.match(new RegExp('(' + C + '{2,14})(?:还是|或者|或是)(' + C + '{2,14})')))) { a = tidyRoad(m[1]); b = tidyRoad(m[2]); }
    else if ((m = t.match(new RegExp('一[家个份条种边]' + '(' + C + '{1,8}?)[，,、]?一[家个份条种边](' + C + '{1,8})')))) { a = tidyRoad(m[1]); b = tidyRoad(m[2]); }
    else if ((m = t.match(new RegExp('(?:要不要|该不该|是否要|是否该|想不想|能不能)(' + C + '{2,12})')))) { a = tidyRoad(m[1]); b = '先不动'; }
    else if ((m = t.match(new RegExp('想(' + C + '{2,10}?)(?:又|但|可|却)')))) { a = tidyRoad(m[1]); b = '先不动'; }
    return a && b && a !== b ? [a, b] : null;
  }

  function submitVoice() {
    var text = $('voiceInput').value.trim();
    if (text.length < 4) return;
    develop({ dilemmaText: text });
  }

  function typeIn(text) {
    var ta = $('voiceInput');
    text = String(text || '').slice(0, 180);
    if (reduced) { ta.value = text; onVoiceInput(); return Promise.resolve(); }
    ta.value = '';
    var i = 0;
    return new Promise(function (resolve) {
      (function step() {
        i += 2;
        ta.value = text.slice(0, i);
        onVoiceInput();
        if (i < text.length) setTimeout(step, 22);
        else { ta.focus({ preventScroll: true }); resolve(); }
      })();
    });
  }

  function renderBorrow() {
    var t = S.theme, html = '';
    if (S.user && t.enableZhihuOAuth) {
      var u = S.user;
      var bits = [];
      if (u.collectionCount) bits.push('近期收藏 ' + u.collectionCount + ' 条');
      if ((u.favlists || []).length) bits.push('收藏夹 ' + u.favlists.length + ' 个');
      if ((u.followees || []).length) bits.push('关注 ' + u.followees.length + ' 位');
      html = '<p class="footprint-note">已连上 <b>' + esc(stripMock(u.fullname)) + '</b> 的知乎收藏夹' +
        '<span>' + esc(bits.join(' · ') || '还没有收藏') + '。报告里会告诉你，这件事你存过什么</span>' +
        (leaningNote() ? '<span class="leaning-note">' + leaningNote() + '</span>' : '') + '</p>';
    } else if (t.enableZhihuOAuth) {
      html = '<button type="button" class="fp-invite" data-action="auth"><i aria-hidden="true"></i>' +
        '<b>连上知乎收藏夹</b><span>看看你为这件事存过什么</span></button>';
    }
    if (false) {
    } else if (!html && t.enableZhihuOAuth && (S.config.mockPersonas || []).length) {
      html = '<span class="borrow-label">或者借一段示例足迹（模拟授权，免密码）</span><div class="borrow-row">' +
        S.config.mockPersonas.map(function (p) {
          return '<button type="button" class="borrow-chip" data-persona="' + esc(p.id) + '">' +
            '<img src="' + esc(p.avatar_path) + '" alt="" loading="lazy" />' + esc(stripMock(p.fullname)) + '</button>';
        }).join('') + '</div>';
    }
    $('borrow').innerHTML = html;
  }

  async function onBorrowClick(e) {
    if (e.target.closest('.fp-invite')) { openAuth(); return; }
    var chip = e.target.closest('.borrow-chip');
    if (!chip) return;
    var pid = chip.getAttribute('data-persona');
    var persona = S.config.mockPersonas.find(function (p) { return p.id === pid; });
    try {
      await mockLogin(pid);
      if (persona) await typeIn(persona.defaultDilemma);
    } catch (err) { toast(err.message); }
  }

  // ── ask: not a choice yet, so ask before looking ─
  function renderAsk() {
    var c = S.clarify;
    $('askSaid').textContent = clip(c.dilemmaText, 120);
    $('askHeadline').innerHTML = quoted(c.headline);
    $('askMech').innerHTML = marked(c.mechanism);
    $('askQs').innerHTML = (c.questions || []).map(function (q, i) {
      return '<fieldset class="ask-q"><legend><span>' + pad2(i + 1) + '</span>' + esc(q.text) + '</legend><div class="ask-opts">' +
        q.options.map(function (o) {
          return '<label class="ask-opt"><input type="radio" name="' + esc(q.id) + '" value="' + esc(o.id) + '"><span>' + esc(o.label) + '</span></label>';
        }).join('') + '</div></fieldset>';
    }).join('');
    $('askGo').disabled = true;
  }
  function askAnswers() {
    return Array.prototype.map.call($('askQs').querySelectorAll('input:checked'), function (i) { return { questionId: i.name, optionId: i.value }; });
  }
  function submitAsk(skip) {
    var c = S.clarify;
    if (!c) return;
    develop(skip ? { clarifyId: c.clarifyId, skip: true } : { clarifyId: c.clarifyId, answers: askAnswers() });
  }

  // ── develop (the ritual) ────────────────────────
  async function develop(body) {
    if (S.developing) return;
    S.developing = true;
    var quick = !!(body.presetId || body.crossroadId || body.clarifyId); // nothing left for the model to read
    var DUR = reduced ? 900 : quick ? 2900 : 22000; // slow path: the field builds while the model reads
    var steps = Array.prototype.slice.call($('developLog').children);
    steps.forEach(function (li) { li.classList.remove('is-on', 'is-done'); });
    $('developPct').textContent = '00';
    $('developNote').hidden = quick;
    $('developFind').hidden = true;
    clearInterval(findTimer);
    if (!quick) {
      // Real search results land in about a second; show them while the model is still reading.
      api('/api/peek', { method: 'POST', body: { dilemmaText: body.dilemmaText } })
        .then(function (d) { if (S.developing) { showFinds(d.count, d.titles || []); field.burst(d.count); } })
        .catch(function () { /* the note alone is fine */ });
    }

    await go('develop');
    field.startDevelop(DUR);
    var raf = 0;
    (function tick() {
      var p = field.developProgress();
      $('developPct').textContent = pad2(Math.floor(p * 99));
      $('developLog').parentNode.style.setProperty('--p', p.toFixed(4));
      var idx = Math.min(steps.length - 1, Math.floor(p * steps.length));
      steps.forEach(function (li, i) { li.classList.toggle('is-done', i < idx); li.classList.toggle('is-on', i === idx); });
      raf = requestAnimationFrame(tick);
    })();

    try {
      var req = api('/api/diagnose', { method: 'POST', body: body });
      var data;
      if (quick) {
        data = (await Promise.all([req, wait(DUR)]))[0];
      } else {
        data = await req;
        field.finishDevelop(reduced ? 1 : 800);
        await wait(reduced ? 0 : 800);
      }
      cancelAnimationFrame(raf);
      $('developPct').textContent = '100';
      steps.forEach(function (li) { li.classList.remove('is-on'); li.classList.add('is-done'); });
      if (data.clarify) {
        S.clarify = data.clarify;
        await flash(function () { renderAsk(); return go('ask', { instant: true }); });
        return;
      }
      S.slice = data.slice;

      if (S.slice.safety) {
        renderSafety(S.slice.safety);
        await go('safety');
        return;
      }
      await flash(function () {
        renderReport();
        return go('report', { instant: true });
      });
      afterReport();
      loadVoices();
    } catch (err) {
      cancelAnimationFrame(raf);
      toast(err.message || '显影失败，请再试一次');
      go('voice');
    } finally {
      S.developing = false;
      clearInterval(findTimer);
    }
  }

  var findTimer = 0;
  function showFinds(count, titles) {
    if (!count) return;
    var el = $('developFind'), i = 0;
    // Each answer found sets off up the road, toward one of the two lights.
    var drift = $('developDrift');
    function paint() {
      if (titles.length && !reduced) {
        var d = document.createElement('span'), side = i % 2 ? 1 : -1;
        d.className = 'drift';
        d.textContent = '《' + clip(titles[i % titles.length], 30) + '》';
        d.style.setProperty('--x0', side * (Math.min(innerWidth * 0.3, 300) + Math.random() * 40) + 'px');
        d.style.setProperty('--x1', side * (Math.min(innerWidth * 0.36, 420) + Math.random() * 60) + 'px');
        drift.appendChild(d);
        setTimeout(function () { d.remove(); }, 6800);
      }
      i += 1;
    }
    el.innerHTML = '<b>已在知乎翻到 <em>' + count + '</em> 段相关的真实回答</b>';
    paint();
    el.hidden = false;
    clearInterval(findTimer);
    if (titles.length) findTimer = setInterval(paint, 1700);
  }

  async function flash(fn) {
    var el = $('flash');
    el.classList.add('is-on');
    await wait(reduced ? 0 : 260);
    await fn();
    await wait(reduced ? 0 : 120);
    el.classList.remove('is-on');
  }

  function renderSafety(s) {
    $('safetyTitle').textContent = s.title;
    $('safetyBody').textContent = s.body;
    $('safetyLines').innerHTML = (s.lines || []).map(function (l) {
      return '<div><dt>' + esc(l.label) + '</dt><dd class="mono">' + esc(l.value) + '</dd></div>';
    }).join('');
  }

  // ── report: beat one (the reading) ──────────────
  function mood(m) {
    var mv = S.theme.moodVisuals || {};
    return mv[m] || mv.overthinking || {};
  }

  function buddy(state) {
    var b = (S.theme.buddy || {})[state] || {};
    $('buddyMedia').innerHTML = b.image
      ? '<img src="' + esc(b.image) + '" alt="' + esc(S.theme.mascotLabel || '') + '" />'
      : '<span class="finder-glyph" aria-hidden="true">' + esc(b.glyph || '◈') + '</span>';
    $('buddyCaption').textContent = b.caption || '';
  }

  var SOURCE_LABEL = {
    zhihu_live_api: '知乎实时检索',
    zhihu_preset_cache: '知乎检索 · 预先缓存',
    zhihu_cached_pool: '知乎回答 · 精选缓存',
    library: '知乎真实回答 · 提前找好并逐条看过',
    unavailable: '知乎检索暂不可用',
  };

  function inviteUrl() {
    return location.origin + '/?invite=' + encodeURIComponent(S.slice ? S.slice.sliceId : '');
  }

  function renderReport() {
    var s = S.slice, d = s.diagnosis, over = d.overused || {}, under = d.suppressed || {}, mv = mood(over.stateMood);
    document.documentElement.style.setProperty('--accent', mv.accent || '#e0a458');
    field.setFocus(over.id, under.id);
    S.stepReady = false;
    setBal(0);
    S.cond = {};
    S.vals = [];
    S.valsTouched = false;
    $('cond').hidden = true;
    $('nearest').hidden = true;
    $('rx').classList.remove('is-open');
    resetTimer();

    var fromLibrary = d.engineSource === 'library';
    var engine = d.engineSource === 'model_reading' ? (s.matched ? '大模型读原话 · 对上了路口「' + esc(s.matched.title) + '」' : '大模型读原话')
      : fromLibrary ? '现成的路口' : '规则引擎 · 备用';
    $('said').classList.toggle('is-library', fromLibrary);
    var open = s.mode === 'open';
    $('scene-report').classList.toggle('is-open-mode', open);
    $('slip').innerHTML =
      (s.matched ? '<span class="tag">' + engine + '</span>' : '') +
      (open ? '<span class="tag">还没到二选一 · 先看别人是怎么处理的</span>' : '') +
      (s.answers || []).map(function (a) { return '<span class="tag is-answer">你选了「' + esc(a) + '」</span>'; }).join('') +
      (s.footprintUsed && !open ? '<span class="tag">已参考知乎足迹</span>' : '');
    $('voicesTitle').textContent = open ? '遇到类似处境的人' : '走过这个路口的人';
    $('scrollCueText').textContent = open ? '看看别人是怎么处理的' : '看看走过这几条路的人';

    $('said').textContent = clip(s.dilemmaText, 120);
    $('headline').innerHTML = quoted(d.headline);
    renderFork(roadLabels(), null);
    $('mechanism').innerHTML = marked(d.mechanism);
    $('evidence').hidden = !d.evidence;
    $('evidence').textContent = d.evidence ? '旁证 · ' + d.evidence : '';

    // step section, before the step exists
    $('stepLede').textContent = STEP_LEDE;
    $('rxText').textContent = '';
    $('rxFirst').hidden = true;
    $('rxSource').hidden = true;
    $('rxLockText').textContent = '正在从走过的人那里提炼这一步…';
    buddy('idle');

    // receipt, before it exists
    $('receiptGate').hidden = false;
    $('receiptForm').hidden = true;
    $('receiptOpen').hidden = false;
    $('receiptOpen').disabled = true;
    $('manualStage').hidden = true;
    $('manualActions').hidden = true;
    $('signInput').value = S.nickname || (s.ownerName !== '匿名探索者' ? s.ownerName : '');
    $('noteInput').value = '';

    // optional two-person reading
    $('inviteUrl').textContent = inviteUrl();
    $('partners').innerHTML = DEMO_PARTNERS.map(function (p) {
      return '<button type="button" class="partner" data-key="' + p.key + '">' + esc(p.name) + '<small>' + esc(p.note) + '</small></button>';
    }).join('');
    $('ch-dual').open = false;
    $('dualResult').hidden = true;
    $('dualResult').innerHTML = '';
    $('matchPill').hidden = true;
    $('dualLede').textContent = S.inviter
      ? '「' + S.inviter.ownerName + '」邀请了你。你们俩放在一起的样子就在下面。'
      : '把链接发给队友、合伙人或伴侣。对方显影完自己的那一张，你们会看到谁踩油门、谁握方向盘，以及高压下最容易在哪件事上互掐。';

    renderVoicesPending();
    setupReveal();
    setupRail();
  }

  // ── the fork: the roads in front of the user ────
  var STEP_LEDE = '大多数选择没法先看结果再决定，但可以先试一小口。下面这一步今晚就能做，做完不满意，随时退回来。';
  var LANE_FOLD = 4;   // people shown per road before "see more"
  var REGRET_CLASS = { '后悔': 'is-regret', '不后悔': 'is-fine', '复杂': 'is-mixed' };

  // Road labels: the voices call is authoritative once it lands; before that, the reading's guess.
  function roadLabels() {
    var s = S.slice, d = s.diagnosis || {};
    var fromVoices = (s.roads || []).map(function (r) { return r && r.label; }).filter(Boolean);
    if (fromVoices.length) return fromVoices;
    return ((d.crossroad || {}).roads || []).filter(Boolean);
  }

  // counts: travelers found per road, or null while still searching
  function renderFork(labels, counts) {
    var el = $('fork');
    field.setRoads(labels);
    el.hidden = !labels.length;
    el.style.setProperty('--roads', Math.max(1, labels.length));
    el.innerHTML = labels.map(function (label, i) {
      var n = counts ? counts[i] || 0 : -1;
      var open = S.slice && S.slice.mode === 'open';
      return '<li class="fork-road" data-road="' + i + '" tabindex="0" role="button" aria-label="看「' + esc(label) + '」的人">' +
        '<span class="fork-name">' + esc(label) + '</span>' +
        '<span class="fork-count">' + (n < 0 ? '正在找走过的人' : n ? (open ? n + ' 位这样做过' : '找到 ' + n + ' 位走过的人') : '这次没找到走过的人') + '</span>' +
        '</li>';
    }).join('');
  }

  // ── report: beat two (travelers + the step) ─────
  function renderVoicesPending() {
    var b = (S.theme.buddy || {}).searching || {};
    $('voicesSource').textContent = '';
    $('travFilter').hidden = true;
    $('voicesLede').innerHTML =
      '<span class="searching">' + (b.image ? '<img src="' + esc(b.image) + '" alt="" />' : '') +
      '<span>' + esc(S.slice.mode === 'open' ? '正在知乎翻真实回答，看遇到类似事的人是怎么处理的…' : b.caption || '正在知乎翻真实回答，找亲身走过这个路口的人…') + '</span></span>';
    $('voices').className = 'voices';
    $('voices').innerHTML = [0, 1, 2].map(function (i) {
      return '<div class="voice-card is-skeleton" style="--d:' + i * 160 + 'ms" aria-hidden="true"><i></i><i></i><i></i><i></i></div>';
    }).join('');
  }

  async function loadVoices() {
    var s = S.slice;
    if (!s || s.safety) return;
    var id = s.sliceId;
    try {
      if (s.voicesStatus !== 'ready') {
        var data = await api('/api/voices', { method: 'POST', body: { sliceId: id } });
        if (!S.slice || S.slice.sliceId !== id) return; // user moved on
        S.slice = data.slice;
      }
    } catch (err) {
      if (!S.slice || S.slice.sliceId !== id) return;
      S.slice.prescriptions = [];
      S.slice.prescriptionSource = 'unavailable';
      S.slice.step = { text: S.slice.diagnosis.counterIntuitiveRx, firstMinute: '', fromIndex: -1, sourceAuthor: '', sourceTitle: '', sourceUrl: '' };
    }
    renderVoices();
    renderStep();
  }

  function renderVoices() {
    var s = S.slice, d = s.diagnosis, list = s.prescriptions || [];
    var step = s.step || {};
    $('voicesSource').textContent = SOURCE_LABEL[s.prescriptionSource] || '';
    var matched = list.some(function (p) { return p.outcome || p.choice; });
    renderNearest(matched ? list.length : 0);

    if (!list.length) {
      var q = (d.zhihuSearchQueries || [])[0] || '';
      renderFork(roadLabels(), roadLabels().map(function () { return 0; }));
      $('voices').className = 'voices';
      $('voicesLede').innerHTML = '这一次没找到亲身经历过、又写下后来的人。与其硬凑几段不相干的回答，不如直接告诉你。' +
        (q ? ' 你可以自己去搜搜看：<a class="voice-link" href="https://www.zhihu.com/search?type=content&q=' + encodeURIComponent(q) + '" target="_blank" rel="noopener noreferrer">' + esc(q) + ' ↗</a>' : '');
      $('voices').innerHTML = '';
      return;
    }

    var st = s.libraryStats;
    if (st && st.read > st.kept && st.kept) $('voicesSource').textContent = '读了 ' + st.read + ' 条回答，挑出 ' + st.kept + ' 位亲身走过的人';
    $('voicesLede').innerHTML = (matched && s.mode === 'open'
      ? '下面是遇到类似处境、又写下后来的人，按他们<b>实际怎么做</b>分组。大字的那句是 TA 自己写的原话。这些是愿意写下来的人，不是统计。'
      : matched
      ? '下面每个人都<b>亲身做过这个选择</b>，大字的那句是 TA 自己写的原话，不是 AI 概括的。这些是愿意把经历写下来的人，不是统计。'
      : '这次没能分辨出谁亲身走过哪条路，下面是知乎上关于这件事赞同靠前的真实回答。') + echoHtml(s.echo, roadLabels());

    var labels = roadLabels();
    renderCond();
    function card(p, i, extra) {
      var same = sameAs(p), cares = caresAs(p);
      var isSource = i === step.fromIndex;
      var tags = (p.elapsed ? '<span class="trav-tag">' + esc(p.elapsed) + '</span>' : '') +
        (p.regret && REGRET_CLASS[p.regret] ? '<span class="trav-tag ' + REGRET_CLASS[p.regret] + '">' + esc(p.regret) + '</span>' : '');
      return '<article class="voice-card' + (isSource ? ' is-source' : '') + (extra && !isSource ? ' is-extra' : '') + (p.like || p.near || same.length || cares.length ? ' is-like' : '') + '" data-regret="' + esc(p.regret || '') + '" data-reveal style="--d:' + (i % 3) * 130 + 'ms">' +
        '<div class="voice-top"><b>' + (p.like ? '和你最像' : p.choice ? esc(clip(p.choice, 12)) : '真实回答') + '</b><span>▲ ' + fmtVotes(p.voteUpCount) + ' 赞同</span></div>' +
        (tags ? '<div class="trav-tags">' + tags + '</div>' : '') +
        (p.fromFavorites ? '<p class="voice-fav">' + (p.favTime ? '你在 ' + dateStr(p.favTime * 1000) + ' 收藏过这篇' : '你收藏过这篇') + '</p>' : '') +
        (p.outcome ? '<blockquote class="trav-outcome"><p>' + esc(p.outcome) + '</p></blockquote>' : '') +
        same.map(function (t) { return '<p class="voice-same"><span>和你一样的处境</span>「' + esc(t.quote) + '」</p>'; }).join('') +
        (p.near ? '<p class="voice-same"><span>TA 也提到' + esc(p.near.label) + '</span>「' + esc(p.near.quote) + '」</p>' : '') +
        cares.map(function (v) { return '<p class="voice-same"><span>TA 也看重' + esc(v.dimension) + '</span>「' + esc(v.quote) + '」</p>'; }).join('') +
        (p.move ? '<div class="voice-move"><span>TA 当时怎么做的</span><p>' + esc(p.move) + '</p></div>' : '') +
        (p.why ? '<p class="voice-why"><span>和你像在哪</span>' + esc(p.why) + '</p>' : '') +
        (!p.outcome ? '<p class="voice-excerpt">' + esc(p.excerpt) + '</p>' : '') +
        '<h3 class="voice-title is-small">' + esc(p.title) + '</h3>' +
        '<div class="voice-author"><b>' + esc(p.authorName) + '</b>' +
        '<a class="voice-link" href="' + esc(safeUrl(p.url)) + '" target="_blank" rel="noopener noreferrer">原回答 ↗</a></div>' +
        (isSource ? '<span class="voice-flag">那一小步出自这里</span>' : '') +
        '</article>';
    }

    // Lanes: one per road, plus one for people who took a road the user did not name.
    var lanes = labels.map(function (label) { return { label: label, items: [] }; });
    var other = { label: s.mode === 'open' ? '别的做法' : '走了别的路', items: [] };
    // People in the same circumstances come first; everyone else keeps their order.
    list.map(function (p, i) { return { p: p, i: i }; })
      .sort(function (a, b) { return nearness(b.p) - nearness(a.p) || a.i - b.i; })
      .forEach(function (row) {
      var p = row.p, i = row.i;
      var lane = matched && lanes[p.road] ? lanes[p.road] : other;
      lane.items.push(card(p, i, matched && lane.items.length >= LANE_FOLD));
    });
    renderFork(labels, matched ? lanes.map(function (l) { return l.items.length; }) : null);

    var shown = lanes.concat(other.items.length ? [other] : []);
    if (!matched || !labels.length) {
      $('voices').className = 'voices';
      $('voices').innerHTML = other.items.join('');
    } else {
      $('voices').className = 'voices is-lanes';
      $('voices').style.setProperty('--roads', shown.length);
      $('voices').innerHTML = shown.map(function (l, k) {
        var isOther = l === other;
        return '<section class="lane' + (l.items.length > LANE_FOLD ? ' is-folded' : '') + '" data-road="' + (isOther ? -1 : k) + '" aria-label="' + esc(l.label) + '">' +
          '<header class="lane-head" data-reveal><span class="mono">' + (isOther ? 'OTHER' : (s.mode === 'open' ? 'WAY ' : 'ROAD ') + String.fromCharCode(65 + k)) + '</span>' +
          '<h3>' + esc(l.label) + '</h3><em>' + l.items.length + ' 人</em></header>' +
          (l.items.length ? l.items.join('') + (l.items.length > LANE_FOLD ? '<button type="button" class="lane-more" data-more>再看 ' + (l.items.length - LANE_FOLD) + ' 位走过这条路的人</button>' : '') : '<p class="lane-empty" data-reveal>这条路还空着。没人写不等于没人走，只是我不替他们编。' +
            (questionUrl() ? '<br>如果你走过它，<a class="voice-link" href="' + esc(questionUrl()) + '" target="_blank" rel="noopener noreferrer">去知乎写下你的后来 ↗</a>' : '') + '</p>') +
          '</section>';
      }).join('');
    }
    observeReveal($('voices'));
    renderFilter(matched ? list : []);
  }

  // ── which kind of situation are you in: sort the travelers by their own words ──
  var COND_SIDE = ['符合', '不符合'];   // option order: yes, no, not sure yet
  function sameAs(p) {
    var picked = S.cond || {};
    return (p.tags || []).filter(function (t) { return t.status === COND_SIDE[picked[t.conditionId]]; });
  }
  var VALS_MAX = 2;
  function caresAs(p) {
    return (p.values || []).filter(function (v) { return (S.vals || []).indexOf(v.dimension) >= 0; });
  }
  function nearness(p) { return sameAs(p).length + caresAs(p).length + (p.near ? 1 : 0); }

  // Too few people found: offer the closest ready-made crossroad, and say it is not quite the question.
  function renderNearest(count) {
    var n = (S.slice || {}).nearest, el = $('nearest');
    el.hidden = !(n && count < 2);
    if (el.hidden) return;
    el.innerHTML = '<p><b>这次找到的人太少。</b>库里有个相近的路口，它不完全是你的问题，要不要看看那边走过的人？</p>' +
      '<button type="button" class="nearest-go" data-crossroad="' + esc(n.id) + '"><span>' + esc(n.title) + '</span><em>' + esc((n.roads || []).join(' / ')) + '</em></button>';
  }
  function renderCond() {
    var s = S.slice, list = s.conditions || [], dims = s.values || [], el = $('cond'), picked = S.cond || {}, vals = S.vals || [];
    el.hidden = !list.length && !dims.length;
    if (el.hidden) return;
    // Until the user picks for themselves, start from what their saved items lean to.
    if (!S.valsTouched) {
      S.vals = vals = leaningFocus().map(function (f) { return f.dimension; })
        .filter(function (name) { return dims.some(function (d) { return d.dimension === name; }); }).slice(0, VALS_MAX);
    }
    var answered = vals.length || list.some(function (c) { return picked[c.id] === 0 || picked[c.id] === 1; });
    var near = answered ? (s.prescriptions || []).filter(function (p) { return nearness(p); }).length : 0;
    el.innerHTML = '<p class="cond-title">你是哪种情况？<span>' +
      (!answered ? '点一下，和你像的人会排到前面' : near ? '已把 ' + near + ' 位和你像的人排到前面' : '这批人里还没人写到和你一样的') + '</span></p>' +
      list.map(function (c) {
        var n = picked[c.id], k = c.counts;
        return '<div class="cond-q"><p>' + esc(c.question) + '</p><div class="cond-opts">' +
          c.options.map(function (label, j) {
            return '<button type="button" class="cond-opt' + (n === j ? ' is-on' : '') + '" aria-pressed="' + (n === j) + '" data-cond="' + esc(c.id) + '" data-opt="' + j + '">' + esc(label) + '</button>';
          }).join('') + '</div>' +
          (n === 0 || n === 1 ? '<p class="cond-count">写到自己也这样的 ' + (n ? k.no : k.yes) + ' 位，情况相反的 ' + (n ? k.yes : k.no) + ' 位，没提到的 ' + k.unsaid + ' 位</p>' : '') +
          '</div>';
      }).join('') +
      (dims.length ? '<div class="cond-q"><p>这一次，你最不能牺牲哪一两样？</p><div class="cond-opts">' +
        dims.map(function (d) {
          var on = vals.indexOf(d.dimension) >= 0;
          return '<button type="button" class="cond-opt' + (on ? ' is-on' : '') + '" aria-pressed="' + on + '" data-value="' + esc(d.dimension) + '">' + esc(d.dimension) + '<em>' + d.count + '</em></button>';
        }).join('') + '</div>' + leaningWhy(dims) + '</div>' : '');
  }
  function onCondClick(e) {
    var btn = e.target.closest('.cond-opt');
    if (!btn) return;
    var dim = btn.getAttribute('data-value');
    if (dim) {
      // at most two: a third pick replaces the oldest
      var vals = (S.vals || []).slice(), at = vals.indexOf(dim);
      if (at >= 0) vals.splice(at, 1);
      else { vals.push(dim); if (vals.length > VALS_MAX) vals.shift(); }
      S.vals = vals;
      S.valsTouched = true;
    } else {
      S.cond = S.cond || {};
      S.cond[btn.getAttribute('data-cond')] = Number(btn.getAttribute('data-opt'));
    }
    renderVoices();
  }

  // "Show me only the ones who regret it." Offered when the travelers actually differ.
  function renderFilter(list) {
    var kinds = ['不后悔', '后悔', '复杂'].filter(function (k) { return list.some(function (p) { return p.regret === k; }); });
    var el = $('travFilter');
    el.hidden = kinds.length < 2;
    $('voices').removeAttribute('data-filter');
    el.innerHTML = '<span>只看</span>' + ['全部'].concat(kinds).map(function (k, i) {
      var n = i ? list.filter(function (p) { return p.regret === k; }).length : list.length;
      return '<button type="button" class="chip' + (i ? '' : ' is-on') + '" data-kind="' + (i ? k : '') + '" aria-pressed="' + (i ? 'false' : 'true') + '">' + k + '<em>' + n + '</em></button>';
    }).join('');
  }
  function onFilterClick(e) {
    var chip = e.target.closest('.chip');
    if (!chip) return;
    var kind = chip.getAttribute('data-kind');
    $('travFilter').querySelectorAll('.chip').forEach(function (c) {
      var on = c === chip;
      c.classList.toggle('is-on', on);
      c.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (kind) $('voices').setAttribute('data-filter', kind); else $('voices').removeAttribute('data-filter');
    $('voices').querySelectorAll('.voice-card').forEach(function (card) {
      card.classList.toggle('is-off', !!kind && card.getAttribute('data-regret') !== kind);
    });
  }

  function renderStep() {
    var s = S.slice, step = s.step || {};
    if (s.pattern) $('stepLede').innerHTML = '<b>' + esc(s.pattern) + '</b> ' + esc(STEP_LEDE);
    $('rxText').textContent = step.text || s.diagnosis.counterIntuitiveRx;
    $('rxFirst').hidden = !step.firstMinute;
    $('rxFirst').innerHTML = step.firstMinute ? '<span>第一分钟</span>' + esc(step.firstMinute) : '';
    var hasSource = !!step.sourceAuthor;
    $('rxSource').hidden = !hasSource;
    $('rxSource').innerHTML = hasSource
      ? '这一步出自 <b>' + esc(step.sourceAuthor) + '</b> 的回答 <a href="' + esc(safeUrl(step.sourceUrl)) + '" target="_blank" rel="noopener noreferrer">《' + esc(clip(step.sourceTitle, 28)) + '》↗</a>' +
        '<span class="rx-thanks">做完了，可以 <a href="' + esc(safeUrl(step.sourceUrl)) + '" target="_blank" rel="noopener noreferrer">去给 TA 点个赞，留一句「借了你的办法」↗</a></span>'
      : '';
    S.stepReady = true;
    $('receiptOpen').disabled = false;
    $('rx').classList.add('is-open');
    autoBalance();
  }

  function afterReport() {
    if (S.inviter && S.slice && S.inviter.sliceId !== S.slice.sliceId) {
      var inv = S.inviter;
      $('ch-dual').hidden = false;
      $('ch-dual').open = true;
      runMatch(
        { inviterSliceId: inv.sliceId, partnerSliceId: S.slice.sliceId },
        { ca: mood(inv.overused && inv.overused.stateMood).accent, cb: mood(S.slice.diagnosis.overused.stateMood).accent },
        false
      ).then(function () {
        var pill = $('matchPill');
        pill.textContent = '你和「' + inv.ownerName + '」放在一起的样子出来了 ↓';
        pill.hidden = false;
      }).catch(function (err) { toast(err.message); });
    }
  }

  var revealObs = null;
  function ensureRevealObs() {
    if (revealObs || !('IntersectionObserver' in window)) return;
    revealObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var el = en.target;
        el.classList.add('in');
        revealObs.unobserve(el);
        setTimeout(function () { el.style.setProperty('--d', '0ms'); }, 1800);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
  }
  function observeReveal(root) {
    var els = root.querySelectorAll('[data-reveal]');
    ensureRevealObs();
    els.forEach(function (el) {
      if (!revealObs) { el.classList.add('in'); return; }
      revealObs.observe(el);
    });
  }
  function setupReveal() {
    if (revealObs) { revealObs.disconnect(); revealObs = null; }
    var scene = $('scene-report');
    scene.querySelectorAll('[data-reveal]').forEach(function (el) { el.classList.remove('in'); });
    observeReveal(scene);
  }

  var railObs = null;
  function setupRail() {
    if (railObs) railObs.disconnect();
    if (!('IntersectionObserver' in window)) return;
    var links = document.querySelectorAll('.rail a');
    railObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var id = en.target.id;
        links.forEach(function (a) { a.classList.toggle('is-on', a.getAttribute('data-ch') === id); });
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    document.querySelectorAll('#scene-report .ch').forEach(function (ch) { railObs.observe(ch); });
  }

  // ── the background field relaxes once the step is ready ──
  function setBal(v) {
    var b = Math.max(0, Math.min(100, v)) / 100;
    document.body.style.setProperty('--bal', b.toFixed(3));
    field.setBalance(b);
  }

  function autoBalance() {
    var t0 = performance.now(), dur = reduced ? 1 : 1600;
    (function step() {
      var p = Math.min(1, (performance.now() - t0) / dur);
      setBal(100 * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step);
    })();
  }

  // ── 15 minute timer, with company ───────────────
  var T = { left: 900, running: false, id: 0 };
  var ARC = 119.38;
  function drawTimer() {
    $('timerRead').textContent = pad2(Math.floor(T.left / 60)) + ':' + pad2(T.left % 60);
    $('timerArc').style.strokeDashoffset = String(ARC * (T.left / 900));
    $('timerIcon').textContent = T.running ? 'Ⅱ' : '▶';
  }
  // The road the step came from: while the clock runs, "you" try a few steps down it.
  function stepRoad() {
    var s = S.slice || {}, src = (s.prescriptions || [])[(s.step || {}).fromIndex];
    return src && src.road >= 0 ? src.road : 0;
  }
  function resetTimer() {
    clearInterval(T.id);
    field.endTrial();
    T.left = 900; T.running = false;
    $('timerLabel').textContent = '现在就开始';
    drawTimer();
  }
  function toggleTimer() {
    if (T.left <= 0) { resetTimer(); buddy('idle'); return; }
    T.running = !T.running;
    clearInterval(T.id);
    if (T.running) {
      $('timerLabel').textContent = '进行中 · 再点一下暂停';
      buddy('working');
      field.setTrial(stepRoad(), 1 - T.left / 900);
      T.id = setInterval(function () {
        T.left -= 1;
        field.setTrial(stepRoad(), 1 - T.left / 900);
        if (T.left <= 0) {
          T.left = 0; T.running = false; clearInterval(T.id);
          $('timerLabel').textContent = '15 分钟到。';
          buddy('done');
          toast('15 分钟到。不管做成什么样，你已经动起来了。');
          openReceiptForm();
        }
        drawTimer();
      }, 1000);
    } else {
      $('timerLabel').textContent = '已暂停';
      buddy('paused');
    }
    drawTimer();
  }

  // ── 04 receipt: sign, print, share ──────────────
  function openReceiptForm() {
    if (!S.stepReady) return;
    if (T.running) toggleTimer();
    field.endTrial();                             // walked a little, came back: that is the point
    buddy('done');
    $('receiptOpen').hidden = true;
    $('receiptForm').hidden = false;
    $('ch-receipt').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    setTimeout(function () { $('signInput').focus({ preventScroll: true }); }, 600);
  }

  async function submitReceipt(e) {
    e.preventDefault();
    if (!S.slice) return;
    S.nickname = $('signInput').value.trim();
    try {
      var data = await api('/api/receipt', {
        method: 'POST',
        body: { sliceId: S.slice.sliceId, nickname: S.nickname, note: $('noteInput').value.trim() },
      });
      S.slice = data.slice;
      await flash(function () { renderReceipt(); });
    } catch (err) {
      toast(err.message || '冲印失败，请再试一次');
    }
  }

  function receiptRows() {
    var s = S.slice, d = s.diagnosis, step = s.step || {};
    var rows = [
      ['站在哪', d.quote ? '「' + d.quote + '」' : clip(s.dilemmaText, 40)],
      ['在掂量', d.headline],
      ['试了一步', step.text || d.counterIntuitiveRx],
      ['照谁的办法', step.sourceAuthor ? step.sourceAuthor + ' ·《' + clip(step.sourceTitle, 22) + '》' : '自己定的一小步'],
    ];
    if (s.receipt && s.receipt.note) rows.push(['做完之后', s.receipt.note]);
    return rows;
  }

  function receiptArch() {
    var labels = roadLabels();
    return labels.length ? labels.join('  /  ') : '一个还没选的路口';
  }

  function renderReceipt() {
    var s = S.slice;
    $('manual').innerHTML =
      '<div class="m-top"><span>NO. ' + esc(String(s.sliceId).toUpperCase()) + '</span><span>' + dateStr(s.receipt ? s.receipt.doneAt : s.createdAt) + '</span></div>' +
      '<p class="m-kicker">15 分钟回执</p>' +
      '<h3 class="m-name">' + esc(s.ownerName) + '</h3>' +
      '<p class="m-arch">' + esc(receiptArch()) + '</p>' +
      '<dl class="m-rows">' + receiptRows().map(function (r) {
        return '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>';
      }).join('') + '</dl>' +
      '<div class="m-foot"><div class="m-pair">' + esc(S.theme.appTitle || '知势 ActionLens') + '<br>走过的人和他们的后来，来自知乎真实回答</div>' +
      '<div class="m-stamp"><span><b>DONE</b>15 MIN</span></div></div>';
    $('receiptGate').hidden = true;
    $('manualStage').hidden = false;
    $('manualActions').hidden = false;
    $('receiptLede').textContent = '显影完成。可以存下来，也可以发成一条想法：等你走完这个路口，你写下的后来，就是下一个人要找的答案。';
    renderGiveBack();
  }

  // ── giving back: thank the author, and come back later to leave a lamp ──
  // Question page for "write your later": the step's source if it is a question, else the first traveler's.
  function questionUrl() {
    var s = S.slice || {}, step = s.step || {};
    var urls = [step.sourceUrl].concat((s.prescriptions || []).map(function (p) { return p.url; }));
    for (var i = 0; i < urls.length; i++) {
      var m = /zhihu\.com\/question\/(\d+)/.exec(urls[i] || '');
      if (m) return 'https://www.zhihu.com/question/' + m[1];
    }
    return '';
  }
  function renderGiveBack() {
    var s = S.slice, step = s.step || {}, q = questionUrl(), el = $('giveBack');
    var rows = [];
    if (step.sourceAuthor && step.sourceUrl) rows.push(
      '<div class="gb-row"><span class="gb-k">现在</span><p>这一步是 <b>' + esc(step.sourceAuthor) + '</b> 写下的。TA 多半不知道，今晚有人照着做了。</p>' +
      '<span class="gb-acts"><a class="gb-link" href="' + esc(safeUrl(step.sourceUrl)) + '" target="_blank" rel="noopener noreferrer">去原回答谢谢 TA ↗</a></span></div>');
    if (q) rows.push(
      '<div class="gb-row"><span class="gb-k">半年后</span><p>回到这个问题下，写下你的后来。下一个站在这里的人，找的就是你。</p>' +
      '<span class="gb-acts"><button type="button" class="gb-link" data-action="ics">提醒我 · 加到日历</button>' +
      '<a class="gb-link" href="' + esc(q) + '" target="_blank" rel="noopener noreferrer">先关注这个问题 ↗</a></span></div>');
    el.innerHTML = rows.join('');
    el.hidden = !rows.length;
  }
  function downloadIcs() {
    var s = S.slice, q = questionUrl(), when = new Date(Date.now() + 182 * 864e5);
    var d = when.getFullYear() + pad2(when.getMonth() + 1) + pad2(when.getDate());
    var title = '回知乎写下你的后来：' + receiptArch().replace(/\s+/g, ' ');
    var body = '半年前你站在这个路口，试了一小步。现在回去写下后来怎样了：' + (q || location.origin);
    var esc2 = function (t) { return String(t).replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n'); };
    var ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ActionLens//CN', 'BEGIN:VEVENT',
      'UID:' + s.sliceId + '@actionlens', 'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z',
      'DTSTART;VALUE=DATE:' + d, 'SUMMARY:' + esc2(title), 'DESCRIPTION:' + esc2(body), (q ? 'URL:' + q : ''),
      'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    a.download = '半年后写下你的后来.ics';
    document.body.appendChild(a); a.click(); a.remove();
    toast('日历提醒已生成，打开它就能加进日历');
  }

  // What the user already saved about this crossroad. Say only what the footprint can carry.
  function echoHtml(echo, labels) {
    if (!echo || !echo.count || !(echo.items || []).length) return '';
    var first = echo.firstFavTime ? new Date(echo.firstFavTime * 1000) : null;
    var months = first ? Math.floor((Date.now() - first.getTime()) / (30.4 * 864e5)) : 0;
    var ym = first ? first.getFullYear() + ' 年 ' + (first.getMonth() + 1) + ' 月' : '';
    var lead;
    if (echo.count >= 2 && months >= 2) lead = '这件事，你从 <b>' + ym + '</b> 就开始存了，一共 ' + echo.count + ' 篇。想了' + (months >= 12 ? ' ' + Math.floor(months / 12) + ' 年多' : ' ' + months + ' 个月') + '，卡住你的多半不是信息不够。';
    else if (first) lead = '你在 <b>' + ym + '</b> 存过一篇和这件事有关的回答。';
    else lead = '你的收藏里，有 ' + echo.count + ' 篇和这件事有关。';
    var lean = echo.leaning >= 0 && echo.count >= 3 && labels[echo.leaning]
      ? '<span class="echo-lean">你存的大多是「' + esc(labels[echo.leaning]) + '」这条路。另一条路上的人，也看看？</span>' : '';
    var items = echo.items.slice(0, 4).map(function (it) {
      return '<li><a href="' + esc(safeUrl(it.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(clip(it.title, 30)) + '</a>' +
        '<span>' + esc(it.authorName || '') + (it.favTime ? ' · ' + dateStr(it.favTime * 1000) + ' 收藏' : '') + '</span></li>';
    }).join('');
    return '<span class="echo"><span class="echo-k">你的收藏夹</span><span class="echo-p">' + lead + '</span>' + lean + '<span class="echo-list">' + items.replace(/<li>/g, '<span class="echo-i">').replace(/<\/li>/g, '</span>') + '</span></span>';
  }

  function receiptText() {
    var s = S.slice, d = s.diagnosis, step = s.step || {};
    var lines = [
      '今天站在这个路口：' + (d.quote ? '「' + d.quote + '」' : clip(s.dilemmaText, 60)),
      '我真正在掂量的：' + d.headline,
      (step.sourceAuthor ? '照 ' + step.sourceAuthor + ' 的办法' : '给自己定了一小步') + '，先试了 15 分钟：' + (step.text || d.counterIntuitiveRx),
    ];
    if (s.receipt && s.receipt.note) lines.push('做完之后：' + s.receipt.note);
    if (step.sourceUrl) lines.push('原回答：' + step.sourceUrl.split('?')[0]);
    lines.push('—— ' + (S.theme.appTitle || '知势 ActionLens') + ' ' + location.origin);
    return lines.join('\n');
  }

  function bindManualTilt() {
    var stage = $('manualStage'), card = $('manual');
    if (reduced || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches)) return;
    stage.addEventListener('pointermove', function (e) {
      var r = card.getBoundingClientRect();
      var x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      card.style.setProperty('--ry', ((x - 0.5) * 9).toFixed(2) + 'deg');
      card.style.setProperty('--rx', ((0.5 - y) * 7).toFixed(2) + 'deg');
      card.style.setProperty('--gx', (x * 100).toFixed(1) + '%');
      card.style.setProperty('--gy', (y * 100).toFixed(1) + '%');
    });
    stage.addEventListener('pointerleave', function () {
      card.style.setProperty('--ry', '0deg');
      card.style.setProperty('--rx', '0deg');
    });
  }

  var NO_LINE_START = '，。、；：！？）】」』》,.;:!?)';
  function wrapLines(ctx, text, maxW) {
    var lines = [], line = '';
    var chars = Array.from(String(text || ''));
    for (var i = 0; i < chars.length; i++) {
      var ch = chars[i];
      var test = line + ch;
      if (ctx.measureText(test).width > maxW && line && NO_LINE_START.indexOf(ch) < 0) {
        lines.push(line);
        line = ch;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  async function savePng() {
    if (!S.slice) return;
    try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (_e) { /* ignore */ }
    var s = S.slice;
    var SERIF = '"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif';
    var SANS = '"PingFang SC","Microsoft YaHei",sans-serif';
    var MONO = '"JetBrains Mono","SF Mono",Consolas,Menlo,monospace';
    var accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#e0a458';
    var W = 1080, P = 96, labelW = 210, textW = W - P * 2 - labelW;
    var cv = document.createElement('canvas'), ctx = cv.getContext('2d');

    var rows = receiptRows();
    var arch = receiptArch();
    ctx.font = '34px ' + SERIF;
    var archLines = wrapLines(ctx, arch, W - P * 2);
    ctx.font = '31px ' + SERIF;
    var rowLines = rows.map(function (r) { return wrapLines(ctx, r[1], textW); });
    var LH = 54;
    var H = 150 + 70 + 110 + archLines.length * 50 + 60;
    rowLines.forEach(function (ls) { H += Math.max(1, ls.length) * LH + 56; });
    H += 260;

    cv.width = W; cv.height = H;
    ctx = cv.getContext('2d');
    var bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#f4efe6'); bg.addColorStop(1, '#ebe3d5');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    var glow = ctx.createRadialGradient(0, 0, 0, 0, 0, W);
    glow.addColorStop(0, 'rgba(255,255,255,0.55)'); glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);

    var ink = '#16161a', dimInk = 'rgba(22,22,26,0.55)';
    ctx.textBaseline = 'alphabetic';
    var y = 120;
    ctx.font = '22px ' + MONO; ctx.fillStyle = dimInk;
    ctx.textAlign = 'left'; ctx.fillText('NO. ' + String(s.sliceId).toUpperCase(), P, y);
    ctx.textAlign = 'right'; ctx.fillText(dateStr(s.receipt ? s.receipt.doneAt : s.createdAt), W - P, y);
    ctx.textAlign = 'left';

    y += 100;
    ctx.font = '26px ' + SANS; ctx.fillStyle = dimInk;
    ctx.fillText('1 5  分 钟 回 执', P, y);
    y += 100;
    var namePx = 88;
    ctx.font = namePx + 'px ' + SERIF;
    while (namePx > 42 && ctx.measureText(s.ownerName).width > W - P * 2) {
      namePx -= 4;
      ctx.font = namePx + 'px ' + SERIF;
    }
    ctx.fillStyle = ink;
    ctx.fillText(s.ownerName, P, y, W - P * 2);
    y += 70;
    ctx.font = '34px ' + SERIF;
    var archW = 0;
    archLines.forEach(function (l) { ctx.fillText(l, P, y); archW = Math.max(archW, ctx.measureText(l).width); y += 50; });
    ctx.fillStyle = accent; ctx.fillRect(P, y - 32, Math.min(archW, W - P * 2), 4);
    y += 40;

    ctx.strokeStyle = 'rgba(22,22,26,0.28)'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 6]);
    function rule(yy) { ctx.beginPath(); ctx.moveTo(P, yy); ctx.lineTo(W - P, yy); ctx.stroke(); }
    rule(y);
    rows.forEach(function (r, i) {
      y += 56;
      ctx.font = '24px ' + SANS; ctx.fillStyle = dimInk; ctx.fillText(r[0], P, y);
      ctx.font = '31px ' + SERIF; ctx.fillStyle = ink;
      rowLines[i].forEach(function (l, j) { ctx.fillText(l, P + labelW, y + j * LH); });
      y += (Math.max(1, rowLines[i].length) - 1) * LH + 28;
      rule(y);
    });
    ctx.setLineDash([]);

    y += 90;
    ctx.font = '28px ' + SANS; ctx.fillStyle = 'rgba(22,22,26,0.78)';
    ctx.fillText(S.theme.appTitle || '知势 ActionLens', P, y);
    ctx.font = '22px ' + MONO; ctx.fillStyle = dimInk;
    ctx.fillText('走过的人和他们的后来，来自知乎真实回答', P, y + 46);
    ctx.fillText(location.origin.replace(/^https?:\/\//, ''), P, y + 84);

    // stamp
    ctx.save();
    ctx.translate(W - P - 70, y + 20);
    ctx.rotate(-0.2);
    ctx.strokeStyle = accent; ctx.fillStyle = accent; ctx.lineWidth = 3; ctx.globalAlpha = 0.85;
    ctx.beginPath(); ctx.arc(0, 0, 70, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 60, 0, Math.PI * 2); ctx.lineWidth = 1; ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = 'bold 30px ' + MONO; ctx.fillText('DONE', 0, 6);
    ctx.font = '16px ' + MONO; ctx.fillText('15 MIN', 0, 34);
    ctx.restore();

    cv.toBlob(function (blob) {
      if (!blob) { toast('导出失败，请稍后重试'); return; }
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'ActionLens_回执_' + String(s.ownerName).replace(/[\\/:*?"<>|]/g, '') + '.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
      toast('回执已保存');
    }, 'image/png');
  }

  // ── optional: two-person reading ────────────────
  async function runDemoPartner(btn) {
    var key = btn.getAttribute('data-key');
    var partner = DEMO_PARTNERS.find(function (p) { return p.key === key; });
    if (!partner || !S.slice) return;
    document.querySelectorAll('.partner').forEach(function (b) { b.classList.toggle('is-active', b === btn); });
    btn.classList.add('is-loading');
    try {
      var cached = S.partnerCache[key];
      if (!cached) {
        var data = await api('/api/diagnose', { method: 'POST', body: partner.body });
        cached = S.partnerCache[key] = data.slice;
      }
      await runMatch(
        { inviterSliceId: S.slice.sliceId, partnerSliceId: cached.sliceId },
        { ca: mood(S.slice.diagnosis.overused.stateMood).accent, cb: mood(cached.diagnosis.overused.stateMood).accent },
        true
      );
    } catch (err) {
      toast(err.message || '合盘失败');
    } finally {
      btn.classList.remove('is-loading');
    }
  }

  async function runMatch(body, colors, scroll) {
    var data = await api('/api/dual-match', { method: 'POST', body: body });
    renderMatch(data.match, data.sharedTopics || [], colors);
    if (scroll) $('dualResult').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }

  function renderMatch(m, topics, colors) {
    var box = $('dualResult');
    var score = Number(m.synergyScore) || 0;
    var gap = Math.max(8, Math.round((100 - score) * 2.4));
    var A = (m.pairSummary && m.pairSummary.personA) || {}, B = (m.pairSummary && m.pairSummary.personB) || {};
    function person(p) {
      return '<div><b>' + esc(p.name) + '</b><p>用过头的是【' + esc(p.overused) + '】· ' + esc(p.overuseTitle) + '<br>被压住的是【' + esc(p.suppressed) + '】</p></div>';
    }
    box.innerHTML =
      '<div class="orbs" id="orbs" style="--ca:' + esc(colors.ca || '#e0a458') + ';--cb:' + esc(colors.cb || '#8fb3c4') + ';--gap:' + gap + 'px">' +
      '<span class="orb orb-a"></span><span class="orb orb-b"></span>' +
      '<span class="orb-label a">' + esc(m.nameA) + '</span><span class="orb-label b">' + esc(m.nameB) + '</span>' +
      '<div class="orb-score"><b id="synergy">0</b><span>SYNERGY</span></div></div>' +
      '<h3 class="chem-title">' + marked(m.chemistryTitle) + '</h3>' +
      '<div class="chem-grid">' +
      '<div class="chem"><h3>互补</h3><p>' + marked(m.complementarity) + '</p></div>' +
      '<div class="chem"><h3>摩擦点</h3><p>' + marked(m.frictionPoint) + '</p></div>' +
      '<div class="chem"><h3>约法三章</h3><p>' + marked(m.collaborationRule) + '</p></div>' +
      '</div>' +
      '<div class="pair">' + person(A) + person(B) + '</div>' +
      (topics.length ? '<div class="topics"><span>你俩可以一起读：</span>' + topics.map(function (t) {
        return '<a href="' + esc(safeUrl(t.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(t.title) + ' ↗</a>';
      }).join('') + '</div>' : '');
    box.hidden = false;

    var orbs = $('orbs');
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { orbs.classList.add('is-merged'); });
    });
    var el = $('synergy'), t0 = performance.now(), dur = reduced ? 1 : 1900;
    (function count() {
      var p = Math.min(1, (performance.now() - t0) / dur);
      el.textContent = String(Math.round(score * (1 - Math.pow(1 - p, 3))));
      if (p < 1) requestAnimationFrame(count);
    })();
  }

  // ── auth sheet ──────────────────────────────────
  function renderFootprintBtn() {
    var btn = $('footprintBtn');
    btn.classList.toggle('is-linked', !!S.user);
    $('footprintLabel').textContent = S.user ? stripMock(S.user.fullname) : '连上知乎收藏夹';
  }

  function renderAuthBody() {
    var html = '';
    if (S.user) {
      var u = S.user;
      html += '<div class="me">' + (u.avatar_path ? '<img src="' + esc(u.avatar_path) + '" alt="" />' : '') +
        '<div><b>' + esc(stripMock(u.fullname)) + '</b><span>' + esc(u.headline || '') + '</span>' +
        '<div class="me-tags">' + (u.favlists || []).map(function (f) { return '<i>' + esc(f) + '</i>'; }).join('') +
        (u.collectionCount ? '<i>近期收藏 ' + u.collectionCount + ' 条</i>' : '') + '</div></div></div>' +
        '<button type="button" class="ghost-btn" data-action="logout">断开知乎足迹</button>';
    } else {
      if (S.config.oauthRealReady) {
        html += '<a class="solid-btn oauth-btn" href="/api/auth/zhihu/login">用知乎账号授权</a>';
      } else {
        html += '<span class="sheet-sub">真实知乎授权将在赛事开放凭证后启用。</span>';
      }
      if (S.config.devSelfReady) {
        html += '<button type="button" class="persona" data-action="dev-self">' +
          '<img src="/assets/kanshan/idle.gif" alt="" loading="lazy" />' +
          '<span><b>读取我本人的知乎足迹</b><span>仅本机开发模式可见，线上不会出现</span></span><em>载入</em></button>';
      }
      html += '<span class="sheet-sub">或者，先用一份示例足迹体验（里面的收藏是从路口库挑的真实回答，“谁收藏的”是模拟的）：</span>';
      html += (S.config.mockPersonas || []).map(function (p) {
        return '<button type="button" class="persona" data-persona="' + esc(p.id) + '">' +
          '<img src="' + esc(p.avatar_path) + '" alt="" loading="lazy" />' +
          '<span><b>' + esc(stripMock(p.fullname)) + '</b><span>' + esc(p.headline) + '</span></span>' +
          '<em>载入</em></button>';
      }).join('');
    }
    $('authBody').innerHTML = html;
  }

  function openAuth() {
    if (!S.theme || !S.theme.enableZhihuOAuth) return;
    renderAuthBody();
    var sheet = $('authSheet');
    if (typeof sheet.showModal === 'function') { if (!sheet.open) sheet.showModal(); }
    else sheet.setAttribute('open', '');
  }

  function closeAuth() {
    var sheet = $('authSheet');
    if (typeof sheet.close === 'function') sheet.close(); else sheet.removeAttribute('open');
  }

  function setUser(user, msg) {
    S.user = user;
    renderFootprintBtn();
    loadLeaning();
    if (msg) toast(msg);
  }

  // ── what the saved items keep coming back to (not a personality reading) ──
  var leaningRun = 0;
  function loadLeaning() {
    var run = ++leaningRun;
    S.leaning = null;
    S.leaningBusy = !!(S.user && S.user.collectionCount);
    renderBorrow();
    if (!S.leaningBusy) return refreshLeaning();
    api('/api/leaning', { method: 'POST', body: {} })
      .then(function (d) { if (run === leaningRun) S.leaning = d.leaning; })
      .catch(function () { /* the report works without it */ })
      .then(function () { if (run === leaningRun) { S.leaningBusy = false; renderBorrow(); refreshLeaning(); } });
  }
  function refreshLeaning() {
    if (S.scene === 'report' && S.slice && S.slice.voicesStatus === 'ready' && (S.slice.values || []).length) renderVoices();
  }
  function leaningFocus() { return (S.leaning && S.leaning.focus) || []; }
  function leaningNote() {
    if (S.leaningBusy) return '正在看你收藏的东西反复在操心什么…';
    var f = leaningFocus();
    if (f.length) return '收藏里偏重 <em>' + f.map(function (x) { return esc(x.dimension); }).join('、') + '</em>（读了 ' + S.leaning.read + ' 条）。路口报告里会先帮你勾上，不对可以点掉';
    return S.leaning && S.leaning.read ? '读了 ' + S.leaning.read + ' 条收藏，还看不出明显偏重哪一样' : '';
  }
  // The evidence behind each pre-ticked value, in the saved item's own title.
  function leaningWhy(dims) {
    return leaningFocus().map(function (f) {
      var here = dims.some(function (d) { return d.dimension === f.dimension; });
      var links = f.items.map(function (it) { return '<a href="' + esc(safeUrl(it.url)) + '" target="_blank" rel="noopener noreferrer">《' + esc(clip(it.title, 18)) + '》</a>'; }).join('');
      var on = (S.vals || []).indexOf(f.dimension) >= 0;
      return '<p class="cond-why"><b>' + (!here ? '你收藏里偏重「' + esc(f.dimension) + '」，这批过来人里没人写到它' : on ? '按你的收藏勾上了「' + esc(f.dimension) + '」，不对就点掉' : '你的收藏偏重「' + esc(f.dimension) + '」') + '</b>' +
        '<span>' + f.count + ' 条收藏在操心这个，比如 ' + links + '</span></p>';
    }).join('');
  }

  async function mockLogin(personaId) {
    var data = await api('/api/auth/mock', { method: 'POST', body: { personaId: personaId } });
    setUser(data.currentUser, '已载入「' + stripMock(data.currentUser.fullname) + '」的示例足迹');
    return S.user;
  }

  $('authBody').addEventListener('click', async function (e) {
    var p = e.target.closest('[data-persona]');
    var act = e.target.closest('[data-action]');
    try {
      if (p) {
        var persona = S.config.mockPersonas.find(function (x) { return x.id === p.getAttribute('data-persona'); });
        await mockLogin(p.getAttribute('data-persona'));
        renderAuthBody();
        setTimeout(closeAuth, 450);
        if (S.scene === 'voice' && !$('voiceInput').value.trim() && persona) typeIn(persona.defaultDilemma);
      } else if (act && act.getAttribute('data-action') === 'dev-self') {
        var data = await api('/api/auth/dev-self', { method: 'POST', body: {} });
        setUser(data.currentUser, '已读取你本人的知乎足迹');
        renderAuthBody();
        setTimeout(closeAuth, 450);
      } else if (act && act.getAttribute('data-action') === 'logout') {
        await api('/api/auth/logout', { method: 'POST', body: {} });
        setUser(null, '已断开知乎足迹');
        renderAuthBody();
      }
    } catch (err) {
      toast(err.message);
    }
  });
  $('authSheet').addEventListener('click', function (e) {
    // Clicks on the ::backdrop report the dialog itself as target; check coordinates.
    if (e.target !== $('authSheet')) return;
    var r = $('authSheet').getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeAuth();
  });

  init();
})();
