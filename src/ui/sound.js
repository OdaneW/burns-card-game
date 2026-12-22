/* ==========================================================================
   SOUND EFFECTS — made live with WebAudio, no files.
   Everything is built from a few soft materials: paper (a card sliding),
   a knock on the table, a wooden mallet and a small bell. Each one swells in
   and dies away rather than starting and stopping, so nothing clicks. They
   share a small room and a gentle roll-off at the top, sit left or right
   with whatever made them, and vary a little every time, as real cards do.
   The tuned ones are in F, like the lobby music, so the two never clash, and
   the music dips for a moment under the big ones.

   Sound.play(name, { pan: -1…1, gain, rate, delay: seconds, step })
   ========================================================================== */
(function (CT) {
  'use strict';
  var UI = CT.UI;

  // notes used by the tuned sounds (F major)
  var N = { C4: 261.6, D4: 293.7, F4: 349.2, G4: 392, A4: 440, Bb4: 466.2, C5: 523.3, D5: 587.3, E5: 659.3, F5: 698.5, G5: 784, A5: 880, C6: 1046.5, F6: 1396.9 };
  var SAME_MS = 26;          // the same sound twice in this time is one sound (cards landing together)

  function rnd(amount) { return 1 + (Math.random() * 2 - 1) * amount; }

  var Sound = UI.Sound = {
    ctx: null,
    on: true,
    volume: 1,               // your own setting, 0 to 1 (Settings)
    last: {},

    unlock: function () {
      if (!this.ctx) {
        try {
          var AC = window.AudioContext || window.webkitAudioContext;
          if (AC) this.ctx = new AC();
        } catch (e) { this.ctx = null; }
      }
      if (this.ctx && this.ctx.state === 'suspended') { try { this.ctx.resume(); } catch (e) { /* ignore */ } }
    },
    ready: function () { return this.on && this.volume > 0 && this.ctx && this.ctx.state === 'running'; },

    setVolume: function (v) {
      this.volume = Math.max(0, Math.min(1, v));
      if (this.bus) this.bus.master.gain.value = this.level();
    },
    /* Ears hear loudness on a curve, so half-way along the slider is about half as loud. */
    level: function () { return Math.pow(this.volume, 1.6); },

    /* What every sound goes through: a gentle top-end roll-off, a little
       squeeze so a flurry of cards never gets loud, and the room. */
    chain: function () {
      var c = this.ctx;
      if (this.bus && this.bus.ctx === c) return this.bus;
      var dry = c.createGain(), wet = c.createGain();
      var low = c.createBiquadFilter();
      low.type = 'highpass'; low.frequency.value = 70; low.Q.value = 0.5;
      var shelf = c.createBiquadFilter();
      shelf.type = 'highshelf'; shelf.frequency.value = 3800; shelf.gain.value = -7;
      var top = c.createBiquadFilter();
      top.type = 'lowpass'; top.frequency.value = 7000; top.Q.value = 0.4;
      var squeeze = c.createDynamicsCompressor();
      squeeze.threshold.value = -18; squeeze.knee.value = 14; squeeze.ratio.value = 3;
      squeeze.attack.value = 0.004; squeeze.release.value = 0.16;
      var master = c.createGain();
      master.gain.value = this.level();
      var room = c.createConvolver();
      room.buffer = this.room(c);
      dry.connect(low);
      wet.connect(room); room.connect(low);
      low.connect(shelf); shelf.connect(top); top.connect(squeeze); squeeze.connect(master); master.connect(c.destination);
      this.bus = { ctx: c, dry: dry, wet: wet, master: master };
      return this.bus;
    },

    /* A small wooden room: half a second of noise that darkens as it fades. */
    room: function (c) {
      var sr = c.sampleRate, len = Math.floor(sr * 0.62), pre = Math.floor(sr * 0.009);
      var buf = c.createBuffer(2, len, sr);
      for (var ch = 0; ch < 2; ch++) {
        var d = buf.getChannelData(ch), y = 0;
        for (var i = pre; i < len; i++) {
          var x = (i - pre) / (len - pre);
          y += (0.1 + 0.42 * Math.pow(1 - x, 2)) * ((Math.random() * 2 - 1) - y);
          d[i] = y * Math.pow(1 - x, 3.4) * Math.min(1, (i - pre) / (sr * 0.004));
        }
      }
      return buf;
    },

    /* Pink-ish noise: evenly spread to the ear, without white noise's hiss. */
    noise: function (c) {
      if (this.noiseBuf && this.noiseBuf.sampleRate === c.sampleRate) return this.noiseBuf;
      var buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = buf.getChannelData(0);
      var a = 0, b = 0, e = 0;
      for (var i = 0; i < d.length; i++) {
        var w = Math.random() * 2 - 1;
        a = 0.997 * a + 0.0299 * w; b = 0.963 * b + 0.0963 * w; e = 0.57 * e + 0.3 * w;
        d[i] = (a + b + e + w * 0.18) * 0.55;
      }
      this.noiseBuf = buf;
      return buf;
    },

    /* One sound's own channel: how loud, where, and how much of the room. */
    channel: function (o) {
      var c = this.ctx, bus = this.chain();
      var g = c.createGain(), end = g;
      g.gain.value = o.gain;
      if (o.pan && c.createStereoPanner) {
        end = c.createStereoPanner();
        end.pan.value = Math.max(-0.7, Math.min(0.7, o.pan));
        g.connect(end);
      }
      end.connect(bus.dry);
      if (o.room) {
        var send = c.createGain();
        send.gain.value = o.room;
        end.connect(send); send.connect(bus.wet);
      }
      return g;
    },

    /* Swell to a level, then die away. up and fade in seconds (fade: the time constant). */
    shape: function (param, t, level, up, fade) {
      param.setValueAtTime(0, t);
      param.linearRampToValueAtTime(level, t + up);
      param.setTargetAtTime(0, t + up, fade);
    },

    /* Paper: noise through a band that slides from one pitch to another. */
    paper: function (out, t, o) {
      var c = this.ctx, up = o.up || 0.008, fade = o.fade || 0.02;
      var src = c.createBufferSource();
      src.buffer = this.noise(c);
      var f = c.createBiquadFilter();
      f.type = 'bandpass'; f.Q.value = o.q || 0.9;
      f.frequency.setValueAtTime(o.from, t);
      f.frequency.exponentialRampToValueAtTime(o.to || o.from, t + up + fade * 2.5);
      var g = c.createGain();
      this.shape(g.gain, t, o.gain, up, fade);
      src.connect(f); f.connect(g); g.connect(out);
      src.start(t, Math.random() * 1.2, up + fade * 7);
    },

    /* A knock: a low note that drops as it's struck, felt more than heard. */
    knock: function (out, t, o) {
      var c = this.ctx, up = o.up || 0.004, fade = o.fade || 0.04;
      var osc = c.createOscillator(), g = c.createGain();
      osc.type = o.type || 'sine';
      osc.frequency.setValueAtTime(o.f * (1 + (o.drop == null ? 0.5 : o.drop)), t);
      osc.frequency.exponentialRampToValueAtTime(o.f, t + 0.045);
      this.shape(g.gain, t, o.gain, up, fade);
      osc.connect(g); g.connect(out);
      osc.start(t); osc.stop(t + up + fade * 7);
    },

    /* One pure partial. */
    partial: function (out, t, f, level, up, fade) {
      if (f > 9000) return;
      var c = this.ctx, osc = c.createOscillator(), g = c.createGain();
      osc.frequency.value = f;
      this.shape(g.gain, t, level, up, fade);
      osc.connect(g); g.connect(out);
      osc.start(t); osc.stop(t + up + fade * 7);
    },

    /* A wooden bar struck with a soft mallet (a marimba's partials). */
    mallet: function (out, t, f, level, fade) {
      this.partial(out, t, f, level, 0.005, fade || 0.16);
      this.partial(out, t, f * 3.98, level * 0.13, 0.003, (fade || 0.16) * 0.22);
      this.partial(out, t, f * 2.01, level * 0.07, 0.006, (fade || 0.16) * 0.6);
    },

    /* A small round bell. */
    bell: function (out, t, f, level, fade) {
      this.partial(out, t, f * 0.9994, level * 0.62, 0.007, fade || 0.4);
      this.partial(out, t, f * 1.0008, level * 0.5, 0.009, (fade || 0.4) * 0.9);
      this.partial(out, t, f * 2.003, level * 0.17, 0.006, (fade || 0.4) * 0.45);
      this.partial(out, t, f * 3.01, level * 0.05, 0.004, (fade || 0.4) * 0.22);
    },

    /* A note whose pitch follows a line of points [[seconds, Hz], …]. */
    glide: function (out, t, pts, level, up, fade, type, cut) {
      var c = this.ctx, osc = c.createOscillator(), g = c.createGain(), lp = c.createBiquadFilter();
      var end = pts[pts.length - 1][0];
      osc.type = type || 'triangle';
      lp.type = 'lowpass'; lp.frequency.value = cut || 1800; lp.Q.value = 0.6;
      osc.frequency.setValueAtTime(pts[0][1], t);
      for (var i = 1; i < pts.length; i++) osc.frequency.exponentialRampToValueAtTime(pts[i][1], t + pts[i][0]);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(level, t + up);
      g.gain.setTargetAtTime(level * 0.75, t + up, end * 0.4);
      g.gain.setTargetAtTime(0, t + Math.max(up, end - fade), fade * 0.5);
      osc.connect(lp); lp.connect(g); g.connect(out);
      osc.start(t); osc.stop(t + end + fade * 4);
    },

    play: function (name, o) {
      var make = EFFECTS[name];
      if (!make || !this.ready()) return;
      o = o || {};
      var c = this.ctx, delay = o.delay || 0;
      // several of the same at one moment are one sound
      var at = c.currentTime + delay;
      if (this.last[name] != null && Math.abs(at - this.last[name]) < SAME_MS / 1000) return;
      this.last[name] = at;
      try {
        var out = this.channel({ gain: (o.gain == null ? 1 : o.gain) * (make.gain || 1) * rnd(make.steady ? 0 : 0.1), pan: o.pan || 0, room: make.room == null ? 0.18 : make.room });
        make.call(this, out, at + 0.002, (o.rate || 1) * rnd(make.tuned ? 0 : 0.04), o);
        if (make.dip && UI.Music && UI.Music.dip) UI.Music.dip(make.dip, make.dipFor || 0.7);
      } catch (e) { /* audio is optional */ }
    }
  };

  /* ---------- the effects: each is (channel, start time, pitch) ---------- */

  function effect(props, fn) { for (var k in props) fn[k] = props[k]; return fn; }

  var EFFECTS = {
    /* cards */
    deal: effect({ gain: 0.322, room: 0.12 }, function (out, t, r) {
      this.paper(out, t, { from: 1350 * r, to: 2500 * r, up: 0.022, fade: 0.018, gain: 0.56 });
      this.paper(out, t + 0.055, { from: 1050 * r, to: 760 * r, up: 0.004, fade: 0.013, gain: 0.34 });
      this.knock(out, t + 0.055, { f: 205 * r, fade: 0.022, gain: 0.05 });
    }),
    draw: effect({ gain: 0.238, room: 0.14 }, function (out, t, r) {
      this.paper(out, t, { from: 1050 * r, to: 2700 * r, up: 0.045, fade: 0.026, gain: 0.58 });
      this.paper(out, t + 0.1, { from: 1200 * r, to: 820 * r, up: 0.005, fade: 0.016, gain: 0.32 });
      this.knock(out, t + 0.1, { f: 215 * r, fade: 0.024, gain: 0.045 });
    }),
    play: effect({ gain: 0.239, room: 0.12 }, function (out, t, r) {        // a card leaving a hand
      this.paper(out, t, { from: 950 * r, to: 2300 * r, up: 0.05, fade: 0.032, gain: 0.55 });
    }),
    land: effect({ gain: 0.764, room: 0.24 }, function (out, t, r) {        // …and laid on the table
      this.paper(out, t, { from: 1500 * r, to: 700 * r, up: 0.004, fade: 0.017, gain: 0.7 });
      this.knock(out, t, { f: 176 * r, up: 0.005, fade: 0.036, gain: 0.07 });
      this.knock(out, t, { f: 352 * r, up: 0.004, fade: 0.018, gain: 0.045 });
    }),
    flip: effect({ gain: 0.322, room: 0.16 }, function (out, t, r) {
      this.paper(out, t, { from: 1200 * r, to: 3100 * r, up: 0.02, fade: 0.014, gain: 0.45 });
      this.paper(out, t + 0.052, { from: 2300 * r, to: 1100 * r, up: 0.007, fade: 0.018, gain: 0.48 });
      this.knock(out, t + 0.058, { f: 240 * r, fade: 0.018, gain: 0.04 });
    }),
    lift: effect({ gain: 0.389, room: 0.1 }, function (out, t, r) {         // a card picked up in your hand
      this.paper(out, t, { from: 1200 * r, to: 2400 * r, up: 0.016, fade: 0.016, gain: 0.46 });
      this.partial(out, t, N.F5 * r, 0.03, 0.008, 0.03);
    }),
    riffle: effect({ gain: 0.331, room: 0.2 }, function (out, t, r) {        // a shuffle: quickening, then settling
      var at = 0;
      for (var i = 0; i < 17; i++) {
        var x = i / 16;
        this.paper(out, t + at, { from: (1700 + 700 * Math.random()) * r, to: 1400 * r, up: 0.004, fade: 0.008, gain: 0.16 + 0.24 * Math.sin(Math.PI * x) });
        at += 0.036 - 0.018 * x + Math.random() * 0.006;
      }
      this.paper(out, t + at + 0.02, { from: 600 * r, to: 1300 * r, up: 0.07, fade: 0.035, gain: 0.3 });
      this.knock(out, t + at + 0.14, { f: 185 * r, fade: 0.035, gain: 0.1 });
    }),

    /* the table */
    tap: effect({ gain: 0.495, room: 0.1 }, function (out, t, r) {           // a button
      this.partial(out, t, 520 * r, 0.09, 0.004, 0.02);
      this.partial(out, t, 1040 * r, 0.025, 0.003, 0.01);
      this.paper(out, t, { from: 1300 * r, to: 900 * r, up: 0.003, fade: 0.008, gain: 0.12 });
    }),
    tick: effect({ gain: 0.73, room: 0.16 }, function (out, t, r) {        // time running short: a woodblock
      this.partial(out, t, 784 * r, 0.13, 0.003, 0.022);
      this.partial(out, t, 1960 * r, 0.025, 0.002, 0.009);
    }),
    thud: effect({ gain: 1.36, room: 0.24 }, function (out, t, r) {
      this.knock(out, t, { f: 158 * r, up: 0.005, fade: 0.046, gain: 0.13 });
      this.paper(out, t, { from: 620 * r, to: 380 * r, up: 0.004, fade: 0.02, gain: 0.34 });
    }),
    slap: effect({ gain: 0.704, room: 0.32, dip: 0.6, dipFor: 0.35 }, function (out, t, r) {   // cards slapped down
      this.knock(out, t, { f: 128 * r, drop: 0.8, up: 0.004, fade: 0.066, gain: 0.21 });
      this.knock(out, t, { f: 262 * r, drop: 0.6, up: 0.003, fade: 0.03, gain: 0.14 });
      this.paper(out, t, { from: 1150 * r, to: 480 * r, q: 0.6, up: 0.003, fade: 0.026, gain: 0.85 });
    }),
    slapSoft: effect({ gain: 0.922, room: 0.24 }, function (out, t, r) {
      this.paper(out, t, { from: 1250 * r, to: 700 * r, up: 0.004, fade: 0.018, gain: 0.5 });
      this.knock(out, t, { f: 232 * r, fade: 0.03, gain: 0.1 });
    }),
    slapHard: effect({ gain: 0.581, room: 0.34 }, function (out, t, r) {
      this.knock(out, t, { f: 118 * r, drop: 0.9, up: 0.004, fade: 0.074, gain: 0.24 });
      this.knock(out, t, { f: 246 * r, drop: 0.6, up: 0.003, fade: 0.034, gain: 0.16 });
      this.paper(out, t, { from: 1350 * r, to: 520 * r, q: 0.55, up: 0.003, fade: 0.032, gain: 1 });
    }),

    /* how it's going */
    turn: effect({ gain: 0.163, room: 0.34, tuned: true, steady: true, dip: 0.75, dipFor: 0.4 }, function (out, t) {   // your turn
      this.bell(out, t, N.C5, 0.1, 0.2);
      this.bell(out, t + 0.1, N.F5, 0.12, 0.34);
    }),
    win: effect({ gain: 0.173, room: 0.32, tuned: true, dip: 0.6, dipFor: 0.8 }, function (out, t) {
      this.mallet(out, t, N.F4, 0.12, 0.2);
      this.mallet(out, t + 0.075, N.A4, 0.12, 0.2);
      this.mallet(out, t + 0.15, N.C5, 0.13, 0.22);
      this.bell(out, t + 0.235, N.F5, 0.13, 0.36);
    }),
    lose: effect({ gain: 0.28, room: 0.3, tuned: true, dip: 0.6, dipFor: 0.8 }, function (out, t) {
      this.mallet(out, t, N.D5, 0.1, 0.17);
      this.mallet(out, t + 0.14, N.Bb4, 0.1, 0.18);
      this.mallet(out, t + 0.29, N.F4, 0.12, 0.3);
      this.knock(out, t + 0.29, { f: 174.6, drop: 0.05, up: 0.02, fade: 0.14, gain: 0.08 });
    }),
    alert: effect({ gain: 0.217, room: 0.32, tuned: true, dip: 0.65, dipFor: 0.6 }, function (out, t) {
      this.bell(out, t, N.A5, 0.1, 0.16);
      this.bell(out, t + 0.13, N.F5, 0.12, 0.3);
    }),
    nope: effect({ gain: 0.385, room: 0.2, tuned: true }, function (out, t) {
      this.knock(out, t, { f: N.C4, drop: 0.04, up: 0.007, fade: 0.04, gain: 0.13 });
      this.knock(out, t + 0.1, { f: 220, drop: 0.04, up: 0.007, fade: 0.06, gain: 0.14 });
    }),
    count: effect({ gain: 0.392, room: 0.2, tuned: true }, function (out, t, r, o) {      // a tally going up
      var scale = [N.F4, N.G4, N.A4, N.C5, N.D5, N.F5, N.G5, N.A5, N.C6];
      this.mallet(out, t, scale[Math.min(scale.length - 1, o.step || 0)], 0.12, 0.12);
    }),
    burn: effect({ gain: 0.276, room: 0.3 }, function (out, t, r) {          // the winning card catches fire
      this.paper(out, t, { from: 260 * r, to: 900 * r, q: 0.7, up: 0.13, fade: 0.13, gain: 0.55 });
      this.paper(out, t + 0.03, { from: 1500 * r, to: 700 * r, q: 0.7, up: 0.1, fade: 0.1, gain: 0.14 });
      for (var i = 0; i < 7; i++) this.paper(out, t + 0.1 + Math.random() * 0.4, { from: 1500 + Math.random() * 900, up: 0.002, fade: 0.005, gain: 0.12 + Math.random() * 0.12 });
    }),
    victory: effect({ gain: 0.217, room: 0.4, tuned: true, steady: true, dip: 0.35, dipFor: 1.7 }, function (out, t) {
      var self = this;
      [N.F4, N.A4, N.C5, N.F5].forEach(function (f, i) { self.mallet(out, t + i * 0.095, f, 0.12, 0.22); });
      [[N.A4, 0.055], [N.C5, 0.06], [N.F5, 0.075], [N.A5, 0.085]].forEach(function (n) { self.bell(out, t + 0.44, n[0], n[1], 0.62); });
      this.bell(out, t + 0.62, N.C6, 0.04, 0.4);
      this.bell(out, t + 0.74, N.F6, 0.03, 0.42);
      this.knock(out, t + 0.44, { f: 174.6, drop: 0.05, up: 0.012, fade: 0.2, gain: 0.12 });
    }),

    /* Strip-Me */
    action: effect({ gain: 0.183, room: 0.3, tuned: true }, function (out, t) {
      this.mallet(out, t, N.C5, 0.12, 0.13);
      this.bell(out, t + 0.07, N.F5, 0.12, 0.26);
    }),
    boing: effect({ gain: 0.176, room: 0.22 }, function (out, t, r) {
      // a spring: up fast, then wobbling down to rest
      this.glide(out, t, [[0, 190 * r], [0.13, 560 * r], [0.2, 330 * r], [0.27, 470 * r], [0.34, 300 * r], [0.41, 390 * r], [0.52, 280 * r]], 0.17, 0.02, 0.16, 'sine', 1600);
      this.knock(out, t, { f: 170 * r, fade: 0.04, gain: 0.08 });
    }),
    whoosh: effect({ gain: 0.145, room: 0.26 }, function (out, t, r) {
      this.paper(out, t, { from: 420 * r, to: 1500 * r, q: 0.8, up: 0.14, fade: 0.085, gain: 0.62 });
    }),
    bell: effect({ gain: 0.188, room: 0.34, tuned: true, steady: true, dip: 0.5, dipFor: 1 }, function (out, t) {   // time's up: the round's bell
      for (var i = 0; i < 3; i++) {
        this.bell(out, t + i * 0.17, N.F5, 0.14, i === 2 ? 0.5 : 0.22);
        this.bell(out, t + i * 0.17, N.C5, 0.06, i === 2 ? 0.45 : 0.2);
      }
    }),

    /* online */
    pop: effect({ gain: 0.367, room: 0.2 }, function (out, t, r) {
      this.glide(out, t, [[0, 330 * r], [0.055, 700 * r], [0.09, 740 * r]], 0.14, 0.01, 0.06, 'sine', 2400);
    }),

    /* Bull and Donkey */
    bull: effect({ gain: 0.436, room: 0.34, tuned: true, dip: 0.55, dipFor: 0.6 }, function (out, t) {   // a low, round call: dun-dun!
      this.glide(out, t, [[0, 185], [0.03, 174.6], [0.13, 174.6]], 0.17, 0.012, 0.06, 'sawtooth', 620);
      this.glide(out, t, [[0, 262], [0.13, 261.6]], 0.08, 0.012, 0.06, 'triangle', 900);
      this.glide(out, t + 0.14, [[0, 139], [0.04, 130.8], [0.34, 126]], 0.17, 0.014, 0.16, 'sawtooth', 640);
      this.glide(out, t + 0.14, [[0, 208], [0.04, 196], [0.34, 190]], 0.09, 0.014, 0.16, 'triangle', 860);
      this.knock(out, t + 0.14, { f: 131, up: 0.006, fade: 0.08, gain: 0.08 });
    }),
    bray: effect({ gain: 0.381, room: 0.3, dip: 0.6, dipFor: 1.2 }, function (out, t, r) {     // a soft hee-haw
      var hee = [[0, 470 * r], [0.07, 640 * r], [0.2, 610 * r]], haw = [[0, 345 * r], [0.1, 300 * r], [0.34, 262 * r]];
      this.glide(out, t, hee, 0.1, 0.05, 0.07, 'triangle', 1500);
      this.glide(out, t + 0.24, haw, 0.15, 0.05, 0.14, 'triangle', 1100);
      this.glide(out, t + 0.66, hee, 0.07, 0.05, 0.07, 'triangle', 1400);
      this.glide(out, t + 0.9, haw, 0.11, 0.05, 0.16, 'triangle', 1000);
    }),
    stamp: effect({ gain: 1.13, room: 0.3 }, function (out, t, r) {        // a verdict stamped on the table
      this.knock(out, t, { f: 142 * r, drop: 0.7, up: 0.005, fade: 0.06, gain: 0.15 });
      this.paper(out, t, { from: 800 * r, to: 420 * r, up: 0.004, fade: 0.024, gain: 0.55 });
    }),

    /* sheets sliding in and out */
    open: effect({ gain: 0.136, room: 0.14 }, function (out, t, r) {
      this.paper(out, t, { from: 380 * r, to: 900 * r, q: 0.7, up: 0.07, fade: 0.05, gain: 0.42 });
    }),
    close: effect({ gain: 0.148, room: 0.12 }, function (out, t, r) {
      this.paper(out, t, { from: 850 * r, to: 360 * r, q: 0.7, up: 0.04, fade: 0.045, gain: 0.42 });
    })
  };

  Sound.names = Object.keys(EFFECTS);

  /* Where something is on the screen, as a place from left to right. */
  UI.panOf = function (el) {
    var r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : el;
    if (!r || !r.width) return 0;
    return Math.max(-0.6, Math.min(0.6, ((r.left + r.width / 2) / (window.innerWidth || 1) - 0.5) * 1.3));
  };
})(window.CT);
