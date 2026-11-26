(function () {
  let appConfig = null;
  let selectedChoices = {};
  let currentSlice = null;
  let pendingInviter = null;

  const els = {
    appTitle: document.getElementById('appTitle'),
    appSubtitle: document.getElementById('appSubtitle'),
    contestBadge: document.getElementById('contestBadge'),
    ipComplianceNote: document.getElementById('ipComplianceNote'),
    authZone: document.getElementById('authZone'),
    inviteBanner: document.getElementById('inviteBanner'),
    inviteBannerText: document.getElementById('inviteBannerText'),
    entryView: document.getElementById('entryView'),
    resultView: document.getElementById('resultView'),
    presetGrid: document.getElementById('presetGrid'),
    footprintIndicator: document.getElementById('footprintIndicator'),
    dilemmaInput: document.getElementById('dilemmaInput'),
    charCounter: document.getElementById('charCounter'),
    microQuestionsBox: document.getElementById('microQuestionsBox'),
    nicknameInput: document.getElementById('nicknameInput'),
    runDiagnoseBtn: document.getElementById('runDiagnoseBtn'),
    backToEntryBtn: document.getElementById('backToEntryBtn'),
    brandHomeBtn: document.getElementById('brandHomeBtn'),
    engineModeBadge: document.getElementById('engineModeBadge'),
    zhihuSourceBadge: document.getElementById('zhihuSourceBadge'),
    mascotFrame: document.getElementById('mascotFrame'),
    mascotCaption: document.getElementById('mascotCaption'),
    conflictPills: document.getElementById('conflictPills'),
    diagnosisHeadline: document.getElementById('diagnosisHeadline'),
    diagnosisMechanism: document.getElementById('diagnosisMechanism'),
    counterIntuitiveRx: document.getElementById('counterIntuitiveRx'),
    spectrumList: document.getElementById('spectrumList'),
    manualTitle: document.getElementById('manualTitle'),
    manualSheet: document.getElementById('manualSheet'),
    downloadPosterBtn: document.getElementById('downloadPosterBtn'),
    copyManualTextBtn: document.getElementById('copyManualTextBtn'),
    prescriptionsGrid: document.getElementById('prescriptionsGrid'),
    copyInviteLinkBtn: document.getElementById('copyInviteLinkBtn'),
    dualMatchResult: document.getElementById('dualMatchResult'),
    toast: document.getElementById('toast'),
  };

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => els.toast.classList.add('hidden'), 2600);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function apiFetch(url, options = {}) {
    const resp = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    return resp.json();
  }

  function applyTheme(theme) {
    document.title = theme.appTitle;
    els.appTitle.textContent = theme.appTitle;
    els.appSubtitle.textContent = theme.appSubtitle;
    els.contestBadge.textContent = theme.badgeText;
    els.ipComplianceNote.textContent = theme.ipComplianceNote;
  }

  function renderAuthZone() {
    const user = appConfig.currentUser;
    if (!appConfig.theme.enableZhihuOAuth) {
      els.authZone.innerHTML = '';
      return;
    }

    if (user) {
      els.authZone.innerHTML = `
        <div class="user-pill">
          <img src="${escapeHtml(user.avatar_path)}" alt="avatar" />
          <span><strong>${escapeHtml(user.fullname)}</strong></span>
          <button type="button" class="ghost-btn" id="logoutBtn" style="padding:3px 9px;font-size:12px;">退出</button>
        </div>
      `;
      document.getElementById('logoutBtn').addEventListener('click', async () => {
        await apiFetch('/api/auth/logout', { method: 'POST' });
        appConfig.currentUser = null;
        renderAuthZone();
        updateFootprintBanner();
        showToast('已退出知乎足迹连接');
      });
    } else {
      const personaOptions = (appConfig.mockPersonas || [])
        .map((p) => `<option value="${escapeHtml(p.id)}">⚡ 载入模拟知乎足迹：${escapeHtml(p.fullname.replace(/（.*）/, ''))}</option>`)
        .join('');

      els.authZone.innerHTML = `
        <select class="persona-select" id="mockPersonaSelect">
          <option value="">评委免密体验：一键载入知乎足迹画像…</option>
          ${personaOptions}
        </select>
        <button type="button" class="secondary-btn" id="zhihuOAuthBtn">
          🔗 知乎账号登录
        </button>
      `;

      document.getElementById('mockPersonaSelect').addEventListener('change', async (e) => {
        const pid = e.target.value;
        if (!pid) return;
        const res = await apiFetch('/api/auth/mock', {
          method: 'POST',
          body: JSON.stringify({ personaId: pid }),
        });
        if (res.ok) {
          appConfig.currentUser = res.currentUser;
          if (res.currentUser.defaultDilemma && !els.dilemmaInput.value.trim()) {
            els.dilemmaInput.value = res.currentUser.defaultDilemma;
            els.charCounter.textContent = `${els.dilemmaInput.value.length} / 180`;
          }
          els.nicknameInput.value = res.currentUser.fullname.replace(/（.*）/, '');
          renderAuthZone();
          updateFootprintBanner();
          showToast(`已载入「${els.nicknameInput.value}」的收藏夹与关注画像！`);
        }
      });

      document.getElementById('zhihuOAuthBtn').addEventListener('click', () => {
        if (appConfig.oauthRealReady) {
          window.location.href = '/api/auth/zhihu/login';
        } else {
          showToast('12月5日建项分配正式 AppID 前，请使用左侧下拉框一键体验知乎足迹画像');
        }
      });
    }
  }

  function updateFootprintBanner() {
    const user = appConfig.currentUser;
    if (user && user.favlists && user.favlists.length > 0) {
      els.footprintIndicator.className = 'footprint-indicator active';
      els.footprintIndicator.textContent = `✓ 已接入知乎收藏夹信号：${user.favlists.slice(0, 2).join(' · ')}`;
    } else {
      els.footprintIndicator.className = 'footprint-indicator';
      els.footprintIndicator.textContent = '未连接知乎足迹（可点右上角载入，或直接下方点选）';
    }
  }

  function renderPresets() {
    els.presetGrid.innerHTML = (appConfig.presets || [])
      .map(
        (p) => `
        <button type="button" class="preset-item" data-preset-id="${escapeHtml(p.id)}">
          <div>
            <div class="preset-badge">${escapeHtml(p.badge)}</div>
            <div class="preset-title">${escapeHtml(p.title)}</div>
          </div>
          <div class="preset-go">点击 0.2 秒直出病灶切片与知乎处方 →</div>
        </button>
      `
      )
      .join('');

    els.presetGrid.querySelectorAll('.preset-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        runDiagnosis({ presetId: btn.getAttribute('data-preset-id') });
      });
    });
  }

  function renderMicroQuestions() {
    els.microQuestionsBox.innerHTML = (appConfig.microQuestions || [])
      .map(
        (q) => `
        <div class="mq-row">
          <div class="mq-prompt">${escapeHtml(q.prompt)}</div>
          <div class="mq-options">
            ${q.options
              .map(
                (opt) => `
              <button type="button" class="mq-opt-btn" data-qid="${escapeHtml(q.id)}" data-oid="${escapeHtml(opt.id)}">
                ${escapeHtml(opt.label)}
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      `
      )
      .join('');

    els.microQuestionsBox.querySelectorAll('.mq-opt-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const qid = btn.getAttribute('data-qid');
        const oid = btn.getAttribute('data-oid');
        selectedChoices[qid] = oid;
        els.microQuestionsBox
          .querySelectorAll(`.mq-opt-btn[data-qid="${qid}"]`)
          .forEach((b) => b.classList.toggle('selected', b === btn));
      });
    });
  }

  async function runDiagnosis(payload) {
    els.runDiagnoseBtn.disabled = true;
    const origText = els.runDiagnoseBtn.textContent;
    els.runDiagnoseBtn.textContent = '正在切开优势冲突结构…';

    try {
      const res = await apiFetch('/api/diagnose', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (!res.ok || !res.slice) {
        showToast(res.error || '诊断生成失败，请重试');
        return;
      }
      currentSlice = res.slice;
      renderSliceResult(currentSlice);

      // If user arrived via an invite link, automatically trigger Dual Match!
      if (pendingInviter && pendingInviter.sliceId !== currentSlice.sliceId) {
        await triggerDualMatch(pendingInviter.sliceId, currentSlice.sliceId);
      }
    } catch (_err) {
      showToast('网络请求异常，请检查本地服务状态');
    } finally {
      els.runDiagnoseBtn.disabled = false;
      els.runDiagnoseBtn.textContent = origText;
    }
  }

  function renderSliceResult(slice) {
    const d = slice.diagnosis;
    const theme = appConfig.theme;
    const moodCfg = theme.moodVisuals[d.overused.stateMood] || theme.moodVisuals.overthinking;

    els.entryView.classList.add('hidden');
    els.resultView.classList.remove('hidden');
    els.dualMatchResult.classList.add('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });

    els.engineModeBadge.textContent =
      d.engineSource === 'via_hybrid_llm' ? '⚡ VIA 混合大模型精调' : '⚡ VIA 确定性冲突引擎 (<20ms)';
    els.zhihuSourceBadge.textContent =
      slice.prescriptionSource === 'zhihu_live_api' || slice.prescriptionSource === 'zhihu_api_cached'
        ? '🔵 实时知乎开放平台 API'
        : '📘 知乎高赞精选样本库（离线兜底）';

    // Mascot / Mood visual
    if (moodCfg.image) {
      els.mascotFrame.innerHTML = `<img src="${escapeHtml(moodCfg.image)}" alt="状态镜像" />`;
    } else {
      els.mascotFrame.innerHTML = `<div class="mascot-glyph" style="color:${escapeHtml(moodCfg.accent)}">${escapeHtml(moodCfg.glyph || '◈')}</div>`;
    }
    els.mascotCaption.textContent = moodCfg.caption;

    // Conflict pills & copy
    els.conflictPills.innerHTML = `
      <span class="pill-overuse">🔥 用力过猛病灶：${escapeHtml(d.overused.zhName)}（${escapeHtml(d.overused.overuseTitle)}）</span>
      <span>×</span>
      <span class="pill-overuse">副过载：${escapeHtml(d.coOverused.zhName)}</span>
      <span>➔</span>
      <span class="pill-suppressed">🔒 被锁死的破局键：${escapeHtml(d.suppressed.zhName)}</span>
    `;
    els.diagnosisHeadline.textContent = d.headline;
    els.diagnosisMechanism.textContent = d.mechanism;
    els.counterIntuitiveRx.textContent = d.counterIntuitiveRx;

    // VIA Top 5 Spectrum
    els.spectrumList.innerHTML = d.topFive
      .map((item) => {
        const isOver = item.zone === 'overuse';
        const barColor = isOver ? '#e11d48' : item.zone === 'co_overuse' ? '#f59e0b' : item.color;
        const zoneTag = isOver ? '（当前过载警戒）' : item.zone === 'co_overuse' ? '（共振放大）' : `（${item.virtueZh}美德）`;
        return `
          <div>
            <div class="spec-row-top">
              <span>${escapeHtml(item.zhName)} <small style="color:#64748b;font-weight:500;">${escapeHtml(zoneTag)}</small></span>
              <span style="color:${barColor}">${item.intensity}%</span>
            </div>
            <div class="spec-bar-track">
              <div class="spec-bar-fill" style="width:${item.intensity}%;background:${barColor};"></div>
            </div>
          </div>
        `;
      })
      .join('');

    // Personal Operating Manual
    const mc = d.manualCard;
    els.manualTitle.textContent = `${slice.ownerName} 的个人使用说明书`;
    els.manualSheet.innerHTML = `
      <div class="manual-row"><strong>🏷️ 型号定性：</strong>${escapeHtml(mc.archetypeTitle)}</div>
      <div class="manual-row"><strong>✨ 出厂长板：</strong>${escapeHtml(mc.factoryAdvantage)}</div>
      <div class="manual-row"><strong>⚠️ 过热预警：</strong>${escapeHtml(mc.overheatWarning)}</div>
      <div class="manual-row"><strong>🔑 重启按钮：</strong>${escapeHtml(mc.rebootButton)}</div>
      <div class="manual-row"><strong>🤝 最佳拍档：</strong>${escapeHtml(mc.bestPartnerHint)}</div>
    `;

    // Zhihu Prescriptions
    els.prescriptionsGrid.innerHTML = (slice.prescriptions || [])
      .map(
        (rx) => `
        <article class="rx-card">
          <div>
            <div class="rx-author-bar">
              <span class="auth-badge">Lv.${escapeHtml(rx.authorityLevel)} · ${escapeHtml(rx.authorBadge)}</span>
              <span style="color:#64748b;">▲ ${Number(rx.voteUpCount || 0).toLocaleString()} 赞同</span>
            </div>
            <h4 style="margin:8px 0 6px;">${escapeHtml(rx.title)}</h4>
            <p class="rx-excerpt">${escapeHtml(rx.excerpt)}</p>
          </div>
          <div>
            ${rx.commentHighlight ? `<div class="rx-comment" style="margin-bottom:8px;">💬 ${escapeHtml(rx.commentHighlight)}</div>` : ''}
            <a class="rx-link" href="${escapeHtml(rx.url)}" target="_blank" rel="noopener noreferrer">
              前往知乎查看真实经验讨论 ↗
            </a>
          </div>
        </article>
      `
      )
      .join('');
  }

  async function triggerDualMatch(inviterSliceId, partnerSliceId) {
    const res = await apiFetch('/api/dual-match', {
      method: 'POST',
      body: JSON.stringify({ inviterSliceId, partnerSliceId }),
    });
    if (!res.ok) {
      showToast(res.error || '双人合盘计算失败');
      return;
    }
    const m = res.match;
    const topicsHtml = (res.sharedTopics || [])
      .map(
        (t) => `
        <a class="rx-link" href="${escapeHtml(t.url)}" target="_blank" rel="noopener noreferrer" style="display:block;margin-top:4px;">
          📖 共读推荐：${escapeHtml(t.title)} ↗
        </a>
      `
      )
      .join('');

    els.dualMatchResult.classList.remove('hidden');
    els.dualMatchResult.innerHTML = `
      <div class="match-banner">
        <div class="match-header">
          <div>
            <span class="step-tag accent-purple-tag">双人 VIA 优势化学反应报告</span>
            <h4 style="font-size:18px;font-weight:850;">${escapeHtml(m.nameA)} × ${escapeHtml(m.nameB)}：${escapeHtml(m.chemistryTitle)}</h4>
          </div>
          <span class="synergy-score">互补契合度 ${m.synergyScore}%</span>
        </div>
        <div class="match-grid">
          <div class="match-box">
            <strong>⚡ 为什么你俩能互补破局：</strong>
            <p style="margin-top:4px;color:#334155;">${escapeHtml(m.complementarity)}</p>
          </div>
          <div class="match-box">
            <strong>💥 高压下最易互掐的雷区：</strong>
            <p style="margin-top:4px;color:#334155;">${escapeHtml(m.frictionPoint)}</p>
          </div>
          <div class="match-box">
            <strong>🛡️ 防内耗协作口令：</strong>
            <p style="margin-top:4px;color:#065f46;font-weight:600;">${escapeHtml(m.collaborationRule)}</p>
          </div>
        </div>
        <div style="margin-top:12px;padding-top:10px;border-top:1px dashed #cbd5e1;">
          <strong style="font-size:13px;">💬 适合你俩今晚一起聊的知乎话题：</strong>
          ${topicsHtml}
        </div>
      </div>
    `;
    els.dualMatchResult.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // Pure HTML5 Canvas PNG Poster Exporter (Zero external CDN dependencies!)
  function exportManualPosterPng() {
    if (!currentSlice) return;
    const d = currentSlice.diagnosis;
    const mc = d.manualCard;
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 620;
    const ctx = canvas.getContext('2d');

    // Background gradient
    const grad = ctx.createLinearGradient(0, 0, 960, 620);
    grad.addColorStop(0, '#eff6ff');
    grad.addColorStop(1, '#f5f3ff');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 960, 620);

    // Inner white card
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(36, 36, 888, 548, 24);
    ctx.fill();
    ctx.strokeStyle = '#bfdbfe';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Header tag
    ctx.fillStyle = '#1772f6';
    ctx.font = 'bold 18px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText(`${appConfig.theme.appTitle} · 个人使用说明书`, 72, 88);

    // Owner & Archetype
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 32px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText(`${currentSlice.ownerName}｜${mc.archetypeTitle}`, 72, 138);

    // Conflict badge line
    ctx.fillStyle = '#e11d48';
    ctx.font = 'bold 19px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText(`当前过载病灶：【${d.overused.zhName}（${d.overused.overuseTitle}）】 ➔ 待唤醒破局键：【${d.suppressed.zhName}】`, 72, 184);

    // Wrap text helper
    function drawWrapped(label, content, startY, color = '#334155') {
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 19px "Microsoft YaHei", "PingFang SC", sans-serif';
      ctx.fillText(label, 72, startY);
      ctx.fillStyle = color;
      ctx.font = '18px "Microsoft YaHei", "PingFang SC", sans-serif';
      const maxWidth = 810;
      let line = '';
      let y = startY + 28;
      for (const ch of String(content)) {
        if (ctx.measureText(line + ch).width > maxWidth) {
          ctx.fillText(line, 72, y);
          line = ch;
          y += 26;
        } else {
          line += ch;
        }
      }
      if (line) ctx.fillText(line, 72, y);
      return y + 34;
    }

    let nextY = 232;
    nextY = drawWrapped('✨ 出厂长板：', mc.factoryAdvantage, nextY);
    nextY = drawWrapped('⚠️ 过热死机预警：', mc.overheatWarning, nextY);
    nextY = drawWrapped('🔑 一键重启方式：', mc.rebootButton, nextY, '#059669');
    drawWrapped('🤝 最佳拍档特质：', mc.bestPartnerHint, nextY);

    ctx.fillStyle = '#64748b';
    ctx.font = '14px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText('底层基于 VIA 24 项性格优势过载模型 (Optimal-Use) × 知乎社区真实经验构建', 72, 554);

    const link = document.createElement('a');
    link.download = `${currentSlice.ownerName}_VIA个人使用说明书.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    showToast('已导出高清个人使用说明书 PNG！');
  }

  async function init() {
    appConfig = await apiFetch('/api/config');
    applyTheme(appConfig.theme);
    renderAuthZone();
    updateFootprintBanner();
    renderPresets();
    renderMicroQuestions();

    // Check URL query params (`?invite=<sliceId>` or OAuth notices)
    const params = new URLSearchParams(window.location.search);
    const inviteId = params.get('invite');
    if (inviteId) {
      const invRes = await apiFetch(`/api/slice/${encodeURIComponent(inviteId)}`);
      if (invRes.ok && invRes.inviter) {
        pendingInviter = invRes.inviter;
        els.inviteBanner.classList.remove('hidden');
        els.inviteBannerText.textContent = `你的搭档「${pendingInviter.ownerName}（${pendingInviter.archetypeTitle}）」邀你合盘！花 15 秒点选下方切片，立即生成你俩的优势互补与防雷指南。`;
      }
    }
    if (params.get('oauth_success')) {
      showToast('知乎账号授权成功！已自动载入你的收藏夹与关注画像');
    }

    // Event bindings
    els.dilemmaInput.addEventListener('input', () => {
      els.charCounter.textContent = `${els.dilemmaInput.value.length} / 180`;
    });

    els.runDiagnoseBtn.addEventListener('click', () => {
      runDiagnosis({
        dilemmaText: els.dilemmaInput.value.trim(),
        quickChoices: selectedChoices,
        nickname: els.nicknameInput.value.trim(),
      });
    });

    const goBackHome = () => {
      els.resultView.classList.add('hidden');
      els.entryView.classList.remove('hidden');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    els.backToEntryBtn.addEventListener('click', goBackHome);
    els.brandHomeBtn.addEventListener('click', goBackHome);

    els.downloadPosterBtn.addEventListener('click', exportManualPosterPng);

    els.copyManualTextBtn.addEventListener('click', async () => {
      if (!currentSlice) return;
      const mc = currentSlice.diagnosis.manualCard;
      const text = [
        `【${currentSlice.ownerName} 的个人使用说明书】`,
        `🏷️ 型号：${mc.archetypeTitle}`,
        `✨ 出厂长板：${mc.factoryAdvantage}`,
        `⚠️ 过热预警：${mc.overheatWarning}`,
        `🔑 重启按钮：${mc.rebootButton}`,
        `🤝 最佳拍档：${mc.bestPartnerHint}`,
      ].join('\n');
      await navigator.clipboard.writeText(text);
      showToast('说明书文案已复制到剪贴板！');
    });

    els.copyInviteLinkBtn.addEventListener('click', async () => {
      if (!currentSlice) return;
      const inviteUrl = `${window.location.origin}/?invite=${currentSlice.sliceId}`;
      await navigator.clipboard.writeText(inviteUrl);
      showToast('专属双人合盘链接已复制！发给朋友点开即可合盘');
    });

    // 1-Click Judge Instant Partner Demo Match
    document.querySelectorAll('[data-partner-preset]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!currentSlice) return;
        const key = btn.getAttribute('data-partner-preset');
        let partnerPayload = { presetId: key, nickname: '高共情搭子' };
        if (key === 'preset_builder_fast') {
          partnerPayload = {
            dilemmaText: '看到目标就直接莽上去硬刚，讨厌开长会写文档，冲太猛容易漏看规则细节',
            quickChoices: { q1: 'perfection_trap', q2: 'solo_stubborn', q3: 'scattered_tabs' },
            behaviorTopics: ['勇敢', '冲劲', '硬刚'],
            nickname: '行动派猛人',
          };
        } else if (key === 'preset_collector') {
          partnerPayload = { presetId: 'preset_collector', nickname: '同款审慎派' };
        }
        const pRes = await apiFetch('/api/diagnose', {
          method: 'POST',
          body: JSON.stringify(partnerPayload),
        });
        if (pRes.ok && pRes.slice) {
          await triggerDualMatch(currentSlice.sliceId, pRes.slice.sliceId);
        }
      });
    });
  }

  init();
})();
