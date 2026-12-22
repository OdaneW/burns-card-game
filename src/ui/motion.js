/* ==========================================================================
   MOVEMENT — cards flying across the table, screens and sheets coming and
   going, a thump when cards are slapped down, and the sparks, dust and
   confetti. Everything here is for show: with "reduce motion" on (or the app
   in the background) it's skipped, and the game carries on just the same.
   ========================================================================== */
(function (CT) {
  'use strict';
  var UI = CT.UI;
  var SMOOTH = 'cubic-bezier(.22,.8,.26,1)';

  UI.reducedMotion = (function () {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  })();
  function still() { return UI.reducedMotion || document.hidden; }

  /* ---------- cards in flight ---------- */

  /* The value of a cubic-bezier easing at a time from 0 to 1. */
  function bezier(x1, y1, x2, y2) {
    var at = function (a, b, t) { var u = 1 - t; return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t; };
    return function (x) {
      var lo = 0, hi = 1, t = x;
      for (var i = 0; i < 18; i++) { if (at(x1, x2, t) < x) lo = t; else hi = t; t = (lo + hi) / 2; }
      return at(y1, y2, t);
    };
  }
  var glide = bezier(0.32, 0.14, 0.2, 1);
  var STEPS = 14, GLIDE = [];
  for (var i = 0; i <= STEPS; i++) GLIDE.push(glide(i / STEPS));

  /* Where a card is: its middle, how wide it is, and how far it's turned. A turned
     card's box on the screen is bigger than the card, so its real width is worked out. */
  UI.place = function (el) {
    if (!el || el.w != null) return el || null;   // nothing, or a place already
    var r = el.getBoundingClientRect ? el.getBoundingClientRect() : el;
    if (!r || !r.width) return null;
    var p = { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, r: 0 };
    if (!el.offsetWidth) return p;
    var t = window.getComputedStyle(el).transform;
    if (!t || t === 'none' || t.indexOf('matrix(') !== 0) return p;
    var m = t.slice(7, -1).split(',').map(Number), a = Math.atan2(m[1], m[0]);
    p.r = a * 180 / Math.PI;
    p.w = el.offsetWidth * r.width / (el.offsetWidth * Math.abs(Math.cos(a)) + el.offsetHeight * Math.abs(Math.sin(a)));
    return p;
  };

  /* A card drawn on the layer above the table: both sides if it's going to turn over. */
  function ghostFor(card, turn, w) {
    var g;
    if (turn && card) {
      g = document.createElement('div');
      g.className = 'ghost turns';
      g.innerHTML = '<div class="flip-in"></div>';
      var front = UI.makeCard(card);
      front.classList.add('front');
      g.firstChild.appendChild(UI.makeCard(null));
      g.firstChild.appendChild(front);
    } else {
      g = UI.makeCard(card || null);
      g.classList.add('ghost');
    }
    g.style.setProperty('--cw', w + 'px');
    return g;
  }
  UI.ghostFor = ghostFor;

  /**
   * Fly a card from one place to another: it lifts off, swings over in a low
   * arc and settles. from (or fromRect) and to: an element, a DOMRect or a
   * place. turn: leaves face down and turns over on the way ('down': the other
   * way round). spin: degrees it's turned at the start. Resolves when it lands.
   */
  UI.fly = function (o) {
    return new Promise(function (resolve) {
      var a = UI.place(o.fromRect || o.from), b = UI.place(o.to);
      var layer = document.getElementById('fx');
      if (!a || !b || !layer || still()) { resolve(); return; }
      // drawn at the larger of the two sizes and only ever scaled down, so nothing is blown up
      var base = Math.max(a.w, b.w);
      var g = ghostFor(o.card, o.turn, base);
      g.style.left = (b.x - base / 2) + 'px';
      g.style.top = (b.y - base * 0.7) + 'px';
      g.style.opacity = '0';      // until it's its turn to go
      layer.appendChild(g);

      var dx = a.x - b.x, dy = a.y - b.y, far = Math.sqrt(dx * dx + dy * dy);
      var arc = Math.min(44, 6 + far * 0.1), lean = Math.max(-7, Math.min(7, -dx * 0.022));
      var from = a.r + (o.spin || 0), turnBy = ((b.r - from + 540) % 360) - 180;
      var frames = GLIDE.map(function (p, k) {
        var t = k / STEPS, up = Math.sin(Math.PI * p);
        var s = (a.w + (b.w - a.w) * p) / base * (1 + 0.09 * up);
        if (t > 0.82) s *= 1 - 0.035 * Math.sin(Math.PI * (t - 0.82) / 0.18);   // settles as it lands
        return {
          opacity: 1,
          transform: 'translate(' + (dx * (1 - p)).toFixed(2) + 'px,' + (dy * (1 - p) - arc * up).toFixed(2) + 'px) rotate(' + (from + turnBy * p + lean * up).toFixed(2) + 'deg) scale(' + s.toFixed(4) + ')'
        };
      });
      var time = { duration: o.duration || 360, delay: o.delay || 0, fill: 'forwards' };
      var anim = g.animate(frames, time);
      if (o.turn && o.card) {
        var back = 'rotateY(' + (o.turn === 'down' ? 180 : 0) + 'deg)', face = 'rotateY(' + (o.turn === 'down' ? 360 : 180) + 'deg)';
        g.firstChild.animate([
          { transform: back, offset: 0 }, { transform: back, offset: 0.12, easing: 'cubic-bezier(.4,.1,.4,1)' },
          { transform: face, offset: 0.78 }, { transform: face, offset: 1 }
        ], { duration: time.duration, delay: time.delay, fill: 'both' });
      }
      var done = function () { if (g.parentNode) g.parentNode.removeChild(g); resolve(); };
      anim.onfinish = done;
      anim.oncancel = done;
    });
  };

  /* ---------- what every table does with its cards ---------- */

  /* Shared by the tables that keep a hand (Burns, Donkey, Bull). Each says where
     things are, target('h:9H'), target('deck')…, and plans its flights:
     { from | fromRect, to, card, turn, delay, duration, hide, sound, land }.
     hide: the landing spot, kept empty until the card gets there. */
  UI.tableMotion = function (P) {
    P.origin = P.origin || function (key) { return this.target(key); };

    P.hide = function (key) { this.hidden[key] = (this.hidden[key] || 0) + 1; };
    P.unhide = function (key) {
      this.hidden[key] = Math.max(0, (this.hidden[key] || 0) - 1);
      if (this.hidden[key]) return;
      delete this.hidden[key];
      var el = this.target(key);
      if (el) el.style.visibility = '';
    };

    P.run = function (plan) {
      var self = this;
      plan.flights.forEach(function (f) {
        var from = UI.place(f.fromRect || self.origin(f.from)), to = self.target(f.to), at = f.delay || 0;
        if (f.sound) self.after(at, function () { UI.Sound.play(f.sound, { pan: UI.panOf(to) * 0.8 }); });
        if (f.land) self.after(at + (still() ? 0 : (f.duration || 360) * 0.8), function () { UI.Sound.play(f.land, { pan: UI.panOf(to) }); });
        var aim = f.hide ? UI.place(to) : null;
        UI.fly({ from: from, to: to, card: f.card, turn: f.turn, delay: at, duration: f.duration }).then(function () {
          if (self.gone || !f.hide) return;
          self.unhide(f.hide);
          // its place moved while it was in the air (another card came): slide the last bit
          var el = self.target(f.hide), now = UI.place(el);
          if (!aim || !now || !el.animate || still()) return;
          var dx = aim.x - now.x, dy = aim.y - now.y;
          if (Math.abs(dx) + Math.abs(dy) > 3) el.animate([{ translate: dx + 'px ' + dy + 'px' }, { translate: '0 0' }], { duration: 200, easing: SMOOTH });
        });
      });
    };

    /* Something a moment later, unless this table has gone by then. */
    P.after = function (ms, fn) {
      var self = this;
      if (!ms) { fn(); return 0; }
      var t = setTimeout(function () { if (!self.gone) fn(); }, ms);
      (this.timers = this.timers || []).push(t);
      return t;
    };

    /* Leaving: nothing of this table's may still be on its way. */
    P.stopMotion = function () {
      this.gone = true;
      (this.timers || []).forEach(clearTimeout);
      var fx = document.getElementById('fx');
      if (fx) fx.innerHTML = '';
      Fx.clear();
    };

    P.shake = function (el) { UI.again(el, 'shake'); };

    /* A move. At this table the answer is immediate; at an online table it
       comes back from the server a moment later, and further moves wait for it
       (false: not sent, the last one is still on its way). */
    P.send = function (type, payload, then) {
      if (this.sending) return false;
      var self = this;
      this.sending = true;
      var finish = function (res) { self.sending = false; if (then) then(res); };
      var res = this.session.act(this.me, type, payload, finish);
      if (!res || !res.pending) finish(res);
      return true;
    };
  };

  /* Play a class's animation again from the start. */
  UI.again = function (el, cls) {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  };

  /* Cards slapped down: the table gives a little. */
  UI.thump = function (el, px) {
    if (!el || !el.animate || still()) return;
    var d = px || 3;
    // (translate, not transform: whatever places the element stays as it is)
    el.animate([{ translate: '0 0' }, { translate: '0 ' + d + 'px', offset: 0.22 }, { translate: '0 ' + (-d * 0.4) + 'px', offset: 0.52 }, { translate: '0 0' }], { duration: 260, easing: 'ease-out' });
  };

  /* ---------- screens and sheets ---------- */

  /* A screen coming in: from the right going further in, from the left coming back.
     The table only fades: its cards start flying at once, and measure where things are. */
  UI.enter = function (el, how) {
    if (!el || !el.animate || still()) return;
    var x = how === 'on' ? 26 : how === 'back' ? -26 : 0;
    el.animate([{ opacity: 0, transform: x ? 'translateX(' + x + 'px)' : 'none' }, { opacity: 1, transform: 'none' }], { duration: x ? 300 : 260, easing: SMOOTH });
  };

  /* A sheet going away: a copy of it (no ids, nothing to tap) sinks and fades, while
     the real one has already gone and the game carries on. */
  UI.leaveSheet = function (overlay) {
    var sheet = overlay.firstElementChild;
    if (!sheet || !sheet.animate || still()) return;
    var ghost = overlay.cloneNode(true), top = sheet.scrollTop;
    ghost.removeAttribute('id');
    ghost.querySelectorAll('[id]').forEach(function (n) { n.removeAttribute('id'); });
    ghost.classList.add('leaving');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.setAttribute('inert', '');
    overlay.parentNode.insertBefore(ghost, overlay);
    ghost.firstElementChild.scrollTop = top;
    var middle = overlay.classList.contains('center');
    ghost.firstElementChild.animate([{ transform: 'none', opacity: 1 }, { transform: middle ? 'scale(.94)' : 'translateY(46px)', opacity: 0 }], { duration: 190, easing: 'cubic-bezier(.5,0,.9,.5)', fill: 'forwards' });
    var a = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: 'forwards' });
    a.onfinish = a.oncancel = function () { if (ghost.parentNode) ghost.parentNode.removeChild(ghost); };
  };

  /* ---------- sparks, dust and confetti ---------- */

  /* All drawn on one canvas over the screen, there only while something is moving. */
  var SUITS = {
    H: 'M50 91C27 72 6 54 6 32 6 17 17 7 30.5 7 39.5 7 46.5 12 50 20 53.5 12 60.5 7 69.5 7 83 7 94 17 94 32 94 54 73 72 50 91Z',
    D: 'M50 4C61 21 73 36 88 50 73 64 61 79 50 96 39 79 27 64 12 50 27 36 39 21 50 4Z',
    S: 'M50 5C61 23 93 37 93 60 93 74 83 82 71 82 63 82 57 78 53.5 72 54.5 82 58.5 90 67 95H33C41.5 90 45.5 82 46.5 72 43 78 37 82 29 82 17 82 7 74 7 60 7 37 39 23 50 5Z',
    C: 'M50 7.5a19.5 19.5 0 0 1 17 29A19.5 19.5 0 1 1 57 68.300C58.500 80 62.500 90 69 95H31C37.500 90 41.500 80 43 68.300A19.5 19.5 0 1 1 33 36.500 19.5 19.5 0 0 1 50 7.5Z'
  };
  var PAPER = ['#F4B942', '#F0643C', '#7FD1C1', '#9CC9EE', '#FBF7EC', '#C9A8F0'];
  function between(a, b) { return a + Math.random() * (b - a); }

  var Fx = UI.Fx = {
    bits: [],
    canvas: null,

    add: function (list) {
      if (still() || !list.length) return;
      if (!this.canvas) {
        var c = this.canvas = document.createElement('canvas');
        c.id = 'sparks';
        c.setAttribute('aria-hidden', 'true');
        this.scale = Math.min(2, window.devicePixelRatio || 1);
        c.width = Math.round(window.innerWidth * this.scale);
        c.height = Math.round(window.innerHeight * this.scale);
        document.body.appendChild(c);
        this.g = c.getContext('2d');
        this.last = 0;
        var self = this;
        this.raf = requestAnimationFrame(function step(t) { if (self.draw(t)) self.raf = requestAnimationFrame(step); });
      }
      this.bits = this.bits.concat(list);
    },

    clear: function () {
      this.bits = [];
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
      if (this.canvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
      this.canvas = null;
    },

    /* One frame; false once there's nothing left to draw. */
    draw: function (t) {
      var dt = this.last ? Math.min(0.05, (t - this.last) / 1000) : 0.016, g = this.g, s = this.scale;
      this.last = t;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, this.canvas.width, this.canvas.height);
      var H = window.innerHeight + 40;
      this.bits = this.bits.filter(function (b) {
        b.t += dt;
        if (b.t < 0) return true;
        var x = b.t / b.life;
        if (x >= 1 || b.y > H) return false;
        b.vy += b.g * dt;
        var drag = Math.pow(b.drag, dt * 60);
        b.vx *= drag; b.vy *= drag;
        b.x += (b.vx + (b.sway ? Math.sin(b.t * b.sway + b.phase) * 34 : 0)) * dt;
        b.y += b.vy * dt;
        g.setTransform(s, 0, 0, s, b.x * s, b.y * s);
        b.paint(g, x, b);
        return true;
      });
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      if (this.bits.length) return true;
      this.clear();
      return false;
    },

    /* Embers rising off a card that has just won. */
    embers: function (el, n) {
      var p = UI.place(el);
      if (!p) return;
      var list = [];
      for (var i = 0; i < (n || 26); i++) {
        list.push({
          x: p.x + between(-0.55, 0.55) * p.w, y: p.y + between(-0.5, 0.7) * p.w, vx: between(-16, 16), vy: between(-70, -20), g: -46, drag: 0.985,
          t: -between(0, 0.7), life: between(0.7, 1.5), r: between(1, 2.6), sway: between(4, 9), phase: Math.random() * 6, paint: ember
        });
      }
      this.add(list);
    },

    /* Dust puffing out from under something put down hard. */
    puff: function (el, n) {
      var p = UI.place(el);
      if (!p) return;
      var list = [];
      for (var i = 0; i < (n || 14); i++) {
        var a = between(0, Math.PI * 2), v = between(40, 130);
        list.push({
          x: p.x + Math.cos(a) * p.w * 0.45, y: p.y + Math.sin(a) * p.w * 0.6, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.7, g: -12, drag: 0.92,
          t: 0, life: between(0.35, 0.7), r: between(5, 12), paint: dust
        });
      }
      this.add(list);
    },

    /* You won: paper and suits come down over the whole screen. */
    confetti: function () {
      var W = window.innerWidth, wide = Math.min(W, 620), list = [], n = 84;
      for (var i = 0; i < n; i++) {
        var left = i % 2 === 0, suit = i % 5 === 0 ? 'HDSC'.charAt((i / 5) % 4) : null;
        list.push({
          x: W / 2 + (left ? -1 : 1) * wide * between(0.42, 0.52), y: window.innerHeight * between(0.5, 0.62),
          vx: (left ? 1 : -1) * between(60, 520), vy: -between(420, 980), g: 760, drag: 0.978,
          t: -between(0, 0.32), life: between(2.1, 3.4), r: suit ? between(8, 12) : between(4, 7), spin: between(3, 9) * (Math.random() < 0.5 ? -1 : 1), phase: Math.random() * 6, sway: between(2, 5),
          color: suit ? (suit === 'H' || suit === 'D' ? '#F0643C' : '#FBF7EC') : PAPER[i % PAPER.length], suit: suit, paint: suit ? suitBit : paperBit
        });
      }
      this.add(list);
    }
  };

  function fade(x, from) { return x < from ? 1 : 1 - (x - from) / (1 - from); }

  /* A soft round blob of a colour, drawn once and stamped wherever it's needed. */
  var blobs = {};
  function blob(rgb) {
    if (blobs[rgb]) return blobs[rgb];
    var c = document.createElement('canvas');
    c.width = c.height = 64;
    var g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(' + rgb + ',1)'); r.addColorStop(0.45, 'rgba(' + rgb + ',.45)'); r.addColorStop(1, 'rgba(' + rgb + ',0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
    return (blobs[rgb] = c);
  }

  function ember(g, x, b) {
    var flicker = 0.7 + 0.3 * Math.sin(b.t * 31 + b.phase * 5);
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = fade(x, 0.35) * flicker * 0.6;
    g.drawImage(blob('240,100,60'), -b.r * 4.5, -b.r * 4.5, b.r * 9, b.r * 9);
    g.globalAlpha = fade(x, 0.45) * flicker;
    g.fillStyle = x < 0.3 ? '#FFE3A1' : x < 0.65 ? '#FFB04D' : '#F0643C';
    g.beginPath(); g.arc(0, 0, b.r * (1 - x * 0.5), 0, 7); g.fill();
  }
  function dust(g, x, b) {
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 0.34 * (1 - x) * Math.min(1, x * 8);
    var r = b.r * (1 + x * 2.2);
    g.drawImage(blob('234,223,196'), -r, -r, r * 2, r * 2);
  }
  function paperBit(g, x, b) {
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = fade(x, 0.8);
    g.rotate(b.phase + b.t * b.spin * 0.4);
    g.scale(1, Math.cos(b.t * b.spin + b.phase));
    g.fillStyle = b.color;
    g.fillRect(-b.r, -b.r * 0.6, b.r * 2, b.r * 1.2);
  }
  function suitBit(g, x, b) {
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = fade(x, 0.8);
    g.rotate(Math.sin(b.phase + b.t * b.spin * 0.3) * 0.8);
    var k = b.r / 50;
    g.scale(k * Math.cos(b.t * b.spin * 0.6 + b.phase), k);
    g.translate(-50, -50);
    g.fillStyle = b.color;
    g.fill(b.path || (b.path = new Path2D(SUITS[b.suit])));
  }
})(window.CT);
