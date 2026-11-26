/*
 * LightField — the 24-strength lens.
 * One canvas, drawn behind every scene. Each VIA strength is a point of light
 * on a lens ring. "Overuse" is drawn as overexposure (bloom), the locked
 * strength as a point pushed into the dark. The app moves the lens between
 * layouts (portal / flow / develop / report) and the field eases toward them.
 */
(function () {
  'use strict';

  var STRENGTHS = [
    ['curiosity', '好奇心', 'wisdom'],
    ['love_of_learning', '好学', 'wisdom'],
    ['judgment', '判断力', 'wisdom'],
    ['originality', '创造力', 'wisdom'],
    ['perspective', '洞察力', 'wisdom'],
    ['valor', '勇敢', 'courage'],
    ['perseverance', '毅力', 'courage'],
    ['integrity', '诚实', 'courage'],
    ['zest', '热情', 'courage'],
    ['love', '爱与亲密', 'humanity'],
    ['kindness', '善良', 'humanity'],
    ['social_intelligence', '社交智慧', 'humanity'],
    ['teamwork', '团队合作', 'justice'],
    ['fairness', '公平', 'justice'],
    ['leadership', '领导力', 'justice'],
    ['forgiveness', '宽恕', 'temperance'],
    ['humility', '谦逊', 'temperance'],
    ['prudence', '审慎', 'temperance'],
    ['self_regulation', '自我调节', 'temperance'],
    ['appreciation_of_beauty', '欣赏美与卓越', 'transcendence'],
    ['gratitude', '感恩', 'transcendence'],
    ['hope', '希望', 'transcendence'],
    ['humor', '幽默', 'transcendence'],
    ['spirituality', '意义感', 'transcendence'],
  ];

  // Lightened virtue hues so they read as light on a near-black ground.
  var VIRTUE_RGB = {
    wisdom: [120, 168, 255],
    courage: [255, 118, 98],
    humanity: [255, 134, 190],
    justice: [176, 148, 255],
    temperance: [92, 220, 170],
    transcendence: [255, 200, 104],
  };

  // Classic overuse → antidote pairs, used for the portal's demo cycle.
  var PORTAL_PAIRS = [
    ['judgment', 'valor'],
    ['social_intelligence', 'integrity'],
    ['appreciation_of_beauty', 'perseverance'],
    ['curiosity', 'self_regulation'],
    ['prudence', 'zest'],
    ['kindness', 'fairness'],
    ['perseverance', 'perspective'],
  ];

  var SERIF = '"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif';
  var MONO = '"JetBrains Mono","SF Mono","Cascadia Mono",Consolas,Menlo,monospace';

  function indexOfId(id) {
    for (var i = 0; i < STRENGTHS.length; i++) if (STRENGTHS[i][0] === id) return i;
    return -1;
  }
  function lerp(a, b, k) { return a + (b - a) * k; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function easeInOut(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  function LightField(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = 1;
    this.w = 0;
    this.h = 0;
    this.t = 0;
    this.last = 0;
    this.reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.mouse = { x: -9999, y: -9999, sx: -9999, sy: -9999, on: false };
    this.mode = 'portal';
    this.layout = { cx: 0, cy: 0, r: 0, alpha: 1, labels: 1 };
    this.cur = null;
    this.rot = 0;
    this.spin = 0.035;
    this.aperture = 0.72;
    this.hot = indexOfId('judgment');
    this.cold = indexOfId('valor');
    this.balance = 0;
    this.balanceCur = 0;
    this.develop = null;
    this.pairCursor = 0;
    this.pairTimer = 0;
    this.centerLines = null;
    this.hoverIndex = -1;
    this.points = STRENGTHS.map(function (s, i) {
      return {
        id: s[0], zh: s[1], virtue: s[2], rgb: VIRTUE_RGB[s[2]],
        base: (i / STRENGTHS.length) * Math.PI * 2 - Math.PI / 2,
        phase: Math.random() * Math.PI * 2,
        b: 0.5, x: 0, y: 0,
      };
    });

    var self = this;
    this.resize = this.resize.bind(this);
    window.addEventListener('resize', this.resize);
    window.addEventListener('pointermove', function (e) {
      self.mouse.x = e.clientX; self.mouse.y = e.clientY; self.mouse.on = true;
    }, { passive: true });
    document.addEventListener('pointerleave', function () { self.mouse.on = false; });
    this.resize();
    this.setMode('portal', true);
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  LightField.prototype.resize = function () {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = this.w + 'px';
    this.canvas.style.height = this.h + 'px';
    this.layout = this.computeLayout(this.mode);
  };

  LightField.prototype.computeLayout = function (mode) {
    var w = this.w, h = this.h, m = Math.min(w, h), narrow = w < 760;
    if (mode === 'portal') {
      return narrow
        ? { cx: w / 2, cy: h * 0.32, r: Math.min(w * 0.3, h * 0.19), alpha: 1, labels: 1 }
        : { cx: w / 2, cy: h * 0.35, r: Math.min(w * 0.2, h * 0.2), alpha: 1, labels: 1 };
    }
    if (mode === 'flow') {
      return narrow
        ? { cx: w * 0.5, cy: -m * 0.05, r: m * 0.42, alpha: 0.32, labels: 0 }
        : { cx: w - m * 0.08, cy: h * 0.52, r: m * 0.4, alpha: 0.42, labels: 0 };
    }
    if (mode === 'develop') {
      return { cx: w / 2, cy: h * 0.44, r: Math.min(w * 0.32, h * 0.22), alpha: 1, labels: 0 };
    }
    // report: a quiet, large lens behind the reading column
    return narrow
      ? { cx: w * 0.5, cy: h * 0.3, r: m * 0.62, alpha: 0.2, labels: 0 }
      : { cx: w * 0.78, cy: h * 0.42, r: m * 0.46, alpha: 0.24, labels: 0 };
  };

  LightField.prototype.setMode = function (mode, instant) {
    this.mode = mode;
    this.layout = this.computeLayout(mode);
    if (instant || !this.cur) this.cur = Object.assign({}, this.layout);
    if (mode !== 'develop') this.develop = null;
  };

  LightField.prototype.setFocus = function (hotId, coldId) {
    var h = indexOfId(hotId), c = indexOfId(coldId);
    if (h >= 0) this.hot = h;
    if (c >= 0 && c !== this.hot) this.cold = c;
  };

  LightField.prototype.setBalance = function (v) { this.balance = clamp(v, 0, 1); };

  LightField.prototype.startDevelop = function (durationMs) {
    this.setMode('develop');
    this.develop = { start: performance.now(), dur: durationMs || 2600 };
  };

  LightField.prototype.frame = function (now) {
    var dt = this.last ? Math.min((now - this.last) / 1000, 0.05) : 0.016;
    this.last = now;
    this.t += dt;
    this.update(dt, now);
    this.draw();
    requestAnimationFrame(this.frame);
  };

  LightField.prototype.update = function (dt, now) {
    var k = 1 - Math.pow(0.0025, dt); // smooth easing, frame-rate independent
    var c = this.cur, L = this.layout;
    c.cx = lerp(c.cx, L.cx, k);
    c.cy = lerp(c.cy, L.cy, k);
    c.r = lerp(c.r, L.r, k);
    c.alpha = lerp(c.alpha, L.alpha, k);
    c.labels = lerp(c.labels, L.labels, k * 1.4);

    this.mouse.sx = this.mouse.on ? lerp(this.mouse.sx < -999 ? this.mouse.x : this.mouse.sx, this.mouse.x, k * 1.5) : this.mouse.sx;
    this.mouse.sy = this.mouse.on ? lerp(this.mouse.sy < -999 ? this.mouse.y : this.mouse.sy, this.mouse.y, k * 1.5) : this.mouse.sy;

    var targetSpin = this.reduced ? 0 : (this.mode === 'portal' ? 0.035 : this.mode === 'report' ? 0.012 : 0.02);
    var targetAperture = this.mode === 'portal' ? 0.64 + Math.sin(this.t * 0.7) * 0.05 : 0.7;
    this.devP = 0;
    if (this.develop) {
      var p = clamp((now - this.develop.start) / this.develop.dur, 0, 1);
      this.devP = p;
      targetSpin = this.reduced ? 0 : 0.05 + easeInOut(p) * 1.6;
      targetAperture = 0.7 - easeInOut(p) * 0.55;
    }
    this.spin = lerp(this.spin, targetSpin, k);
    this.rot += this.spin * dt;
    this.aperture = lerp(this.aperture, targetAperture, k);
    this.balanceCur = lerp(this.balanceCur, this.balance, k * 1.5);

    // Portal: cycle a different overuse pair every few seconds.
    if (this.mode === 'portal') {
      this.pairTimer += dt;
      if (this.pairTimer > (this.reduced ? 9 : 4.2)) {
        this.pairTimer = 0;
        this.pairCursor = (this.pairCursor + 1) % PORTAL_PAIRS.length;
        this.setFocus(PORTAL_PAIRS[this.pairCursor][0], PORTAL_PAIRS[this.pairCursor][1]);
      }
    }

    var bal = this.mode === 'report' ? this.balanceCur : 0;
    for (var i = 0; i < this.points.length; i++) {
      var pt = this.points[i];
      var target = 0.42 + Math.sin(this.t * 0.9 + pt.phase) * 0.08;
      if (i === this.hot) target = lerp(1, 0.62, bal);
      else if (i === this.cold) target = lerp(0.06, 0.95, bal);
      if (this.develop) target = i === this.hot ? 0.6 + this.devP * 0.6 : target * (1 - this.devP * 0.6);
      pt.b = lerp(pt.b, target, k * 0.9);
    }
  };

  LightField.prototype.draw = function () {
    var ctx = this.ctx, d = this.dpr, c = this.cur;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    if (c.alpha < 0.01) return;

    var cx = c.cx, cy = c.cy, R = c.r, A = c.alpha;
    var devP = this.develop ? easeInOut(this.devP) : 0;
    var ringR = R * (1 - devP * 0.72);

    // Lens body: concentric rings.
    ctx.lineWidth = 1;
    var rings = [1.34, 1.18, 0.8, 0.46];
    for (var r = 0; r < rings.length; r++) {
      ctx.strokeStyle = 'rgba(236,235,230,' + (0.05 + r * 0.015) * A + ')';
      ctx.beginPath();
      ctx.arc(cx, cy, R * rings[r], 0, Math.PI * 2);
      ctx.stroke();
    }

    // Focus scale ticks, counter-rotating.
    var ticks = 144, tr = R * 1.34;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-this.rot * 0.6);
    for (var t = 0; t < ticks; t++) {
      var a = (t / ticks) * Math.PI * 2;
      var len = t % 12 === 0 ? 10 : t % 3 === 0 ? 5 : 2.5;
      ctx.strokeStyle = 'rgba(236,235,230,' + (t % 12 === 0 ? 0.32 : 0.14) * A + ')';
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * tr, Math.sin(a) * tr);
      ctx.lineTo(Math.cos(a) * (tr + len), Math.sin(a) * (tr + len));
      ctx.stroke();
    }
    if (c.labels > 0.05) {
      ctx.fillStyle = 'rgba(236,235,230,' + 0.3 * A * c.labels + ')';
      ctx.font = '10px ' + MONO;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var marks = ['f/1.4', '2', '2.8', '4', '5.6', '8', '11', '16', '22', '∞', '24', 'VIA'];
      for (var mk = 0; mk < 12; mk++) {
        var ma = (mk / 12) * Math.PI * 2;
        ctx.fillText(marks[mk], Math.cos(ma) * (tr + 22), Math.sin(ma) * (tr + 22));
      }
    }
    ctx.restore();

    // Aperture blades.
    var blades = 7, ar = R * 0.46, inner = ar * this.aperture;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.rot * 0.4);
    ctx.strokeStyle = 'rgba(236,235,230,' + 0.13 * A + ')';
    for (var b = 0; b < blades; b++) {
      var ba = (b / blades) * Math.PI * 2;
      var bb = ba + Math.PI * 0.62;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ba) * ar, Math.sin(ba) * ar);
      ctx.lineTo(Math.cos(bb) * inner, Math.sin(bb) * inner);
      ctx.stroke();
    }
    ctx.restore();

    // Points of light.
    var mx = this.mouse.sx, my = this.mouse.sy, hover = -1, hoverDist = 30;
    for (var i = 0; i < this.points.length; i++) {
      var p = this.points[i];
      var ang = p.base + this.rot + Math.sin(this.t * 0.5 + p.phase) * 0.012;
      var rr = ringR * (1 + Math.sin(this.t * 0.8 + p.phase) * 0.018);
      var x = cx + Math.cos(ang) * rr, y = cy + Math.sin(ang) * rr;
      if (this.mode === 'portal' && this.mouse.on) {
        var dx = x - mx, dy = y - my, dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < 140 && dist > 0.1) {
          var push = (1 - dist / 140) * 14;
          x += (dx / dist) * push; y += (dy / dist) * push;
        }
        if (dist < hoverDist) { hoverDist = dist; hover = i; }
      }
      p.x = x; p.y = y;
    }
    this.hoverIndex = hover;

    // Tension thread between the overexposed and the locked strength.
    var H = this.points[this.hot], C = this.points[this.cold];
    if (this.mode !== 'flow') {
      var g = ctx.createLinearGradient(H.x, H.y, C.x, C.y);
      g.addColorStop(0, 'rgba(255,244,220,' + 0.34 * A + ')');
      g.addColorStop(1, 'rgba(140,170,190,' + (0.05 + this.balanceCur * 0.3) * A + ')');
      ctx.strokeStyle = g;
      ctx.setLineDash([2, 5]);
      ctx.beginPath();
      ctx.moveTo(H.x, H.y);
      ctx.quadraticCurveTo(cx, cy, C.x, C.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.globalCompositeOperation = 'lighter';
    for (var j = 0; j < this.points.length; j++) {
      var q = this.points[j], bq = q.b, rgb = q.rgb;
      var isHot = j === this.hot;
      var glowR = 4 + bq * bq * (isHot ? 90 : 28) + (isHot ? devP * Math.max(this.w, this.h) * 0.25 : 0);
      var grad = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, glowR);
      var col = isHot ? [255, 242, 214] : rgb;
      grad.addColorStop(0, 'rgba(' + col[0] + ',' + col[1] + ',' + col[2] + ',' + Math.min(1, bq * 0.9) * A + ')');
      grad.addColorStop(0.25, 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + bq * 0.32 * A + ')');
      grad.addColorStop(1, 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(q.x, q.y, glowR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,' + (0.25 + bq * 0.75) * A + ')';
      ctx.beginPath();
      ctx.arc(q.x, q.y, 1 + bq * (isHot ? 3.2 : 1.8), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';

    // Cold point: a thin ring so the "locked" strength is still findable.
    ctx.strokeStyle = 'rgba(160,190,205,' + (0.45 - this.balanceCur * 0.3) * A + ')';
    ctx.beginPath();
    ctx.arc(C.x, C.y, 7, 0, Math.PI * 2);
    ctx.stroke();

    // Labels: names of the hot and cold point, plus whichever one is hovered.
    if (c.labels > 0.05) {
      this.drawPointLabel(H, '过曝', c.labels * A, true);
      this.drawPointLabel(C, '欠曝', c.labels * A * 0.8, false);
      if (hover >= 0 && hover !== this.hot && hover !== this.cold) {
        var hp = this.points[hover];
        this.drawPointLabel(hp, '', c.labels * A * 0.9, false);
      }
      // Center readout.
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(236,235,230,' + 0.85 * c.labels * A + ')';
      ctx.font = Math.round(Math.max(15, R * 0.11)) + 'px ' + SERIF;
      ctx.fillText(H.zh, cx, cy - R * 0.07);
      ctx.fillStyle = 'rgba(236,235,230,' + 0.38 * c.labels * A + ')';
      ctx.font = '10px ' + MONO;
      ctx.fillText('OVERUSE  →  LOCKS  ' + C.zh, cx, cy + R * 0.1);
    }
  };

  LightField.prototype.drawPointLabel = function (p, tag, alpha, hot) {
    var ctx = this.ctx, c = this.cur;
    var dx = p.x - c.cx, dy = p.y - c.cy, len = Math.sqrt(dx * dx + dy * dy) || 1;
    var ox = (dx / len) * 22, oy = (dy / len) * 22;
    ctx.textAlign = dx >= 0 ? 'left' : 'right';
    ctx.textBaseline = 'middle';
    ctx.font = '13px ' + SERIF;
    ctx.fillStyle = hot ? 'rgba(255,244,222,' + alpha + ')' : 'rgba(200,214,222,' + alpha + ')';
    ctx.fillText(p.zh, p.x + ox, p.y + oy);
    if (tag) {
      ctx.font = '9px ' + MONO;
      ctx.fillStyle = 'rgba(236,235,230,' + alpha * 0.5 + ')';
      ctx.fillText(tag, p.x + ox, p.y + oy + 15);
    }
  };

  window.LightField = LightField;
  window.VIA_STRENGTH_INDEX = STRENGTHS;
})();
