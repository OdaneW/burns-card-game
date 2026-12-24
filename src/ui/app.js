/* ==========================================================================
   APP SHELL — menu, setup, sheets, saving, and the game loop.
   Mode-agnostic: the home screen lists every registered mode, the setup
   screen is generated from the mode's option list, and the table screen is
   whichever presenter the mode names.
   ========================================================================== */
(function (CT) {
  'use strict';
  var UI = CT.UI;
  var SAVE_KEY = 'cardtable.save.v2.';            // + the mode: every game keeps its own game in progress
  var OLD_SAVE_KEY = 'cardtable.save.v1';         // one for all of them, up to version 0.13
  var SETTINGS_KEY = 'cardtable.settings.v1';
  var STATS_KEY = 'cardtable.stats.v1';
  var TUTORIALS_KEY = 'cardtable.tutorials.v1';   // per mode: 'offered' or 'started'
  var BOT_NAMES = ['Mia', 'Dex', 'Rae', 'Kofi', 'Tess', 'Jun', 'Nia', 'Omar', 'Lena', 'Ravi', 'Zoe', 'Ike'];

  // buttons whose taps already make a sound: cards, decks, the calls in the games, switches
  var OWN_SOUND = '.hcard, .deck, .sm-deck, .sm-tool, .dk-slap, .dk-four-btn, .bl-bull, .btn-play, .pen-stop, .pen-suitbtn, .rx-btn, .swatch, .switch, [id$="-sound"], [data-mute]';
  var AWAKE_MS = 4 * 60 * 1000;   // the screen stays on this long after your last touch

  function $(id) { return document.getElementById(id); }

  function pickNames(n) {
    var pool = BOT_NAMES.slice();
    for (var i = pool.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }
    return pool.slice(0, n);
  }

  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

  function players(m) { return m.players.min === m.players.max ? String(m.players.min) : m.players.min + '–' + m.players.max; }

  /* A mode's name in painted letters. "Pass-Roun Donkey" goes on two lines, the
     part everyone calls it by the bigger. */
  function wordmark(mode, tag) {
    var name = mode.name.toUpperCase(), short = String(mode.shortName || '').toUpperCase(), size = '';
    var html = UI.esc(name);
    if (short && short !== name && name.slice(-short.length) === short) {
      html = '<small>' + UI.esc(name.slice(0, -short.length).trim()) + '</small>' + UI.esc(short);
      size = ' long';
    } else if (name.length > 6) size = ' mid';
    return '<' + tag + ' class="wordmark' + size + '">' + html + '</' + tag + '>';
  }

  /* A mode's decorative fan of three cards (each mode picks its own). */
  function fanHtml(mode) {
    return '<div class="fan" aria-hidden="true" data-cards="' + (mode.fan || ['QS', '9D', 'AH']).join(' ') + '"></div>';
  }
  function fillFans(root) {
    root.querySelectorAll('.fan').forEach(function (fan) {
      fan.dataset.cards.split(' ').forEach(function (id) {
        fan.appendChild(UI.makeCard({ id: id, rank: id.slice(0, -1), suit: id.slice(-1) }));
      });
    });
  }

  var App = {
    settings: {},
    stats: {},
    tutorialLog: {},
    session: null,
    table: null,
    game: null,
    screen: 'home',
    sheet: null,
    logOpen: false,

    boot: function (data) {
      var self = this;
      this.settings = UI.store.get(SETTINGS_KEY, {}) || {};
      this.migrateSettings();
      this.stats = UI.store.get(STATS_KEY, {}) || {};
      this.tutorialLog = UI.store.get(TUTORIALS_KEY, {}) || {};
      UI.Settings.apply(this.settings);

      this.migrateSave();

      // Browsers only allow audio after a tap (or a key); start the music on the first one.
      var touched = function () {
        self.touchedAt = Date.now();
        UI.Sound.unlock();
        if (UI.Music.on && !UI.Music.playing) UI.Music.start();
      };
      document.addEventListener('pointerdown', touched, true);
      document.addEventListener('keydown', touched, true);
      // every button gives a little knock, except those with a sound of their own
      document.addEventListener('click', function (e) {
        var b = e.target.closest && e.target.closest('button, .mode-tile');
        if (b && !b.disabled && !b.matches(OWN_SOUND)) UI.Sound.play('tap', { pan: UI.panOf(b) * 0.6 });
      }, true);
      document.addEventListener('visibilitychange', function () { self.onVisibility(); });
      document.addEventListener('keydown', function (e) { self.onKey(e); });
      $('overlay').addEventListener('click', function (e) { if (e.target === this && self.sheet !== 'confirm' && self.sheet !== 'intro') self.closeSheet(); });
      setInterval(function () { self.loop(); }, 50);
      setInterval(function () { self.save(); self.keepAwake(); }, 2500);
      this.listenForBack();

      var hot = window.claude && window.claude.hot;
      if (hot && typeof hot.snapshot === 'function') {
        try { hot.snapshot(function () { return self.snapshot(); }); } catch (e) { /* optional */ }
      }

      this.online = UI.Online ? new UI.Online(this) : null;
      this.friends = this.online && UI.Friends ? new UI.Friends(this) : null;

      data = data || {};
      if (data.save && data.screen === 'table' && this.resume(data.save)) return;
      this.showHome();
      if (this.online) this.online.boot();
      if (this.friends) this.friends.boot();
    },

    /* Each mode's rules version, to check an online room runs the same game. */
    engines: function () {
      var out = {};
      CT.listModes().forEach(function (m) { out[m.id] = m.engineVersion; });
      return out;
    },

    snapshot: function () {
      return { save: this.currentSave(), screen: this.screen };
    },

    /* Setup saves only the choices you actually tap, so when a default changes
       in an update it reaches everyone who never picked otherwise. Versions
       before 0.4 saved every rule; keep only values that differ from anything
       that has been the default. */
    migrateSettings: function () {
      var s = this.settings;
      if (s.format >= 2) return;
      CT.listModes().forEach(function (m) {
        var cfg = s[m.id];
        if (!cfg || typeof cfg !== 'object') return;
        if (cfg.opponents === m.players.default - 1) delete cfg.opponents;
        var kept = {};
        (m.options || []).forEach(function (o) {
          var v = cfg.options ? cfg.options[o.id] : undefined;
          if (v == null || v === o.default || (o.formerDefaults || []).indexOf(v) >= 0) return;
          kept[o.id] = v;
        });
        cfg.options = kept;
      });
      s.format = 2;
      UI.store.set(SETTINGS_KEY, s);
    },

    /* There used to be one game in progress for all of them, so starting
       another game threw it away. It moves to its own game's place. */
    migrateSave: function () {
      var old = UI.store.get(OLD_SAVE_KEY, null);
      if (!old) return;
      var id = old.session && old.session.modeId;
      if (id && !UI.store.get(SAVE_KEY + id, null)) UI.store.set(SAVE_KEY + id, old);
      UI.store.del(OLD_SAVE_KEY);
    },

    /* ---------- screens ---------- */

    show: function (name) {
      var was = this.screen, first = !this.shown;
      this.screen = name;
      this.shown = true;
      ['home', 'setup', 'table', 'lobby', 'friends'].forEach(function (s) { var el = $('screen-' + s); if (el) el.hidden = s !== name; });
      // further in comes from the right, back from the left, and a table just appears
      var depth = { home: 0, friends: 1, setup: 1, lobby: 1, table: 2 };
      if (first || was !== name) UI.enter($('screen-' + name), first || name === 'table' ? 'fade' : depth[name] > depth[was] ? 'on' : 'back');
      this.keepAwake();
    },

    showHome: function () {
      var self = this;
      if (this.session && this.session.state.phase !== 'over') { this.session.pause(); this.save(); }
      this.settle();
      this.show('home');
      var saves = this.saves();
      var modes = CT.listModes();
      var html =
        '<header class="home-head"><h1 class="home-title">Pick a game</h1>' +
        '<button class="icon-btn" id="h-music" type="button"></button>' +
        '<button class="icon-btn" id="h-sound" type="button"></button>' +
        '<button class="icon-btn" id="h-settings" type="button" aria-label="Settings">' + UI.icon.gear + '</button></header>';
      var going = saves.map(function (s, i) {
        var name = CT.getMode(s.session.modeId).name;
        return self.resumeHtml(s, name + ' in progress', 'data-resume="' + s.session.modeId + '" aria-label="Resume ' + UI.esc(name) + '"' + (i ? '' : ' id="h-resume"'));
      }).join('') + (this.online ? this.online.rejoinHtml() : '');
      if (going) html += '<section class="going" aria-label="Games in progress">' + going + '</section>';
      html += '<section class="modes">';
      modes.forEach(function (m) {
        var sign = (UI.signs || {})[m.id] || {}, rec = self.stats[m.id];
        html += '<article class="mode-tile sign" data-mode="' + m.id + '">' +
          fanHtml(m) + wordmark(m, 'h2') +
          '<p class="tag">' + UI.esc(sign.blurb || m.tagline || '') + '</p>' +
          '<p class="meta"><span>' + UI.icon.people + '<b aria-label="' + players(m) + ' players">' + players(m) + '</b></span>' +
            (rec && rec.played ? '<span>' + UI.icon.cup + '<b aria-label="You’ve won ' + rec.won + ' of ' + rec.played + '">' + rec.won + ' of ' + rec.played + '</b></span>' : '') + '</p>' +
          '<div class="mode-actions"><button class="btn btn-primary" type="button" data-play="' + m.id + '" aria-label="Play ' + UI.esc(m.shortName || m.name) + '">Play</button>' +
          '<button class="btn btn-ghost btn-help" type="button" data-rules="' + m.id + '" aria-label="How to play ' + UI.esc(m.name) + '">?</button></div>' +
          '</article>';
      });
      html += '</section><section class="home-more">';
      if (this.online) html += this.online.tileHtml();
      if (this.friends) html += this.friends.tileHtml();
      html += '</section><p class="more-note">More games appear here as their rules are added.</p>';
      if (CT.BUILD) html += '<p class="build">Version ' + UI.esc(CT.BUILD.version) + ' · build ' + UI.esc(CT.BUILD.id) + '</p>';
      var home = $('screen-home');
      home.innerHTML = html;
      fillFans(home);
      this.paintAudio();
      $('h-music').addEventListener('click', function () { self.toggleMusic(); });
      $('h-sound').addEventListener('click', function () { self.toggleSound(); });
      home.querySelectorAll('[data-resume]').forEach(function (b, i) {
        b.addEventListener('click', function () { self.resume(saves[i]); });
      });
      $('h-settings').addEventListener('click', function () { self.openSettings(); });
      // anywhere on a game's sign plays it, except its "?"
      home.querySelectorAll('.mode-tile').forEach(function (t) {
        t.addEventListener('click', function (e) { if (!e.target.closest('[data-rules]')) self.play(t.dataset.mode); });
      });
      home.querySelectorAll('[data-rules]').forEach(function (b) {
        b.addEventListener('click', function () {
          var m = CT.getMode(b.dataset.rules);
          self.openRules(m.id, CT.resolveOptions(m.options, (self.settings[m.id] || {}).options));
        });
      });
      if (this.online) this.online.wireHome(home);
      if (this.friends) this.friends.wireHome(home);
    },

    /* A game in progress and where it had got to, with its Resume button. */
    resumeHtml: function (save, title, attrs) {
      var mode = CT.getMode(save.session.modeId);
      var line = mode.describe ? mode.describe(save.session.state, save.me) : '';
      return '<div class="resume"><p>' + UI.esc(title) + (line ? '<small>' + UI.esc(line) + '</small>' : '') + '</p>' +
        '<button class="btn btn-primary" type="button" ' + attrs + '>Resume</button></div>';
    },

    modeSettings: function (mode) {
      var cfg = this.settings[mode.id] || {};
      return {
        opponents: clamp(cfg.opponents != null ? cfg.opponents : mode.players.default - 1, mode.players.min - 1, mode.players.max - 1),
        options: CT.resolveOptions(mode.options, cfg.options)
      };
    },

    openSetup: function (modeId) {
      var self = this;
      var mode = CT.getMode(modeId);
      var cfg = this.modeSettings(mode);
      var save = this.loadSave(modeId);
      this.show('setup');
      var fixed = mode.players.min === mode.players.max;
      var opp = '';
      for (var n = mode.players.min - 1; n <= mode.players.max - 1; n++) {
        opp += '<button type="button" data-opp="' + n + '" aria-pressed="' + (n === cfg.opponents) + '">' + n + '</button>';
      }
      var opts = (mode.options || []).map(function (o) {
        var segs = o.choices.map(function (c) {
          return '<button type="button" data-opt="' + o.id + '" data-val="' + c.value + '" aria-pressed="' + (cfg.options[o.id] === c.value) + '">' + UI.esc(c.label) + '</button>';
        }).join('');
        return '<section class="field"><h3 id="lbl-' + o.id + '">' + UI.esc(o.label) + '</h3>' +
          '<div class="seg" role="group" aria-labelledby="lbl-' + o.id + '">' + segs + '</div>' +
          '<p class="help" id="help-' + o.id + '"></p></section>';
      }).join('');
      $('screen-setup').innerHTML =
        '<header class="setup-head"><button class="icon-btn" id="s-back" type="button" aria-label="Back to games">' + UI.icon.back + '</button>' +
        '<h1 class="home-title">New game</h1></header>' +
        '<div class="setup-body">' +
          '<div class="setup-sign sign" data-mode="' + mode.id + '">' + wordmark(mode, 'h2') + '<p class="tag">' + UI.esc(mode.tagline || '') + '</p>' + fanHtml(mode) + '</div>' +
          (save ? this.resumeHtml(save, 'Game in progress', 'id="s-resume"') : '') +
          this.recordLine(mode) +
          '<section class="field"><h3 id="lbl-opp">' + (fixed ? 'Players' : 'Opponents') + '</h3>' +
          (fixed ? '' : '<div class="seg" role="group" aria-labelledby="lbl-opp">' + opp + '</div>') +
          '<p class="help" id="help-opp"></p></section>' +
          (opts ? '<p class="eyebrow">Game choices</p>' + opts : '') +
        '</div>' +
        '<div class="setup-foot"><button class="btn btn-primary btn-wide" id="s-deal" type="button">' + (save ? 'Deal a new game' : 'Deal') + '</button>' +
        (save ? '<p class="foot-note">This ends the game in progress.</p>' : '') +
        '<button class="link-btn" id="s-rules" type="button">How to play</button></div>';

      fillFans($('screen-setup'));
      var paint = function () {
        var c = self.modeSettings(mode);
        $('screen-setup').querySelectorAll('[data-opp]').forEach(function (b) { b.setAttribute('aria-pressed', String(+b.dataset.opp === c.opponents)); });
        $('help-opp').textContent = fixed
          ? 'Always ' + (c.opponents + 1) + ' at the table: you and ' + c.opponents + ' computer ' + (c.opponents === 1 ? 'player.' : 'players.')
          : c.opponents + ' computer ' + (c.opponents === 1 ? 'player' : 'players') + ' join you, ' + (c.opponents + 1) + ' at the table.';
        (mode.options || []).forEach(function (o) {
          $('screen-setup').querySelectorAll('[data-opt="' + o.id + '"]').forEach(function (b) { b.setAttribute('aria-pressed', String(c.options[o.id] === b.dataset.val)); });
          var choice = o.choices.filter(function (x) { return x.value === c.options[o.id]; })[0];
          $('help-' + o.id).textContent = choice ? choice.help : '';
          $('help-' + o.id).parentNode.hidden = !CT.optionShown(o, c.options);   // only when it applies
        });
      };
      var store = function (patch) {
        // only what was tapped; untouched rules follow the defaults
        var saved = self.settings[mode.id] || {};
        var next = { opponents: saved.opponents, options: Object.assign({}, saved.options) };
        if (patch.opponents != null) next.opponents = patch.opponents;
        if (patch.opt) next.options[patch.opt] = patch.val;
        self.settings[mode.id] = next;
        UI.store.set(SETTINGS_KEY, self.settings);
        paint();
      };
      paint();
      // (on this page, not the screen, which every game's setup shares: a choice here once changed the others' too)
      $('screen-setup').querySelector('.setup-body').addEventListener('click', function (e) {
        var b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.opp != null) store({ opponents: +b.dataset.opp });
        else if (b.dataset.opt) store({ opt: b.dataset.opt, val: b.dataset.val });
      });
      if (save) $('s-resume').addEventListener('click', function () { self.resume(save); });
      if ($('s-record')) $('s-record').addEventListener('click', function () { self.openRecord(mode.id); });
      $('s-back').addEventListener('click', function () { self.showHome(); });
      $('s-rules').addEventListener('click', function () { self.openRules(mode.id, self.modeSettings(mode).options); });
      $('s-deal').addEventListener('click', function () {
        UI.Sound.unlock();
        var c = self.modeSettings(mode);
        self.startGame(mode.id, { opponents: c.opponents, options: c.options });
      });
    },

    /* ---------- games ---------- */

    startGame: function (modeId, cfg) {
      var names = cfg.names && cfg.names.length === cfg.opponents ? cfg.names : pickNames(cfg.opponents);
      var players = [{ id: 'p0', name: 'You', isBot: false }].concat(names.map(function (n, i) {
        return { id: 'p' + (i + 1), name: n, isBot: true };
      }));
      var session = new CT.Session({
        modeId: modeId,
        players: players,
        options: cfg.options,
        seed: (Math.random() * 4294967296) >>> 0
      });
      this.game = { modeId: modeId, opponents: cfg.opponents, options: cfg.options, names: names };
      this.attach(session, false);
    },

    /* The table screen, as bare as when the page loaded: one game's table
       mustn't leave anything on it for the next (Real Burns's penalty round
       once hid the next game's hand). */
    freshTable: function () {
      this.settle();
      if (this.table) this.table.destroy();
      this.table = null;
      var root = $('screen-table');
      root.className = 'screen';
      root.removeAttribute('style');
      root.innerHTML = '';
    },

    attach: function (session, restored) {
      this.closeSheet(true);
      this.freshTable();
      this.session = session;
      this.celebrated = false;
      this.recorded = session.state.phase === 'over';
      this.show('table');
      var Presenter = UI.presenters[session.mode.presenter];
      this.table = new Presenter(this, session, 'p0', { restored: restored });
      session.resume();
      this.save();
    },

    /* ---------- online ---------- */

    /* An online game on the table: the same table screens, fed by the server. */
    attachOnline: function (session, opts) {
      if (this.tutorial) this.tutorial.exit();
      if (this.sheet !== 'rules') this.closeSheet(true);
      this.save();                     // a game against the computer waits for you
      this.freshTable();
      this.session = session;
      this.celebrated = false;
      this.show('table');
      var Presenter = UI.presenters[session.mode.presenter];
      this.table = new Presenter(this, session, session.me, { restored: !!(opts && opts.restored) });
    },

    detachOnline: function () {
      if (!this.session || !this.session.remote) return;
      if (this.sheet === 'result' || this.sheet === 'menu' || this.sheet === 'log') this.closeSheet(true);
      this.settle();
      if (this.table) this.table.destroy();
      this.table = null;
      this.session = null;
    },

    /* ---------- tutorial ---------- */

    /* Play on the home screen. The first time, offer the mode's tutorial. */
    play: function (modeId) {
      if (this.shouldOfferTutorial(modeId)) this.offerTutorial(modeId);
      else this.openSetup(modeId);
    },

    /* Only once per mode, and only to someone new to it: no finished games,
       no game of it in progress, and the tutorial not already offered or tried. */
    shouldOfferTutorial: function (modeId) {
      if (!(UI.tutorials && UI.tutorials[modeId]) || this.tutorialLog[modeId]) return false;
      var s = this.stats[modeId];
      return !(s && s.played) && !UI.store.get(SAVE_KEY + modeId, null);
    },

    noteTutorial: function (modeId, what) {
      if (this.tutorialLog[modeId] === 'started') return;
      this.tutorialLog[modeId] = what;
      UI.store.set(TUTORIALS_KEY, this.tutorialLog);
    },

    offerTutorial: function (modeId) {
      var self = this;
      var mode = CT.getMode(modeId);
      var lessons = UI.tutorials[modeId].prototype.core;
      this.noteTutorial(modeId, 'offered');   // asked once; How to play always has it
      var sheet = this.openSheet('intro',
        fanHtml(mode) +
        '<p class="eyebrow">New to ' + UI.esc(mode.name) + '?</p>' +
        '<h2>Learn by playing</h2>' +
        '<p class="intro-text">A short guided game on the real table: ' + lessons + ' quick lessons, about three minutes. You can leave it whenever you like.</p>' +
        '<div class="intro-actions">' +
          '<button class="btn btn-primary" type="button" id="i-tutorial">Start the tutorial</button>' +
          '<button class="btn btn-ghost" type="button" id="i-skip">Skip to the game</button>' +
        '</div>' +
        '<button class="link-btn" type="button" id="i-rules">Read the rules instead</button>',
        { center: true, cls: 'intro', label: 'New to ' + mode.name });
      fillFans(sheet);
      $('i-tutorial').addEventListener('click', function () { self.startTutorial(modeId); });
      $('i-skip').addEventListener('click', function () { self.closeSheet(true); self.openSetup(modeId); });
      $('i-rules').addEventListener('click', function () { self.openRules(modeId, self.modeSettings(mode).options); });
    },

    /* From the first lesson, or (at) straight into one, e.g. an extra lesson from How to play. */
    startTutorial: function (modeId, at) {
      var Tutorial = UI.tutorials && UI.tutorials[modeId];
      if (!Tutorial) return;
      this.noteTutorial(modeId, 'started');
      if (this.session && !this.tutorial) this.save();   // a game in progress stays resumable
      this.closeSheet(true);
      this.tutorial = new Tutorial(this);
      this.tutorial.start(at);
    },

    attachTutorial: function (session) {
      this.freshTable();
      this.session = session;
      this.show('table');
      var Presenter = UI.presenters[session.mode.presenter];
      this.table = new Presenter(this, session, 'p0', { restored: true });
    },

    endTutorial: function (to, modeId) {
      this.tutorial = null;
      this.closeSheet(true);
      if (this.table) this.table.destroy();
      this.table = null;
      this.session = null;
      if (to === 'setup') this.openSetup(modeId || 'burns');
      else this.showHome();
    },

    /* Let the game clock run, unless something is in the way. */
    resumePlay: function () {
      if (!this.session || this.screen !== 'table' || this.sheet || document.hidden) return;
      if (this.tutorial && this.tutorial.holding) return;
      this.session.resume();
    },

    resume: function (save) {
      var session = CT.Session.restore(save.session);
      if (!session) { UI.store.del(SAVE_KEY + save.session.modeId); return false; }
      this.game = save.game;
      this.attach(session, true);
      return true;
    },

    currentSave: function () {
      if (!this.session || this.tutorial || this.session.remote || this.session.state.phase === 'over') return null;
      return { session: this.session.serialize(), game: this.game, me: 'p0', savedAt: Date.now() };
    },

    save: function () {
      if (!this.session || this.tutorial || this.session.remote) return;   // online games live on the server
      if (this.session.state.phase === 'over') { UI.store.del(SAVE_KEY + this.session.mode.id); return; }
      var s = this.currentSave();
      if (s) UI.store.set(SAVE_KEY + s.session.modeId, s);
    },

    loadSave: function (modeId) {
      var s = UI.store.get(SAVE_KEY + modeId, null);
      if (!s || !s.session || !s.session.state || s.session.state.phase === 'over') return null;
      if (!CT.Session.restore(s.session)) return null;
      return s;
    },

    /* Every game left part-way, the latest first. */
    saves: function () {
      var self = this;
      return CT.listModes().map(function (m) { return self.loadSave(m.id); }).filter(Boolean)
        .sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); });
    },

    loop: function () {
      if (!this.session || this.screen !== 'table') return;
      // a game here waits while a sheet is open; one online carries on, and so does its clock
      if (this.sheet && !this.session.remote) return;
      this.session.tick();
      if (this.table) this.table.frame();
    },

    onVisibility: function () {
      if (document.hidden) {
        UI.Music.stop();
        if (this.session) { this.session.pause(); this.save(); }
        return;
      }
      if (UI.Music.on) UI.Music.start();
      if (this.online) this.online.wake();
      this.keepAwake();
      this.resumePlay();
    },

    /* A phone's screen would switch itself off while you wait for the others.
       It stays on during a game, until you haven't touched it for a while. */
    keepAwake: function () {
      if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;
      var self = this, want = this.screen === 'table' && !document.hidden && Date.now() - (this.touchedAt || 0) < AWAKE_MS;
      if (!want) { if (this.awake) { this.awake.release().catch(function () {}); this.awake = null; } return; }
      if (this.awake || this.waking) return;
      this.waking = true;
      navigator.wakeLock.request('screen').then(function (lock) {
        self.waking = false;
        self.awake = lock;
        lock.addEventListener('release', function () { if (self.awake === lock) self.awake = null; });
      }, function () { self.waking = false; });   // refused (e.g. battery saver): carry on without
    },

    /* ---------- the phone's Back button ---------- */

    /* Back closes what's open, or goes back a screen, instead of leaving the
       app: your taps keep one spare step in the browser's history for it to use
       up. (Only in the app itself, not in the preview.) */
    listenForBack: function () {
      if (!CT.BUILD || CT.BUILD.target !== 'app' || !window.history || !history.pushState) return;
      var self = this;
      window.addEventListener('popstate', function () {
        self.spare = false;
        if (self.dropped) { self.dropped = false; return; }
        self.goBack();
      });
      document.addEventListener('click', function () { setTimeout(function () { self.spareStep(); }, 0); });
    },
    spareStep: function () {
      var deep = this.screen !== 'home' || !!this.sheet;
      try {
        if (deep && !this.spare) { history.pushState({ spare: true }, ''); this.spare = true; }
        else if (!deep && this.spare) { this.dropped = true; history.back(); }   // home again: the next Back leaves
      } catch (e) { /* no history here */ }
    },
    goBack: function () {
      var social = this.online && this.online.social;
      if (social && social.isOpen) social.close();
      else if (this.sheet) this.closeSheet();
      else if (this.screen === 'table') this.openMenu();
      else if (this.screen === 'lobby' && this.online) this.online.confirmLeave();
      else if (this.screen !== 'home') this.showHome();
    },

    /* ---------- settings ---------- */

    openSettings: function () { UI.Settings.open(this); },

    /* Change one setting, keep it, and put it to work (quiet: just keep it). */
    setSetting: function (key, value, quiet) {
      this.settings[key] = value;
      UI.store.set(SETTINGS_KEY, this.settings);
      if (!quiet) UI.Settings.apply(this.settings);
    },

    toggleMusic: function () {
      UI.Sound.unlock();
      // it was turned right down: turning it on brings it back to a level you can hear
      if (!UI.Music.on && !UI.Music.volume) { UI.Music.volume = 0.6; this.setSetting('musicVolume', 60, true); }
      UI.Music.setOn(!UI.Music.on);
      this.setSetting('music', UI.Music.on, true);
      this.paintAudio();
    },

    toggleSound: function (quiet) {
      UI.Sound.on = !UI.Sound.on;
      if (UI.Sound.on && !UI.Sound.volume) { UI.Sound.setVolume(0.6); this.setSetting('soundVolume', 60, true); }
      this.setSetting('sound', UI.Sound.on, true);
      this.paintAudio();
      if (UI.Sound.on && !quiet) { UI.Sound.unlock(); UI.Sound.play('turn'); }
    },

    /* The music and sound buttons at the top of the home screen and the tables. */
    paintAudio: function () {
      var m = UI.Music.on, s = UI.Sound.on;
      document.querySelectorAll('#h-music, #screen-table .topbar [id$="-music"]').forEach(function (b) {
        b.innerHTML = m ? UI.icon.musicOn : UI.icon.musicOff;
        b.setAttribute('aria-label', m ? 'Music on. Tap to turn it off.' : 'Music off. Tap to turn it on.');
        b.classList.toggle('off', !m);
      });
      document.querySelectorAll('#h-sound, #screen-table .topbar [id$="-sound"]').forEach(function (b) {
        b.innerHTML = s ? UI.icon.soundOn : UI.icon.soundOff;
        b.setAttribute('aria-label', s ? 'Sound effects on. Tap to mute.' : 'Sound effects off. Tap to turn on.');
        b.classList.toggle('off', !s);
      });
    },

    /* ---------- sheets ---------- */

    openSheet: function (name, html, opts) {
      var ov = $('overlay'), swap = !ov.hidden && !!this.sheet;   // one sheet turning into another
      if (!swap && name !== 'result') UI.Sound.play('open');
      if (!swap) UI.toastHide();       // (it was about what's behind the sheet now)
      ov.className = 'overlay' + (opts && opts.center ? ' center' : '') + (swap ? ' swap' : '');
      ov.innerHTML = '<div class="sheet ' + ((opts && opts.cls) || '') + '" role="dialog" aria-modal="true" aria-label="' + UI.esc((opts && opts.label) || name) + '">' + html + '</div>';
      ov.hidden = false;
      if (!swap) this.opener = document.activeElement;
      this.sheet = name;
      this.behindSheet(true);
      if (this.session) this.session.pause();
      var first = ov.querySelector('button');
      if (first) try { first.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
      return ov.firstChild;
    },

    closeSheet: function (silent) {
      var ov = $('overlay'), was = this.sheet, opener = this.opener;
      if (was) {
        UI.leaveSheet(ov);
        if (!silent) UI.Sound.play('close');
      }
      ov.hidden = true;
      ov.innerHTML = '';
      this.sheet = null;
      this.opener = null;
      this.logOpen = false;
      this.behindSheet(false);
      if (was && opener && opener.tagName === 'BUTTON' && opener.isConnected) opener.focus({ preventScroll: true });
      if (silent) return;
      this.resumePlay();
      if (was === 'result') this.offerNext();
    },

    /* While a sheet is up, the keyboard and screen readers stay in it. */
    behindSheet: function (on) {
      document.querySelectorAll('#app, .coach').forEach(function (el) { el.inert = on; });
    },

    sheetHead: function (title) {
      return '<div class="sheet-head"><h2>' + title + '</h2><button class="icon-btn" type="button" data-close aria-label="Close">' + UI.icon.close + '</button></div>';
    },

    wireClose: function (sheet) {
      var self = this;
      sheet.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { self.closeSheet(); }); });
    },

    openRules: function (modeId, options) {
      var mode = CT.getMode(modeId);
      var sections = mode.rules(options).map(function (r) {
        return '<section><h3>' + UI.esc(r.title) + '</h3><p>' + UI.esc(r.text) + '</p></section>';
      }).join('');
      var keys = this.keysHtml(mode);
      var chosen = (mode.options || []).filter(function (o) { return CT.optionShown(o, options); }).map(function (o) {
        var c = o.choices.filter(function (x) { return x.value === options[o.id]; })[0];
        return UI.esc(o.label) + ': ' + UI.esc(c ? c.label : '');
      }).join(' · ');
      var self = this;
      var online = this.online && this.online.inRoom();
      var Tutorial = !this.tutorial && !online && UI.tutorials && UI.tutorials[modeId];
      var inGame = this.session && this.session.state.phase !== 'over';
      // extra lessons (an optional rule) can also be taken on their own
      var extras = Tutorial ? Tutorial.prototype.extras : [];
      var tutorial = Tutorial
        ? '<div class="tut-card"><div><h3>Learn by playing</h3><p>A short guided game with ' + Tutorial.prototype.core +
          ' quick lessons, about three minutes.' + (inGame ? ' Your current game is saved, so you can resume it afterwards.' : '') + '</p></div>' +
          '<button class="btn btn-primary" type="button" id="r-tutorial">Start the tutorial</button>' +
          extras.map(function (x) { return '<button class="link-btn" type="button" data-lesson="' + x.index + '">' + UI.esc(x.shortcut) + '</button>'; }).join('') +
          '</div>' +
          '<p class="eyebrow">Or read the rules</p>'
        : '';
      var sheet = this.openSheet('rules', this.sheetHead('How to play ' + UI.esc(mode.name)) + tutorial +
        '<div class="rules">' + sections + keys + (chosen ? '<p class="house">Rule choices for this table · ' + chosen + '</p>' : '') + '</div>' +
        '<button class="btn ' + (Tutorial ? 'btn-ghost' : 'btn-primary') + '" type="button" data-close>Got it</button>', { label: 'How to play' });
      this.wireClose(sheet);
      if (Tutorial) $('r-tutorial').addEventListener('click', function () { self.startTutorial(modeId); });
      sheet.querySelectorAll('[data-lesson]').forEach(function (b) {
        b.addEventListener('click', function () { self.startTutorial(modeId, Number(b.dataset.lesson)); });
      });
    },

    /* The keys at a mode's table, for anyone with a mouse and keyboard. */
    keysHtml: function (mode) {
      if (!window.matchMedia || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return '';
      var P = (UI.presenters[mode.presenter] || {}).prototype || {}, keys = P.keys || {};
      var list = (P.usesHand ? [['← →', 'move along your hand'], ['Enter', P.usesHand]] : [])
        .concat(Object.keys(keys).map(function (k) { return [k === ' ' ? 'Space' : k.toUpperCase(), keys[k].does]; }), [['Esc', 'the menu, or close what’s open']]);
      return '<section><h3>Keyboard</h3><p class="keys">' + list.map(function (x) { return '<span><kbd>' + x[0] + '</kbd> ' + UI.esc(x[1]) + '</span>'; }).join('') + '</p></section>';
    },

    openMenu: function () {
      var self = this;
      if (this.session && this.session.remote && this.online) { this.online.openMenu(); return; }
      if (this.tutorial) {
        var t = this.openSheet('menu', this.sheetHead('Tutorial') +
          '<div class="menu-list">' +
            '<button class="btn btn-primary" type="button" data-close>Keep going</button>' +
            '<button class="btn btn-ghost" type="button" id="m-leave">Leave tutorial</button>' +
          '</div>', { label: 'Tutorial menu' });
        this.wireClose(t);
        $('m-leave').addEventListener('click', function () { self.tutorial.exit(); });
        return;
      }
      var over = !!this.session && this.session.state.phase === 'over';
      var sheet = this.openSheet('menu', this.sheetHead('Game menu') +
        '<div class="menu-list">' +
          '<button class="btn btn-primary" type="button" data-close>' + (over ? 'Back to the table' : 'Keep playing') + '</button>' +
          '<button class="btn btn-ghost" type="button" id="m-rules">How to play</button>' +
          '<button class="btn btn-ghost" type="button" id="m-log">Play-by-play</button>' +
          '<button class="btn btn-ghost" type="button" id="m-settings">Settings</button>' +
          '<button class="btn btn-ghost" type="button" id="m-new">' + (over ? 'Play again' : 'New game') + '</button>' +
          '<button class="btn btn-ghost" type="button" id="m-home">Back to games</button>' +
        '</div><div id="m-confirm"></div>', { label: 'Game menu' });
      this.wireClose(sheet);
      $('m-rules').addEventListener('click', function () { self.openRules(self.session.mode.id, self.session.state.options); });
      $('m-log').addEventListener('click', function () { self.openLog(); });
      $('m-settings').addEventListener('click', function () { self.openSettings(); });
      $('m-home').addEventListener('click', function () { self.closeSheet(true); self.showHome(); });
      $('m-new').addEventListener('click', function () {
        if (over) { self.closeSheet(true); self.playAgain(); return; }
        $('m-confirm').innerHTML = '<div class="confirm"><p>Start a new game? This one ends without a result.</p>' +
          '<div class="confirm-actions"><button class="btn btn-primary" type="button" id="m-yes">Start new game</button>' +
          '<button class="btn btn-ghost" type="button" id="m-no">Keep this one</button></div></div>';
        $('m-yes').addEventListener('click', function () { self.closeSheet(true); self.playAgain(); });
        $('m-no').addEventListener('click', function () { $('m-confirm').innerHTML = ''; });
      });
    },

    openLog: function () {
      var sheet = this.openSheet('log', this.sheetHead('Play-by-play') + '<div class="log" id="log-list"></div>' +
        '<button class="btn btn-ghost" type="button" data-close>Back to the table</button>', { label: 'Play-by-play' });
      this.wireClose(sheet);
      this.logOpen = true;
      this.renderLog();
    },

    renderLog: function () {
      var box = $('log-list');
      if (!box || !this.table) return;
      var items = this.table.logItems;
      box.innerHTML = items.length
        ? items.map(function (it) { return '<p class="' + it.cls + '">' + it.html + '</p>'; }).join('')
        : '<p class="empty">Nothing has happened yet.</p>';
      box.scrollTop = box.scrollHeight;
    },

    playAgain: function () {
      var g = this.game;
      if (!g) { this.showHome(); return; }
      this.startGame(g.modeId, { opponents: g.opponents, options: g.options, names: g.names });
    },

    /* A finished game into this phone's record (standings.js): games, wins,
       streaks and what the game counted for you, and online games again on
       their own. Friends see it on their leaderboard. */
    record: function (v, me) {
      // once per game: online games are told apart by room and game number
      var key = this.session.remote ? 'online:' + (this.online && this.online.room ? this.online.room.code : '') + ':' + this.session.game : null;
      if (key ? this.recordedKey === key : this.recorded) return;
      if (key) this.recordedKey = key; else this.recorded = true;
      var won = (v.winners || []).indexOf(me || 'p0') >= 0;
      CT.Standings.record(this.stats, this.session.mode, won, v.tally, !!key, Date.now());
      UI.store.set(STATS_KEY, this.stats);
      if (!key) UI.store.del(SAVE_KEY + this.session.mode.id);
      if (this.friends) this.friends.gamePlayed();
    },

    /* A game that ended just before you left the table still counts. */
    settle: function () {
      var v = this.table && this.table.v;
      if (v && v.phase === 'over' && this.session && !this.tutorial) this.record(v, this.table.me);
    },

    /* The end-of-game sheet. The table screen fills in what's particular to
       its game (result: { when, title, why, body, after(sheet) }). */
    showResult: function (v) {
      var self = this;
      if (this.tutorial || !this.session) return;   // (the tutorial explains the ending itself)
      var me = this.table ? this.table.me : 'p0';
      var online = !!(this.session.remote && this.online);
      this.record(v, me);
      if (this.screen !== 'table') return;          // you've gone back to the games already
      var names = {};
      v.players.forEach(function (p) { names[p.id] = p.id === me ? 'You' : p.name; });
      var winners = v.winners || [];
      var iWon = winners.indexOf(me) >= 0;
      var raw = winners.map(function (id) { return names[id]; });
      var title = winners.length > 1
        ? (iWon ? 'SHARED WIN' : raw.join(' & ').toUpperCase() + ' WIN')
        : (iWon ? 'YOU WIN' : String(raw[0] || '').toUpperCase() + ' WINS');
      var r = (this.table && this.table.result) ? this.table.result(v) : {};
      title = r.title || title;
      // a long name gets smaller letters: a word can't be split over two lines
      var longest = Math.max.apply(null, title.split(' ').map(function (w) { return Array.from(w).length; }));
      var sheet = this.openSheet('result',
        '<div class="result-main">' +
          '<p class="eyebrow">' + UI.esc(this.session.mode.name) + (r.when ? ' · ' + r.when : '') + '</p>' +
          '<h2 class="wordmark" style="--longest:' + longest + '">' + UI.esc(title) + '</h2>' +
          (r.why ? '<p class="result-why">' + r.why + '</p>' : '') + (r.body || '') + this.formLine(this.session.mode, iWon) +
        '</div>' +
        '<div class="result-actions">' + (online ? this.online.resultActions() :
          '<button class="btn btn-primary" type="button" id="r-again">Play again</button>' +
          '<button class="btn btn-ghost" type="button" id="r-setup">Change setup</button>' +
          '<button class="btn btn-ghost" type="button" id="r-table">See the table</button>' +
          '<button class="btn btn-ghost" type="button" id="r-home">Back to games</button>') +
        '</div>', { cls: 'result', center: true, label: 'Game result' });
      if (r.after) r.after(sheet);
      if (iWon && !this.celebrated) UI.Fx.confetti();
      this.celebrated = true;
      if (online) { this.online.wireResult(); return; }
      $('r-again').addEventListener('click', function () { self.closeSheet(true); self.playAgain(); });
      $('r-setup').addEventListener('click', function () { self.closeSheet(true); self.openSetup(self.session.mode.id); });
      $('r-table').addEventListener('click', function () { self.closeSheet(); });
      $('r-home').addEventListener('click', function () { self.closeSheet(true); self.showHome(); });
    },

    /* A finished table, with the result put away: the way on, under the line
       that says who won. (The menu used to be the only one.) */
    offerNext: function () {
      var self = this, table = $('screen-table');
      if (this.screen !== 'table' || this.tutorial || !this.session || this.session.state.phase !== 'over' || table.querySelector('.next-row')) return;
      // Burns's penalty round covers the usual line
      var box = table.classList.contains('pen-on') ? $('pen-act') : table.querySelector('.status');
      if (!box) return;
      var remote = this.session.remote, row = document.createElement('div');
      row.className = 'next-row';
      row.innerHTML = (!remote || this.online.isHost() ? '<button class="btn btn-primary" type="button" id="n-again">Play again</button>' : '') +
        '<button class="btn btn-ghost" type="button" id="n-result">See the result</button>';
      box.appendChild(row);
      if ($('n-again')) $('n-again').addEventListener('click', function () { if (remote) self.online.conn.send({ t: 'start' }); else self.playAgain(); });
      $('n-result').addEventListener('click', function () { self.showResult(self.table.v); });
    },

    /* ---------- your record ---------- */

    /* Under the result: a winning streak, or how you're doing in this game. */
    formLine: function (mode, won) {
      var rec = this.stats[mode.id];
      if (!rec || !(rec.played > 1)) return '';
      return '<p class="result-form">' + (won && rec.streak > 1 ? '<b>' + rec.streak + ' wins in a row!</b>' + (rec.streak === rec.bestStreak && rec.streak > 2 ? ' Your best streak yet.' : '')
        : 'You’ve won ' + rec.won + ' of ' + rec.played + ' games of ' + UI.esc(mode.shortName || mode.name) + '.') + '</p>';
    },

    /* On a game's setup: your record in a line, and a tap for the rest of it. */
    recordLine: function (mode) {
      var rec = this.stats[mode.id];
      if (!rec || !rec.played) return '';
      return '<button class="record-line" type="button" id="s-record">' + UI.icon.cup +
        '<span><b>' + rec.won + ' won</b> of ' + rec.played + (rec.bestStreak > 1 ? ' · best streak ' + rec.bestStreak : '') + '</span>' + UI.icon.next + '</button>';
    },

    /* Everything this phone has counted for you in one game, and online games
       on their own once there are some. */
    openRecord: function (modeId) {
      var mode = CT.getMode(modeId), S = CT.Standings, all = this.stats;
      var cols = [{ name: 'All games', online: false }];
      if (S.recordFor(all, modeId, true).played) cols.push({ name: 'Online', online: true });
      var rows = S.details(modeId).map(function (m) {
        return '<tr><th scope="row">' + UI.esc(m.label) + (m.note ? ' <small>' + UI.esc(m.note) + '</small>' : '') + '</th>' + cols.map(function (c) {
          var x = m.get(S.recordFor(all, modeId, c.online), all, c.online);
          return '<td>' + (x == null ? '–' : UI.esc(m.fmt(x))) + '</td>';
        }).join('') + '</tr>';
      }).join('');
      var sheet = this.openSheet('record', this.sheetHead('Your record') +
        '<p class="sheet-sub">' + UI.esc(mode.name) + ' · kept on this phone</p>' +
        '<div class="vs-wrap"><table class="vs"><thead><tr><td></td>' + cols.map(function (c) { return '<th scope="col">' + c.name + '</th>'; }).join('') + '</tr></thead>' +
          '<tbody>' + rows + '</tbody></table></div>' +
        '<button class="btn btn-primary" type="button" data-close>Done</button>', { label: 'Your record' });
      this.wireClose(sheet);
    },

    /* ---------- the keyboard ---------- */

    /* For anyone playing on a computer. Esc closes what's open, or opens the
       menu at a table; the arrows move along your hand (Enter picks a card,
       and plays it); and each table has keys of its own (its `keys`). */
    onKey: function (e) {
      var step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if ((e.repeat && !step) || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      var social = this.online && this.online.social, chatting = !!(social && social.isOpen);
      if (e.key === 'Escape') {
        if (this.sheet || chatting || this.screen === 'table') { e.preventDefault(); this.goBack(); }
        return;
      }
      if (this.screen !== 'table' || this.sheet || chatting || !this.table) return;
      var at = document.activeElement, on = at && at !== document.body ? at : null;
      if (on && /^(INPUT|TEXTAREA)$/.test(on.tagName)) return;
      if (step && this.table.cards) { e.preventDefault(); if (!(this.table.step && this.table.step(step))) this.table.cards.step(step); return; }
      if (e.key === ' ' && on && on.tagName === 'BUTTON') return;   // it presses that button
      var key = (this.table.keys || {})[String(e.key || '').toLowerCase()];
      if (key) { e.preventDefault(); key.run.call(this.table); }
    }
  };

  CT.App = App;

  function start(data) { App.boot(data || {}); }
  var hot = window.claude && window.claude.hot;
  if (hot && typeof hot.ready === 'function') hot.ready(start);
  else start((hot && hot.data) || {});
})(window.CT);
