/* ==========================================================================
   GAME MODE · BULL — table screen
   A round table: you at the bottom, everyone else round the circle
   clockwise from your left. The face-down pile sits in the middle under the
   rank that's due next. Pick one to four cards and play them as that rank;
   when someone else plays, the Bull! button is yours until the next player
   has gone. Everything drawn comes from session.view(me), so nothing hidden
   can leak onto the screen.
   ========================================================================== */
(function (CT) {
  'use strict';
  var UI = CT.UI;
  var Bull = CT.getMode('bull');
  var RANKS = Bull.ranks;
  var PAINTS = ['#F4B942', '#F0643C', '#7FD1C1', '#9CC9EE', '#EBDDBB', '#C9A8F0'];
  var SUIT_ORDER = { S: 0, H: 1, C: 2, D: 3 };
  var NUM = ['no', 'one', 'two', 'three', 'four'];
  var RING = 113.1;   // circumference of the avatar timer ring (r = 18)
  var EXPOSE_MS = 3600;   // a bluff nobody called stays turned over on the pile this long

  function sortHand(hand) {
    return hand.slice().sort(function (a, b) {
      return (RANKS.indexOf(a.rank) - RANKS.indexOf(b.rank)) || (SUIT_ORDER[a.suit] - SUIT_ORDER[b.suit]);
    });
  }
  function plural(rank) { return Bull.rankName(rank, 2); }
  function article(rank) { return rank === 'A' || rank === '8' ? 'an' : 'a'; }
  /* "a 7", "an Ace", "two 7s", "four Kings": a claim as it's announced. */
  function claim(rank, n) { return n === 1 ? article(rank) + ' ' + Bull.rankName(rank, 1) : NUM[n] + ' ' + plural(rank); }
  /* After "Mia’s" or "your": "Mia’s 7", "your two 7s". */
  function owned(rank, n) { return n === 1 ? Bull.rankName(rank, 1) : NUM[n] + ' ' + plural(rank); }
  function cardsWord(n) { return n === 1 ? '1 card' : n + ' cards'; }

  function avatarHtml(initial) {
    return '<span class="dk-avatar"><svg class="dk-ring" viewBox="0 0 40 40" aria-hidden="true" hidden>' +
      '<circle class="bg" cx="20" cy="20" r="18"/><circle class="fg" cx="20" cy="20" r="18" stroke-dasharray="' + RING + '" stroke-dashoffset="0"/></svg>' +
      '<span class="dk-initial">' + UI.esc(initial) + '</span></span>';
  }

  function BullTable(app, session, me, opts) {
    opts = opts || {};
    this.app = app;
    this.session = session;
    this.me = me;
    this.lastSeq = 0;
    this.selected = [];
    this.hidden = {};
    this.handEls = {};
    this.seatEls = {};
    this.logItems = [];
    this.v = null;
    this.first = true;
    this.quiet = !!opts.restored;
    this.root = document.getElementById('screen-table');
    this.build();
    var self = this;
    this.unsub = session.on(function () { self.update(); });
    this.onResize = function () { if (self.v) self.cards.layout(sortHand(self.v.hand)); };
    window.addEventListener('resize', this.onResize);
    this.update();
  }

  UI.tableMotion(BullTable.prototype);   // hide, unhide, run, after, send, shake…

  BullTable.prototype.destroy = function () {
    if (this.unsub) this.unsub();
    window.removeEventListener('resize', this.onResize);
    this.stopMotion();
    this.root.innerHTML = '';
  };

  BullTable.prototype.name = function (pid) {
    if (pid === this.me) return 'You';
    var p = this.session.state.players.filter(function (x) { return x.id === pid; })[0];
    return p ? UI.esc(p.name) : 'Someone';
  };
  BullTable.prototype.lname = function (pid) { return pid === this.me ? 'you' : this.name(pid); };
  /* "Mia’s" or "your" */
  BullTable.prototype.poss = function (pid) { return pid === this.me ? 'your' : this.name(pid) + '’s'; };
  BullTable.prototype.player = function (v, pid) { return v.players.filter(function (p) { return p.id === pid; })[0]; };

  /* Seats round the table, clockwise from your left. */
  BullTable.prototype.spot = function (v, pid) {
    var ids = v.players.map(function (p) { return p.id; });
    var n = ids.length;
    var k = (ids.indexOf(pid) - ids.indexOf(this.me) + n) % n;
    var a = 2 * Math.PI * k / n;
    return { x: 0.5 - 0.37 * Math.sin(a), y: 0.5 + 0.4 * Math.cos(a) };
  };

  /* ---------- static layout ---------- */

  BullTable.prototype.build = function () {
    var v = this.session.view(this.me, { events: false });
    var self = this;
    this.root.innerHTML =
      '<header class="topbar">' +
        '<button class="icon-btn" id="b-menu" type="button" aria-label="Game menu">' + UI.icon.menu + '</button>' +
        '<h1 class="wordmark">BULL</h1>' +
        '<span class="spacer"></span>' +
        '<button class="icon-btn" id="b-music" type="button"></button>' +
        '<button class="icon-btn" id="b-sound" type="button"></button>' +
      '</header>' +
      '<div class="bl-table" id="b-table" data-seats="' + v.players.length + '">' +
        '<div class="bl-felt" aria-hidden="true"></div>' +
        '<div class="bl-center" id="b-center">' +
          // the last play, big: who played, and what they claim it is
          '<div class="bl-claim" id="b-claim" aria-live="polite" style="visibility:hidden"><span class="who" id="b-claim-who">·</span><b class="what" id="b-claim-what">·</b></div>' +
          '<div class="bl-pile" id="b-pile" aria-hidden="true"><span class="card back"></span><span class="card back"></span><span class="card back"></span>' +
            // a bluff nobody called, turned over on the pile for a moment (a rule choice)
            '<div class="bl-exposed" id="b-exposed" hidden></div></div>' +
          '<p class="bl-pilecount" id="b-pilecount"></p>' +
          // the rank that must be claimed next: the rank alone on a tile, and who has to play it
          '<div class="bl-now" id="b-now"><b class="bl-rank" id="b-rank"></b>' +
            '<span class="bl-now-text"><span class="lbl">Next rank</span><span class="bl-turn" id="b-turn"></span></span></div>' +
          '<div class="bl-reveal" id="b-reveal" hidden></div>' +
        '</div>' +
      '</div>' +
      '<div class="status" id="b-status" aria-live="polite" data-toast><p class="status-main"></p><p class="status-sub"></p></div>' +
      '<div class="bl-me" id="b-me">' +
        '<div class="bl-me-info">' + avatarHtml('Y') + '<div class="bl-me-text"><span class="me-name">You</span><span class="me-count" id="b-mecount"></span></div></div>' +
        '<div class="bl-actions">' +
          '<button class="btn bl-bull" id="b-bull" type="button" hidden>Bull!</button>' +
          '<button class="btn btn-primary btn-play" id="b-play" type="button" hidden></button>' +
        '</div>' +
      '</div>' +
      '<div class="hand-wrap bl-handwrap" id="b-handwrap"><div class="hand" id="b-hand"></div></div>';

    var table = this.root.querySelector('#b-table');
    v.players.forEach(function (p, i) {
      if (p.id === self.me) return;
      var at = self.spot(v, p.id);
      var seat = document.createElement('div');
      seat.className = 'bl-seat';
      seat.dataset.pid = p.id;
      seat.style.left = (at.x * 100) + '%';
      seat.style.top = (at.y * 100) + '%';
      seat.style.setProperty('--paint', PAINTS[i % PAINTS.length]);
      seat.innerHTML = avatarHtml(p.name.charAt(0)) +
        '<span class="plate"><span class="seat-name">' + UI.esc(p.name) + '</span>' +
        '<span class="bl-count"><span class="card back" aria-hidden="true"></span><b></b></span></span>' +
        '<span class="bl-bubble" style="visibility:hidden">·</span>';
      table.appendChild(seat);
      self.seatEls[p.id] = {
        seat: seat,
        ring: seat.querySelector('.dk-ring'),
        ringFg: seat.querySelector('.dk-ring .fg'),
        count: seat.querySelector('.bl-count b'),
        stack: seat.querySelector('.bl-count .card'),
        bubble: seat.querySelector('.bl-bubble')
      };
    });
    var meEl = this.root.querySelector('#b-me');
    this.seatEls[this.me] = { seat: meEl, ring: meEl.querySelector('.dk-ring'), ringFg: meEl.querySelector('.dk-ring .fg') };

    this.el = {
      music: this.root.querySelector('#b-music'),
      sound: this.root.querySelector('#b-sound'),
      center: this.root.querySelector('#b-center'),
      claim: this.root.querySelector('#b-claim'),
      claimWho: this.root.querySelector('#b-claim-who'),
      claimWhat: this.root.querySelector('#b-claim-what'),
      rank: this.root.querySelector('#b-rank'),
      turn: this.root.querySelector('#b-turn'),
      now: this.root.querySelector('#b-now'),
      pile: this.root.querySelector('#b-pile'),
      exposed: this.root.querySelector('#b-exposed'),
      pileCount: this.root.querySelector('#b-pilecount'),
      reveal: this.root.querySelector('#b-reveal'),
      statusMain: this.root.querySelector('#b-status .status-main'),
      statusSub: this.root.querySelector('#b-status .status-sub'),
      meCount: this.root.querySelector('#b-mecount'),
      meAvatar: this.root.querySelector('#b-me .dk-avatar'),
      bull: this.root.querySelector('#b-bull'),
      play: this.root.querySelector('#b-play'),
      handWrap: this.root.querySelector('#b-handwrap'),
      hand: this.root.querySelector('#b-hand')
    };
    this.app.paintAudio();

    this.root.querySelector('#b-menu').addEventListener('click', function () { self.app.openMenu(); });
    this.el.music.addEventListener('click', function () { self.app.toggleMusic(); });
    this.el.sound.addEventListener('click', function () { self.app.toggleSound(); });
    this.cards = new UI.Hand({
      wrap: this.el.handWrap, hand: this.el.hand, els: this.handEls, gap: 8, twoRows: true,
      flick: function (id) { return self.canFlick(id); },
      play: function (id) {   // along with any you've picked
        self.cards.flickKnown();
        if (self.selected.indexOf(id) < 0) self.selected.push(id);
        return self.play();
      },
      tap: function (id, el) { self.tapCard(id, el); }
    });
    this.el.play.addEventListener('click', function () { self.play(); });
    // called on the press: a moment can decide whether the window is still open
    this.el.bull.addEventListener('pointerdown', function (e) { if (e.button) return; e.preventDefault(); self.callBull(); });
    this.el.bull.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); self.callBull(); }
    });
  };

  /* ---------- update cycle ---------- */

  BullTable.prototype.update = function () {
    var v = this.session.view(this.me, { sinceSeq: this.lastSeq });
    var events = v.events || [];
    var prev = this.v;
    this.v = v;
    var pre = (events.length && prev && !this.quiet) ? this.capture() : null;
    var plan = (!this.quiet && events.length) ? this.plan(events, pre, v) : { flights: [] };
    this.suspense(events, v);
    this.render(v);
    if (plan.flights.length) this.run(plan);
    if (!this.quiet) this.react(events, v);
    if (prev && !this.quiet && v.phase === 'play' && v.turn === this.me && !(prev.phase === 'play' && prev.turn === this.me)) {
      this.after(520, function () { UI.Sound.play('turn'); UI.buzz(12); });
    }
    var self = this;
    events.forEach(function (e) { self.logEvent(e, v); });
    if (events.length) this.lastSeq = events[events.length - 1].seq;
    this.first = false;
    this.quiet = false;
    if (this.app.logOpen) this.app.renderLog();

    if (v.phase === 'over' && !this.overShown) {
      this.overShown = true;
      this.after(events.length ? 2200 : 200, function () { self.app.showResult(self.v); });
    }
  };

  /* The called cards turn over one by one; the verdict (the stamp, the line under
     the table, who was caught) comes once the last of them is up. */
  BullTable.prototype.suspense = function (events, v) {
    var called = events.some(function (e) { return e.type === 'bull'; }) && v.reveal;
    if (!called) { if (v.phase !== 'reveal') this.root.classList.remove('turning'); return; }
    var wait = this.turnWait = this.quiet || UI.reducedMotion ? 0 : 150 + (v.reveal.n - 1) * 150 + 510;
    this.root.style.setProperty('--wait', wait + 'ms');
    if (wait) UI.again(this.root, 'turning'); else this.root.classList.remove('turning');
  };

  BullTable.prototype.capture = function () {
    var pre = { hand: {} };
    for (var id in this.handEls) pre.hand[id] = this.cards.placeOf(id);   // under your finger, if you flicked it
    return pre;
  };

  /* Card flights for a batch of events. */
  BullTable.prototype.plan = function (events, pre, v) {
    var me = this.me, self = this;
    var flights = [];
    function add(f) { if (f.hide) self.hide(f.hide); flights.push(f); }
    events.forEach(function (e) {
      if (e.type === 'deal') {
        var mine = e.mine ? sortHand(e.mine.hand) : [];
        var gap = Math.min(45, 1100 / Math.max(1, mine.length));
        mine.forEach(function (c, i) {
          add({ from: 'pile', to: 'h:' + c.id, card: c, turn: true, delay: 120 + i * gap, duration: 400, hide: 'h:' + c.id, sound: i % 2 ? null : 'deal' });
        });
        e.order.forEach(function (pid, k) {
          if (pid === me) return;
          for (var r = 0; r < 3; r++) add({ from: 'pile', to: 'seat:' + pid, card: null, delay: 160 + (r * e.order.length + k) * 70, duration: 340 });
        });
      } else if (e.type === 'play') {
        var cards = e.player === me && e.mine ? e.mine.cards : null;
        for (var i = 0; i < e.n; i++) {
          var c = cards ? cards[i] : null;
          add({ fromRect: c && pre ? pre.hand[c.id] : null, from: 'seat:' + e.player, to: 'pile', card: c, turn: 'down', delay: i * 70, duration: 420, sound: i ? null : 'play', land: 'land' });
        }
      } else if (e.type === 'pickup') {
        if (e.player === me && e.mine) {
          sortHand(e.mine.cards).forEach(function (c, i) {
            if (i < 10) add({ from: 'pile', to: 'h:' + c.id, card: c, turn: true, delay: i * 55, duration: 420, hide: 'h:' + c.id, sound: i % 2 ? null : 'deal' });
          });
        } else {
          for (var j = 0; j < Math.min(6, e.count); j++) add({ from: 'pile', to: 'seat:' + e.player, card: null, delay: j * 55, duration: 400, sound: j % 2 ? null : 'deal' });
        }
      }
    });
    return { flights: flights };
  };

  BullTable.prototype.target = function (key) {
    if (key === 'pile') { var backs = this.el.pile.querySelectorAll(':scope > .card'); return backs[backs.length - 1]; }
    if (key.indexOf('h:') === 0) return this.handEls[key.slice(2)] || null;
    if (key.indexOf('seat:') === 0) {
      var pid = key.slice(5);
      if (pid === this.me) {
        var cards = this.el.hand.children;
        return cards.length ? cards[Math.floor(cards.length / 2)] : this.el.meAvatar;
      }
      var s = this.seatEls[pid];
      return s ? s.stack : null;
    }
    return null;
  };

  /* ---------- rendering ---------- */

  BullTable.prototype.render = function (v) {
    this.renderSeats(v);
    this.renderCenter(v);
    this.renderStatus(v);
    this.renderMe(v);
    this.renderHand(v);
  };

  /* A bluff nobody called is showing on the pile (for a few seconds after it was turned over). */
  BullTable.prototype.exposureLive = function (v) {
    var x = v.exposure;
    return !!x && v.phase !== 'reveal' && this.session.now() < x.at + EXPOSE_MS;
  };

  BullTable.prototype.renderSeats = function (v) {
    var self = this, r = v.phase === 'reveal' ? v.reveal : null;
    var x = this.exposureLive(v) ? v.exposure : null;
    v.players.forEach(function (p) {
      var s = self.seatEls[p.id];
      if (!s) return;
      var turn = (v.phase === 'play' && v.turn === p.id);
      s.seat.classList.toggle('is-turn', turn);
      if (p.id === self.me) return;
      s.count.textContent = p.handCount;
      s.seat.classList.toggle('is-out', p.handCount === 0);
      s.seat.setAttribute('aria-label', p.name + ', ' + cardsWord(p.handCount) + (turn ? ', playing' : ''));
      // what they're saying: Bull!, or how a call went (their claims show big in the middle)
      var say = '', tone = '';
      if (r && r.challenger === p.id) { say = 'Bull!'; tone = 'hot'; }
      else if (r && r.accused === p.id) { say = r.lie ? 'Caught!' : 'True!'; tone = r.lie ? 'ember' : 'ok'; }
      else if (x && x.by === p.id) { say = 'Bluffed!'; tone = 'ember'; }
      else if (v.phase === 'over' && v.winners && v.winners[0] === p.id) { say = 'Out!'; tone = 'ok'; }
      s.bubble.style.visibility = say ? '' : 'hidden';   // keeps its space, so the seat doesn't jump
      s.bubble.textContent = say || '·';
      s.bubble.className = 'bl-bubble' + (tone ? ' ' + tone : '');
    });
  };

  BullTable.prototype.renderCenter = function (v) {
    var r = v.reveal, quiet = this.quiet;
    var showReveal = v.phase === 'reveal' && r;
    this.el.center.classList.toggle('revealing', !!showReveal);
    this.el.reveal.hidden = !showReveal;
    this.renderClaim(v);
    // the rank to claim next, on its own ("5", not "5s"), and who has to play it
    var mine = v.phase === 'play' && v.turn === this.me;
    var turnText = mine ? 'Your turn: play ' + plural(v.rank)
      : v.turn ? this.name(v.turn) + ' must play ' + plural(v.rank) : '';
    this.el.rank.textContent = v.rank;
    this.el.rank.setAttribute('aria-label', plural(v.rank));
    if (this.el.turn.innerHTML !== turnText) this.el.turn.innerHTML = turnText;
    this.el.now.classList.toggle('mine', mine);
    // keeps its space while hidden, so the pile doesn't jump
    this.el.now.style.visibility = v.phase === 'play' ? '' : 'hidden';
    // the pile: up to three backs, to suggest its size
    var backs = this.el.pile.querySelectorAll(':scope > .card');
    var shown = v.phase === 'dealing' ? 1 : v.pileCount ? Math.min(3, Math.ceil(v.pileCount / 4)) : 0;
    for (var i = 0; i < backs.length; i++) backs[i].style.visibility = i < shown ? '' : 'hidden';
    this.el.pile.classList.toggle('empty', !shown);
    // a bluff nobody called, turned over on the pile for a moment (the "lies" rule choice)
    var x = this.exposureLive(v) ? v.exposure : null;
    this.el.exposed.hidden = !x;
    if (x && this.el.exposed.dataset.key !== String(x.no)) {
      // labelled with whose claim it was, so it isn't read as the play just above it
      this.el.exposed.dataset.key = String(x.no);
      this.el.exposed.innerHTML = '<p class="bl-exposed-head">' + this.poss(x.by).replace(/^your/, 'Your') + ' ' + owned(x.rank, x.n) + '</p><div class="bl-exposed-cards"></div>';
      var row = this.el.exposed.querySelector('.bl-exposed-cards');
      x.cards.forEach(function (c, i) {
        var el = UI.turnUp(c, quiet ? null : 100 + i * 110);
        el.classList.toggle('wrong', c.rank !== x.rank);
        row.appendChild(el);
      });
    }
    if (!x) this.el.exposed.dataset.key = '';
    this.el.pile.classList.toggle('exposing', !!x);
    this.el.pileCount.classList.toggle('exposed', !!x);
    this.el.pileCount.innerHTML = x ? (x.n === 1 ? 'was' : 'were') + ' a bluff nobody called!'
      : v.pileCount ? cardsWord(v.pileCount) : (v.phase === 'dealing' ? '' : 'No cards yet');
    if (!showReveal) return;
    var key = r.no + ':' + r.challenger;
    if (this.el.reveal.dataset.key === key) return;
    this.el.reveal.dataset.key = key;
    this.el.reveal.style.setProperty('--n', r.cards.length);
    this.el.reveal.innerHTML = '<p class="bl-reveal-head">' + this.poss(r.accused).replace(/^your/, 'Your') + ' ' + owned(r.rank, r.n) + ':</p>' +
      '<div class="bl-reveal-cards"></div><p class="bl-stamp ' + (r.lie ? 'lie' : 'true') + '">' + (r.lie ? 'Bluff!' : 'True!') + '</p>';
    var row = this.el.reveal.querySelector('.bl-reveal-cards');
    r.cards.forEach(function (c, i) {
      var el = UI.turnUp(c, quiet ? null : 150 + i * 150);
      el.classList.toggle('wrong', c.rank !== r.rank);
      row.appendChild(el);
    });
  };

  /* The last play, big enough to read across the table: "Mia played / two
     Kings". It pops in with every play, and goes once the pile is picked up. */
  BullTable.prototype.renderClaim = function (v) {
    var last = (v.phase === 'play' || v.phase === 'lastcall') ? v.last : null;
    var el = this.el.claim;
    el.style.visibility = last ? '' : 'hidden';   // keeps its space, so the pile doesn't jump
    if (!last) { this.claimKey = null; return; }
    var key = last.no + ':' + last.by;
    if (this.claimKey === key) return;
    this.claimKey = key;
    var p = this.player(v, last.by);
    var mine = last.by === this.me;
    this.el.claimWho.textContent = (mine ? 'You' : (p ? p.name : 'Someone')) + ' played';
    this.el.claimWho.style.color = mine ? '' : PAINTS[Math.max(0, v.players.indexOf(p)) % PAINTS.length];
    this.el.claimWhat.textContent = claim(last.rank, last.n);
    if (this.quiet) return;
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
  };

  BullTable.prototype.statusFor = function (v) {
    var me = this.me, self = this;
    var timer = ' <span class="secs"></span>';
    var last = v.last, r = v.reveal;
    switch (v.phase) {
      case 'dealing':
        return { main: 'Dealing the whole deck…', sub: (v.starter === me ? 'You start' : this.name(v.starter) + ' starts') + ' with Aces.' };
      case 'play': {
        var want = plural(v.rank);
        if (v.turn === me) {
          var have = v.hand.filter(function (c) { return c.rank === v.rank; }).length;
          var waiting = v.openAt != null && this.session.now() < v.openAt && last;
          var picked = this.selected.length && this.selected.every(function (id) { return v.hand.some(function (c) { return c.id === id && c.rank === v.rank; }); }) && this.selected.length === Math.min(4, have);
          var pick = have && !picked ? ' <button class="link-btn bl-pick" id="b-pick" type="button">Pick ' + (have === 1 ? 'it' : 'them') + '</button>' : '';
          var sub = waiting
            ? 'Everyone has a moment to call Bull on ' + this.poss(last.by) + ' ' + owned(last.rank, last.n) + '.'
            : have ? 'You have ' + NUM[have] + ' ' + Bull.rankName(v.rank, have) + '.' + pick
              : 'You have no ' + want + ', so you’ll have to bluff.';
          return { main: '<span class="hl">Your turn:</span> play ' + want + '.' + timer, sub: sub };
        }
        var main = this.name(v.turn) + ' is playing ' + want + '…';
        if (v.canBull && last) {
          var q = last.n === 1 ? 'Is ' + this.poss(last.by) + ' card really ' + claim(last.rank, 1) : 'Are ' + this.poss(last.by) + ' cards really ' + claim(last.rank, last.n);
          return { main: main, sub: q + '? If not, call Bull before ' + this.lname(v.turn) + ' plays.' };
        }
        if (last && last.by === me) return { main: main, sub: 'You played ' + claim(last.rank, last.n) + '. Will anyone call Bull?' };
        return { main: main, sub: '' };
      }
      case 'lastcall':
        if (last.by === me) return { main: (last.n === 1 ? 'That was your last card!' : 'Those were your last cards!') + ' <span class="hl">Will anyone call Bull?</span>', sub: 'If nobody does, you win.' };
        return { main: '<span class="hl">' + this.name(last.by) + ' played their last ' + (last.n === 1 ? 'card' : 'cards') + '!</span>' + timer, sub: 'Call Bull now, or ' + this.name(last.by) + ' wins.' };
      case 'reveal': {
        var who = r.challenger === me ? 'You called' : this.name(r.challenger) + ' called';
        var taker = r.taker === me ? 'You pick up ' : this.name(r.taker) + ' picks up ';
        var main = r.lie
          ? '<span class="em">Bluff!</span> ' + taker + cardsWord(r.count) + '.'
          : '<span class="hl">True!</span> ' + taker + cardsWord(r.count) + '.';
        var sub = who + ' Bull on ' + this.poss(r.accused) + ' ' + owned(r.rank, r.n) + ': ' + r.cards.map(UI.cardText).join(' ');
        if (r.wasLast && !r.lie) sub = this.name(r.accused) + (r.accused === me ? ' were' : ' was') + ' telling the truth with ' + (r.accused === me ? 'your' : 'their') + ' last cards.';
        return { main: main, sub: sub };
      }
      case 'over': {
        var w = v.winners && v.winners[0];
        return { main: w === me ? '<span class="hl">You win!</span>' : this.name(w) + ' wins.', sub: (w === me ? 'You' : this.name(w)) + ' got rid of every card.' };
      }
    }
    return { main: '', sub: '' };
  };

  BullTable.prototype.renderStatus = function (v) {
    var st = this.statusFor(v);
    if (this.statusHtml === st.main + '|' + st.sub) return;
    this.statusHtml = st.main + '|' + st.sub;
    this.el.statusMain.innerHTML = st.main;
    this.el.statusSub.innerHTML = st.sub || '';
    var self = this, pick = this.el.statusSub.querySelector('#b-pick');
    if (pick) pick.addEventListener('click', function () { self.pickRank(); });
  };

  BullTable.prototype.renderMe = function (v) {
    var mine = this.player(v, this.me);
    this.el.meCount.textContent = mine ? cardsWord(mine.handCount) : '';
    this.el.bull.hidden = !v.canBull;
    if (v.canBull && v.last) this.el.bull.setAttribute('aria-label', 'Call Bull on ' + this.poss(v.last.by) + ' ' + owned(v.last.rank, v.last.n));
    var n = this.selected.length;
    this.el.play.hidden = !(v.canPlay && n);
    if (v.canPlay && n) {
      this.el.play.innerHTML = 'Play ' + n + '<span class="as"> as ' + (n === 1 ? article(v.rank) + ' ' + Bull.rankName(v.rank, 1) : plural(v.rank)) + '</span>';
      this.el.play.setAttribute('aria-label', 'Play ' + n + ' as ' + claim(v.rank, n).replace(/^(one|two|three|four) /, ''));
      this.updatePlayWait();
    }
  };

  /* Play waits until everyone has had their moment to call Bull. */
  BullTable.prototype.updatePlayWait = function () {
    var v = this.v;
    if (!v || this.el.play.hidden) return;
    var wait = v.openAt != null ? v.openAt - this.session.now() : 0;
    var waiting = wait > 0;
    this.el.play.disabled = waiting;
    this.el.play.classList.toggle('waiting', waiting);
  };

  BullTable.prototype.renderHand = function (v) {
    var cards = sortHand(v.hand);
    var self = this;
    this.selected = this.selected.filter(function (id) { return v.hand.some(function (c) { return c.id === id; }); });
    var keep = {};
    cards.forEach(function (c, i) {
      keep[c.id] = true;
      var el = self.handEls[c.id];
      if (!el) {
        el = UI.makeCard(c, 'button');
        el.type = 'button';
        el.classList.add('hcard');
        el.dataset.id = c.id;
        if (!self.first && !self.hidden['h:' + c.id]) el.classList.add('new');
        self.el.hand.appendChild(el);
        self.handEls[c.id] = el;
      }
      el.classList.toggle('playable', !!v.canPlay && c.rank === v.rank);
      el.classList.toggle('selected', self.selected.indexOf(c.id) >= 0);
      el.style.visibility = self.hidden['h:' + c.id] ? 'hidden' : '';
    });
    for (var id in this.handEls) {
      if (!keep[id]) { this.handEls[id].parentNode.removeChild(this.handEls[id]); delete this.handEls[id]; }
    }
    this.cards.layout(cards);
  };

  /* ~20×/s from the app loop: turn timers, and Play waiting for Bull calls. */
  BullTable.prototype.frame = function () {
    var v = this.v;
    if (!v) return;
    var now = this.session.now();
    var self = this;
    // a revealed bluff has had its moment on the pile
    var live = this.exposureLive(v);
    if (live !== !!this.exposedShown) { this.exposedShown = live; this.renderCenter(v); this.renderSeats(v); }
    var who = null, endsAt = null, total = 0;
    if (v.phase === 'play' && v.turnEndsAt && (v.openAt == null || now >= v.openAt)) { who = v.turn; endsAt = v.turnEndsAt; total = v.timing.turnMs; }
    if (v.phase === 'lastcall' && v.last) { who = v.last.by; endsAt = v.phaseEndsAt; total = v.timing.lastCallMs; }
    Object.keys(this.seatEls).forEach(function (pid) {
      var s = self.seatEls[pid];
      if (!s.ring) return;
      if (pid === who && endsAt) {
        s.ring.removeAttribute('hidden');
        var left = Math.max(0, endsAt - now);
        s.ringFg.setAttribute('stroke-dashoffset', String(RING * (1 - (total ? left / total : 0))));
        s.ring.classList.toggle('urgent', left <= 5000);
      } else s.ring.setAttribute('hidden', '');
    });
    var span = this.el.statusMain.querySelector('.secs');
    var mineToWatch = (who === this.me && v.phase === 'play') || v.phase === 'lastcall';
    if (span && endsAt && mineToWatch) {
      var left = Math.max(0, endsAt - now);
      var sec = Math.ceil(left / 1000);
      span.textContent = (v.phase === 'lastcall' || left <= 10000) ? '· ' + sec + 's' : '';
      if (sec !== this.lastSecs) {
        this.lastSecs = sec;
        if (v.phase === 'play' && left <= 5000 && sec > 0) UI.Sound.play('tick');
      }
    } else if (span) span.textContent = '';
    // the waiting moment ends: Play comes alive, and the hint changes
    var waiting = v.phase === 'play' && v.turn === this.me && v.openAt != null && now < v.openAt;
    if (waiting !== this.wasWaiting) { this.wasWaiting = waiting; this.renderStatus(v); }
    this.updatePlayWait();
  };

  /* ---------- input ---------- */

  BullTable.prototype.tapCard = function (id, el) {
    var v = this.v;
    if (!v) return;
    UI.Sound.unlock();
    var i = this.selected.indexOf(id);
    if (i >= 0) this.selected.splice(i, 1);
    else if (this.selected.length >= Bull.maxPlay) {
      this.shake(el);
      UI.toast('You can play up to four cards at a time.');
      return;
    } else {
      this.selected.push(id);
      UI.Sound.play('lift', { pan: UI.panOf(el) });
    }
    UI.buzz(8);
    this.renderHand(v);
    this.renderMe(v);
    this.renderStatus(v);
  };

  BullTable.prototype.pickRank = function () {
    var v = this.v;
    if (!v) return;
    this.selected = v.hand.filter(function (c) { return c.rank === v.rank; }).slice(0, 4).map(function (c) { return c.id; });
    UI.buzz(8);
    this.renderHand(v);
    this.renderMe(v);
    this.renderStatus(v);
  };

  /* May this card be flicked onto the pile right now (with any you've picked)? */
  BullTable.prototype.canFlick = function (id) {
    var v = this.v;
    if (!v || !v.canPlay || (v.openAt != null && this.session.now() < v.openAt)) return false;
    return this.selected.indexOf(id) >= 0 || this.selected.length < Bull.maxPlay;
  };

  BullTable.prototype.play = function () {
    var v = this.v, self = this;
    if (!v || !v.canPlay || !this.selected.length) return false;
    UI.Sound.unlock();
    return this.send('play', { cardIds: this.selected.slice() }, function (res) {
      if (!res.ok) {
        self.cards.back();
        if (self.v) { self.renderHand(self.v); self.renderMe(self.v); }
        if (res.code !== 'wait') UI.toast(UI.esc(res.message));
        UI.Sound.play('nope');
        return;
      }
      self.selected = [];
      UI.buzz(10);
    });
  };

  BullTable.prototype.callBull = function () {
    var v = this.v;
    if (!v || !v.canBull || !v.last) return;
    UI.Sound.unlock();
    var key = v.last.no;
    if (this.called === key) return;
    this.called = key;
    UI.Sound.play('bull');
    UI.buzz(30);
    var self = this;
    this.send('bull', {}, function (res) {
      if (!res.ok) {
        if (res.code === 'offline') self.called = null;
        else if (res.code === 'phase' || res.code === 'nothing') UI.toast('Too late: ' + UI.esc(res.message.charAt(0).toLowerCase() + res.message.slice(1)));
      }
    });
  };

  BullTable.prototype.usesHand = 'pick a card, or put it back';
  BullTable.prototype.keys = {
    p: { does: 'play the cards you’ve picked', run: function () { this.play(); } },
    b: { does: 'call Bull', run: function () { this.callBull(); } }
  };

  /* ---------- sounds and notices ---------- */

  BullTable.prototype.react = function (events, v) {
    var me = this.me, self = this;
    events.forEach(function (e) {
      switch (e.type) {
        case 'bull':
          if (e.challenger !== me) UI.Sound.play('bull', { pan: UI.panOf((self.seatEls[e.challenger] || {}).seat) });
          UI.thump(self.el.center, 3);
          for (var i = 0; i < e.cards.length; i++) self.after(230 + i * 150, function () { UI.Sound.play('flip'); });
          self.after((self.turnWait || 0) + 90, function () {   // the stamp comes down
            UI.Sound.play('stamp');
            UI.thump(self.el.center, 4);
            UI.Fx.puff(self.el.reveal.querySelector('.bl-stamp'), 12);
            if (e.accused === me || e.challenger === me) UI.buzz(e.taker === me ? 60 : 15);
          });
          break;
        case 'pickup':
          if (e.player === me) self.after(160, function () { UI.Sound.play('lose'); });
          break;
        case 'lastCall':
          UI.Sound.play('alert');
          break;
        case 'lieExposed':
          self.after(150, function () { UI.Sound.play('flip'); });
          break;
        case 'timeout':
          if (e.player === me) { UI.toast('Time’s up. A card was played for you.'); UI.Sound.play('nope'); }
          break;
        case 'gameOver':
          self.after(700, function () { UI.Sound.play(e.winners.indexOf(me) >= 0 ? 'victory' : 'lose'); });
          break;
      }
    });
  };

  /* ---------- play-by-play ---------- */

  BullTable.prototype.pushLog = function (html, cls) {
    var item = { html: html, cls: cls || '' };
    this.logItems.push(item);
    if (this.logItems.length > 600) this.logItems.shift();
    return item;
  };

  BullTable.prototype.logEvent = function (e, v) {
    var me = this.me, self = this;
    var N = function (pid) { return self.name(pid); };
    switch (e.type) {
      case 'deal':
        this.pushLog('The whole deck is dealt. ' + (e.starter === me ? 'You start' : N(e.starter) + ' starts') + ' with Aces.', 'set');
        if (e.mine) this.pushLog('Your hand: ' + sortHand(e.mine.hand).map(UI.cardText).join(' '));
        break;
      case 'play': {
        var text = (e.player === me ? 'You played ' : N(e.player) + ' played ') + claim(e.rank, e.n);
        if (e.player === me && e.mine) {
          var bluff = e.mine.cards.some(function (c) { return c.rank !== e.rank; });
          text += ': ' + e.mine.cards.map(UI.cardText).join(' ') + (bluff ? ' (a bluff)' : '');
        }
        this.pushLog(text + (e.auto ? ' (time ran out)' : '') + '.');
        break;
      }
      case 'bull':
        this.pushLog((e.challenger === me ? 'You' : N(e.challenger)) + ' called Bull on ' + this.poss(e.accused) + ' ' + owned(e.rank, e.n) + ': ' +
          e.cards.map(UI.cardText).join(' ') + '. ' + (e.lie ? 'A bluff!' : 'True!'), 'win');
        break;
      case 'pickup':
        this.pushLog((e.player === me ? 'You pick up ' : N(e.player) + ' picks up ') + cardsWord(e.count) + '.');
        break;
      case 'lastCall':
        this.pushLog((e.player === me ? 'You' : N(e.player)) + ' played ' + (e.player === me ? 'your' : 'their') + ' last cards. Last chance to call Bull!', 'set');
        break;
      case 'lieExposed':
        this.pushLog((e.player === me ? 'Your bluff got past everyone: your ' : N(e.player) + ' got away with a bluff: ' + this.poss(e.player) + ' ') +
          owned(e.rank, e.n) + (e.n === 1 ? ' was ' : ' were ') + e.cards.map(UI.cardText).join(' ') + (e.final ? ', and it won the game.' : '.'), 'set');
        break;
      case 'gameOver':
        this.pushLog((e.winners[0] === me ? 'You win' : N(e.winners[0]) + ' wins') + ': no cards left.', 'win');
        break;
    }
  };

  /* ---------- end of game ---------- */

  BullTable.prototype.result = function (v) {
    var me = this.me, self = this;
    var w = v.winners && v.winners[0];
    var order = v.players.slice().sort(function (a, b) { return a.handCount - b.handCount; });
    var rows = order.map(function (p) {
      var idx = v.players.indexOf(p);
      var paint = p.id === me ? 'var(--ink)' : PAINTS[idx % PAINTS.length];
      var nm = p.id === me ? 'You' : UI.esc(p.name);
      return '<li class="' + (p.id === w ? 'champ' : '') + '"><span class="avatar" style="--paint:' + paint + '">' + UI.esc(nm.charAt(0)) + '</span>' +
        '<span>' + nm + '</span><span class="left">' + (p.handCount ? cardsWord(p.handCount) + ' left' : 'out') + '</span></li>';
    }).join('');
    // won with a bluff nobody called, turned over at the end (the "lies" rule choice)
    var x = v.exposure && v.exposure.final && v.exposure.by === w ? v.exposure : null;
    var bluff = x ? ', with a bluff nobody called: ' + this.poss(w) + ' ' + owned(x.rank, x.n) + (x.n === 1 ? ' was ' : ' were ') +
      x.cards.map(UI.cardText).join(' ') + '!' : '.';
    return {
      why: (w === me ? 'You' : this.name(w)) + ' got rid of every card first' + bluff,
      body: '<div class="standings"><ul>' + rows + '</ul></div>'
    };
  };

  UI.signs = UI.signs || {};
  UI.signs.bull = { blurb: 'Bluff your cards away, or call Bull' };   // for its sign on the home screen
  CT.UI.presenters = CT.UI.presenters || {};
  CT.UI.presenters.bull = BullTable;
})(window.CT);
