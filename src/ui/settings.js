/* ==========================================================================
   SETTINGS — how loud the sounds and the music are, vibration, the colour of
   the table, the back of the cards and the colours of the suits. One sheet,
   from the home screen and from every game's menu. Changes show at once behind it and are kept on this
   phone (app.settings, saved by app.js).
   ========================================================================== */
(function (CT) {
  'use strict';
  var UI = CT.UI;

  var TABLES = [
    { id: 'teal', name: 'Teal', board: '#0F3E3C', felt: '#1C6A60' },
    { id: 'green', name: 'Green', board: '#1B4526', felt: '#2F7A45' },
    { id: 'blue', name: 'Blue', board: '#16304F', felt: '#2A6098' },
    { id: 'wine', name: 'Wine', board: '#4A1C2A', felt: '#862F47' },
    { id: 'charcoal', name: 'Charcoal', board: '#25282D', felt: '#2F6152' }
  ];
  var BACKS = [
    { id: 'flame', name: 'Flame' },
    { id: 'flower', name: 'Flower' },
    { id: 'leaf', name: 'Leaf' },
    { id: 'sea', name: 'Sea' }
  ];

  /* Four colours: diamonds blue and clubs green, so no two suits look alike at a glance. */
  var SUITS = [
    { id: 'two', name: 'Two colours' },
    { id: 'four', name: 'Four colours' }
  ];

  function pick(list, id) { return list.filter(function (x) { return x.id === id; })[0] || list[0]; }
  function percent(v, fallback) { return typeof v === 'number' && v >= 0 && v <= 100 ? v : fallback; }

  var Settings = UI.Settings = {
    TABLES: TABLES,
    BACKS: BACKS,
    SUITS: SUITS,

    /* Put saved settings to work: at the start, and after every change. */
    apply: function (s) {
      UI.Sound.on = s.sound !== false;
      UI.Music.on = s.music !== false;
      UI.Sound.setVolume(percent(s.soundVolume, 100) / 100);
      UI.Music.volume = percent(s.musicVolume, 100) / 100;
      UI.buzzOn = s.buzz !== false;
      var root = document.documentElement, table = pick(TABLES, s.table), back = pick(BACKS, s.back);
      root.dataset.table = table.id;
      root.dataset.back = back.id;
      root.dataset.suits = pick(SUITS, s.suits).id;
      // the phone's status bar and the edges of the screen match the table
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', table.board);
    },

    open: function (app) {
      var s = app.settings;
      var slider = function (id, label, on, value) {
        return '<div class="vol' + (on ? '' : ' muted') + '" id="set-' + id + '">' +
          '<button class="icon-btn" type="button" data-mute="' + id + '" aria-pressed="' + on + '"></button>' +
          '<label for="set-' + id + '-v">' + label + '</label>' +
          '<input class="range" type="range" id="set-' + id + '-v" min="0" max="100" step="5" value="' + value + '"></div>';
      };
      var swatches = function (kind, list, chosen, face) {
        return '<div class="swatches ' + kind + 's" role="radiogroup" aria-labelledby="set-' + kind + '-l">' + list.map(function (x) {
          return '<button class="swatch" type="button" role="radio" data-' + kind + '-pick="' + x.id + '" aria-checked="' + (x.id === chosen) + '">' +
            face(x) + '<span>' + x.name + '</span></button>';
        }).join('') + '</div>';
      };
      var sheet = app.openSheet('settings', app.sheetHead('Settings') +
        '<section class="field"><h3>Sound</h3>' +
          slider('sound', 'Effects', UI.Sound.on, percent(s.soundVolume, 100)) +
          slider('music', 'Music', UI.Music.on, percent(s.musicVolume, 100)) + '</section>' +
        (navigator.vibrate ? '<section class="field set-row"><h3 id="set-buzz-l">Vibration</h3>' +
          '<button class="switch" type="button" role="switch" id="set-buzz" aria-labelledby="set-buzz-l" aria-checked="' + UI.buzzOn + '"><i></i></button></section>' : '') +
        '<section class="field"><h3 id="set-table-l">Table</h3>' + swatches('table', TABLES, pick(TABLES, s.table).id, function (x) {
          return '<i class="mini-table" style="--felt:' + x.felt + ';--board:' + x.board + '"></i>';
        }) + '</section>' +
        '<section class="field"><h3 id="set-back-l">Card backs</h3>' + swatches('back', BACKS, pick(BACKS, s.back).id, function (x) {
          return '<i class="card back" data-back="' + x.id + '"></i>';
        }) + '</section>' +
        '<section class="field"><h3 id="set-suits-l">Suits</h3>' + swatches('suits', SUITS, pick(SUITS, s.suits).id, function (x) {
          return '<i class="mini-suits" data-suits="' + x.id + '">' + CT.SUITS.map(function (id) { return '<b data-suit="' + id + '"' + (UI.isRed(id) ? ' class="red"' : '') + '>' + UI.suitSvg(id) + '</b>'; }).join('') + '</i>';
        }) + '</section>' +
        '<button class="btn btn-primary" type="button" data-close>Done</button>', { cls: 'settings', label: 'Settings' });
      app.wireClose(sheet);

      var paint = function () {
        ['sound', 'music'].forEach(function (id) {
          var on = id === 'sound' ? UI.Sound.on : UI.Music.on, row = sheet.querySelector('#set-' + id);
          var b = row.querySelector('[data-mute]'), r = row.querySelector('input');
          r.value = percent(s[id + 'Volume'], 100);
          row.classList.toggle('muted', !on);
          b.innerHTML = id === 'sound' ? (on ? UI.icon.soundOn : UI.icon.soundOff) : (on ? UI.icon.musicOn : UI.icon.musicOff);
          b.setAttribute('aria-pressed', String(on));
          b.setAttribute('aria-label', (id === 'sound' ? 'Sound effects ' : 'Music ') + (on ? 'on. Tap to turn off.' : 'off. Tap to turn on.'));
          r.style.setProperty('--v', r.value + '%');
        });
        app.paintAudio();
      };
      sheet.querySelectorAll('[data-mute]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (b.dataset.mute === 'sound') app.toggleSound(); else app.toggleMusic();
          paint();
        });
      });
      // the effects play a sample when you let go; the music follows your finger.
      // Right down is off, and up again is on.
      sheet.querySelector('#set-sound-v').addEventListener('input', function () {
        var v = Number(this.value);
        app.setSetting('soundVolume', v, true);
        UI.Sound.setVolume(v / 100);
        if (UI.Sound.on !== v > 0) app.toggleSound(true);
        paint();
      });
      sheet.querySelector('#set-sound-v').addEventListener('change', function () { UI.Sound.unlock(); UI.Sound.play('win'); });
      sheet.querySelector('#set-music-v').addEventListener('input', function () {
        var v = Number(this.value);
        app.setSetting('musicVolume', v, true);
        if (v) UI.Music.setVolume(v / 100); else UI.Music.volume = 0;
        if (UI.Music.on !== v > 0) app.toggleMusic();
        paint();
      });
      var buzz = sheet.querySelector('#set-buzz');
      if (buzz) buzz.addEventListener('click', function () {
        app.setSetting('buzz', !UI.buzzOn);
        buzz.setAttribute('aria-checked', String(UI.buzzOn));
        UI.buzz(30);
      });
      sheet.querySelectorAll('.swatches').forEach(function (box) {
        box.addEventListener('click', function (e) {
          var b = e.target.closest('.swatch');
          if (!b) return;
          if (b.dataset.tablePick) app.setSetting('table', b.dataset.tablePick);
          else if (b.dataset.backPick) app.setSetting('back', b.dataset.backPick);
          else app.setSetting('suits', b.dataset.suitsPick);
          UI.Sound.play(b.dataset.backPick ? 'flip' : 'tap');
          box.querySelectorAll('.swatch').forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
        });
      });
      paint();
      return sheet;
    }
  };
})(window.CT);
