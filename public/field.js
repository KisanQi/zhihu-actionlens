/*
 * LightField — standing at a fork, at night.
 * One canvas behind every scene, drawn in first person: the road you came by
 * runs out from under your feet, reaches the fork a few steps ahead and splits.
 * Each road runs to its own light on the horizon (its "later"), through a row
 * of time gates: half a year, one year, three, ten. The lanterns moving along
 * the roads are people who already walked them.
 *
 * Hold the pointer down (or scroll) on the portal to walk down a road yourself;
 * let go and you are carried back to the fork. That is the whole promise of the
 * product: try a few steps, you can always come back.
 */
(function () {
  'use strict';

  var SANS = '"PingFang SC","HarmonyOS Sans SC","MiSans","Microsoft YaHei UI","Microsoft YaHei",sans-serif';
  var INK = '#09090b';
  var EYE = 1.6;                                   // eye height, metres
  var TINT = [[255, 198, 138], [126, 198, 240], [208, 188, 255]];
  var WARM = [255, 238, 210];
  var GATES = [[14, '半年后'], [30, '一年后'], [52, '三年后'], [86, '十年后']];
  var FAR = 240;
  var TRUNK = 3.4;

  // Shown on the portal until the page hands over its own library of crossroads.
  var DEFAULT_FORKS = [
    { roads: ['去钱多的那家', '去喜欢的那家'], sentence: '面试过了两家，一家钱多一家喜欢，纠结两周了还没回复。' },
    { roads: ['再考一年', '先去工作'], sentence: '考研二战还是直接工作，爸妈天天催我。' },
    { roads: ['辞职去 TA 的城市', '留在这里'], sentence: '我和对象异地三年，不知道要不要辞职去 TA 的城市。' },
    { roads: ['回老家考公', '留在大城市'], sentence: '三十岁了，要不要回老家考公。' },
    { roads: ['把钱借给他', '不借'], sentence: '朋友找我借两万块，我不想借又怕伤感情。' },
  ];

  function lerp(a, b, k) { return a + (b - a) * k; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function rgba(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + clamp(a, 0, 1).toFixed(3) + ')'; }

  function LightField(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = 1; this.w = 0; this.h = 0; this.t = 0; this.last = 0;
    this.reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.mouse = { x: 0, y: 0, on: false, still: 9 };
    this.mode = 'portal';
    this.layout = null; this.view = null;
    this.cam = { x: 0, z: -9, yaw: 0 };
    this.cosY = 1; this.sinY = 0;
    this.examples = DEFAULT_FORKS; this.exCursor = 0; this.exTimer = 0;
    this.roads = this.examples[0].roads.slice();
    this.n = 2;
    this.userRoads = null;
    this.hl = [0.7, 0.7, 0.7];
    this.pinned = -1; this.look = -1; this.tagHover = -1;
    this.walk = { road: 0, d: 0, target: 0, holding: false, held: 0, idle: 0, msg: 0, trial: false, out: false };
    this.scroll = 0;
    this.balance = 0; this.balanceCur = 0;
    this.charge = 0; this.chargeCur = 0;
    this.develop = null; this.devP = 0;
    this.lanterns = []; this.sparks = []; this.ripples = []; this.queue = [];
    this.stars = []; this.motes = [];
    this.tags = null; this.tagEls = []; this.tagX = [0, 0, 0]; this.tagW = [120, 120, 120];
    this.hud = null; this.hudText = '';
    this.onPick = null;
    this.P = { x: 0, y: 0, k: 0, rz: 0 }; this.Q = { x: 0, y: 0, k: 0, rz: 0 };
    this.R = { x: 0, y: 0, k: 0, rz: 0 }; this.S = { x: 0, y: 0, k: 0, rz: 0 };

    var self = this;
    this.resize = this.resize.bind(this);
    window.addEventListener('resize', this.resize);
    window.addEventListener('pointermove', function (e) {
      self.mouse.x = e.clientX; self.mouse.y = e.clientY; self.mouse.on = true; self.mouse.still = 0;
    }, { passive: true });
    document.addEventListener('pointerleave', function () { self.mouse.on = false; });
    this.resize();
    this.setMode('portal', true);
    this.seed();
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  LightField.prototype.seed = function () {
    var i;
    for (i = 0; i < 46; i++) {
      this.lanterns.push({
        road: i % 3, z: -22 + Math.random() * 130, off: (Math.random() - 0.5) * 1.7,
        v: 0.35 + Math.random() * 0.55, ph: Math.random() * 6.28, hgt: 0.85 + Math.random() * 0.25, born: Math.random(),
      });
    }
    for (i = 0; i < 150; i++) {
      this.stars.push({ a: (Math.random() - 0.5) * 3.2, e: Math.pow(Math.random(), 1.6) * 0.9 + 0.012, r: 0.4 + Math.random() * 1.1, b: 0.25 + Math.random() * 0.75, ph: Math.random() * 6.28 });
    }
    for (i = 0; i < 26; i++) {
      this.motes.push({ x: Math.random(), y: Math.random(), z: 0.4 + Math.random() * 1.6, ph: Math.random() * 6.28 });
    }
  };

  // Road labels live in the DOM (crisp, clickable); the field only places them.
  LightField.prototype.attach = function (tagsEl, hudEl) {
    var self = this, i;
    this.tags = tagsEl; this.hud = hudEl;
    if (tagsEl) {
      tagsEl.innerHTML = '';
      for (i = 0; i < 3; i++) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'road-tag'; b.setAttribute('data-i', String(i));
        b.innerHTML = '<b></b><em>看走过这条路的人</em>';
        tagsEl.appendChild(b);
        this.tagEls.push(b);
      }
      tagsEl.addEventListener('pointerover', function (e) { var b = e.target.closest('.road-tag'); self.tagHover = b ? Number(b.getAttribute('data-i')) : -1; });
      tagsEl.addEventListener('pointerleave', function () { self.tagHover = -1; });
      tagsEl.addEventListener('click', function (e) {
        var b = e.target.closest('.road-tag');
        if (b && self.onPick) self.onPick(Number(b.getAttribute('data-i')), self.userRoads ? null : self.examples[self.exCursor]);
      });
      this.writeTags();
    }
  };
  LightField.prototype.writeTags = function () {
    for (var i = 0; i < this.tagEls.length; i++) {
      var el = this.tagEls[i], on = i < this.n && !!this.roads[i];
      el.hidden = !on;
      if (on) { el.querySelector('b').textContent = this.roads[i]; this.tagW[i] = el.offsetWidth || 120; }
    }
  };

  LightField.prototype.resize = function () {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth; this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = this.w + 'px';
    this.canvas.style.height = this.h + 'px';
    this.layout = this.computeLayout(this.mode);
  };

  // vpX, hor: where "straight ahead" meets the horizon. f: focal length in px. z: where the camera stands.
  LightField.prototype.computeLayout = function (mode) {
    var w = this.w, h = this.h, narrow = w < 860;
    if (mode === 'portal') {
      return narrow
        ? { vpX: w * 0.5, hor: h * 0.27, f: h * 0.5, z: -9, alpha: 1, labels: 1 }
        : { vpX: w * 0.74, hor: h * 0.5, f: h * 0.8, z: -9, alpha: 1, labels: 1 };
    }
    if (mode === 'flow') {
      return narrow
        ? { vpX: w * 0.5, hor: h * 0.12, f: h * 0.46, z: -9, alpha: 0.4, labels: 0 }
        : { vpX: w * 0.8, hor: h * 0.25, f: h * 0.6, z: -9, alpha: 0.5, labels: 0 };
    }
    if (mode === 'develop') {
      return { vpX: w * 0.5, hor: h * 0.42, f: h * (narrow ? 0.6 : 0.9), z: -13, alpha: 1, labels: 1 };
    }
    return narrow
      ? { vpX: w * 0.5, hor: h * 0.16, f: h * 0.5, z: -9, alpha: 0.34, labels: 0 }
      : { vpX: w * 0.78, hor: h * 0.15, f: h * 0.62, z: -9, alpha: 0.34, labels: 0 };
  };

  LightField.prototype.setMode = function (mode, instant) {
    this.mode = mode;
    this.layout = this.computeLayout(mode);
    if (instant || !this.view) this.view = Object.assign({}, this.layout);
    if (mode !== 'develop') this.develop = null;
    if (mode !== 'report') this.scroll = 0;
    if (mode === 'portal') { this.userRoads = null; this.pinned = -1; }
    if (mode !== 'portal' && !this.walk.trial && !this.walk.auto) { this.walk.holding = false; this.walk.target = 0; this.walk.msg = 0; this.walk.quiet = true; }
    if (mode !== 'develop') { this.queue.length = 0; }
  };

  LightField.prototype.setFocus = function () {};   // old call site; nothing to do
  LightField.prototype.setExamples = function (list) {
    var ok = (list || []).filter(function (e) { return e && e.roads && e.roads.length >= 2; });
    if (ok.length) { this.examples = ok; this.exCursor = 0; if (!this.userRoads) this.swapRoads(ok[0].roads); }
  };
  // The page hands over the user's own roads (2 or 3 labels), or null to let go of them.
  LightField.prototype.setRoads = function (labels) {
    var list = (labels || []).filter(Boolean).slice(0, 3);
    var same = list.join('|') === this.roads.join('|');
    this.userRoads = list.length >= 2 ? list : null;
    if (this.userRoads && !same) this.swapRoads(this.userRoads);
  };
  LightField.prototype.swapRoads = function (labels) {
    var self = this;
    this.roads = labels.slice(0, 3);
    this.n = this.roads.length >= 3 ? 3 : 2;
    if (!this.tags) return;
    this.tags.classList.add('is-swap');
    clearTimeout(this.swapTimer);
    this.swapTimer = setTimeout(function () { self.writeTags(); self.tags.classList.remove('is-swap'); }, 340);
  };
  LightField.prototype.highlight = function (i) { this.pinned = typeof i === 'number' ? i : -1; };
  LightField.prototype.setBalance = function (v) { this.balance = clamp(v, 0, 1); };
  LightField.prototype.setCharge = function (v) { this.charge = clamp(v, 0, 1); };
  LightField.prototype.setScroll = function (y) { this.scroll = Math.max(0, y || 0); };

  LightField.prototype.startDevelop = function (durationMs) {
    this.setMode('develop');
    this.develop = { start: performance.now(), dur: durationMs || 2600 };
  };
  LightField.prototype.developProgress = function () {
    if (!this.develop) return 0;
    return clamp((performance.now() - this.develop.start) / this.develop.dur, 0, 1);
  };
  // The answer arrived: run from wherever we are to fully developed in `ms`.
  LightField.prototype.finishDevelop = function (ms) {
    if (!this.develop) return;
    var p = Math.min(this.developProgress(), 0.98);
    var dur = (ms || 700) / (1 - p);
    this.develop = { start: performance.now() - p * dur, dur: dur };
  };

  // Send one lantern past you and on down a road (random road when none is given).
  LightField.prototype.pulse = function (road) {
    if (this.sparks.length > 30) return;
    var r = typeof road === 'number' && road >= 0 ? road : Math.floor(Math.random() * this.n);
    this.sparks.push({ road: r % this.n, z: this.cam.z - 1.5, v: 13 + Math.random() * 6, off: (Math.random() - 0.5) * 0.9, hit: this.cam.z > 0 });
  };
  // Several at once, a little apart: "found this many people".
  LightField.prototype.burst = function (count) {
    for (var i = 0, m = Math.min(18, count || 0); i < m; i++) this.queue.push(0.12 * i + Math.random() * 0.1);
  };

  // While the 15 minutes run, you walk toward the first gate of the road the step came from.
  LightField.prototype.setTrial = function (road, progress) {
    var wk = this.walk;
    wk.trial = true; wk.out = true;
    wk.road = clamp(road >= 0 ? road : 0, 0, this.n - 1);
    wk.target = 11 + 11 * clamp(progress, 0, 1);
  };
  // Clicked a road on the portal: walk down it while the answer develops, as far as a long hold would.
  LightField.prototype.walkRoad = function (road) {
    var wk = this.walk;
    wk.auto = true; wk.out = true; wk.holding = false;
    wk.road = clamp(road >= 0 ? road : 0, 0, this.n - 1);
  };
  LightField.prototype.endTrial = function () {
    var wk = this.walk;
    if (!wk.trial) return;
    wk.trial = false; wk.target = 0; wk.idle = 0;
  };

  LightField.prototype.roadAt = function (x) {
    var best = 0, bd = 1e9;
    for (var i = 0; i < this.n; i++) { var d = Math.abs(x - this.tagX[i]); if (d < bd) { bd = d; best = i; } }
    return best;
  };

  // Centre line of road i at depth z. Before the fork (z <= 0) everyone is on the same road.
  // Width of road i at depth z: the trunk splits into n lanes that sit side by side
  // at the fork and widen as they part, so the roads never cross over each other.
  LightField.prototype.rw = function (i, z) {
    if (i < 0 || z <= 0) return TRUNK;
    var s = clamp(z / 12, 0, 1); s = s * s * (3 - 2 * s);
    return lerp(TRUNK / this.n, 2.6, s);
  };
  LightField.prototype.cx = function (i, z) {
    if (z <= 0) return 0;
    var d = this.n === 3 ? (i === 0 ? -1 : i === 1 ? 0 : 1) : (i === 0 ? -1 : 1);
    var bend = 0.4 * z * z / (z + 9) + Math.sin(z * 0.035) * 1.6 * Math.min(1, z / 40);
    return d * ((TRUNK - this.rw(i, z)) / 2 + bend * (this.n === 3 ? 1.25 : 1));
  };
  LightField.prototype.pr = function (x, y, z, o) {
    var cm = this.cam, v = this.view, dx = x - cm.x, dz = z - cm.z;
    var rx = dx * this.cosY - dz * this.sinY, rz = dx * this.sinY + dz * this.cosY;
    if (rz < 0.4) return null;
    o.k = v.f / rz; o.rz = rz;
    o.x = v.vpX + rx * o.k; o.y = v.hor + (EYE - y) * o.k;
    return o;
  };

  LightField.prototype.frame = function (now) {
    if (document.body.classList.contains('is-minimal')) return;   // minimal mode: the night road is switched off
    var dt = this.last ? Math.min((now - this.last) / 1000, 0.05) : 0.016;
    this.last = now;
    this.t += dt;
    this.update(dt, now);
    this.draw();
    this.syncDom();
    requestAnimationFrame(this.frame);
  };

  LightField.prototype.update = function (dt, now) {
    var k = 1 - Math.pow(0.0025, dt), v = this.view, L = this.layout, wk = this.walk, key, i;
    var own = this.mode === 'flow' && this.userRoads;
    for (key in L) {
      if (key === 'z') continue;
      var goal = L[key];
      if (key === 'labels' && own && this.w >= 1240) goal = 1;
      if (key === 'alpha') {
        goal = Math.min(1, goal + (own ? 0.12 : 0) + (wk.trial ? 0.3 : 0));
        if (this.mode === 'report' && !wk.trial) goal *= 1 - 0.75 * clamp(this.scroll / 700, 0, 1);
      }
      v[key] = lerp(v[key], goal, key === 'labels' ? Math.min(1, k * 1.5) : k);
    }
    this.devP = this.develop ? clamp((now - this.develop.start) / this.develop.dur, 0, 1) : 0;
    this.balanceCur = lerp(this.balanceCur, this.balance, k * 1.5);
    this.chargeCur = lerp(this.chargeCur, this.charge, k * 1.5);
    this.mouse.still += dt;

    // Portal: a different crossroad every few seconds, unless the visitor is busy with this one.
    var busy = wk.out || this.tagHover >= 0;
    if (this.mode === 'portal' && !this.userRoads && !busy) {
      this.exTimer += dt;
      if (this.exTimer > (this.reduced ? 10 : 5.2)) {
        this.exTimer = 0;
        this.exCursor = (this.exCursor + 1) % this.examples.length;
        this.swapRoads(this.examples[this.exCursor].roads);
      }
    }

    // Which road is being looked at?
    this.look = -1;
    if (this.tagHover >= 0) this.look = this.tagHover;
    else if (this.mode === 'portal' && this.mouse.on && this.mouse.still < 5 && this.mouse.y < this.h * 0.94) this.look = this.roadAt(this.mouse.x);
    var lit = this.pinned >= 0 ? this.pinned : wk.out ? wk.road : this.look;
    for (i = 0; i < 3; i++) this.hl[i] = lerp(this.hl[i], lit < 0 ? 0.72 : i === lit ? 1 : 0.34, k * 1.6);

    // Walking out, and being carried back.
    if (wk.auto) {
      if (this.mode === 'develop') { wk.out = true; wk.target = 12 + ease(this.devP) * 68; }
      else { wk.auto = false; wk.target = 0; wk.quiet = true; }
    }
    if (wk.auto) { /* driven above */ }
    else if (wk.holding) { wk.held += dt; wk.target = Math.min(96, wk.target + (5 + Math.min(11, wk.held * 7)) * dt); }
    else if (!wk.trial) { wk.idle -= dt; if (wk.idle <= 0) wk.target = 0; }
    var before = wk.d;
    wk.d = lerp(wk.d, wk.target, k * (wk.target < wk.d ? 2.4 : wk.trial ? 0.5 : 2));
    if (wk.out && !wk.holding && !wk.trial && wk.target === 0 && wk.d < 0.25) { wk.out = false; wk.d = 0; if (before > 0.25 && !wk.quiet) wk.msg = 2.6; wk.quiet = false; }
    wk.msg = Math.max(0, wk.msg - dt);
    this.speed = Math.abs(wk.d - before) / Math.max(dt, 0.001);

    // Camera.
    var cm = this.cam;
    var base = L.z + (this.develop ? ease(this.devP) * 10 : 0) + (this.mode === 'report' ? Math.min(30, this.scroll * 0.012) : 0);
    cm.z = lerp(cm.z, base + wk.d, k * 3);
    var onRoad = wk.out ? wk.road : this.pinned >= 0 ? this.pinned : 0;
    cm.x = lerp(cm.x, wk.out ? this.cx(wk.road, cm.z) : 0, k * 3);
    var yaw = 0;
    if (wk.out) yaw = Math.atan2(this.cx(wk.road, cm.z + 12) - cm.x, 12) * clamp(wk.d / 5, 0, 1);
    else if (this.pinned >= 0) yaw = Math.atan2(this.cx(onRoad, 40), 40 - cm.z) * 0.55;
    if (this.mode === 'portal' && this.mouse.on && !this.reduced) yaw += ((this.mouse.x - this.w / 2) / this.w) * (wk.out ? 0.12 : 0.3);
    cm.yaw = lerp(cm.yaw, yaw, k * 1.3);
    this.cosY = Math.cos(cm.yaw); this.sinY = Math.sin(cm.yaw);

    // People on the roads.
    var pace = this.reduced ? 0.3 : 1 + this.chargeCur * 0.8 + ease(this.devP) * 2;
    for (i = 0; i < this.lanterns.length; i++) {
      var ln = this.lanterns[i];
      ln.z += ln.v * pace * dt;
      if (ln.z > 112) { ln.z = -24 - Math.random() * 6; ln.road = Math.floor(Math.random() * 3); }
    }
    for (i = this.queue.length - 1; i >= 0; i--) { this.queue[i] -= dt; if (this.queue[i] <= 0) { this.queue.splice(i, 1); this.pulse(); } }
    for (i = this.sparks.length - 1; i >= 0; i--) {
      var sp = this.sparks[i];
      sp.z += sp.v * dt;
      if (!sp.hit && sp.z >= 0) { sp.hit = true; this.ripples.push({ r: 0.4, a: 0.9 }); }
      if (sp.z > 100) this.sparks.splice(i, 1);
    }
    for (i = this.ripples.length - 1; i >= 0; i--) {
      var rp = this.ripples[i];
      rp.r += 5 * dt; rp.a -= dt * 0.9;
      if (rp.a <= 0) this.ripples.splice(i, 1);
    }
  };

  // A flat ring on the ground, in perspective.
  LightField.prototype.groundRing = function (x, z, r, style, width) {
    var p = this.pr(x, 0, z, this.P), ctx = this.ctx;
    if (!p) return;
    ctx.strokeStyle = style; ctx.lineWidth = width || 1;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, r * p.k, Math.max(0.5, r * p.k * EYE / p.rz), 0, 0, 6.2832);
    ctx.stroke();
  };

  LightField.prototype.drawRoad = function (i, z0, z1, col, lift, A) {
    var ctx = this.ctx, a = this.P, b = this.Q, c = this.R, d = this.S, cm = this.cam;
    var z = Math.max(z0, cm.z + 0.7), prev = null, x, m;
    while (z < z1) {
      var step = Math.max(0.6, (z - cm.z) * 0.09), zn = Math.min(z1, z + step);
      x = i < 0 ? 0 : this.cx(i, z);
      var xn = i < 0 ? 0 : this.cx(i, zn);
      var h0 = this.rw(i, z) / 2, h1 = this.rw(i, zn) / 2;
      var l0 = this.pr(x - h0, 0, z, a), r0 = this.pr(x + h0, 0, z, b);
      var l1 = this.pr(xn - h1, 0, zn, c), r1 = this.pr(xn + h1, 0, zn, d);
      if (l0 && r0 && l1 && r1) {
        var far = 1 - Math.exp(-l0.rz / 46);           // 0 underfoot, 1 at the horizon
        ctx.fillStyle = rgba(col, (0.03 + 0.22 * far) * lift * A);
        ctx.beginPath();
        ctx.moveTo(l0.x, l0.y); ctx.lineTo(r0.x, r0.y); ctx.lineTo(r1.x, r1.y); ctx.lineTo(l1.x, l1.y);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = rgba(col, (0.12 + 0.55 * far) * lift * A);
        ctx.lineWidth = clamp(l0.k * 0.012, 1, 1.6);
        ctx.beginPath();
        ctx.moveTo(l0.x, l0.y); ctx.lineTo(l1.x, l1.y);
        ctx.moveTo(r0.x, r0.y); ctx.lineTo(r1.x, r1.y);
        ctx.stroke();
      }
      prev = z; z = zn;
    }
    // Centre dashes are fixed to the ground, so they run toward you as you walk.
    var first = Math.ceil(Math.max(z0, cm.z + 0.8) / 5);
    for (m = first; m * 5 < Math.min(z1, cm.z + 95); m++) {
      var za = m * 5, zb = za + 1.9;
      var xa = i < 0 ? 0 : this.cx(i, za), xb = i < 0 ? 0 : this.cx(i, zb);
      var p0 = this.pr(xa - 0.04, 0, za, a), p1 = this.pr(xa + 0.04, 0, za, b), p2 = this.pr(xb + 0.04, 0, zb, c), p3 = this.pr(xb - 0.04, 0, zb, d);
      if (!p0 || !p1 || !p2 || !p3) continue;
      ctx.fillStyle = rgba(WARM, 0.2 * Math.exp(-p0.rz / 40) * clamp((p0.rz - 5) / 12, 0, 1) * lift * A);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.lineTo(p3.x, p3.y);
      ctx.closePath(); ctx.fill();
    }
  };

  LightField.prototype.draw = function () {
    var ctx = this.ctx, d = this.dpr, v = this.view, A = v.alpha, cm = this.cam, w = this.w, h = this.h, i, g, p, q;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (A < 0.01) return;
    var dev = this.develop ? ease(this.devP) : 0;
    var lift = 1 + this.balanceCur * 0.3 + dev * 0.4;
    var bob = this.reduced ? 0 : Math.sin(this.t * 9) * Math.min(2.4, this.speed * 0.2);
    v.hor += bob;                                   // footsteps; undone at the end of the frame
    var hor = v.hor, n = this.n;

    // Where each road meets the horizon.
    var endX = [], endA = [];
    for (i = 0; i < n; i++) {
      p = this.pr(this.cx(i, FAR), 0, FAR, this.P);
      endX[i] = p ? p.x : -9999;
      endA[i] = Math.atan2(this.cx(i, FAR) - cm.x, FAR - cm.z);
      this.tagX[i] = endX[i];
    }

    // Sky.
    for (i = 0; i < this.stars.length; i++) {
      var st = this.stars[i], sx = v.vpX + (st.a - cm.yaw) * v.f, sy = hor - st.e * v.f;
      if (sy < -4 || sx < -4 || sx > w + 4) continue;
      var tw = this.reduced ? 1 : 0.7 + 0.3 * Math.sin(this.t * 0.9 + st.ph);
      ctx.fillStyle = rgba([236, 235, 230], st.b * tw * 0.75 * A * Math.min(1, st.e * 9));
      ctx.beginPath(); ctx.arc(sx, sy, st.r, 0, 6.2832); ctx.fill();
    }

    // The light each road leads to. Clipped at the horizon: it is behind the land.
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, w, hor); ctx.clip();
    ctx.globalCompositeOperation = 'lighter';
    g = ctx.createLinearGradient(0, hor - v.f * 0.2, 0, hor);
    g.addColorStop(0, 'rgba(70,82,120,0)');
    g.addColorStop(1, rgba([70, 82, 120], 0.2 * A));
    ctx.fillStyle = g; ctx.fillRect(0, hor - v.f * 0.2, w, v.f * 0.2);
    for (i = 0; i < n; i++) {
      if (endX[i] < -2000) continue;
      var col = TINT[i % 3], glow = (0.2 + 0.62 * this.hl[i]) * lift * A, rad = v.f * (0.34 + 0.2 * this.hl[i]);
      ctx.save();
      ctx.translate(endX[i], hor); ctx.scale(1, 0.56);
      g = ctx.createRadialGradient(0, 0, 0, 0, 0, rad);
      g.addColorStop(0, rgba(col, glow));
      g.addColorStop(0.3, rgba(col, glow * 0.42));
      g.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, rad, 0, 6.2832); ctx.fill();
      g = ctx.createRadialGradient(0, 0, 0, 0, 0, rad * 0.22);
      g.addColorStop(0, rgba([255, 250, 240], glow));
      g.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, rad * 0.22, 0, 6.2832); ctx.fill();
      ctx.restore();
    }
    ctx.restore();
    ctx.globalCompositeOperation = 'source-over';

    // A far ridge, with a pass where each road goes through.
    ctx.fillStyle = INK;
    ctx.beginPath(); ctx.moveTo(-2, hor + 2);
    for (var rxp = -2; rxp <= w + 8; rxp += 8) {
      var ang = cm.yaw + (rxp - v.vpX) / v.f;
      var rh = 0.5 + 0.28 * Math.sin(ang * 5.1 + 1.3) + 0.16 * Math.sin(ang * 11.7 + 0.4) + 0.08 * Math.sin(ang * 23.3);
      for (i = 0; i < n; i++) { var da = (ang - endA[i]) / 0.085; rh *= 1 - Math.exp(-da * da); }
      ctx.lineTo(rxp, hor - Math.max(0, rh) * v.f * 0.05);
    }
    ctx.lineTo(w + 8, hor + 2); ctx.closePath(); ctx.fill();

    // Ground haze under the horizon.
    g = ctx.createLinearGradient(0, hor, 0, hor + (h - hor) * 0.5);
    g.addColorStop(0, rgba([34, 38, 54], 0.5 * A));
    g.addColorStop(1, 'rgba(34,38,54,0)');
    ctx.fillStyle = g; ctx.fillRect(0, hor, w, (h - hor) * 0.5);
    ctx.fillStyle = rgba([236, 235, 230], 0.1 * A);
    ctx.fillRect(0, Math.round(hor), w, 1);

    // Roads.
    ctx.lineCap = 'round';
    if (cm.z < -0.7) this.drawRoad(-1, -60, 0, WARM, (0.7 + this.chargeCur * 0.6) * lift, A);
    for (i = 0; i < n; i++) this.drawRoad(i, 0, FAR, TINT[i % 3], this.hl[i] * lift, A);

    // The fork itself.
    var breathe = this.reduced ? 0.5 : 0.5 + 0.5 * Math.sin(this.t * 1.4);
    this.groundRing(0, 0.1, 0.55, rgba(WARM, (0.25 + 0.2 * breathe) * A), 1);
    for (i = 0; i < this.ripples.length; i++) this.groundRing(0, 0.2, this.ripples[i].r, rgba(WARM, this.ripples[i].a * Math.max(A, 0.5)), 1.4);

    // Time marks: a line of light across the road. Only the road you are looking at
    // (or walking) names them, so there is never more than one row of words.
    var gateShow = this.mode === 'portal' || this.mode === 'develop' || this.walk.trial;
    ctx.textBaseline = 'middle';
    for (i = 0; gateShow && i < n; i++) {
      var named = clamp((this.hl[i] - 0.8) / 0.18, 0, 1);
      for (var gi = GATES.length - 1; gi >= 0; gi--) {
        var gz = GATES[gi][0];
        if (this.develop && this.devP < 0.15 + gi * 0.2) continue;   // lit one after another while searching
        var gx = this.cx(i, gz), gh = this.rw(i, gz) / 2;
        p = this.pr(gx - gh, 0, gz, this.P); q = this.pr(gx + gh, 0, gz, this.Q);
        if (!p || !q) continue;
        var fog = Math.exp(-p.rz / 62), ga = fog * this.hl[i] * lift * A, gc = TINT[i % 3];
        ctx.strokeStyle = rgba(gc, 0.75 * ga); ctx.lineWidth = clamp(p.k * 0.03, 1, 2.2);
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
        var fs = clamp(p.k * 0.3, 0, 15);
        if (fs >= 10.5 && named > 0.01) {
          var outer = (this.cx(i, gz) < 0) ? p : q, side = outer === p ? -1 : 1;
          ctx.textAlign = side < 0 ? 'right' : 'left';
          ctx.font = '400 ' + fs.toFixed(1) + 'px ' + SANS;
          ctx.fillStyle = rgba([255, 248, 236], clamp(ga * 0.85 * named, 0, 0.8));
          ctx.fillText(GATES[gi][1], outer.x + side * fs * 0.8, outer.y);
        }
      }
    }

    // Lanterns: the people who already walked this way.
    ctx.globalCompositeOperation = 'lighter';
    for (i = 0; i < this.lanterns.length; i++) {
      var ln = this.lanterns[i], ri = ln.road % n;
      if (this.develop && ln.born > this.devP * 1.15) continue;      // they show up as they are found
      var lx = this.cx(ri, ln.z) + ln.off;
      p = this.pr(lx, 0, ln.z, this.P);
      if (!p || p.rz < 2) continue;
      var lc = ln.z > 0 ? TINT[ri % 3] : WARM;
      var la = Math.exp(-p.rz / 58) * Math.min(1, (p.rz - 2) / 5) * (ln.z > 0 ? this.hl[ri] : 0.8) * lift * A;
      if (la < 0.015) continue;
      var ly = p.y - (ln.hgt + Math.sin(this.t * 2.4 + ln.ph) * 0.03) * p.k;
      var pr = Math.max(3, p.k * 1.5);
      ctx.save();
      ctx.translate(p.x, p.y); ctx.scale(1, clamp(EYE / p.rz, 0.05, 0.6));
      g = ctx.createRadialGradient(0, 0, 0, 0, 0, pr);
      g.addColorStop(0, rgba(lc, 0.34 * la)); g.addColorStop(1, rgba(lc, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, pr, 0, 6.2832); ctx.fill();
      ctx.restore();
      g = ctx.createLinearGradient(p.x, p.y, p.x, ly);
      g.addColorStop(0, rgba(lc, 0)); g.addColorStop(1, rgba(lc, 0.2 * la));
      ctx.strokeStyle = g; ctx.lineWidth = Math.max(1, p.k * 0.012);
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x, ly); ctx.stroke();
      var gr = Math.max(4, p.k * 0.42);
      g = ctx.createRadialGradient(p.x, ly, 0, p.x, ly, gr);
      g.addColorStop(0, rgba(lc, 0.8 * la)); g.addColorStop(0.3, rgba(lc, 0.22 * la)); g.addColorStop(1, rgba(lc, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, ly, gr, 0, 6.2832); ctx.fill();
      ctx.fillStyle = rgba([255, 252, 244], Math.min(1, la * 1.3));
      ctx.beginPath(); ctx.arc(p.x, ly, clamp(p.k * 0.036, 0.9, 4), 0, 6.2832); ctx.fill();
    }
    // Lanterns you sent: fast, with a tail.
    for (i = 0; i < this.sparks.length; i++) {
      var sp = this.sparks[i], sr = sp.road % n;
      p = this.pr(this.cx(sr, sp.z) + sp.off, 1.1, sp.z, this.P);
      q = this.pr(this.cx(sr, sp.z - 2.6) + sp.off, 1.1, sp.z - 2.6, this.Q);
      if (!p) continue;
      var sc = sp.z > 0 ? TINT[sr % 3] : WARM, sa = Math.exp(-p.rz / 70) * clamp((p.rz - 1.2) / 5, 0, 1) * Math.max(A, 0.6);
      if (sa < 0.01) continue;
      if (q) {
        g = ctx.createLinearGradient(q.x, q.y, p.x, p.y);
        g.addColorStop(0, rgba(sc, 0)); g.addColorStop(1, rgba(sc, 0.9 * sa));
        ctx.strokeStyle = g; ctx.lineWidth = clamp(p.k * 0.05, 1.5, 7);
        ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(p.x, p.y); ctx.stroke();
      }
      var sg = clamp(p.k * 0.9, 6, 44);
      g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, sg);
      g.addColorStop(0, rgba([255, 252, 244], sa)); g.addColorStop(0.3, rgba(sc, 0.5 * sa)); g.addColorStop(1, rgba(sc, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, sg, 0, 6.2832); ctx.fill();
    }
    // Your own lantern, lighting the ground at your feet.
    var fx = v.vpX - cm.yaw * v.f * 0.25, fr = h * 0.62;
    g = ctx.createRadialGradient(fx, h + fr * 0.28, 0, fx, h + fr * 0.28, fr);
    g.addColorStop(0, rgba(WARM, (0.2 + this.chargeCur * 0.2 + dev * 0.12) * A));
    g.addColorStop(1, rgba(WARM, 0));
    ctx.fillStyle = g; ctx.fillRect(0, h - fr, w, fr);
    // Dust in the lantern light; drifts past faster when you walk.
    for (i = 0; i < this.motes.length; i++) {
      var mt = this.motes[i];
      var mx = ((mt.x - cm.yaw * 0.5 / mt.z + Math.sin(this.t * 0.2 + mt.ph) * 0.02) % 1 + 1) % 1;
      var my = ((mt.y + cm.z * 0.02 / mt.z + this.t * 0.006) % 1 + 1) % 1;
      ctx.fillStyle = rgba(WARM, 0.2 * A * (0.5 + 0.5 * Math.sin(this.t + mt.ph)));
      ctx.beginPath(); ctx.arc(mx * w, hor + my * (h - hor), 1.3 / mt.z, 0, 6.2832); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    v.hor -= bob;
  };

  // Place the DOM labels and the walking readout.
  LightField.prototype.syncDom = function () {
    var v = this.view, wk = this.walk, i;
    if (this.tags) {
      var show = v.labels * v.alpha * (wk.out ? Math.max(0, 1 - wk.d / 10) : 1);
      this.tags.style.opacity = show.toFixed(2);
      this.tags.classList.toggle('is-live', this.mode === 'portal' && show > 0.6);
      var y = v.hor - (this.w < 860 ? 30 : 46);
      for (i = 0; i < this.n && i < this.tagEls.length; i++) {
        var half = this.tagW[i] / 2 + 14;
        var lo = this.mode === 'portal' && this.w >= 861 ? this.w * 0.5 + half - 14 : half;   // keep clear of the headline
        var x = clamp(this.tagX[i], lo, this.w - half);
        var el = this.tagEls[i];
        el.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px) translate(-50%,-100%)';
        el.classList.toggle('is-lit', this.hl[i] > 0.86);
      }
    }
    var away = wk.out && wk.d > 1.5 && this.mode === 'portal';
    if (away !== this.away) { this.away = away; document.body.classList.toggle('is-away', away); }
    if (this.hud) {
      var text = '', z = this.cam.z;
      if (wk.out && wk.d > 1.2 && (this.mode === 'portal' || wk.trial || wk.auto)) {
        var stage = wk.trial ? '试走中' : z < 0 ? '走向路口' : z < 14 ? '刚迈出去' : z < 30 ? '半年后' : z < 52 ? '一年后' : z < 86 ? '三年后' : '十年后';
        text = stage + '|' + (wk.trial ? '「' + (this.roads[wk.road] || '') + '」这条路，先走到第一道门' : wk.auto ? '「' + (this.roads[wk.road] || '') + '」· 去看走过的人' : wk.holding ? '「' + (this.roads[wk.road] || '') + '」· 松手就回来' : '正在送你回路口');
      } else if (wk.msg > 0) {
        text = '回来了|可以反悔。这就是「一小步」的意思';
      }
      if (text !== this.hudText) {
        this.hudText = text;
        this.hud.classList.toggle('is-on', !!text);
        if (text) { var parts = text.split('|'); this.hud.innerHTML = '<b></b><span></span>'; this.hud.firstChild.textContent = parts[0]; this.hud.lastChild.textContent = parts[1]; }
      }
    }
  };

  window.LightField = LightField;
})();
