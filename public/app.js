(function () {
  'use strict';

  let appConfig = null;
  let selectedChoices = {};
  let calibIndex = 0;
  let currentSlice = null;
  let pendingInviter = null;
  let busy = false;

  const $ = (id) => document.getElementById(id);
  const els = {
    authSlot: $('authSlot'),
    appSubtitle: $('appSubtitle'),
    contestBadge: $('contestBadge'),
    ipComplianceNote: $('ipComplianceNote'),
    inviteBanner: $('inviteBanner'),
    inviteBannerText: $('inviteBannerText'),
    entryView: $('entryView'),
    resultView: $('resultView'),
    presetGrid: $('presetGrid'),
    footprintIndicator: $('footprintIndicator'),
    dilemmaInput: $('dilemmaInput'),
    charCounter: $('charCounter'),
    calibSteps: $('calibSteps'),
    calibCount: $('calibCount'),
    microQuestionsBox: $('microQuestionsBox'),
    nicknameInput: $('nicknameInput'),
    runDiagnoseBtn: $('runDiagnoseBtn'),
    backToEntryBtn: $('backToEntryBtn'),
    brandHomeBtn: $('brandHomeBtn'),
    sliceIdLabel: $('sliceIdLabel'),
    engineModeBadge: $('engineModeBadge'),
    zhihuSourceBadge: $('zhihuSourceBadge'),
    mascotFrame: $('mascotFrame'),
    mascotCaption: $('mascotCaption'),
    ownerLabel: $('ownerLabel'),
    diagnosisHeadline: $('diagnosisHeadline'),
    diagnosisMechanism: $('diagnosisMechanism'),
    counterIntuitiveRx: $('counterIntuitiveRx'),
    tensionGauge: $('tensionGauge'),
    gaugeReadout: $('gaugeReadout'),
    gaugeUnlockBtn: $('gaugeUnlockBtn'),
    gaugeOverLabel: $('gaugeOverLabel'),
    gaugeLockLabel: $('gaugeLockLabel'),
    gaugeRail: $('gaugeRail'),
    gaugeTicks: $('gaugeTicks'),
    gaugePull: $('gaugePull'),
    gaugeNote: $('gaugeNote'),
    spectrumList: $('spectrumList'),
    spectrumDetail: $('spectrumDetail'),
    manualTitle: $('manualTitle'),
    manualSerial: $('manualSerial'),
    manualSheet: $('manualSheet'),
    manualCard: $('manualCard'),
    tagStage: $('tagStage'),
    downloadPosterBtn: $('downloadPosterBtn'),
    copyManualTextBtn: $('copyManualTextBtn'),
    prescriptionsGrid: $('prescriptionsGrid'),
    copyInviteLinkBtn: $('copyInviteLinkBtn'),
    dualMatchResult: $('dualMatchResult'),
    authDialog: $('authDialog'),
    authDialogClose: $('authDialogClose'),
    authDialogBody: $('authDialogBody'),
    sliceOverlay: $('sliceOverlay'),
    toast: $('toast'),
  };

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const wait = (ms) => new Promise((r) => setTimeout(r, reduceMotion.matches ? 0 : ms));

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('is-on');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => els.toast.classList.remove('is-on'), 2600);
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(url) {
    const s = String(url || '');
    return /^(https?:\/\/|\/)/i.test(s) ? s : '#';
  }

  const cleanName = (name) => String(name || '').replace(/（.*?）/g, '').trim();

  async function apiFetch(url, options = {}) {
    const resp = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      ...options,
    });
    try {
      return await resp.json();
    } catch (_e) {
      return { ok: false, error: `服务返回异常（${resp.status}）` };
    }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_e2) { ok = false; }
      ta.remove();
      return ok;
    }
  }

  /* ------------------------------------------------------------------ Theme */
  function applyTheme(theme) {
    document.title = `${theme.appTitle} · ActionLens`;
    els.appSubtitle.textContent = theme.appSubtitle;
    els.contestBadge.textContent = theme.badgeText;
    els.ipComplianceNote.textContent = theme.ipComplianceNote;
    const mark = document.querySelector('.brand-mark');
    if (theme.id === 'commercial' && mark) mark.textContent = 'VIA';
  }

  /* ------------------------------------------------------------------- Auth */
  function renderAuthSlot() {
    const user = appConfig.currentUser;
    if (!appConfig.theme.enableZhihuOAuth) {
      els.authSlot.innerHTML = '';
      els.footprintIndicator.hidden = true;
      return;
    }
    if (user) {
      els.authSlot.innerHTML = `
        <button type="button" class="user-pill" id="authTrigger" aria-haspopup="dialog">
          <img src="${escapeHtml(safeUrl(user.avatar_path))}" alt="" />
          <span class="user-pill-name">${escapeHtml(cleanName(user.fullname))}</span>
          <span class="connect-dot" aria-hidden="true"></span>
        </button>`;
    } else {
      els.authSlot.innerHTML = `
        <button type="button" class="connect-btn" id="authTrigger" aria-haspopup="dialog">
          <span class="connect-dot" aria-hidden="true"></span>连接知乎足迹
        </button>`;
    }
    $('authTrigger').addEventListener('click', openAuthDialog);
    updateFootprintIndicator();
  }

  function updateFootprintIndicator() {
    const user = appConfig.currentUser;
    const el = els.footprintIndicator;
    if (user && user.favlists && user.favlists.length) {
      el.classList.add('is-active');
      el.textContent = `✓ 已接入收藏夹：${user.favlists.slice(0, 2).join(' · ')}`;
    } else {
      el.classList.remove('is-active');
      el.textContent = '未连接知乎足迹 · 连接';
    }
  }

  function openAuthDialog() {
    renderAuthDialog();
    if (typeof els.authDialog.showModal === 'function') els.authDialog.showModal();
    else els.authDialog.setAttribute('open', '');
  }

  function closeAuthDialog() {
    if (typeof els.authDialog.close === 'function') els.authDialog.close();
    else els.authDialog.removeAttribute('open');
  }

  function renderAuthDialog() {
    const user = appConfig.currentUser;
    if (user) {
      els.authDialogBody.innerHTML = `
        <p class="sheet-lede">诊断时会参考这些足迹信号，让切片更贴近你的真实关注。</p>
        <div class="current-user">
          <img src="${escapeHtml(safeUrl(user.avatar_path))}" alt="" />
          <div>
            <div class="current-user-name">${escapeHtml(cleanName(user.fullname))}</div>
            <div class="current-user-meta">${escapeHtml(user.headline || '')}</div>
            <div class="current-user-meta">收藏夹：${escapeHtml((user.favlists || []).slice(0, 3).join(' · ') || '—')}</div>
          </div>
        </div>
        <div class="sheet-actions">
          <button type="button" class="btn-ghost" id="logoutBtn">断开连接</button>
          <button type="button" class="btn-ink" id="sheetDoneBtn">完成</button>
        </div>`;
      $('sheetDoneBtn').addEventListener('click', closeAuthDialog);
      $('logoutBtn').addEventListener('click', async () => {
        await apiFetch('/api/auth/logout', { method: 'POST' });
        appConfig.currentUser = null;
        renderAuthSlot();
        closeAuthDialog();
        showToast('已断开知乎足迹');
      });
      return;
    }

    const personas = (appConfig.mockPersonas || [])
      .map((p) => `
        <button type="button" class="persona" data-persona-id="${escapeHtml(p.id)}">
          <img src="${escapeHtml(safeUrl(p.avatar_path))}" alt="" loading="lazy" />
          <span>
            <span class="persona-name">${escapeHtml(cleanName(p.fullname))}</span>
            <span class="persona-headline">${escapeHtml(p.headline)}</span>
            <span class="persona-favs">${escapeHtml((p.favlists || []).slice(0, 2).join(' · '))}</span>
          </span>
        </button>`)
      .join('');

    els.authDialogBody.innerHTML = `
      <p class="sheet-lede">接入收藏夹与关注信号后，切片会参考你的真实行为足迹，而不只看一句话描述。</p>
      <div class="sheet-section-label">评委免密体验 · 载入模拟足迹</div>
      <div class="persona-list">${personas}</div>
      <div class="sheet-section-label">使用真实知乎账号</div>
      <button type="button" class="oauth-btn" id="zhihuOAuthBtn">知乎账号授权登录</button>
      <p class="oauth-note">${appConfig.oauthRealReady ? '将跳转知乎授权页，仅读取收藏夹与关注信息。' : '正式 AppID 下发前暂不可用，请先使用上方模拟足迹。'}</p>`;

    els.authDialogBody.querySelectorAll('.persona').forEach((btn) => {
      btn.addEventListener('click', () => loadPersona(btn));
    });
    $('zhihuOAuthBtn').addEventListener('click', () => {
      if (appConfig.oauthRealReady) window.location.href = '/api/auth/zhihu/login';
      else showToast('正式 AppID 下发前，请先使用模拟知乎足迹体验');
    });
  }

  async function loadPersona(btn) {
    if (btn.getAttribute('aria-busy') === 'true') return;
    btn.setAttribute('aria-busy', 'true');
    const res = await apiFetch('/api/auth/mock', {
      method: 'POST',
      body: JSON.stringify({ personaId: btn.getAttribute('data-persona-id') }),
    });
    btn.removeAttribute('aria-busy');
    if (!res.ok) {
      showToast(res.error || '载入失败，请重试');
      return;
    }
    appConfig.currentUser = res.currentUser;
    if (res.currentUser.defaultDilemma && !els.dilemmaInput.value.trim()) {
      els.dilemmaInput.value = res.currentUser.defaultDilemma;
      updateCounter();
    }
    const nick = cleanName(res.currentUser.fullname);
    els.nicknameInput.value = nick;
    renderAuthSlot();
    closeAuthDialog();
    showToast(`已载入「${nick}」的收藏夹与关注画像`);
  }

  /* ------------------------------------------------------------ Entry stage */
  function updateCounter() {
    const n = els.dilemmaInput.value.length;
    els.charCounter.textContent = `${String(n).padStart(3, '0')} / 180`;
    els.charCounter.classList.toggle('is-near', n >= 160);
  }

  function renderPresets() {
    els.presetGrid.innerHTML = (appConfig.presets || [])
      .map((p, i) => {
        const label = String(p.badge || '').split('·').pop().trim() || p.title;
        return `
          <button type="button" class="specimen" role="listitem" data-preset-id="${escapeHtml(p.id)}" title="${escapeHtml(p.title)}">
            <span class="specimen-no mono">#${String(i + 1).padStart(2, '0')}</span>${escapeHtml(label)}
          </button>`;
      })
      .join('');
    els.presetGrid.querySelectorAll('.specimen').forEach((btn) => {
      btn.addEventListener('click', () => {
        const presetId = btn.getAttribute('data-preset-id');
        runDiagnosis({ presetId, nickname: els.nicknameInput.value.trim() || undefined });
      });
    });
  }

  function renderMicroQuestions() {
    const qs = appConfig.microQuestions || [];
    els.calibSteps.innerHTML = qs
      .map((q, i) => `<button type="button" class="calib-step" role="tab" data-step="${i}" aria-label="第 ${i + 1} 题">${i + 1}</button>`)
      .join('');
    els.microQuestionsBox.innerHTML = qs
      .map((q, i) => `
        <div class="calib-panel" data-panel="${i}" role="tabpanel">
          <p class="calib-prompt">${escapeHtml(q.prompt)}</p>
          <div class="calib-options">
            ${q.options
              .map((opt, j) => {
                const text = String(opt.label).replace(/^[AB][.．、]\s*/, '');
                return `
                <button type="button" class="calib-opt" aria-pressed="false" data-qid="${escapeHtml(q.id)}" data-oid="${escapeHtml(opt.id)}">
                  <span class="calib-key">${j === 0 ? 'A' : 'B'}</span><span>${escapeHtml(text)}</span>
                </button>`;
              })
              .join('')}
          </div>
        </div>`)
      .join('');

    els.calibSteps.querySelectorAll('.calib-step').forEach((b) => {
      b.addEventListener('click', () => goToStep(Number(b.getAttribute('data-step'))));
    });
    els.microQuestionsBox.querySelectorAll('.calib-opt').forEach((btn) => {
      btn.addEventListener('click', () => {
        const qid = btn.getAttribute('data-qid');
        selectedChoices[qid] = btn.getAttribute('data-oid');
        els.microQuestionsBox
          .querySelectorAll(`.calib-opt[data-qid="${CSS.escape(qid)}"]`)
          .forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
        updateCalibState();
        const next = qs.findIndex((q, i) => i > calibIndex && !selectedChoices[q.id]);
        if (next !== -1) setTimeout(() => goToStep(next), reduceMotion.matches ? 0 : 220);
      });
    });
    goToStep(0);
  }

  function goToStep(i) {
    calibIndex = i;
    els.microQuestionsBox.style.transform = `translateX(${-100 * i}%)`;
    els.microQuestionsBox.querySelectorAll('.calib-panel').forEach((p, idx) => {
      if (idx === i) p.removeAttribute('inert');
      else p.setAttribute('inert', '');
    });
    updateCalibState();
  }

  function updateCalibState() {
    const qs = appConfig.microQuestions || [];
    const done = qs.filter((q) => selectedChoices[q.id]).length;
    els.calibCount.textContent = `已校准 ${done}/${qs.length}`;
    els.calibCount.classList.toggle('is-full', done === qs.length && qs.length > 0);
    els.calibSteps.querySelectorAll('.calib-step').forEach((b, idx) => {
      b.setAttribute('aria-selected', String(idx === calibIndex));
      b.classList.toggle('is-done', Boolean(qs[idx] && selectedChoices[qs[idx].id]));
    });
  }

  /* -------------------------------------------------------------- Diagnose */
  function setScan(on) {
    els.sliceOverlay.classList.toggle('is-on', on);
  }

  async function runDiagnosis(payload) {
    if (busy) return;
    busy = true;
    els.runDiagnoseBtn.disabled = true;
    const label = els.runDiagnoseBtn.querySelector('.btn-label');
    const orig = label.textContent;
    label.textContent = '切片中…';
    setScan(true);

    try {
      const [res] = await Promise.all([
        apiFetch('/api/diagnose', { method: 'POST', body: JSON.stringify(payload) }),
        wait(420),
      ]);
      if (!res.ok || !res.slice) {
        showToast(res.error || '诊断生成失败，请重试');
        return;
      }
      currentSlice = res.slice;
      renderSliceResult(currentSlice);

      if (pendingInviter && pendingInviter.sliceId !== currentSlice.sliceId) {
        const inviterId = pendingInviter.sliceId;
        pendingInviter = null;
        els.inviteBanner.hidden = true;
        await triggerDualMatch(inviterId, currentSlice.sliceId, true);
      }
    } catch (_err) {
      showToast('网络请求异常，请检查本地服务状态');
    } finally {
      setScan(false);
      busy = false;
      els.runDiagnoseBtn.disabled = false;
      label.textContent = orig;
    }
  }

  function showView(which) {
    const toResult = which === 'result';
    els.entryView.hidden = toResult;
    els.resultView.hidden = !toResult;
    window.scrollTo({ top: 0, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
    if (toResult) {
      els.resultView.classList.remove('is-revealing');
      void els.resultView.offsetWidth; // restart animation
      els.resultView.classList.add('is-revealing');
    }
  }

  function highlightHeadline(text, d) {
    const overNames = [d.overused.zhName, d.coOverused.zhName];
    return escapeHtml(text).replace(/【([^】]+)】/g, (m, inner) => {
      const isLock = inner.indexOf(d.suppressed.zhName) !== -1 && !overNames.some((n) => inner.indexOf(n) !== -1);
      return `<span class="${isLock ? 'hl-lock' : 'hl-over'}">【${inner}】</span>`;
    });
  }

  function renderSliceResult(slice) {
    const d = slice.diagnosis;
    const theme = appConfig.theme;
    const moodCfg = theme.moodVisuals[d.overused.stateMood] || theme.moodVisuals.overthinking;

    els.dualMatchResult.hidden = true;
    els.dualMatchResult.innerHTML = '';

    els.sliceIdLabel.textContent = `SLICE // ${String(slice.sliceId).toUpperCase()}`;
    const llm = d.engineSource === 'via_hybrid_llm';
    els.engineModeBadge.textContent = llm ? 'ENGINE // VIA + LLM' : 'ENGINE // VIA 确定性';
    const live = slice.prescriptionSource === 'zhihu_live_api' || slice.prescriptionSource === 'zhihu_api_cached';
    els.zhihuSourceBadge.textContent = live ? 'RX // 知乎开放平台实时' : 'RX // 知乎高赞精选库';
    els.zhihuSourceBadge.classList.toggle('is-live', live);

    // Mascot / glyph
    if (moodCfg.image) {
      els.mascotFrame.innerHTML = `<img src="${escapeHtml(safeUrl(moodCfg.image))}" alt="${escapeHtml(theme.mascotLabel || '状态镜像')}" />`;
    } else {
      els.mascotFrame.innerHTML = `<span class="mascot-glyph" style="color:${escapeHtml(moodCfg.accent || '#111827')}" aria-hidden="true">${escapeHtml(moodCfg.glyph || '◈')}</span>`;
    }
    els.mascotCaption.textContent = moodCfg.caption || '';

    els.ownerLabel.textContent = `${slice.ownerName} · 病灶切片${slice.footprintUsed ? ' · 已参考知乎足迹' : ''}`;
    els.diagnosisHeadline.innerHTML = highlightHeadline(d.headline, d);
    els.diagnosisMechanism.textContent = d.mechanism;
    els.counterIntuitiveRx.textContent = d.counterIntuitiveRx;

    renderGauge(d);
    renderSpectrum(d.topFive || []);
    renderManual(slice);
    renderPrescriptions(slice.prescriptions || []);

    showView('result');
  }

  /* ----------------------------------------------------------------- Gauge */
  let gaugeState = { tensionPos: 30, unlocked: false, d: null };

  function renderGauge(d) {
    const top = d.topFive || [];
    const a = (top[0] && top[0].intensity) || 80;
    const b = (top[1] && top[1].intensity) || 70;
    const tension = Math.round((a * 0.6 + b * 0.4));
    const pos = Math.max(10, Math.min(44, 50 - (tension - 50) * 0.9));
    gaugeState = { tensionPos: pos, unlocked: false, d, tension };

    if (!els.gaugeTicks.childElementCount) {
      els.gaugeTicks.innerHTML = Array.from({ length: 21 }, () => '<span></span>').join('');
    }

    els.gaugeOverLabel.innerHTML = `
      <small>用力过猛端</small>
      <strong>${escapeHtml(d.overused.zhName)} + ${escapeHtml(d.coOverused.zhName)}</strong>
      <small>${escapeHtml(d.overused.overuseTitle)}</small>`;
    els.gaugeLockLabel.innerHTML = `
      <small>被锁死端</small>
      <strong>${escapeHtml(d.suppressed.zhName)}</strong>
      <small>${escapeHtml(d.suppressed.underuseTitle || d.suppressed.optimalTag || '待唤醒')}</small>`;

    // start from center, then pull
    setGauge(50, 0, false);
    requestAnimationFrame(() => requestAnimationFrame(() => applyGaugeState()));
  }

  function setGauge(pos, pull, unlocked) {
    els.gaugeRail.style.setProperty('--pos', String(pos));
    els.gaugeRail.style.setProperty('--pull', String(pull));
    els.tensionGauge.classList.toggle('is-unlocked', unlocked);
    els.gaugeUnlockBtn.setAttribute('aria-pressed', String(unlocked));
  }

  function applyGaugeState() {
    const { tensionPos, unlocked, d, tension } = gaugeState;
    if (!d) return;
    if (unlocked) {
      setGauge(56, 0, true);
      els.gaugeReadout.textContent = 'BALANCE // 回到可调区';
      els.gaugeNote.textContent = `做完上面的 15 分钟微动作，就是在给【${d.suppressed.zhName}】松绑。不用压低你的长板，只要让被锁死的那端先动一下。`;
      els.gaugeUnlockBtn.textContent = '复位';
    } else {
      setGauge(tensionPos, (50 - tensionPos) / 50, false);
      els.gaugeReadout.textContent = `TENSION // ${tension}%`;
      els.gaugeNote.textContent = `【${d.overused.zhName}】和【${d.coOverused.zhName}】一起往左拽，越用力，【${d.suppressed.zhName}】越被拖离中线。`;
      els.gaugeUnlockBtn.textContent = '按下破局键';
    }
  }

  /* -------------------------------------------------------------- Spectrum */
  const zoneText = { overuse: '当前过载', co_overuse: '共振放大', optimal: '适度区' };

  function renderSpectrum(items) {
    els.spectrumList.innerHTML = items
      .map((item, i) => {
        const v = Math.max(0, Math.min(100, Number(item.intensity) || 0)) / 100;
        return `
          <li>
            <button type="button" class="spec-row zone-${escapeHtml(item.zone)}" style="--i:${i};--v:${v}" data-idx="${i}">
              <span class="spec-name">${escapeHtml(item.zhName)}<small>${escapeHtml(item.enName || '')}</small></span>
              <span class="spec-val">${Number(item.intensity) || 0}%</span>
              <span class="spec-track"><span class="spec-fill" style="display:block"></span></span>
            </button>
          </li>`;
      })
      .join('');
    const defaultText = '悬停或聚焦任一优势查看所属美德与状态。';
    els.spectrumDetail.textContent = defaultText;
    els.spectrumList.querySelectorAll('.spec-row').forEach((row) => {
      const item = items[Number(row.getAttribute('data-idx'))];
      const show = () => {
        els.spectrumDetail.textContent = `${item.zhName} · ${item.virtueZh || ''}美德 · ${zoneText[item.zone] || '适度区'} · 强度 ${item.intensity}%`;
      };
      row.addEventListener('mouseenter', show);
      row.addEventListener('focus', show);
      row.addEventListener('click', show);
      row.addEventListener('mouseleave', () => { els.spectrumDetail.textContent = defaultText; });
    });
  }

  /* ---------------------------------------------------------------- Manual */
  function manualRows(mc) {
    return [
      ['型号定性', mc.archetypeTitle, 'is-title'],
      ['出厂长板', mc.factoryAdvantage, ''],
      ['过热预警', mc.overheatWarning, 'is-warn'],
      ['重启按钮', mc.rebootButton, 'is-reboot'],
      ['最佳拍档', mc.bestPartnerHint, ''],
    ];
  }

  function renderManual(slice) {
    const mc = slice.diagnosis.manualCard;
    els.manualTitle.textContent = `${slice.ownerName} 的个人使用说明书`;
    els.manualSerial.textContent = `NO. ${String(slice.sliceId).toUpperCase()}`;
    els.manualSheet.innerHTML = manualRows(mc)
      .map(([k, v, cls]) => `<div class="manual-row ${cls}"><dt>${k}</dt><dd>${escapeHtml(v)}</dd></div>`)
      .join('');
  }

  function bindTagTilt() {
    const MAX = 4;
    const card = els.manualCard;
    els.tagStage.addEventListener('pointermove', (e) => {
      if (reduceMotion.matches || e.pointerType === 'touch') return;
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      card.style.setProperty('--ty', `${(x * 2 * MAX).toFixed(2)}deg`);
      card.style.setProperty('--tx', `${(-y * 2 * MAX).toFixed(2)}deg`);
    });
    els.tagStage.addEventListener('pointerleave', () => {
      card.style.setProperty('--tx', '0deg');
      card.style.setProperty('--ty', '0deg');
    });
  }

  /* --------------------------------------------------------- Prescriptions */
  function renderPrescriptions(list) {
    els.prescriptionsGrid.innerHTML = list
      .map((rx, i) => {
        const lv = Number(rx.authorityLevel) || 0;
        return `
          <article class="rx-col" style="--i:${i}">
            <div class="rx-meta mono">
              <span class="rx-no">RX // ${String(i + 1).padStart(2, '0')}</span>
              <span class="rx-lv${lv >= 4 ? ' is-high' : ''}">LV.${lv}</span>
              <span class="rx-votes">▲ ${Number(rx.voteUpCount || 0).toLocaleString('zh-CN')}</span>
            </div>
            <div class="rx-badge">${escapeHtml(rx.authorBadge || '')}</div>
            <h4>${escapeHtml(rx.title)}</h4>
            <p class="rx-excerpt">${escapeHtml(rx.excerpt)}</p>
            ${rx.commentHighlight ? `<blockquote class="rx-quote">${escapeHtml(rx.commentHighlight)}</blockquote>` : ''}
            <a class="rx-link" href="${escapeHtml(safeUrl(rx.url))}" target="_blank" rel="noopener noreferrer">在知乎阅读原文 ↗</a>
          </article>`;
      })
      .join('');
  }

  /* ------------------------------------------------------------ Dual match */
  async function triggerDualMatch(inviterSliceId, partnerSliceId, scrollTo) {
    const res = await apiFetch('/api/dual-match', {
      method: 'POST',
      body: JSON.stringify({ inviterSliceId, partnerSliceId }),
    });
    if (!res.ok) {
      showToast(res.error || '双人合盘计算失败');
      return;
    }
    const m = res.match;
    const score = Math.max(0, Math.min(100, Number(m.synergyScore) || 0));
    const pa = (m.pairSummary && m.pairSummary.personA) || {};
    const pb = (m.pairSummary && m.pairSummary.personB) || {};
    const topics = (res.sharedTopics || [])
      .map((t) => `<a href="${escapeHtml(safeUrl(t.url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(t.title)} ↗</a>`)
      .join('');

    els.dualMatchResult.innerHTML = `
      <div class="match-top">
        <div>
          <p class="match-pair">${escapeHtml(m.nameA)}${pa.overused ? `（${escapeHtml(pa.overused)}过载）` : ''} × ${escapeHtml(m.nameB)}${pb.overused ? `（${escapeHtml(pb.overused)}过载）` : ''}</p>
          <h4 class="match-title">${escapeHtml(m.chemistryTitle)}</h4>
        </div>
        <div class="synergy">
          <div class="synergy-num"><span id="synergyNum">0</span><small>%</small></div>
          <div class="synergy-label">互补契合度</div>
        </div>
      </div>
      <div class="synergy-track"><div class="synergy-fill" style="--v:${score / 100}"></div></div>
      <div class="match-cols">
        <div class="match-col is-plus"><h5>为什么能互补</h5><p>${escapeHtml(m.complementarity)}</p></div>
        <div class="match-col is-risk"><h5>高压下的雷区</h5><p>${escapeHtml(m.frictionPoint)}</p></div>
        <div class="match-col is-rule"><h5>防内耗口令</h5><p>${escapeHtml(m.collaborationRule)}</p></div>
      </div>
      ${topics ? `<div class="match-topics"><h5>今晚可以一起读的知乎话题</h5>${topics}</div>` : ''}`;
    els.dualMatchResult.hidden = false;
    countUp($('synergyNum'), score, 1000);
    if (scrollTo !== false) {
      els.dualMatchResult.scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
    }
  }

  function countUp(el, target, ms) {
    if (!el) return;
    if (reduceMotion.matches) { el.textContent = String(target); return; }
    const t0 = performance.now();
    const step = (t) => {
      const p = Math.min(1, (t - t0) / ms);
      const eased = 1 - Math.pow(1 - p, 4);
      el.textContent = String(Math.round(target * eased));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  async function runPartnerDemo(btn) {
    if (!currentSlice || btn.getAttribute('aria-busy') === 'true') return;
    const key = btn.getAttribute('data-partner-preset');
    let payload = { presetId: 'preset_empath', nickname: '高共情搭子' };
    if (key === 'preset_builder_fast') {
      payload = {
        dilemmaText: '看到目标就直接莽上去硬刚，讨厌开长会写文档，冲太猛容易漏看规则细节',
        quickChoices: { q1: 'perfection_trap', q2: 'solo_stubborn', q3: 'scattered_tabs' },
        behaviorTopics: ['勇敢', '冲劲', '硬刚'],
        nickname: '行动派猛人',
      };
    } else if (key === 'preset_collector') {
      payload = { presetId: 'preset_collector', nickname: '同款审慎派' };
    }
    btn.setAttribute('aria-busy', 'true');
    try {
      const pRes = await apiFetch('/api/diagnose', { method: 'POST', body: JSON.stringify(payload) });
      if (pRes.ok && pRes.slice) await triggerDualMatch(currentSlice.sliceId, pRes.slice.sliceId);
      else showToast(pRes.error || '示例搭档生成失败');
    } catch (_e) {
      showToast('网络请求异常');
    } finally {
      btn.removeAttribute('aria-busy');
    }
  }

  /* ------------------------------------------------------------ PNG export */
  function exportManualPosterPng() {
    if (!currentSlice) return;
    const d = currentSlice.diagnosis;
    const mc = d.manualCard;
    const W = 900;
    const H = 1180;
    const scale = Math.max(2, Math.min(3, window.devicePixelRatio || 2));
    const canvas = document.createElement('canvas');
    canvas.width = W * scale;
    canvas.height = H * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);

    const SERIF = '"Songti SC", "STSong", "SimSun", Georgia, serif';
    const SANS = '-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
    const MONO = 'ui-monospace, Consolas, monospace';
    const C = { paper: '#F7F8FA', ink: '#111827', ink2: '#374151', ink3: '#6B7280', line: '#E5E7EB', red: '#DC2626', jade: '#059669', cobalt: '#1772F6' };

    const rr = (x, y, w, h, r) => {
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
      else ctx.rect(x, y, w, h);
    };

    ctx.fillStyle = C.paper;
    ctx.fillRect(0, 0, W, H);
    rr(48, 48, W - 96, H - 96, 16);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#D1D5DB';
    ctx.lineWidth = 1;
    ctx.stroke();

    const X = 96;
    const MAXW = W - 192;

    // top: hole + serial
    ctx.beginPath();
    ctx.arc(X + 8, 104, 9, 0, Math.PI * 2);
    ctx.fillStyle = C.paper;
    ctx.fill();
    ctx.strokeStyle = '#D1D5DB';
    ctx.stroke();
    ctx.fillStyle = C.ink3;
    ctx.font = `14px ${MONO}`;
    ctx.textAlign = 'right';
    ctx.fillText(`NO. ${String(currentSlice.sliceId).toUpperCase()}`, W - 96, 109);
    ctx.textAlign = 'left';

    ctx.fillStyle = C.ink3;
    ctx.font = `16px ${SANS}`;
    ctx.fillText(`${currentSlice.ownerName} 的个人使用说明书`, X, 168);

    function wrap(text, font, color, lh, y, maxLines) {
      ctx.font = font;
      ctx.fillStyle = color;
      let line = '';
      let lines = 0;
      for (const ch of String(text || '')) {
        if (ctx.measureText(line + ch).width > MAXW) {
          ctx.fillText(line, X, y);
          y += lh;
          line = ch;
          lines += 1;
          if (maxLines && lines >= maxLines) return y;
        } else line += ch;
      }
      if (line) { ctx.fillText(line, X, y); y += lh; }
      return y;
    }

    let y = wrap(mc.archetypeTitle, `bold 38px ${SERIF}`, C.ink, 50, 222);

    // tension line
    y += 8;
    ctx.font = `bold 18px ${SANS}`;
    ctx.fillStyle = C.red;
    const overTxt = `过载：${d.overused.zhName}（${d.overused.overuseTitle}）`;
    ctx.fillText(overTxt, X, y);
    y += 30;
    ctx.fillStyle = C.jade;
    ctx.fillText(`待唤醒：${d.suppressed.zhName}`, X, y);
    y += 28;

    ctx.strokeStyle = C.line;
    ctx.beginPath();
    ctx.moveTo(X, y);
    ctx.lineTo(W - 96, y);
    ctx.stroke();
    y += 44;

    const rows = manualRows(mc).slice(1);
    rows.forEach(([k, v, cls]) => {
      ctx.font = `15px ${SANS}`;
      ctx.fillStyle = C.ink3;
      ctx.fillText(k, X, y);
      y += 32;
      const color = cls === 'is-warn' ? C.red : cls === 'is-reboot' ? C.jade : C.ink;
      y = wrap(v, `20px ${SANS}`, color, 32, y);
      y += 22;
    });

    // perforation
    const py = H - 168;
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = '#D1D5DB';
    ctx.beginPath();
    ctx.moveTo(48, py);
    ctx.lineTo(W - 48, py);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = C.ink;
    ctx.font = `bold 22px ${SERIF}`;
    ctx.fillText(appConfig.theme.id === 'commercial' ? 'VIA ActionLens' : '知势 ActionLens', X, py + 54);
    ctx.fillStyle = C.ink3;
    ctx.font = `13px ${MONO}`;
    ctx.fillText('VIA-24 · OPTIMAL-USE MODEL', X, py + 82);

    const link = document.createElement('a');
    link.download = `${currentSlice.ownerName}_个人使用说明书.png`;
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    link.remove();
    showToast('已导出高清说明书 PNG');
  }

  /* ------------------------------------------------------------------ Init */
  function goHome() {
    if (!els.resultView.hidden) showView('entry');
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function bindEvents() {
    els.dilemmaInput.addEventListener('input', updateCounter);
    els.dilemmaInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) els.runDiagnoseBtn.click();
    });
    els.footprintIndicator.addEventListener('click', openAuthDialog);

    els.runDiagnoseBtn.addEventListener('click', () => {
      const text = els.dilemmaInput.value.trim();
      const hasChoice = Object.keys(selectedChoices).length > 0;
      if (!text && !hasChoice && !appConfig.currentUser) {
        showToast('写一句处境、点一道校准题，或直接载入上方标本');
        els.dilemmaInput.focus();
        return;
      }
      runDiagnosis({
        dilemmaText: text,
        quickChoices: selectedChoices,
        nickname: els.nicknameInput.value.trim(),
      });
    });

    els.backToEntryBtn.addEventListener('click', () => showView('entry'));
    els.brandHomeBtn.addEventListener('click', goHome);

    els.gaugeUnlockBtn.addEventListener('click', () => {
      gaugeState.unlocked = !gaugeState.unlocked;
      applyGaugeState();
    });

    els.downloadPosterBtn.addEventListener('click', exportManualPosterPng);
    els.copyManualTextBtn.addEventListener('click', async () => {
      if (!currentSlice) return;
      const mc = currentSlice.diagnosis.manualCard;
      const text = [`【${currentSlice.ownerName} 的个人使用说明书】`]
        .concat(manualRows(mc).map(([k, v]) => `${k}：${v}`))
        .join('\n');
      showToast((await copyText(text)) ? '说明书文案已复制' : '复制失败，请手动选择文本');
    });

    els.copyInviteLinkBtn.addEventListener('click', async () => {
      if (!currentSlice) return;
      const url = `${window.location.origin}/?invite=${encodeURIComponent(currentSlice.sliceId)}`;
      showToast((await copyText(url)) ? '合盘邀请链接已复制，发给对方即可' : url);
    });

    document.querySelectorAll('[data-partner-preset]').forEach((btn) => {
      btn.addEventListener('click', () => runPartnerDemo(btn));
    });

    els.authDialogClose.addEventListener('click', closeAuthDialog);
    els.authDialog.addEventListener('click', (e) => {
      if (e.target === els.authDialog) closeAuthDialog();
    });

    bindTagTilt();
  }

  async function init() {
    bindEvents();
    updateCounter();
    try {
      appConfig = await apiFetch('/api/config');
    } catch (_e) {
      showToast('无法连接本地服务，请确认 npm start 已运行');
      return;
    }
    if (!appConfig || !appConfig.theme) {
      showToast('配置加载失败，请刷新重试');
      return;
    }
    applyTheme(appConfig.theme);
    renderAuthSlot();
    renderPresets();
    renderMicroQuestions();

    const params = new URLSearchParams(window.location.search);
    const inviteId = params.get('invite');
    if (inviteId) {
      const inv = await apiFetch(`/api/slice/${encodeURIComponent(inviteId)}`);
      if (inv.ok && inv.inviter) {
        pendingInviter = inv.inviter;
        els.inviteBannerText.textContent = `「${pendingInviter.ownerName}（${pendingInviter.archetypeTitle}）」邀你合盘。切完你自己的切片，会自动生成你俩的互补与防雷报告。`;
        els.inviteBanner.hidden = false;
      } else {
        showToast(inv.error || '邀请切片不存在或已过期');
      }
    }
    if (params.get('oauth_success')) showToast('知乎授权成功，已载入你的收藏夹与关注画像');
    if (params.get('oauth_error')) showToast('知乎授权未完成，可先用模拟足迹体验');
    if (params.get('oauth_notice')) showToast('正式 AppID 下发前，请先使用模拟知乎足迹');
  }

  init();
})();
