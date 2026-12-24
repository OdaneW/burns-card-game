/* ==========================================================================
   YOUR HAND — the cards at the bottom of the table, for every game where you
   hold some (Burns, Donkey, Bull). They're held in a gentle fan, and glide to
   their new places when it changes. Two ways to play one: tap it, or flick it
   up. A flicked card follows your finger, and flies on from where you let go.

   new UI.Hand({ wrap, hand, els: id → element,
                 gap, minStep, twoRows,          the layout
                 flick: fn(id) → true if it may be played now,
                 play: fn(id) → false if it wasn't,    it was flicked
                 tap: fn(id, el) })                    it was tapped (or can't be flicked)
   ========================================================================== */
(function (CT) {
  'use strict';
  var UI = CT.UI;
  var ARMED = 64;        // lifted this far (px), letting go plays it
  var FAST = 0.35;       // …or let go moving up this fast (px per ms)
  var TIPS_KEY = 'cardtable.tips.v1';

  function Hand(o) {
    this.o = o;
    this.at = {};        // where each card lies: { x, y, r }
    this.held = null;    // the card being dragged, or let go and waiting for an answer
    this.listen();
  }
  UI.Hand = Hand;

  /* ---------- the fan ---------- */

  Hand.prototype.layout = function (cards) {
    var o = this.o, wrap = o.wrap, cs = window.getComputedStyle(wrap);
    var W = wrap.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    var cw = parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--hcw')) || 58;
    var n = cards.length, gap = o.gap == null ? 6 : o.gap;
    var two = !!o.twoRows && n > 1 && (W - cw) / (n - 1) < cw * 0.36;
    if (o.twoRows) wrap.classList.toggle('two', two);
    var rows = two ? [cards.slice(0, Math.ceil(n / 2)), cards.slice(Math.ceil(n / 2))] : [cards];
    var widest = W, at = {};
    rows.forEach(function (row, ri) {
      var m = row.length;
      var step = m > 1 ? Math.min(cw + gap, (W - cw) / (m - 1)) : 0;
      if (o.minStep && m > 1) step = Math.max(step, Math.max(18, cw * 0.4));
      var total = m ? (m - 1) * step + cw : 0;
      widest = Math.max(widest, total);
      var left = Math.max(0, (W - total) / 2);
      // a gentle arc: up to 6° at each end, flat when the hand scrolls or has two rows
      var bend = two || total > W + 1 || m < 2 ? 0 : Math.min(2.1, 11 / (m - 1));
      var R = bend ? step / Math.sin(bend * Math.PI / 180) : 0;
      row.forEach(function (c, i) {
        var r = (i - (m - 1) / 2) * bend;
        at[c.id] = { x: left + i * step, y: (R ? R * (1 - Math.cos(r * Math.PI / 180)) : 0) - (two && ri === 0 ? cw * 1.4 * 0.56 : 0), r: r, z: ri * 100 + i + 1 };
      });
    });
    o.hand.style.width = widest + 'px';
    this.at = at;
    var fresh = [];
    cards.forEach(function (c) {
      var el = o.els[c.id], p = at[c.id];
      if (!el) return;
      // a new card is simply there (its flight needs to know where); the others glide
      if (!el.style.getPropertyValue('--x')) { el.style.transition = 'none'; fresh.push(el); }
      el.style.setProperty('--x', p.x.toFixed(1) + 'px');
      el.style.setProperty('--y', p.y.toFixed(1) + 'px');
      el.style.setProperty('--r', p.r.toFixed(2) + 'deg');
      el.style.zIndex = String(p.z);
    });
    if (fresh.length) {
      void o.hand.offsetWidth;
      fresh.forEach(function (el) { el.style.transition = ''; });
    }
    // the card you let go of has left your hand: its flight has taken over
    if (this.held && this.held.on && !at[this.held.id]) this.drop();
  };

  /* Bring a card into view on a hand too long for the screen. */
  Hand.prototype.show = function (id) {
    var wrap = this.o.wrap, p = this.at[id];
    if (p && wrap.scrollWidth > wrap.clientWidth + 1) wrap.scrollTo({ left: Math.max(0, p.x - 24), behavior: UI.reducedMotion ? 'auto' : 'smooth' });
  };

  /* From the keyboard: on to the next card along (dir 1) or back (-1), starting
     from the one that has the focus, else the first (or last) that can be played. */
  Hand.prototype.step = function (dir) {
    var at = this.at, els = this.o.els, now = document.activeElement;
    var ids = Object.keys(at).filter(function (id) { return els[id]; }).sort(function (a, b) { return at[a].z - at[b].z; });
    if (!ids.length) return;
    var i = ids.map(function (id) { return els[id]; }).indexOf(now), to;
    if (i >= 0) to = ids[(i + dir + ids.length) % ids.length];
    else {
      var can = ids.filter(function (id) { return els[id].classList.contains('playable'); });
      if (!can.length) can = ids;
      to = can[dir > 0 ? 0 : can.length - 1];
    }
    els[to].focus({ preventScroll: true });
    this.show(to);
  };

  /* Where a card is right now: under your finger, if you're holding it. */
  Hand.prototype.placeOf = function (id) {
    var h = this.held;
    if (h && h.on && h.id === id) return h.place();
    return UI.place(this.o.els[id]);
  };

  /* ---------- tapping and flicking ---------- */

  Hand.prototype.listen = function () {
    var self = this, wrap = this.o.wrap;
    wrap.addEventListener('click', function (e) {
      if (performance.now() - (self.letGoAt || 0) < 350) return;   // the end of a drag, not a tap
      var el = e.target.closest('.hcard');
      if (el) self.o.tap(el.dataset.id, el);
    });
    wrap.addEventListener('pointerdown', function (e) {
      if ((self.held && self.held.on) || !e.isPrimary || e.button) return;
      var el = e.target.closest('.hcard');
      if (el) self.held = { id: el.dataset.id, el: el, pointer: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, trail: [[e.timeStamp, e.clientY]] };
    });
    var move = function (e) {
      var h = self.held;
      if (!h || h.done || e.pointerId !== h.pointer) return;
      h.x = e.clientX; h.y = e.clientY;
      h.trail.push([e.timeStamp, e.clientY]);
      if (h.trail.length > 12) h.trail.shift();
      var dx = h.x - h.x0, dy = h.y - h.y0;
      if (!h.on) {
        if (dy < -8 && -dy > Math.abs(dx) * 0.9) self.pickUp();
        else if (Math.abs(dx) > 16 || dy > 16) self.held = null;     // scrolling along the hand, or nothing
        return;
      }
      self.follow();
    };
    var up = function (e) {
      var h = self.held;
      if (!h || h.done || e.pointerId !== h.pointer) return;
      if (!h.on) { self.held = null; return; }
      self.letGoAt = performance.now();
      var first = h.trail.filter(function (p) { return e.timeStamp - p[0] < 90; })[0] || h.trail[0];
      var speed = (first[1] - e.clientY) / Math.max(8, e.timeStamp - first[0]);
      var play = e.type === 'pointerup' && (h.y0 - h.y > ARMED || (speed > FAST && h.y0 - h.y > 22));
      h.done = true;
      if (!play) { self.back(); return; }
      if (!h.ok) { self.back(); self.o.tap(h.id, h.el); return; }   // the same answer as tapping it
      UI.Sound.unlock();
      if (self.o.play(h.id) === false) self.back();
    };
    wrap.addEventListener('pointermove', move);
    wrap.addEventListener('pointerup', up);
    wrap.addEventListener('pointercancel', up);
  };

  /* Off the table's edge and under your finger. */
  Hand.prototype.pickUp = function () {
    var h = this.held, layer = document.getElementById('fx');
    h.from = UI.place(h.el);
    if (!h.from || !layer) { this.held = null; return; }
    try { this.o.wrap.setPointerCapture(h.pointer); } catch (e) { /* the pointer has gone */ }
    h.on = true;
    h.ghost = UI.makeCard({ id: h.id, rank: h.id.slice(0, -1), suit: h.id.slice(-1) });
    h.ghost.classList.add('ghost', 'dragged');
    h.ghost.style.setProperty('--cw', h.from.w + 'px');
    h.ghost.style.left = (h.from.x - h.from.w / 2) + 'px';
    h.ghost.style.top = (h.from.y - h.from.w * 0.7) + 'px';
    h.place = function () { return { x: h.from.x + h.dx, y: h.from.y + h.dy, w: h.from.w * h.s, r: h.r }; };
    layer.appendChild(h.ghost);
    h.el.classList.add('held');
    UI.Sound.play('lift', { pan: UI.panOf(h.el) });
    this.follow();
  };

  Hand.prototype.follow = function () {
    var h = this.held, dx = h.x - h.x0, dy = Math.min(10, h.y - h.y0);
    h.ok = !!this.o.flick(h.id);   // (it can become your turn while you hold it)
    // a card you can't play now only comes part of the way
    if (!h.ok) { dx *= 0.35; dy *= 0.35; }
    h.dx = dx; h.dy = dy;
    var up = Math.min(1, Math.max(0, -dy / ARMED));
    h.r = h.from.r * (1 - up) + Math.max(-9, Math.min(9, dx * 0.05));
    h.s = 1 + 0.07 * up;
    h.ghost.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px) rotate(' + h.r.toFixed(2) + 'deg) scale(' + h.s.toFixed(3) + ')';
    var armed = h.ok && h.y0 - h.y > ARMED;
    if (armed !== !!h.armed) {
      h.armed = armed;
      h.ghost.classList.toggle('armed', armed);
      if (armed) UI.buzz(8);
    }
  };

  /* Not played after all: it goes back to its place. */
  Hand.prototype.back = function () {
    var h = this.held, self = this;
    if (!h || !h.on) { this.held = null; return; }
    h.done = true;
    var home = UI.place(h.el), done = function () { if (self.held === h) self.drop(); };
    if (!home || UI.reducedMotion || !h.ghost.animate) { done(); return; }
    var a = h.ghost.animate([
      { transform: h.ghost.style.transform },
      { transform: 'translate(' + (home.x - h.from.x) + 'px,' + (home.y - h.from.y) + 'px) rotate(' + home.r + 'deg) scale(' + (home.w / h.from.w) + ')' }
    ], { duration: 240, easing: 'cubic-bezier(.3,1.25,.5,1)', fill: 'forwards' });
    a.onfinish = done;
    a.oncancel = done;
  };

  Hand.prototype.drop = function () {
    var h = this.held;
    this.held = null;
    if (!h) return;
    if (h.ghost && h.ghost.parentNode) h.ghost.parentNode.removeChild(h.ghost);
    h.el.classList.remove('held');
  };

  /* After a few cards played by tapping: once, mention the quicker way. */
  Hand.prototype.tipAfterTap = function () {
    var tips = UI.store.get(TIPS_KEY, {}) || {};
    if (tips.flick) return;
    this.taps = (this.taps || 0) + 1;
    if (this.taps < 3) return;
    tips.flick = 1;
    UI.store.set(TIPS_KEY, tips);
    UI.toast('Quicker: flick a card up to play it.', 3200);
  };
  Hand.prototype.flickKnown = function () {
    var tips = UI.store.get(TIPS_KEY, {}) || {};
    if (!tips.flick) { tips.flick = 1; UI.store.set(TIPS_KEY, tips); }
  };
})(window.CT);
