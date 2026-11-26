/*
 * ActionLens front end — scene director + report renderer.
 * Talks only to the same-origin JSON API in src/server.js.
 */
(function () {
  'use strict';

  // ── tiny helpers ────────────────────────────────
  var $ = function (id) { return document.getElementById(id); };
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
  function marked(s) { return esc(s).replace(/【([^】]+)】/g, '<mark>$1</mark>'); }
  function stripMock(name) { return String(name || '').replace(/（模拟知乎足迹）$/, ''); }
  function safeUrl(u) { return /^https?:\/\//i.test(String(u || '')) ? String(u) : '#'; }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function dateStr(ts) { var d = new Date(ts || Date.now()); return d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate()); }
  function fmtVotes(n) { n = Number(n) || 0; return n >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万' : String(n); }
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
    route: null,
    draft: { presetId: null, text: '', choices: {}, nickname: '' },
    calibIndex: 0,
    calibBusy: false,
    slice: null,
    scene: 'portal',
    partnerCache: {},
    developing: false,
  };

  var field = new window.LightField($('field'));

  var FIELD_MODE = { portal: 'portal', path: 'flow', moment: 'flow', voice: 'flow', calib: 'flow', sign: 'flow', develop: 'develop', report: 'report' };
  var STEP = { portal: -1, path: 0, moment: 0, voice: 0, calib: 0, sign: 0, develop: 1, report: 2 };

  var DEMO_PARTNERS = [
    { key: 'builder', name: '行动派猛人', note: '先跑通再说', body: { nickname: '行动派猛人', ignoreSession: true, dilemmaText: '点子一来就通宵猛干开三个新坑，前三天热情拉满，一到修琐碎 Bug 和写文档阶段就瞬间没电想弃坑。' } },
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
    renderBorrow();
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
  }

  function handleOAuthParams(params) {
    var changed = false;
    if (params.has('oauth_success')) { toast('知乎足迹已连接，诊断会参考你的收藏与关注'); params.delete('oauth_success'); changed = true; }
    if (params.has('oauth_error')) { toast('知乎授权没有完成，可以先用模拟足迹体验'); params.delete('oauth_error'); changed = true; }
    if (params.has('oauth_notice')) {
      params.delete('oauth_notice'); changed = true;
      toast('真实知乎授权暂未开放，先用模拟足迹体验');
      setTimeout(openAuth, 400);
    }
    if (changed) {
      var q = params.toString();
      history.replaceState(null, '', location.pathname + (q ? '?' + q : ''));
    }
  }

  async function loadInviter(id) {
    try {
      var data = await api('/api/slice/' + encodeURIComponent(id));
      S.inviter = data.inviter;
      var el = $('portalInvite');
      el.textContent = '「' + S.inviter.ownerName + '」邀请你合盘 · TA 此刻是「' + S.inviter.archetypeTitle + '」';
      el.hidden = false;
    } catch (_e) {
      toast('这条合盘邀请已过期，你仍然可以先切一张自己的');
    }
  }

  // ── static bindings ─────────────────────────────
  function bindStatic() {
    $('enterBtn').addEventListener('click', function () {
      if (!S.config) { toast('正在连接服务，请稍候'); return; }
      go('path');
    });
    $('brandBtn').addEventListener('click', function () { if (!S.developing) go('portal'); });
    $('footprintBtn').addEventListener('click', openAuth);

    document.addEventListener('keydown', function (e) {
      if (S.scene === 'portal' && S.config && e.key === 'Enter' && (document.activeElement === document.body || !document.activeElement)) {
        go('path');
      }
      if (S.scene === 'calib' && !e.metaKey && !e.ctrlKey && document.activeElement && document.activeElement.tagName !== 'INPUT') {
        var k = e.key.toLowerCase();
        var opts = $('calibOptions').querySelectorAll('.opt');
        if ((k === 'a' || k === '1') && opts[0]) opts[0].click();
        if ((k === 'b' || k === '2') && opts[1]) opts[1].click();
      }
    });

    document.querySelectorAll('[data-back]').forEach(function (b) {
      b.addEventListener('click', function () {
        var target = b.getAttribute('data-back');
        go(target, target === 'voice' ? { focus: 'voiceInput' } : {});
      });
    });

    document.querySelectorAll('.path').forEach(function (p) {
      p.addEventListener('pointermove', function (e) {
        var r = p.getBoundingClientRect();
        p.style.setProperty('--mx', (e.clientX - r.left) + 'px');
        p.style.setProperty('--my', (e.clientY - r.top) + 'px');
      });
      p.addEventListener('click', function () {
        var route = p.getAttribute('data-path');
        S.route = route;
        if (route === 'moment') go('moment');
        else go('voice', { focus: 'voiceInput' });
      });
    });

    $('moments').addEventListener('click', function (e) {
      var card = e.target.closest('.moment');
      if (!card) return;
      S.route = 'moment';
      S.draft.presetId = card.getAttribute('data-preset');
      S.draft.choices = {};
      $('signStep').textContent = '03';
      prepSign();
      go('sign', { focus: 'signInput' });
    });

    var voice = $('voiceInput');
    voice.addEventListener('input', onVoiceInput);
    voice.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('voiceNext').click(); }
    });
    $('voiceNext').addEventListener('click', function () {
      var text = voice.value.trim();
      if (text.length < 4) return;
      S.route = 'voice';
      S.draft.presetId = null;
      S.draft.text = text;
      S.calibIndex = 0;
      renderCalib();
      go('calib');
    });
    $('borrow').addEventListener('click', onBorrowClick);

    $('calibOptions').addEventListener('click', function (e) {
      var btn = e.target.closest('.opt');
      if (!btn || S.calibBusy) return;
      var q = S.config.microQuestions[S.calibIndex];
      S.draft.choices[q.id] = btn.getAttribute('data-opt');
      $('calibOptions').querySelectorAll('.opt').forEach(function (o) {
        o.classList.toggle('is-picked', o === btn);
        o.classList.toggle('is-dim', o !== btn);
      });
      S.calibBusy = true;
      setTimeout(function () { S.calibBusy = false; stepCalib(1); }, 520);
    });
    $('calibSkip').addEventListener('click', function () {
      if (S.calibBusy) return;
      var q = S.config.microQuestions[S.calibIndex];
      delete S.draft.choices[q.id];
      stepCalib(1);
    });
    $('calibBack').addEventListener('click', function () {
      if (S.calibBusy) return;
      if (S.calibIndex === 0) go('voice', { focus: 'voiceInput' });
      else stepCalib(-1);
    });

    $('signInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); develop(); } });
    $('signBack').addEventListener('click', function () {
      if (S.route === 'moment') go('moment');
      else { S.calibIndex = S.config.microQuestions.length - 1; renderCalib(); go('calib'); }
    });
    $('developBtn').addEventListener('click', develop);

    // report
    $('balRange').addEventListener('input', function (e) { setBal(Number(e.target.value)); });
    $('balAuto').addEventListener('click', autoBalance);
    $('timerBtn').addEventListener('click', toggleTimer);
    $('savePng').addEventListener('click', savePng);
    $('copyManual').addEventListener('click', async function () {
      var ok = await copyText(manualText());
      toast(ok ? '说明书文案已复制' : '复制失败，请手动选择文字');
    });
    $('copyInvite').addEventListener('click', async function () {
      var ok = await copyText(inviteUrl());
      toast(ok ? '邀请链接已复制，发给你想合盘的人' : '复制失败，请手动复制链接');
    });
    $('partners').addEventListener('click', function (e) {
      var b = e.target.closest('.partner');
      if (b) runDemoPartner(b);
    });
    $('matchPill').addEventListener('click', function () {
      $('matchPill').hidden = true;
      $('ch-dual').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    });
    $('restartBtn').addEventListener('click', function () {
      S.draft = { presetId: null, text: '', choices: {}, nickname: S.draft.nickname };
      $('voiceInput').value = '';
      onVoiceInput();
      go('path');
    });
    bindManualTilt();
  }

  // ── moments (presets) ───────────────────────────
  function renderMoments() {
    $('moments').innerHTML = (S.config.presets || []).map(function (p, i) {
      return '<button type="button" class="moment" data-preset="' + esc(p.id) + '" data-rise>' +
        '<span class="moment-no">' + pad2(i + 1) + '</span>' +
        '<span class="moment-badge">' + esc(p.badge) + '</span>' +
        '<span class="moment-title">' + esc(p.title) + '</span>' +
        '<span class="moment-go"><span>认领这一幕</span><span aria-hidden="true">→</span></span>' +
        '</button>';
    }).join('');
  }

  // ── voice ───────────────────────────────────────
  function onVoiceInput() {
    var v = $('voiceInput').value;
    var n = v.length;
    $('voiceCount').textContent = n + ' / 180';
    $('voiceMeter').style.width = Math.min(100, (n / 180) * 100) + '%';
    var ready = v.trim().length >= 4;
    $('voiceNext').disabled = !ready;
    $('voiceHint').textContent = !ready ? '一两句就够，越具体越准。' : n < 30 ? '可以了，也可以再多写一点细节。' : '很好，这已经足够具体。';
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
    if (t.enableZhihuOAuth && (S.config.mockPersonas || []).length) {
      html += '<span class="borrow-label">没想好怎么说？借一段知乎足迹（模拟授权，免密码）</span><div class="borrow-row">' +
        S.config.mockPersonas.map(function (p) {
          var active = S.user && stripMock(S.user.fullname) === stripMock(p.fullname);
          return '<button type="button" class="borrow-chip' + (active ? ' is-active' : '') + '" data-persona="' + esc(p.id) + '">' +
            '<img src="' + esc(p.avatar_path) + '" alt="" loading="lazy" />' + esc(stripMock(p.fullname)) + '</button>';
        }).join('') + '</div>';
    } else {
      html += '<span class="borrow-label">没想好怎么说？借一段典型处境</span><div class="borrow-row">' +
        (S.config.presets || []).map(function (p) {
          var label = String(p.badge || '').split('·').pop().trim();
          return '<button type="button" class="borrow-chip no-avatar" data-sample="' + esc(p.id) + '">' + esc(label) + '</button>';
        }).join('') + '</div>';
    }
    if (S.user && t.enableZhihuOAuth) {
      html += '<p class="footprint-note">已连接知乎足迹 <b>' + esc(stripMock(S.user.fullname)) + '</b>' +
        '<span>收藏夹 ' + (S.user.favlists || []).length + ' 个 · 关注 ' + (S.user.followees || []).length + ' 位，会一起参与诊断</span></p>';
    }
    $('borrow').innerHTML = html;
  }

  async function onBorrowClick(e) {
    var chip = e.target.closest('.borrow-chip');
    if (!chip) return;
    var pid = chip.getAttribute('data-persona');
    if (pid) {
      var persona = S.config.mockPersonas.find(function (p) { return p.id === pid; });
      try {
        await mockLogin(pid);
        if (persona) await typeIn(persona.defaultDilemma);
      } catch (err) { toast(err.message); }
      return;
    }
    var sid = chip.getAttribute('data-sample');
    var preset = (S.config.presets || []).find(function (p) { return p.id === sid; });
    if (preset) typeIn(preset.dilemmaText);
  }

  // ── calibration ─────────────────────────────────
  function renderCalib() {
    var qs = S.config.microQuestions || [];
    var q = qs[S.calibIndex];
    if (!q) return;
    $('calibCount').textContent = (S.calibIndex + 1) + ' / ' + qs.length;
    $('calibPrompt').textContent = q.prompt;
    $('calibOptions').innerHTML = q.options.map(function (o, i) {
      var m = String(o.label).match(/^([A-Z])[.．、]\s*([\s\S]*)$/);
      var letter = m ? m[1] : String.fromCharCode(65 + i);
      var text = m ? m[2] : o.label;
      var picked = S.draft.choices[q.id] === o.id;
      return '<button type="button" class="opt' + (picked ? ' is-picked' : '') + '" data-opt="' + esc(o.id) + '">' +
        '<span class="opt-letter">' + letter + '</span><span class="opt-text">' + esc(text) + '</span></button>';
    }).join('');
    $('calibDots').innerHTML = qs.map(function (qq, i) {
      var cls = i === S.calibIndex ? 'is-on' : S.draft.choices[qq.id] ? 'is-answered' : '';
      return '<i class="' + cls + '"></i>';
    }).join('');
    $('calibBack').textContent = S.calibIndex === 0 ? '← 改一下描述' : '← 上一题';
  }

  async function stepCalib(dir) {
    var qs = S.config.microQuestions || [];
    var next = S.calibIndex + dir;
    if (next >= qs.length) {
      $('signStep').textContent = '04';
      prepSign();
      go('sign', { focus: 'signInput' });
      return;
    }
    if (next < 0) return;
    S.calibBusy = true;
    var box = document.querySelector('#scene-calib .calib');
    box.classList.add('is-swapping');
    await wait(reduced ? 0 : 340);
    S.calibIndex = next;
    renderCalib();
    box.classList.remove('is-swapping');
    S.calibBusy = false;
  }

  function prepSign() {
    var input = $('signInput');
    input.placeholder = S.user ? stripMock(S.user.fullname) : '比如：深大夜航船';
    if (S.draft.nickname && !input.value) input.value = S.draft.nickname;
  }

  // ── develop (the ritual) ────────────────────────
  async function develop() {
    if (S.developing) return;
    S.developing = true;
    S.draft.nickname = $('signInput').value.trim();
    var body = S.draft.presetId
      ? { presetId: S.draft.presetId, nickname: S.draft.nickname }
      : { dilemmaText: S.draft.text, quickChoices: S.draft.choices, nickname: S.draft.nickname };
    var DUR = reduced ? 900 : 2900;
    var steps = Array.prototype.slice.call($('developLog').children);
    steps.forEach(function (li) { li.classList.remove('is-on', 'is-done'); });
    $('developPct').textContent = '00';

    await go('develop');
    field.startDevelop(DUR);
    var t0 = performance.now(), raf = 0;
    (function tick() {
      var p = Math.min(1, (performance.now() - t0) / DUR);
      $('developPct').textContent = pad2(Math.floor(p * 99));
      var idx = Math.min(steps.length - 1, Math.floor(p * steps.length));
      steps.forEach(function (li, i) { li.classList.toggle('is-done', i < idx); li.classList.toggle('is-on', i === idx); });
      if (p < 1) raf = requestAnimationFrame(tick);
    })();

    try {
      var results = await Promise.all([api('/api/diagnose', { method: 'POST', body: body }), wait(DUR)]);
      cancelAnimationFrame(raf);
      $('developPct').textContent = '100';
      steps.forEach(function (li) { li.classList.remove('is-on'); li.classList.add('is-done'); });
      S.slice = results[0].slice;
      await flash(function () {
        renderReport();
        return go('report', { instant: true });
      });
      afterReport();
    } catch (err) {
      cancelAnimationFrame(raf);
      toast(err.message || '显影失败，请再试一次');
      go(S.route === 'moment' ? 'moment' : 'sign');
    } finally {
      S.developing = false;
    }
  }

  async function flash(fn) {
    var el = $('flash');
    el.classList.add('is-on');
    await wait(reduced ? 0 : 260);
    await fn();
    await wait(reduced ? 0 : 120);
    el.classList.remove('is-on');
  }

  // ── report ──────────────────────────────────────
  function mood(m) {
    var mv = S.theme.moodVisuals || {};
    return mv[m] || mv.overthinking || {};
  }

  function sourceLabel(src) {
    if (src === 'zhihu_live_api') return '知乎实时检索';
    if (src === 'zhihu_api_cached') return '知乎检索 · 缓存';
    return '知乎精选离线库';
  }

  function inviteUrl() {
    return location.origin + '/?invite=' + encodeURIComponent(S.slice ? S.slice.sliceId : '');
  }

  function renderReport() {
    var s = S.slice, d = s.diagnosis, mv = mood(d.overused.stateMood), card = d.manualCard;
    document.documentElement.style.setProperty('--accent', mv.accent || '#e0a458');
    field.setFocus(d.overused.id, d.suppressed.id);
    $('balRange').value = 0;
    setBal(0);
    $('rx').classList.remove('is-open');
    resetTimer();

    var engine = d.engineSource === 'via_hybrid_llm' ? 'VIA 引擎 + 大模型润色' : 'VIA 确定性引擎';
    $('slip').innerHTML =
      '<span>SLICE № <b>' + esc(String(s.sliceId).toUpperCase()) + '</b></span>' +
      '<span>署名 <b>' + esc(s.ownerName) + '</b></span>' +
      '<span>' + dateStr(s.createdAt) + '</span>' +
      '<span class="tag">' + engine + '</span>' +
      '<span class="tag">' + sourceLabel(s.prescriptionSource) + '</span>' +
      (s.footprintUsed ? '<span class="tag">已融合知乎足迹</span>' : '');

    $('overName').textContent = d.overused.zhName;
    $('overEn').textContent = d.overused.enName + ' · ' + d.overused.virtueZh;
    $('overTitle').textContent = d.overused.overuseTitle;
    $('underName').textContent = d.suppressed.zhName;
    $('underEn').textContent = d.suppressed.enName + ' · ' + d.suppressed.virtueZh;
    $('underTitle').textContent = d.suppressed.underuseTitle || ('被压住的：' + d.suppressed.optimalTag);
    $('headline').innerHTML = marked(d.headline);

    // 01 why
    $('finderMedia').innerHTML = mv.image
      ? '<img src="' + esc(mv.image) + '" alt="' + esc(S.theme.mascotLabel || '') + '" />'
      : '<span class="finder-glyph" aria-hidden="true">' + esc(mv.glyph || '◈') + '</span>';
    $('finderCaption').textContent = mv.caption || '';
    $('mechanism').innerHTML = marked(d.mechanism);
    $('factGift').textContent = d.overused.optimalTag;
    $('factSymptom').textContent = d.overused.overuseSymptom;
    $('factCo').textContent = d.coOverused.zhName + ' · ' + d.coOverused.overuseTitle;

    // 02 balance
    $('balHot').textContent = d.overused.zhName;
    $('balCold').textContent = d.suppressed.zhName;
    $('rxText').textContent = d.counterIntuitiveRx;

    // 03 spectrum
    var ZONE = { overuse: '过载', co_overuse: '副过载', optimal: '适度' };
    $('spectrum').innerHTML = (d.topFive || []).map(function (t, i) {
      return '<li class="beam' + (t.zone === 'overuse' ? ' is-hot' : '') + '" style="--c:' + esc(t.color) + ';--v:' + Number(t.intensity) + '%;--d:' + i * 110 + 'ms" data-reveal>' +
        '<span class="beam-rank">' + pad2(i + 1) + '</span>' +
        '<span class="beam-name"><b>' + esc(t.zhName) + '</b><span>' + esc(t.virtueZh) + ' · ' + esc(t.enName) + '</span></span>' +
        '<span class="beam-bar"><i></i><em class="beam-zone mono ' + esc(t.zone) + '">' + (ZONE[t.zone] || '') + '</em></span>' +
        '<span class="beam-v">' + Number(t.intensity) + '</span></li>';
    }).join('');
    var seen = {};
    $('legend').innerHTML = (d.topFive || []).filter(function (t) {
      if (seen[t.virtueZh]) return false; seen[t.virtueZh] = 1; return true;
    }).map(function (t) { return '<span style="--c:' + esc(t.color) + '">' + esc(t.virtueZh) + '</span>'; }).join('') +
      '<span style="--c:transparent">数值为当前情境下的相对活跃度</span>';

    // 04 voices
    $('voicesSource').textContent = sourceLabel(s.prescriptionSource);
    $('voices').innerHTML = (s.prescriptions || []).map(function (p, i) {
      return '<article class="voice-card" data-reveal style="--d:' + i * 130 + 'ms">' +
        '<div class="voice-top"><b>处方 ' + pad2(i + 1) + '</b><span>▲ ' + fmtVotes(p.voteUpCount) + ' 赞同</span></div>' +
        '<h3 class="voice-title">' + esc(p.title) + '</h3>' +
        '<p class="voice-excerpt">' + esc(p.excerpt) + '</p>' +
        (p.commentHighlight ? '<p class="voice-comment">' + esc(p.commentHighlight) + '</p>' : '') +
        '<div class="voice-author"><b>' + esc(p.authorName) + '</b>' +
        (p.authorBadge ? '<span>' + esc(p.authorBadge) + '</span>' : '') +
        (p.authorityLevel ? '<span class="voice-lv">权威 Lv.' + esc(p.authorityLevel) + '</span>' : '') + '</div>' +
        '<a class="voice-link" href="' + esc(safeUrl(p.url)) + '" target="_blank" rel="noopener noreferrer">去知乎看原帖 ↗</a>' +
        '</article>';
    }).join('');

    // 05 manual
    $('manual').innerHTML =
      '<div class="m-top"><span>NO. ' + esc(String(s.sliceId).toUpperCase()) + '</span><span>' + dateStr(s.createdAt) + '</span></div>' +
      '<p class="m-kicker">个人使用说明书</p>' +
      '<h3 class="m-name">' + esc(s.ownerName) + '</h3>' +
      '<p class="m-arch">' + esc(card.archetypeTitle) + '</p>' +
      '<dl class="m-rows">' +
      '<div><dt>出厂优势</dt><dd>' + esc(card.factoryAdvantage) + '</dd></div>' +
      '<div><dt>过热警告</dt><dd>' + esc(card.overheatWarning) + '</dd></div>' +
      '<div><dt>重启方式</dt><dd>' + esc(card.rebootButton) + '</dd></div>' +
      '<div><dt>最佳搭档</dt><dd>' + esc(card.bestPartnerHint) + '</dd></div>' +
      '</dl>' +
      '<div class="m-foot"><div class="m-pair">过曝 <b>' + esc(d.overused.zhName) + '</b> · 欠曝 <b>' + esc(d.suppressed.zhName) + '</b><br>' + esc(S.theme.appTitle || '知势 ActionLens') + '</div>' +
      '<div class="m-stamp"><span><b>VIA</b>24 · OPT</span></div></div>';

    // 06 dual
    $('inviteUrl').textContent = inviteUrl();
    $('partners').innerHTML = DEMO_PARTNERS.map(function (p) {
      return '<button type="button" class="partner" data-key="' + p.key + '">' + esc(p.name) + '<small>' + esc(p.note) + '</small></button>';
    }).join('');
    $('dualResult').hidden = true;
    $('dualResult').innerHTML = '';
    $('matchPill').hidden = true;
    $('dualLede').textContent = S.inviter
      ? '「' + S.inviter.ownerName + '」邀请了你。你们俩的合盘就在下面；你也可以把自己的链接再发给别人。'
      : '把链接发给队友、合伙人或伴侣。对方切完自己的那一张，你们会看到谁踩油门、谁握方向盘，以及高压下最容易在哪件事上互掐。';

    setupReveal();
    setupRail();
  }

  function afterReport() {
    if (S.inviter && S.slice && S.inviter.sliceId !== S.slice.sliceId) {
      var inv = S.inviter;
      runMatch(
        { inviterSliceId: inv.sliceId, partnerSliceId: S.slice.sliceId },
        { ca: mood(inv.overused && inv.overused.stateMood).accent, cb: mood(S.slice.diagnosis.overused.stateMood).accent },
        false
      ).then(function () {
        var pill = $('matchPill');
        pill.textContent = '你和「' + inv.ownerName + '」的合盘已经出来了 ↓';
        pill.hidden = false;
      }).catch(function (err) { toast(err.message); });
    }
  }

  var revealObs = null;
  function setupReveal() {
    if (revealObs) revealObs.disconnect();
    var els = document.querySelectorAll('#scene-report [data-reveal]');
    els.forEach(function (el) { el.classList.remove('in'); });
    if (!('IntersectionObserver' in window)) { els.forEach(function (el) { el.classList.add('in'); }); return; }
    revealObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var el = en.target;
        el.classList.add('in');
        revealObs.unobserve(el);
        setTimeout(function () { el.style.setProperty('--d', '0ms'); }, 1800);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
    els.forEach(function (el) { revealObs.observe(el); });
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

  // ── 02 balance slider ───────────────────────────
  function setBal(v) {
    v = Math.max(0, Math.min(100, Math.round(v)));
    var b = v / 100;
    document.body.style.setProperty('--bal', b.toFixed(3));
    field.setBalance(b);
    $('balFill').style.width = v + '%';
    $('balRead').textContent = v + '%';
    var label = document.querySelector('.expose-mid-label');
    if (label) label.textContent = b < 0.4 ? '锁死' : b < 0.9 ? '松动' : '解锁';
    if (v >= 90 && !$('rx').classList.contains('is-open')) {
      $('rx').classList.add('is-open');
      $('balAuto').hidden = true;
    }
    if (v < 90) $('balAuto').hidden = false;
  }

  function autoBalance() {
    var range = $('balRange');
    var start = Number(range.value), t0 = performance.now(), dur = reduced ? 1 : 1300;
    (function step() {
      var p = Math.min(1, (performance.now() - t0) / dur);
      var e = 1 - Math.pow(1 - p, 3);
      var v = start + (100 - start) * e;
      range.value = v;
      setBal(v);
      if (p < 1) requestAnimationFrame(step);
    })();
  }

  // ── 15 minute timer ─────────────────────────────
  var T = { left: 900, running: false, id: 0 };
  var ARC = 119.38;
  function drawTimer() {
    $('timerRead').textContent = pad2(Math.floor(T.left / 60)) + ':' + pad2(T.left % 60);
    $('timerArc').style.strokeDashoffset = String(ARC * (T.left / 900));
    $('timerIcon').textContent = T.running ? 'Ⅱ' : '▶';
  }
  function resetTimer() {
    clearInterval(T.id);
    T.left = 900; T.running = false;
    $('timerLabel').textContent = '现在就开始';
    drawTimer();
  }
  function toggleTimer() {
    if (T.left <= 0) { resetTimer(); return; }
    T.running = !T.running;
    clearInterval(T.id);
    if (T.running) {
      $('timerLabel').textContent = '进行中 · 再点一下暂停';
      T.id = setInterval(function () {
        T.left -= 1;
        if (T.left <= 0) {
          T.left = 0; T.running = false; clearInterval(T.id);
          $('timerLabel').textContent = '15 分钟到。你已经动起来了。';
          toast('15 分钟到。不管做成什么样，你已经动起来了。');
        }
        drawTimer();
      }, 1000);
    } else {
      $('timerLabel').textContent = '已暂停';
    }
    drawTimer();
  }

  // ── 05 manual: tilt, copy, PNG ──────────────────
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

  function manualText() {
    var s = S.slice, d = s.diagnosis, c = d.manualCard;
    return [
      '【个人使用说明书】' + s.ownerName + ' · ' + c.archetypeTitle,
      '出厂优势：' + c.factoryAdvantage,
      '过热警告：' + c.overheatWarning,
      '重启方式：' + c.rebootButton,
      '最佳搭档：' + c.bestPartnerHint,
      '—— 过曝【' + d.overused.zhName + '】· 欠曝【' + d.suppressed.zhName + '】｜' + (S.theme.appTitle || '知势 ActionLens'),
      '来和我合盘：' + inviteUrl(),
    ].join('\n');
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
    var s = S.slice, d = s.diagnosis, c = d.manualCard;
    var SERIF = '"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif';
    var SANS = '"PingFang SC","Microsoft YaHei",sans-serif';
    var MONO = '"JetBrains Mono","SF Mono",Consolas,Menlo,monospace';
    var accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#e0a458';
    var W = 1080, P = 96, labelW = 190, textW = W - P * 2 - labelW;
    var cv = document.createElement('canvas'), ctx = cv.getContext('2d');

    var rows = [
      ['出厂优势', c.factoryAdvantage], ['过热警告', c.overheatWarning],
      ['重启方式', c.rebootButton], ['最佳搭档', c.bestPartnerHint],
    ];
    ctx.font = '34px ' + SERIF;
    var archLines = wrapLines(ctx, c.archetypeTitle, W - P * 2);
    ctx.font = '31px ' + SERIF;
    var rowLines = rows.map(function (r) { return wrapLines(ctx, r[1], textW); });
    var LH = 54;
    var H = 150 + 70 + 110 + archLines.length * 50 + 60;
    rowLines.forEach(function (ls) { H += ls.length * LH + 56; });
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
    ctx.textAlign = 'right'; ctx.fillText(dateStr(s.createdAt), W - P, y);
    ctx.textAlign = 'left';

    y += 100;
    ctx.font = '26px ' + SANS; ctx.fillStyle = dimInk;
    ctx.fillText('个 人 使 用 说 明 书', P, y);
    y += 100;
    ctx.font = '88px ' + SERIF; ctx.fillStyle = ink;
    ctx.fillText(s.ownerName, P, y);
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
      y += (rowLines[i].length - 1) * LH + 28;
      rule(y);
    });
    ctx.setLineDash([]);

    y += 90;
    ctx.font = '28px ' + SANS; ctx.fillStyle = 'rgba(22,22,26,0.78)';
    ctx.fillText('过曝【' + d.overused.zhName + '】 · 欠曝【' + d.suppressed.zhName + '】', P, y);
    ctx.font = '22px ' + MONO; ctx.fillStyle = dimInk;
    ctx.fillText(S.theme.appTitle || '知势 ActionLens', P, y + 46);
    ctx.fillText('合盘 ' + inviteUrl().replace(/^https?:\/\//, ''), P, y + 84);

    // stamp
    ctx.save();
    ctx.translate(W - P - 70, y + 20);
    ctx.rotate(-0.2);
    ctx.strokeStyle = accent; ctx.fillStyle = accent; ctx.lineWidth = 3; ctx.globalAlpha = 0.85;
    ctx.beginPath(); ctx.arc(0, 0, 70, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 60, 0, Math.PI * 2); ctx.lineWidth = 1; ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = 'bold 34px ' + MONO; ctx.fillText('VIA', 0, 8);
    ctx.font = '16px ' + MONO; ctx.fillText('24 · OPTIMAL', 0, 36);
    ctx.restore();

    cv.toBlob(function (blob) {
      if (!blob) { toast('导出失败，请稍后重试'); return; }
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'ActionLens_说明书_' + String(s.ownerName).replace(/[\\/:*?"<>|]/g, '') + '.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
      toast('高清说明书已保存');
    }, 'image/png');
  }

  // ── 06 dual match ───────────────────────────────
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
      return '<div><b>' + esc(p.name) + '</b><p>过曝【' + esc(p.overused) + '】· ' + esc(p.overuseTitle) + '<br>被锁住的是【' + esc(p.suppressed) + '】</p></div>';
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
    $('footprintLabel').textContent = S.user ? stripMock(S.user.fullname) : '连接知乎足迹';
  }

  function renderAuthBody() {
    var html = '';
    if (S.user) {
      var u = S.user;
      html += '<div class="me">' + (u.avatar_path ? '<img src="' + esc(u.avatar_path) + '" alt="" />' : '') +
        '<div><b>' + esc(stripMock(u.fullname)) + '</b><span>' + esc(u.headline || '') + '</span>' +
        '<div class="me-tags">' + (u.favlists || []).map(function (f) { return '<i>' + esc(f) + '</i>'; }).join('') + '</div></div></div>' +
        '<button type="button" class="ghost-btn" data-action="logout">断开知乎足迹</button>';
    } else {
      if (S.config.oauthRealReady) {
        html += '<a class="solid-btn oauth-btn" href="/api/auth/zhihu/login">用知乎账号授权</a>';
        html += '<span class="sheet-sub">或者，先用一份模拟足迹体验：</span>';
      } else {
        html += '<span class="sheet-sub">真实知乎授权将在开放平台上线后启用。现在可以先选一份模拟足迹：</span>';
      }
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

  async function mockLogin(personaId) {
    var data = await api('/api/auth/mock', { method: 'POST', body: { personaId: personaId } });
    S.user = data.currentUser;
    renderFootprintBtn();
    renderBorrow();
    toast('已载入「' + stripMock(S.user.fullname) + '」的知乎足迹');
    return S.user;
  }

  $('authBody').addEventListener('click', async function (e) {
    var p = e.target.closest('[data-persona]');
    var out = e.target.closest('[data-action="logout"]');
    try {
      if (p) {
        var persona = S.config.mockPersonas.find(function (x) { return x.id === p.getAttribute('data-persona'); });
        await mockLogin(p.getAttribute('data-persona'));
        renderAuthBody();
        setTimeout(closeAuth, 450);
        if (S.scene === 'voice' && !$('voiceInput').value.trim() && persona) typeIn(persona.defaultDilemma);
      } else if (out) {
        await api('/api/auth/logout', { method: 'POST', body: {} });
        S.user = null;
        renderFootprintBtn();
        renderBorrow();
        renderAuthBody();
        toast('已断开知乎足迹');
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
