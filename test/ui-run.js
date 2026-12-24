/* Plays Burns through the real UI in headless Chromium at phone size,
   tapping cards and the deck like a person would, and saves screenshots.
   Usage: node test/ui-run.js <outDir> [scenario]  */
'use strict';
const fs = require('fs');
const path = require('path');
// Needs Playwright with Chromium: npm i -D playwright && npx playwright install chromium
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const OUT = process.argv[2] || '/tmp/shots';
const SCENARIO = process.argv[3] || 'phone';
const FONTS = path.join(__dirname, '..', 'src', 'assets', 'fonts');
fs.mkdirSync(OUT, { recursive: true });

// Emulate the artifact page skeleton; local font files stand in for Google Fonts.
const page = fs.readFileSync(path.join(__dirname, '..', 'dist', 'burns.html'), 'utf8');
const wrapper = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>:root{color-scheme:light;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui}img{max-width:100%}[hidden]{display:none!important}</style>
<style>
@font-face{font-family:'Bungee';src:url('file://${FONTS}/bungee-latin-400-normal.woff2') format('woff2')}
@font-face{font-family:'Young Serif';src:url('file://${FONTS}/young-serif-latin-400-normal.woff2') format('woff2')}
@font-face{font-family:'Bricolage Grotesque';src:url('file://${FONTS}/bricolage-grotesque-latin-wght-normal.woff2') format('woff2-variations');font-weight:200 800}
</style></head><body>${page}</body></html>`;
const wrapperPath = path.join(OUT, 'index.html');
fs.writeFileSync(wrapperPath, wrapper);

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* One thing that must be so: said either way, and a miss fails the run. */
function check(ok, what) {
  console.log((ok ? '  ok    ' : '  FAIL  ') + what);
  if (!ok) process.exitCode = 1;
}

async function open(browser, opts) {
  const ctx = await browser.newContext(Object.assign({ deviceScaleFactor: 2, isMobile: true, hasTouch: true }, opts.ctx));
  const p = await ctx.newPage();
  p.errors = [];
  p.on('pageerror', e => p.errors.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error' && !/fonts\.g/.test(m.text()) && !/ERR_FAILED|ERR_ABORTED/.test(m.text())) p.errors.push('console: ' + m.text()); });
  await p.route('**/fonts.googleapis.com/**', r => r.abort());
  await p.route('**/fonts.gstatic.com/**', r => r.abort());
  await p.addInitScript(({ seed, settings, speed }) => {
    let a = seed >>> 0;
    Math.random = function () { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    if (speed && speed !== 1) { const pn = performance.now.bind(performance); const t0 = pn(); performance.now = () => t0 + (pn() - t0) * speed; }
  }, { seed: opts.seed || 1, settings: opts.settings || null, speed: opts.speed || 1 });
  await p.goto('file://' + wrapperPath, { waitUntil: 'domcontentloaded' });
  // start from clean storage (plus any preset settings), then load again. Unless
  // the scenario is about a first visit, the tutorials count as already offered,
  // so Play goes straight to the setup screen.
  const preset = Object.assign({}, opts.firstVisit ? {} : { 'cardtable.tutorials.v1': { burns: 'offered', donkey: 'offered', bull: 'offered', stripme: 'offered' } }, opts.storage || {});
  if (opts.settings) preset['cardtable.settings.v1'] = opts.settings;
  await p.evaluate(preset => {
    localStorage.clear();
    Object.keys(preset).forEach(k => localStorage.setItem(k, JSON.stringify(preset[k])));
  }, preset);
  await p.reload({ waitUntil: 'domcontentloaded' });
  await sleep(500);
  return p;
}

async function shot(p, name) {
  await p.screenshot({ path: path.join(OUT, name + '.png') });
  console.log('  shot', name);
}

async function view(p) {
  return p.evaluate(() => {
    const s = CT.App.session; if (!s) return null;
    const v = s.view('p0', { events: false });
    return { phase: v.phase, setNo: v.setNo, canLead: v.canLead, canFollow: v.canFollow, mustDraw: v.mustDraw, mayDraw: v.mayDraw, canTake: v.canTake,
      turnLeft: v.turnEndsAt ? v.turnEndsAt - s.now() : null, drew: (v.players.find(x => x.id === 'p0') || {}).drew || 0,
      playable: v.playable, hand: v.hand.length, deck: v.deckCount, winners: v.winners, reason: v.winReason,
      takers: v.players.filter(x => x.isTaker).length, sheet: CT.App.sheet };
  });
}

/* Play one game through the UI. `want` lists screenshots to take on first occurrence. */
async function playGame(p, tag, want) {
  const seen = {};
  const once = async (key, name, wait) => {
    if (!want.includes(key) || seen[key]) return;
    seen[key] = true;
    if (wait) await sleep(wait);
    await shot(p, tag + '-' + name);
  };
  let guard = 0;
  let v = await view(p);
  while (v && v.phase !== 'over' && guard++ < 3000) {
    if (v.phase === 'dealing') await once('deal', 'dealing', 650);
    if (v.mayDraw) await once('found', 'found-suit', 350);
    if (v.mayDraw && v.drew < 2 && Math.random() < 0.25) {
      await p.tap('#t-deck');          // keep drawing for a better card
      await sleep(560);
    } else if (v.canLead || v.canFollow) {
      const id = v.playable[Math.floor(Math.random() * v.playable.length)];
      await once(v.canLead ? 'lead' : 'follow', v.canLead ? 'your-lead' : 'follow', 300);
      await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 10, y: 24 } });   // the visible left edge of an overlapped card
      await sleep(160);
      await once('selected', 'selected', 0);
      await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 10, y: 24 } });   // the visible left edge of an overlapped card
      await sleep(250);
    } else if (v.mustDraw) {
      await p.tap('#t-deck');
      await sleep(80);
      await p.tap('#t-deck');          // a spam tap inside the pause should be ignored
      await sleep(470);
      await once('draw', 'drawing', 0);
    } else if (v.canTake) {
      await once('take', 'take-you', 1200);
      const t = await p.$('[data-take]');
      if (t) await t.tap();
      await sleep(250);
    } else {
      if (v.phase === 'take') await once('takeOther', 'take-others', 600);
      if (v.phase === 'reveal') await once('reveal', 'reveal', 1300);
      await sleep(120);
    }
    v = await view(p);
  }
  if (!v || v.phase !== 'over') throw new Error('game did not finish');
  await sleep(2900);
  if (want.includes('result')) await shot(p, tag + '-result');
  return v;
}

(async () => {
  const browser = await chromium.launch();
  try {
    if (SCENARIO === 'phone') {
      const p = await open(browser, { ctx: { viewport: { width: 390, height: 780 } }, seed: 11 });
      await shot(p, '01-home');
      await p.tap('[data-play="burns"]');
      await sleep(300);
      await shot(p, '02-setup');
      await p.tap('#s-deal');
      let games = 0, v;
      do {
        games++;
        v = await playGame(p, '03-g' + games, ['deal', 'follow', 'selected', 'draw', 'found', 'take', 'takeOther', 'reveal', 'lead', 'result']);
        console.log('  game', games, '→', v.reason, 'winners', v.winners, 'set', v.setNo);
        if (v.reason === 'flush' && games < 4) { await p.tap('#r-again'); await sleep(300); }
      } while (v.reason === 'flush' && games < 4);
      // menu, log and rules sheets
      await p.tap('#r-table');
      await sleep(300);
      await p.tap('#t-menu');
      await sleep(300);
      await shot(p, '04-menu');
      await p.tap('#m-log');
      await sleep(300);
      await shot(p, '05-log');
      await p.tap('[data-close]');
      await p.tap('#t-menu');
      await sleep(200);
      await p.tap('#m-rules');
      await sleep(300);
      await shot(p, '06-rules');
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    if (SCENARIO === 'small') {
      // 360×640, five opponents, Flush rule on, double speed
      const p = await open(browser, { ctx: { viewport: { width: 360, height: 640 } }, seed: 4242, speed: 2,
        settings: { format: 2, burns: { opponents: 5, options: { flush: 'on' } } } });
      await p.tap('[data-play="burns"]');
      await sleep(200);
      await p.tap('#s-deal');
      let games = 0, real = 0, v;
      while (real < 2 && games < 10) {
        games++;
        v = await playGame(p, '07-small-g' + games, real === 0 ? ['follow', 'take', 'takeOther', 'reveal', 'draw', 'lead', 'result'] : ['take', 'takeOther']);
        console.log('  game', games, '→', v.reason, 'winners', v.winners, 'set', v.setNo);
        if (v.reason !== 'flush') real++;
        await p.tap('#r-again'); await sleep(300);
      }
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    if (SCENARIO === 'donkey' || SCENARIO === 'donkey-tie') {
      const p = await open(browser, { ctx: { viewport: { width: 390, height: 844 } }, seed: SCENARIO === 'donkey' ? 21 : 8, speed: 2 });
      if (SCENARIO === 'donkey') await shot(p, '50-home-two-games');
      await p.tap('[data-play="donkey"]');
      await sleep(300);
      if (SCENARIO === 'donkey') await shot(p, '51-donkey-setup');
      await p.tap('#s-deal');
      await sleep(300);
      const dview = () => p.evaluate(() => {
        const s = CT.App.session; if (!s) return null;
        const v = s.view('p0', { events: false });
        const n = {}; v.hand.forEach(c => { n[c.rank] = (n[c.rank] || 0) + 1; });
        let pick = null;
        if (v.canPass) { const min = Math.min(...v.hand.map(c => n[c.rank])); pick = v.hand.filter(c => n[c.rank] === min)[0].id; }
        const d = v.tiebreak && v.tiebreak.duel;
        const call = d && d.myCard ? (CT.rankValue(d.myCard.rank, true) >= 7 ? 'higher' : 'lower') : null;
        return { phase: v.phase, round: v.round, canPass: v.canPass, canDeclare: v.canDeclare, canReact: v.canReact,
          canChallenge: v.canChallenge, canCall: v.canCall, pick, call, step: d ? d.step : null, sheet: CT.App.sheet,
          letters: v.players.map(x => x.letters) };
      });
      if (SCENARIO === 'donkey-tie') {
        // jump to the end with a three-way tie for 1st that includes you, as challenger
        let v0 = await dview();
        while (v0.phase !== 'pass') { await sleep(150); v0 = await dview(); }
        await p.evaluate(() => {
          const s = CT.App.session, st = s.state;
          st.players.forEach((pl, i) => { pl.letters = [1, 1, 1, 6][i]; });
          st.result = { round: st.round, declarer: 'p0', rank: 'K', order: [], late: [], losers: ['p3'] };
          st.declare = null; st.race = null; st.turn = null; st.turnEndsAt = null;
          st.phase = 'roundEnd'; st.phaseEndsAt = s.now();
        });
        await sleep(200);
        await p.evaluate(() => {
          const s = CT.App.session, d = s.state.tiebreak.duel;
          d.challenger = 'p0';
          s._changed({ type: 'test' });
        });
      }
      const shots = {};
      const once = async (key, name, wait) => { if (shots[key]) return; shots[key] = 1; if (wait) await sleep(wait); await shot(p, name); };
      let guard = 0, v = await dview(), races = 0, lost = 0;
      while (v && v.phase !== 'over' && guard++ < 8000) {
        if (v.phase === 'dealing') await once('deal', '52-donkey-dealing', 450);
        if (v.canDeclare) {
          await once('four', '53-donkey-four-button', 150);
          await p.tap('#d-declare'); await sleep(250);
        } else if (v.canPass) {
          await once('pass', '54-donkey-your-turn', 250);
          await p.tap(`.hcard[data-id="${v.pick}"]`, { position: { x: 10, y: 24 } }); await sleep(120);
          await once('sel', '55-donkey-selected', 0);
          await p.tap(`.hcard[data-id="${v.pick}"]`, { position: { x: 10, y: 24 } }); await sleep(250);
        } else if (v.canReact) {
          races++;
          await once('race', '56-donkey-race', 0);
          await sleep(120 + Math.random() * 450);
          try { await p.tap('#d-slap', { timeout: 1500 }); } catch (e) { /* the race may have ended */ }
          await sleep(150);
        } else if (v.canChallenge) {
          await once('choose', '58-donkey-choose', 300);
          await p.tap('#d-choices button'); await sleep(300);
        } else if (v.canCall) {
          await once('call', '59-donkey-call', 300);
          await p.tap(`#d-choices [data-call="${v.call}"]`); await sleep(300);
        } else {
          if (v.phase === 'pass') await once('others', '54b-donkey-others-passing', 150);
          if (v.phase === 'declared') await once('declared', '56a-donkey-four-down', 120);
          if (v.phase === 'roundEnd') await once('roundEnd', '57-donkey-round-end', 650);
          if (v.phase === 'tiebreak' && v.step === 'call') await once('duelCall', '59b-donkey-duel-waiting', 300);
          if (v.phase === 'tiebreak' && v.step === 'reveal') await once('reveal', '60-donkey-duel-reveal', 350);
          await sleep(90);
        }
        v = await dview();
      }
      if (!v || v.phase !== 'over') throw new Error('Donkey game did not finish');
      const end = await p.evaluate(() => {
        const st = CT.App.session.state;
        return { rounds: st.round, letters: st.players.map(x => x.letters), standings: st.standings, ties: st.events.filter(e => e.type === 'duel').length };
      });
      console.log('  game over:', JSON.stringify(end), '· races you were in:', races);
      await sleep(3000);
      await shot(p, SCENARIO === 'donkey' ? '61-donkey-result' : '62-donkey-tie-result');
      if (SCENARIO === 'donkey') {
        await p.tap('#r-table'); await sleep(300);
        await p.tap('#d-menu'); await sleep(300);
        await p.tap('#m-log'); await sleep(300);
        await shot(p, '63-donkey-log');
        await p.tap('[data-close]'); await sleep(200);
        await p.tap('#d-menu'); await sleep(200);
        await p.tap('#m-rules'); await sleep(300);
        await shot(p, '64-donkey-rules');
      }
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    if (/^donkey-tutorial/.test(SCENARIO)) {
      // Follow the Pass-Roun Donkey tutorial from How to play to the end,
      // on a phone (default), a small phone, a phone on its side, or a desktop.
      const size = {
        'donkey-tutorial': { viewport: { width: 390, height: 844 } },
        'donkey-tutorial-small': { viewport: { width: 360, height: 640 } },
        'donkey-tutorial-landscape': { viewport: { width: 844, height: 390 } },
        'donkey-tutorial-wide': { viewport: { width: 1280, height: 820 }, isMobile: false, deviceScaleFactor: 1 }
      }[SCENARIO];
      const p = await open(browser, { ctx: size, seed: 4 });
      await p.tap('[data-rules="donkey"]');
      await sleep(350);
      await shot(p, '70-donkey-how-to-play');
      await p.evaluate(() => {
        const T = CT.UI.tutorials.donkey.prototype;
        const log = window.__tut = [];
        const render = T.render, check = T.check;
        T.render = function () {
          render.call(this);
          const s = this.current();
          log.push({ key: 'L' + (this.index + 1) + '-S' + (this.step + 1), t: performance.now(), reading: this.readingTime(),
            kind: s.next || s.final ? 'read' : s.watch ? 'watch' : 'act', how: s.next || s.final ? 'next' : 'player' });
        };
        T.check = function () {
          const was = this.advancing;
          check.call(this);
          const s = this.current(), last = log[log.length - 1];
          if (!was && this.advancing && s && s.watch && last) {
            last.how = !this.holding ? 'auto' : document.querySelector('.coach-actions:not([hidden]) .btn-primary') ? 'next' : 'held-auto';
          }
        };
      });
      await p.tap('#r-tutorial');
      await sleep(500);
      const seen = [], checks = [], back = {};
      let guard = 0, triedKing = false;
      const state = () => p.evaluate(() => {
        const t = CT.App.tutorial; if (!t) return { done: true };
        const s = t.current(); const v = CT.App.session.view('p0', { events: false });
        const held = !s.next && !s.final && !!document.querySelector('.coach-actions:not([hidden]) .btn-primary');
        const spare = v.hand.filter(c => c.rank !== 'K').map(c => c.id);
        return { done: false, lesson: t.index, step: t.step, next: !!s.next, final: !!s.final, held, phase: v.phase,
          canPass: v.canPass, canDeclare: v.canDeclare, canReact: v.canReact, canCall: v.canCall, spare, king: (v.hand.find(c => c.rank === 'K') || {}).id,
          hand: v.hand.map(c => c.id).join(' '), letters: v.players.map(x => x.letters).join(''), toast: (document.querySelector('#toast.show') || {}).textContent || '' };
      });
      while (guard++ < 900) {
        const st = await state();
        if (st.done) break;
        const key = 'L' + (st.lesson + 1) + '-S' + (st.step + 1);
        if (!seen.includes(key)) { seen.push(key); await sleep(450); await shot(p, '71-dtut-' + key); }
        if (st.final) break;
        // Previous: from the four-of-a-kind step, and from the start of the DONKEY lesson
        const tryBack = { 'L2-S3': 'a', 'L4-S1': 'b' }[key];
        if (tryBack && !back[tryBack] && (st.canDeclare || st.next)) {
          back[tryBack] = true;
          await p.tap('[data-act="prev"]'); await sleep(600);
          const w = await state();
          checks.push('Previous from ' + key + ' → L' + (w.lesson + 1) + '-S' + (w.step + 1) + ' (' + w.phase + ', hand ' + w.hand + ', letters ' + w.letters + ')');
          continue;
        }
        if (st.next || st.held) { await p.tap('.coach-actions [data-act="next"]'); await sleep(300); continue; }
        if (st.canDeclare) { await p.tap('#d-declare', { force: true }); await sleep(300); continue; }
        if (st.canPass) {
          if (!triedKing && st.lesson === 0 && st.king) {
            triedKing = true;
            await p.tap(`.hcard[data-id="${st.king}"]`, { position: { x: 10, y: 24 } }); await sleep(150);
            await p.tap(`.hcard[data-id="${st.king}"]`, { position: { x: 10, y: 24 } }); await sleep(250);
            const after = await state();
            checks.push('Passing a King in lesson 1: still your turn = ' + after.canPass + ', toast = "' + after.toast + '"');
            await shot(p, '72-dtut-keep-kings');
            continue;
          }
          const id = st.spare[0];
          await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 10, y: 24 } }); await sleep(150);
          await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 10, y: 24 } }); await sleep(250);
          continue;
        }
        if (st.canReact) { await sleep(300); try { await p.tap('#d-slap', { timeout: 1500 }); } catch (e) { /* race over */ } await sleep(200); continue; }
        if (st.canCall) { await p.tap('#d-choices [data-call="higher"]'); await sleep(300); continue; }
        await sleep(200);
      }
      const finalText = await p.evaluate(() => document.querySelector('.coach-title').textContent);
      await p.tap('[data-act="home"]');
      await sleep(400);
      const after = await p.evaluate(() => ({ screen: CT.App.screen, tutorial: !!CT.App.tutorial, save: Object.keys(localStorage).some(k => /^cardtable\.save\./.test(k)) }));
      console.log('  steps:', seen.join(' '));
      checks.forEach(c => console.log('  ' + c));
      const notes = await p.evaluate(() => window.__tut.map((e, i, a) => Object.assign({}, e, { shown: a[i + 1] ? Math.round(a[i + 1].t - e.t) : null })));
      notes.filter(n => n.kind === 'watch').forEach(n => console.log('  watch note ' + n.key + ': ' + n.how + ', up ' + n.shown + ' ms, reading time ' + n.reading + ' ms'));
      const rushed = notes.filter(n => (n.how === 'auto' || n.how === 'held-auto') && n.shown != null && n.shown < n.reading);
      console.log('  notes that left before their reading time:', rushed.length ? rushed.map(n => n.key + ' (' + n.shown + '/' + n.reading + ' ms)') : 'none');
      console.log('  final title:', finalText, '· after leaving:', after);
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    if (/^real-burns/.test(SCENARIO)) {
      // Real Burns through the screen: play to a loser, then the penalty round.
      // -lose: you're left holding cards (you call Stop and pick the suit);
      // -win: you go out first and slap a computer player (you tap Next).
      const lose = /lose/.test(SCENARIO);
      const size = /small/.test(SCENARIO) ? { viewport: { width: 360, height: 640 } }
        : /landscape/.test(SCENARIO) ? { viewport: { width: 844, height: 390 } } : { viewport: { width: 390, height: 844 } };
      const tag = SCENARIO;
      const p = await open(browser, { ctx: size, seed: lose ? 13 : 17, speed: 2,
        settings: { format: 2, burns: { opponents: 3, options: { real: 'on' } } } });
      await p.tap('[data-play="burns"]'); await sleep(300);
      await shot(p, tag + '-01-setup');
      await p.tap('#s-deal'); await sleep(250);
      // lay out the hands so the test knows who loses
      await p.evaluate(lose => {
        const s = CT.App.session.state, suit = s.starter.suit;
        let pool = s.deck.concat(...s.players.map(x => x.hand));
        const take = (want, n) => { const out = []; pool = pool.filter(c => { if (out.length < n && want(c)) { out.push(c); return false; } return true; }); return out; };
        s.players.forEach((pl, i) => {
          pl.hand = lose ? (i === 0 ? take(c => c.suit !== suit, 6) : take(c => c.suit === suit, 1))
            : (i === 0 ? take(c => c.suit === suit, 1) : take(() => true, 5));
        });
        s.deck = pool;
      }, lose);
      const st = () => p.evaluate(() => {
        const s = CT.App.session, v = s.view('p0', { events: false });
        const P = v.penalty;
        return { phase: v.phase, canLead: v.canLead, canFollow: v.canFollow, mustDraw: v.mustDraw, mayDraw: v.mayDraw, canTake: v.canTake,
          playable: v.playable, out: v.out, loser: v.loser, canStop: v.canStop, canSuit: v.canSuit, canNext: v.canNext,
          step: P && P.step, turn: P && P.turn, stopReady: !!(P && P.stopFrom != null && s.now() >= P.stopFrom), drawn: P ? P.drawn.length : 0,
          sheet: CT.App.sheet, results: P ? P.results.map(r => [r.by, r.soft, r.hard, r.lucky]) : [] };
      });
      const seen = {};
      const once = async (key, name, wait) => { if (seen[key]) return; seen[key] = true; if (wait) await sleep(wait); await shot(p, tag + '-' + name); };
      let guard = 0, s = await st();
      while (s.sheet !== 'result' && guard++ < 4000) {
        if (s.out.length && !seen.out) await once('out', '02-someone-safe', 500);
        if (s.phase === 'lost') await once('lost', '03-lost', 900);
        if (s.phase === 'penalty') {
          const k = s.turn + ':' + s.step;
          if (s.step === 'shuffle') await once('shuffle' + s.turn, '04-shuffle-t' + s.turn, 700);
          if (s.step === 'suit') await once('suit' + s.turn, '05-suit-t' + s.turn, 300);
          if (s.step === 'draw' && s.drawn >= 2) await once('draw' + s.turn, '06-draw-t' + s.turn, 0);
          if (s.step === 'result') await once('result' + s.turn, '07-result-t' + s.turn, 700);
          if (s.canStop && s.stopReady) { await sleep(900); await p.tap('#pen-stop'); await sleep(300); }
          else if (s.canSuit) { await p.tap('[data-suit="H"]'); await sleep(300); }
          else if (s.canNext) { await sleep(600); await p.tap('#pen-next'); await sleep(300); }
          else await sleep(150);
          void k;
        } else if (s.canLead || s.canFollow) {
          const id = s.playable[0];
          await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 10, y: 24 } }); await sleep(150);
          await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 10, y: 24 } }); await sleep(250);
        } else if (s.mustDraw) { await p.tap('#t-deck'); await sleep(560); }
        else if (s.canTake) { const t = await p.$('[data-take]'); if (t) await t.tap(); await sleep(250); }
        else await sleep(150);
        s = await st();
      }
      await sleep(400);
      await shot(p, tag + '-08-result');
      const end = await p.evaluate(() => {
        const v = CT.App.session.view('p0', { events: false });
        return { loser: v.loser, winners: v.winners, reason: v.winReason, title: (document.querySelector('.sheet.result .wordmark') || {}).textContent,
          why: (document.querySelector('.result-why') || {}).textContent, stats: localStorage.getItem('cardtable.stats.v1'),
          log: CT.App.table.logItems.slice(-8).map(x => x.html.replace(/<[^>]+>/g, '')) };
      });
      console.log('  loser:', end.loser, '· winners:', end.winners, '· reason:', end.reason);
      console.log('  turns:', JSON.stringify(s.results));
      console.log('  result sheet:', end.title, '·', end.why);
      console.log('  stats:', end.stats);
      console.log('  play-by-play ends:', JSON.stringify(end.log));
      await p.tap('#r-home'); await sleep(300);
      console.log('  Back to games →', await p.evaluate(() => CT.App.screen));
      // the next game, at another table: nothing of the penalty round may be left on the screen
      for (const next of ['donkey', 'bull']) {
        await p.tap('[data-play="' + next + '"]'); await sleep(300);
        await p.tap('#s-deal'); await sleep(1800);
        const after = await p.evaluate(() => {
          const root = document.getElementById('screen-table');
          const wrap = root.querySelector('.hand-wrap');
          const cards = [...root.querySelectorAll('.hand .hcard')];
          return { classes: root.className, hand: wrap ? getComputedStyle(wrap).display : 'none found', height: wrap ? Math.round(wrap.getBoundingClientRect().height) : 0,
            cards: cards.length, shown: cards.filter(c => c.getBoundingClientRect().height > 0 && getComputedStyle(c).visibility !== 'hidden').length };
        });
        console.log('  then ' + next + ' → table classes "' + after.classes + '", your hand: display ' + after.hand + ', ' + after.height + ' px tall, ' + after.shown + ' of ' + after.cards + ' cards showing');
        await shot(p, tag + '-09-then-' + next);
        await p.tap('[id$="-menu"]'); await sleep(250);
        await p.tap('#m-home'); await sleep(300);
      }
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    if (/^bull-tutorial/.test(SCENARIO)) {
      // Follow the Bull tutorial from How to play to the end, trying a few wrong
      // moves and Previous on the way, on a phone (default), a small phone, a
      // phone on its side, or a desktop.
      const size = {
        'bull-tutorial': { viewport: { width: 390, height: 844 } },
        'bull-tutorial-small': { viewport: { width: 360, height: 640 } },
        'bull-tutorial-landscape': { viewport: { width: 844, height: 390 } },
        'bull-tutorial-wide': { viewport: { width: 1280, height: 820 }, isMobile: false, deviceScaleFactor: 1 }
      }[SCENARIO];
      const p = await open(browser, { ctx: size, seed: 4 });
      await p.tap('[data-rules="bull"]');
      await sleep(350);
      await shot(p, '90-bull-how-to-play');
      await p.evaluate(() => {
        const T = CT.UI.tutorials.bull.prototype;
        const log = window.__tut = [];
        const render = T.render, check = T.check;
        T.render = function () {
          render.call(this);
          const s = this.current();
          log.push({ key: 'L' + (this.index + 1) + '-S' + (this.step + 1), t: performance.now(), reading: this.readingTime(),
            kind: s.next || s.final ? 'read' : s.watch ? 'watch' : 'act', how: s.next || s.final ? 'next' : 'player' });
        };
        T.check = function () {
          const was = this.advancing;
          check.call(this);
          const s = this.current(), last = log[log.length - 1];
          if (!was && this.advancing && s && s.watch && last) {
            last.how = !this.holding ? 'auto' : document.querySelector('.coach-actions:not([hidden]) .btn-primary') ? 'next' : 'held-auto';
          }
        };
      });
      await p.tap('#r-tutorial');
      await sleep(500);
      const seen = [], checks = [], back = {}, tried = {};
      let guard = 0, bullEarly = false;
      const state = () => p.evaluate(() => {
        const t = CT.App.tutorial; if (!t) return { done: true };
        const s = t.current(); const v = CT.App.session.view('p0', { events: false });
        const held = !s.next && !s.final && !!document.querySelector('.coach-actions:not([hidden]) .btn-primary');
        return { done: false, lesson: t.index, step: t.step, next: !!s.next, final: !!s.final, held, phase: v.phase, act: !s.next && !s.final && !s.watch,
          canPlay: v.canPlay, canBull: v.canBull, rank: v.rank, hand: v.hand.map(c => c.id), selected: CT.App.table.selected.slice(),
          bullShown: !document.getElementById('b-bull').hidden, counts: v.players.map(x => x.handCount).join(' '), pile: v.pileCount,
          toast: (document.querySelector('#toast.show') || {}).textContent || '' };
      });
      // tap cards until exactly these are picked
      const pick = async ids => {
        const st = await state();
        for (const id of st.selected.filter(x => !ids.includes(x)).concat(ids.filter(x => !st.selected.includes(x)))) {
          await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 10, y: 24 } });
          await sleep(160);
        }
      };
      const play = async () => { await p.tap('#b-play'); await sleep(400); };
      while (guard++ < 900) {
        const st = await state();
        if (st.done) break;
        if (st.lesson < 2 && st.bullShown) bullEarly = true;
        const key = 'L' + (st.lesson + 1) + '-S' + (st.step + 1);
        if (!seen.includes(key)) { seen.push(key); await sleep(450); await shot(p, '91-btut-' + key); }
        if (st.final) break;
        // Previous: across lessons from the start of Bluffing, and from Tap Bull! (Dex plays again)
        const tryBack = { 'L2-S1': 'a', 'L3-S3': 'b' }[key];
        if (tryBack && !back[tryBack] && (st.canPlay || st.canBull)) {
          back[tryBack] = true;
          await p.tap('[data-act="prev"]'); await sleep(600);
          const w = await state();
          checks.push('Previous from ' + key + ' → L' + (w.lesson + 1) + '-S' + (w.step + 1) + ' (' + w.phase + ', ' + w.rank + 's next, hand ' + w.hand.join(' ') + ', pile ' + w.pile + ')');
          continue;
        }
        if (st.next || st.held) { await p.tap('.coach-actions [data-act="next"]'); await sleep(300); continue; }
        if (!st.act) { await sleep(200); continue; }
        if (st.canBull && st.lesson === 2) {
          await p.tap('#b-bull'); await sleep(300);
          continue;
        }
        if (st.canPlay) {
          if (st.lesson === 0) {
            if (!tried.one) {
              tried.one = true;
              await pick(['AS']); await play();
              const a = await state();
              checks.push('One Ace in lesson 1: still your turn = ' + a.canPlay + ', toast = "' + a.toast + '"');
              await shot(p, '92-btut-both-aces');
              continue;
            }
            await pick(['AS', 'AH']); await play();
          } else if (st.lesson === 1) {
            if (!tried.three) {
              tried.three = true;
              await pick(st.hand.slice(0, 3)); await play();
              const a = await state();
              checks.push('Three cards as a bluff: still your turn = ' + a.canPlay + ', toast = "' + a.toast + '"');
              continue;
            }
            await pick(['JC']); await play();
          } else if (st.lesson === 3) {
            if (!tried.bluff) {
              tried.bluff = true;
              await pick(['9C', '4D']); await play();
              const a = await state();
              checks.push('A 9 and a 4 in lesson 4: still your turn = ' + a.canPlay + ', toast = "' + a.toast + '"');
              await shot(p, '93-btut-no-bluffing');
              continue;
            }
            await pick(['9C', '9H']); await play();
          } else {
            await pick(st.hand.slice()); await play();
          }
          continue;
        }
        await sleep(200);
      }
      const end = await state();
      const finalText = await p.evaluate(() => document.querySelector('.coach-title').textContent + ' · ' + document.querySelector('.coach-text').textContent);
      checks.push('Bull! button shown in lessons 1–2 = ' + bullEarly);
      checks.push('At the end: ' + end.phase + ', cards ' + end.counts);
      await p.tap('[data-act="play"]');
      await sleep(400);
      const after = await p.evaluate(() => ({ screen: CT.App.screen, setup: (document.querySelector('#screen-setup .wordmark') || {}).textContent,
        tutorial: !!CT.App.tutorial, save: Object.keys(localStorage).some(k => /^cardtable\.save\./.test(k)), stats: localStorage.getItem('cardtable.stats.v1') }));
      console.log('  steps:', seen.join(' '));
      checks.forEach(c => console.log('  ' + c));
      const notes = await p.evaluate(() => window.__tut.map((e, i, a) => Object.assign({}, e, { shown: a[i + 1] ? Math.round(a[i + 1].t - e.t) : null })));
      notes.filter(n => n.kind === 'watch').forEach(n => console.log('  watch note ' + n.key + ': ' + n.how + ', up ' + n.shown + ' ms, reading time ' + n.reading + ' ms'));
      const rushed = notes.filter(n => (n.how === 'auto' || n.how === 'held-auto') && n.shown != null && n.shown < n.reading);
      console.log('  notes that left before their reading time:', rushed.length ? rushed.map(n => n.key + ' (' + n.shown + '/' + n.reading + ' ms)') : 'none');
      console.log('  final:', finalText);
      console.log('  Play Bull →', after);
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    if (/^stripme-tutorial/.test(SCENARIO)) {
      // Follow the Strip-Me tutorial from How to play to the end, trying a wrong move
      // and Previous on the way, on a phone (default), a small phone, a phone on its
      // side, or a desktop. Auto was left on in a real game: the lessons start without it.
      const size = {
        'stripme-tutorial': { viewport: { width: 390, height: 844 } },
        'stripme-tutorial-small': { viewport: { width: 360, height: 640 } },
        'stripme-tutorial-landscape': { viewport: { width: 844, height: 390 } },
        'stripme-tutorial-wide': { viewport: { width: 1280, height: 820 }, isMobile: false, deviceScaleFactor: 1 }
      }[SCENARIO];
      const tag = SCENARIO;
      const p = await open(browser, { ctx: size, seed: 4, storage: { 'cardtable.stripme.auto': true } });
      await p.tap('[data-rules="stripme"]');
      await sleep(350);
      await shot(p, tag + '-00-how-to-play');
      await p.evaluate(() => {
        const T = CT.UI.tutorials.stripme.prototype;
        const log = window.__tut = [];
        const render = T.render, check = T.check;
        T.render = function () {
          render.call(this);
          const s = this.current();
          log.push({ key: 'L' + (this.index + 1) + '-S' + (this.step + 1), t: performance.now(), reading: this.readingTime(),
            kind: s.next || s.final ? 'read' : s.watch ? 'watch' : 'act', how: s.next || s.final ? 'next' : 'player' });
        };
        T.check = function () {
          const was = this.advancing;
          check.call(this);
          const s = this.current(), last = log[log.length - 1];
          if (!was && this.advancing && s && s.watch && last) {
            last.how = !this.holding ? 'auto' : document.querySelector('.coach-actions:not([hidden]) .btn-primary') ? 'next' : 'held-auto';
          }
        };
      });
      await p.tap('#r-tutorial');
      await sleep(500);
      const seen = [], checks = [], back = {}, tried = {};
      let guard = 0, acted = {};
      const state = () => p.evaluate(() => {
        const t = CT.App.tutorial; if (!t) return { done: true };
        const s = t.current(); const v = CT.App.session.view('p0', { events: false });
        const held = !s.next && !s.final && !!document.querySelector('.coach-actions:not([hidden]) .btn-primary');
        return { done: false, lesson: t.index, step: t.step, next: !!s.next, final: !!s.final, held, act: !s.next && !s.final && !s.watch, watch: !!s.watch,
          phase: v.phase, turn: v.turn, owe: v.owe, canPlay: v.canPlay, counts: v.players.map(x => x.count).join(' '), pile: v.pileCount,
          lost: v.players.map(x => x.lost).join(' '), auto: CT.App.table.auto, shuffleOff: document.getElementById('s-shuffle').disabled,
          toast: (document.querySelector('#toast.show') || {}).textContent || '' };
      });
      while (guard++ < 900) {
        const st = await state();
        if (st.done) break;
        const key = 'L' + (st.lesson + 1) + '-S' + (st.step + 1);
        if (!seen.includes(key)) {
          seen.push(key);
          if (key === 'L1-S4' && st.turn === 'p1') {
            // watching Mia: tapping your deck now only gets a reminder
            const covered = await p.tap('#s-deck', { timeout: 1000 }).then(() => false, () => true); await sleep(200);
            const w = await state();
            checks.push('tapping your deck on Mia’s turn: ' + (covered ? 'the note is over it here' : '"' + w.toast + '", decks still ' + w.counts));
          }
          await sleep(450); await shot(p, tag + '-' + key);
          if (key === 'L1-S1') checks.push('Auto at the start of the tutorial: ' + st.auto + ' (left on in a real game)');
          if (key === 'L5-S1') checks.push('Auto in the last lesson, after switching it on in lesson 4: ' + st.auto);
        }
        if (st.final) break;
        // Previous: across lessons from the start of lesson 2, and in the middle of paying in lesson 3
        const tryBack = { 'L2-S1': 'a', 'L3-S3': 'b' }[key];
        if (tryBack && !back[tryBack] && st.canPlay) {
          back[tryBack] = true;
          await p.tap('[data-act="prev"]'); await sleep(600);
          acted = {};
          const w = await state();
          checks.push('Previous from ' + key + ' → L' + (w.lesson + 1) + '-S' + (w.step + 1) + ' (decks ' + w.counts + ', pile ' + w.pile + ', ' + (w.owe ? 'you owe ' + w.owe : 'nothing owed') + ')');
          continue;
        }
        if (st.next || st.held) { await p.tap('.coach-actions [data-act="next"]'); await sleep(300); continue; }
        if (!st.act) { await sleep(200); continue; }
        // one tap a step, as a person would (the step moves on a moment later)
        if (acted[key]) { await sleep(150); continue; }
        if (key === 'L4-S1') { acted[key] = 1; await p.tap('#s-shuffle'); await sleep(300); continue; }
        if (key === 'L4-S4') { acted[key] = 1; await p.tap('#s-auto'); await sleep(300); continue; }
        if (st.canPlay) {
          if (st.lesson === 0 && !tried.shuffle) { tried.shuffle = true; checks.push('lesson 1: Shuffle button disabled = ' + st.shuffleOff); }
          acted[key] = 1; await p.tap('#s-deck'); await sleep(300); continue;
        }
        await sleep(200);
      }
      const end = await state();
      const finalText = await p.evaluate(() => document.querySelector('.coach-title').textContent + ' · ' + document.querySelector('.coach-text').textContent);
      checks.push('At the end: ' + end.phase + ', decks ' + end.counts + ', garments lost ' + end.lost);
      await p.tap('[data-act="play"]');
      await sleep(400);
      const after = await p.evaluate(() => ({ screen: CT.App.screen, setup: (document.querySelector('#screen-setup .wordmark') || {}).textContent,
        tutorial: !!CT.App.tutorial, save: Object.keys(localStorage).some(k => /^cardtable\.save\./.test(k)), stats: localStorage.getItem('cardtable.stats.v1'),
        auto: localStorage.getItem('cardtable.stripme.auto') }));
      console.log('  steps:', seen.join(' '));
      checks.forEach(c => console.log('  ' + c));
      const notes = await p.evaluate(() => window.__tut.map((e, i, a) => Object.assign({}, e, { shown: a[i + 1] ? Math.round(a[i + 1].t - e.t) : null })));
      notes.filter(n => n.kind === 'watch').forEach(n => console.log('  watch note ' + n.key + ': ' + n.how + ', up ' + n.shown + ' ms, reading time ' + n.reading + ' ms'));
      const rushed = notes.filter(n => (n.how === 'auto' || n.how === 'held-auto') && n.shown != null && n.shown < n.reading);
      console.log('  notes that left before their reading time:', rushed.length ? rushed.map(n => n.key + ' (' + n.shown + '/' + n.reading + ' ms)') : 'none');
      console.log('  final:', finalText);
      console.log('  Play Strip-Me →', after);
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    if (/^bull(-small|-landscape|-six)?(-lies)?$/.test(SCENARIO)) {
      // A game of Bull through the screen: playing true cards and bluffs, calling Bull, big hands.
      // -lies: with bluffs nobody calls revealed (a rule choice).
      const lies = /-lies$/.test(SCENARIO);
      const base = SCENARIO.replace(/-lies$/, '');
      const size = {
        'bull': { viewport: { width: 390, height: 844 } },
        'bull-small': { viewport: { width: 360, height: 640 } },
        'bull-landscape': { viewport: { width: 844, height: 390 } },
        'bull-six': { viewport: { width: 390, height: 844 } }
      }[base];
      const players = base === 'bull-six' ? 6 : base === 'bull-small' ? 3 : 4;
      const tag = SCENARIO;
      const p = await open(browser, { ctx: size, seed: 41, speed: 2,
        settings: { format: 2, bull: { opponents: players - 1, options: lies ? { lies: 'shown' } : {} } } });
      await shot(p, tag + '-01-home');
      await p.tap('[data-play="bull"]');
      await sleep(300);
      await shot(p, tag + '-02-setup');
      await p.tap('#s-deal');
      await sleep(250);
      const look = () => p.evaluate(() => {
        const s = CT.App.session; if (!s) return null;
        const me = CT.App.table.me;
        const v = s.view(me, { events: false });
        return { phase: v.phase, turn: v.turn, me: me, rank: v.rank, canPlay: v.canPlay, canBull: v.canBull, openAt: v.openAt, now: s.now(),
          hand: v.hand.map(c => c.id), handRanks: v.hand.map(c => c.rank), last: v.last, reveal: v.reveal, sheet: CT.App.sheet, pile: v.pileCount,
          two: document.getElementById('b-handwrap').classList.contains('two'), exposed: !document.getElementById('b-exposed').hidden };
      });
      const shots = {};
      const once = async (key, name, wait) => { if (shots[key]) return; shots[key] = 1; if (wait) await sleep(wait); await shot(p, tag + '-' + name); };
      let guard = 0, v = await look(), myPlays = 0, myBluffs = 0, myCalls = 0, sawTwoRows = false;
      const checks = [];
      while (v && v.phase !== 'over' && guard++ < 8000) {
        if (v.two) sawTwoRows = true;
        if (v.phase === 'dealing') await once('deal', '03-dealing', 500);
        if (v.phase === 'reveal') await once(v.reveal.lie ? 'lie' : 'true', v.reveal.lie ? '08-reveal-bluff' : '09-reveal-true', 900);
        if (v.phase === 'lastcall') await once('last', '10-last-call', 200);
        if (v.exposed) await once('exposed', '14-bluff-revealed', 350);
        if (v.canBull && v.last && v.last.n >= 2 && myCalls < 3 && Math.random() < 0.5) {
          await once('bullbtn', '06-bull-button', 0);
          try { await p.tap('#b-bull', { timeout: 1500 }); myCalls++; } catch (e) { /* the moment passed */ }
          await sleep(300);
        } else if (v.canPlay && v.now >= (v.openAt || 0)) {
          await once('turn', '04-your-turn', 200);
          const want = v.hand.filter((id, i) => v.handRanks[i] === v.rank);
          let pick = want.slice(0, 4);
          if (!pick.length) { pick = [v.hand[0]]; myBluffs++; }
          else if (Math.random() < 0.3 && v.hand.length > pick.length + 1 && pick.length < 4) { pick.push(v.hand.find(id => !pick.includes(id))); myBluffs++; }
          if (want.length && Math.random() < 0.5) await p.tap('#b-pick');
          else for (const id of pick) { await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 8, y: 20 } }); await sleep(90); }
          await sleep(120);
          await once('sel', '05-selected', 0);
          try { await p.tap('#b-play', { timeout: 2500 }); myPlays++; } catch (e) { /* waiting */ }
          await sleep(250);
        } else {
          if (v.phase === 'play' && v.turn !== v.me && v.last) await once('others', '07-others-turn', 300);
          await sleep(100);
        }
        v = await look();
      }
      if (!v || v.phase !== 'over') throw new Error('Bull game did not finish');
      const end = await p.evaluate(() => {
        const st = CT.App.session.state;
        return { plays: st.plays, winner: st.winners[0], calls: st.events.filter(e => e.type === 'bull').length, counts: st.players.map(x => x.hand.length),
          revealed: st.events.filter(e => e.type === 'lieExposed').length, revealedAtEnd: st.events.some(e => e.type === 'lieExposed' && e.final) };
      });
      console.log('  game over:', JSON.stringify(end), '· you played', myPlays, 'times (' + myBluffs + ' with a bluff), called Bull', myCalls, 'times · two-row hand seen:', sawTwoRows);
      await sleep(2800);
      await shot(p, tag + '-11-result');
      await p.tap('#r-table'); await sleep(300);
      await p.tap('#b-menu'); await sleep(300);
      await p.tap('#m-log'); await sleep(300);
      await shot(p, tag + '-12-log');
      await p.tap('[data-close]'); await sleep(200);
      await p.tap('#b-menu'); await sleep(200);
      await p.tap('#m-rules'); await sleep(300);
      await shot(p, tag + '-13-rules');
      checks.forEach(c => console.log('  ' + c));
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    if (SCENARIO === 'online-real') {
      // Real Burns through the game server: three phones and a computer player,
      // the host switches it on in the lobby, then the game and the penalty round.
      const server = process.env.SERVER || 'ws://127.0.0.1:8787';
      const storage = { 'cardtable.server': server };
      const names = ['Odane', 'Tess', 'Ravi'];
      const pages = [];
      for (let i = 0; i < names.length; i++) pages.push(await open(browser, { ctx: { viewport: { width: 390, height: 844 } }, seed: 51 + i, storage }));
      const host = pages[0];
      await host.tap('[data-online="create"]'); await sleep(300);
      await host.tap('#overlay [data-mode="burns"]');
      await host.fill('#o-name', names[0]);
      await host.tap('#o-go');
      await host.waitForSelector('.room-code', { timeout: 10000 });
      const code = (await host.textContent('.room-code')).trim();
      for (let i = 1; i < pages.length; i++) {
        await pages[i].tap('[data-online="join"]'); await sleep(300);
        await pages[i].fill('#o-code', code);
        await pages[i].fill('#o-name', names[i]);
        await pages[i].tap('#o-go');
        await pages[i].waitForSelector('.room-code', { timeout: 10000 });
      }
      await sleep(500);
      await host.tap('[data-l-size="4"]'); await sleep(300);
      await host.tap('[data-l-opt="real"][data-val="on"]'); await sleep(500);
      await shot(host, 'or-01-lobby-host');
      await shot(pages[1], 'or-02-lobby-guest');
      const guestSees = await pages[1].evaluate(() => CT.App.online.room.options.real);
      await host.tap('#l-start');
      for (const p of pages) await p.waitForSelector('#screen-table:not([hidden])', { timeout: 10000 });
      const look = p => p.evaluate(() => {
        const s = CT.App.session;
        if (!s || !s.remote) return { none: true, sheet: CT.App.sheet };
        const v = s.view(s.me, { events: false }), P = v.penalty;
        return { me: s.me, phase: v.phase, sheet: CT.App.sheet, canLead: v.canLead, canFollow: v.canFollow, mustDraw: v.mustDraw, mayDraw: v.mayDraw,
          canTake: v.canTake, playable: v.playable, canStop: v.canStop, canSuit: v.canSuit, canNext: v.canNext, loser: v.loser, out: v.out,
          step: P && P.step, turn: P && P.turn, stopReady: !!(P && P.stopFrom != null && s.now() >= P.stopFrom) };
      });
      const busy = new Map(), shots = {};
      const act = async (p, i, v) => {
        if (v.none || v.phase === 'over' || v.sheet || busy.get(p) > Date.now()) return;
        try {
          if (v.phase === 'penalty') {
            const k = v.turn + v.step;
            if (!shots[i + k] && (v.canStop || v.canSuit || v.canNext || (v.step === 'draw' && i === 0))) { shots[i + k] = 1; await shot(p, 'or-p' + i + '-t' + v.turn + '-' + v.step); }
            if (v.canStop && v.stopReady) { await sleep(400); await p.tap('#pen-stop', { timeout: 1500 }); busy.set(p, Date.now() + 800); }
            else if (v.canSuit) { await p.tap('[data-suit="S"]', { timeout: 1500 }); busy.set(p, Date.now() + 800); }
            else if (v.canNext) { await sleep(500); await p.tap('#pen-next', { timeout: 1500 }); busy.set(p, Date.now() + 800); }
          } else if ((v.canLead || v.canFollow) && v.playable.length) {
            const id = v.playable[Math.floor(Math.random() * v.playable.length)];
            await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 10, y: 24 }, timeout: 1500 }); await sleep(140);
            await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 10, y: 24 }, timeout: 1500 }); busy.set(p, Date.now() + 500);
          } else if (v.mustDraw) { await p.tap('#t-deck', { timeout: 1500 }); busy.set(p, Date.now() + 650); }
          else if (v.canTake) { const t = await p.$('[data-take]'); if (t) await t.tap(); busy.set(p, Date.now() + 500); }
        } catch (e) { /* the moment passed */ }
      };
      const start = Date.now();
      let guard = 0, vs = [], sawLost = false;
      while (guard++ < 30000 && Date.now() - start < 9 * 60000) {
        vs = [];
        for (const p of pages) vs.push(await look(p));
        if (vs.every(v => v.none || v.phase === 'over')) break;
        if (!sawLost && vs[0].phase === 'lost') { sawLost = true; for (let i = 0; i < 3; i++) await shot(pages[i], 'or-lost-p' + i); }
        for (let i = 0; i < pages.length; i++) await act(pages[i], i, vs[i]);
        await sleep(40);
      }
      await sleep(3200);
      const ends = await Promise.all(pages.map(p => p.evaluate(() => ({ sheet: CT.App.sheet, title: (document.querySelector('.sheet.result .wordmark') || {}).textContent,
        why: (document.querySelector('.result-why') || {}).textContent }))));
      for (let i = 0; i < 3; i++) await shot(pages[i], 'or-end-p' + i);
      console.log('  guest sees Real Burns on in the lobby:', guestSees);
      console.log('  game finished in', Math.round((Date.now() - start) / 1000), 's · loser', vs[0].loser, '· out', JSON.stringify(vs[0].out));
      ends.forEach((e, i) => console.log('  phone ' + i + ': ' + e.sheet + ' · ' + e.title + ' · ' + e.why));
      const errors = [].concat(...pages.map(p => p.errors));
      console.log('  errors:', errors.length ? errors : 'none');
    }

    if (SCENARIO === 'online' || SCENARIO === 'online-burns' || SCENARIO === 'online-bull') {
      // Phones playing together through the game server (run it locally: cd server && npm run dev).
      const burns = SCENARIO === 'online-burns';
      const bull = SCENARIO === 'online-bull';
      const server = process.env.SERVER || 'ws://127.0.0.1:8787';
      const phone = { viewport: { width: 390, height: 844 } };
      const storage = { 'cardtable.server': server };
      const names = burns || bull ? ['Odane', 'Tess', 'Ravi'] : ['Odane', 'Tess'];
      const pages = [];
      for (let i = 0; i < names.length; i++) pages.push(await open(browser, { ctx: phone, seed: 31 + i, storage }));
      const [host, guest] = pages;
      const tag = burns ? 'ob' : bull ? 'oB' : 'od';
      const checks = [];
      const info = p => p.evaluate(() => {
        const o = CT.App.online;
        return { screen: CT.App.screen, sheet: CT.App.sheet, status: o.conn ? o.conn.status : 'none', code: o.room && o.room.code,
          phase: o.room && o.room.phase, host: o.isHost(), members: o.room ? o.room.members.map(m => m.name + (m.connected ? '' : ' (away)') + (m.computer ? ' (computer)' : '')) : [],
          bar: !document.getElementById('net-bar').hidden, game: CT.App.session && CT.App.session.remote ? CT.App.session.game : null };
      });
      await shot(host, tag + '-01-home');
      // the host creates a room
      await host.tap('[data-online="create"]'); await sleep(300);
      await host.tap('#overlay [data-mode="' + (burns ? 'burns' : bull ? 'bull' : 'donkey') + '"]');
      await host.fill('#o-name', names[0]);
      await shot(host, tag + '-02-create');
      await host.tap('#o-go');
      await host.waitForSelector('.room-code', { timeout: 10000 });
      const code = (await host.textContent('.room-code')).trim();
      checks.push('room created: ' + code);
      await sleep(300);
      await shot(host, tag + '-03-lobby-host');
      // friends join: one by typing the code, one with the invite link
      for (let i = 1; i < pages.length; i++) {
        const p = pages[i];
        if (i === 2) {
          await p.goto('file://' + wrapperPath + '?room=' + code, { waitUntil: 'domcontentloaded' }); await sleep(800);
          checks.push('invite link opens the join form with the code: ' + (await p.inputValue('#o-code')));
        } else {
          await p.tap('[data-online="join"]'); await sleep(300);
          await p.fill('#o-code', code.toLowerCase());
        }
        await p.fill('#o-name', names[i]);
        if (i === 1) await shot(p, tag + '-04-join');
        await p.tap('#o-go');
        await p.waitForSelector('.room-code', { timeout: 10000 });
      }
      await sleep(600);
      await shot(guest, tag + '-05-lobby-guest');
      await shot(host, tag + '-06-lobby-host-full');
      checks.push('lobby (host): ' + JSON.stringify((await info(host)).members) + ' · guest sees host = ' + (await info(guest)).host);
      if (burns || bull) {
        await host.tap('[data-l-size="4"]'); await sleep(400);
        checks.push('host set 4 seats; guest sees ' + await guest.evaluate(() => CT.App.online.room.size) + ' seats');
      }
      // start
      await host.tap('#l-start');
      for (const p of pages) await p.waitForSelector('#screen-table:not([hidden])', { timeout: 10000 });
      await sleep(900);
      await shot(host, tag + '-07-table-host');
      await shot(guest, tag + '-08-table-guest');
      const seatsSeen = await Promise.all(pages.map(p => p.evaluate(() => { const s = CT.App.session; const v = s.view(s.me, { events: false }); return s.me + ':' + v.players.map(x => x.name + (x.isBot ? '*' : '')).join(','); })));
      checks.push('seats as each phone sees them: ' + seatsSeen.join(' | '));

      // play every phone's seat by tapping, as people would
      const look = p => p.evaluate(() => {
        const s = CT.App.session;
        if (!s || !s.remote) return { none: true, screen: CT.App.screen, sheet: CT.App.sheet };
        const v = s.view(s.me, { events: false });
        const out = { phase: v.phase, sheet: CT.App.sheet, me: s.me, mode: v.mode };
        if (v.mode === 'donkey') {
          const n = {}; v.hand.forEach(c => { n[c.rank] = (n[c.rank] || 0) + 1; });
          if (v.canPass) { const min = Math.min(...v.hand.map(c => n[c.rank])); out.pick = v.hand.filter(c => n[c.rank] === min)[0].id; }
          const d = v.tiebreak && v.tiebreak.duel;
          Object.assign(out, { canPass: v.canPass, canDeclare: v.canDeclare, canReact: v.canReact, canChallenge: v.canChallenge, canCall: v.canCall,
            call: d && d.myCard ? (CT.rankValue(d.myCard.rank, true) >= 7 ? 'higher' : 'lower') : null });
        } else if (v.mode === 'bull') {
          Object.assign(out, { canPlay: v.canPlay, canBull: v.canBull, open: v.openAt == null || s.now() >= v.openAt, last: v.last,
            want: v.hand.filter(c => c.rank === v.rank).map(c => c.id).slice(0, 4), any: v.hand.length ? v.hand[0].id : null });
        } else {
          Object.assign(out, { canLead: v.canLead, canFollow: v.canFollow, mustDraw: v.mustDraw, mayDraw: v.mayDraw, canTake: v.canTake, playable: v.playable });
        }
        return out;
      });
      const busy = new Map();
      const act = async (p, v) => {
        if (v.none || v.phase === 'over' || v.sheet) return;
        if (busy.get(p) > Date.now()) return;
        try {
          if (v.mode === 'donkey') {
            if (v.canDeclare) { await p.tap('#d-declare', { timeout: 1500 }); busy.set(p, Date.now() + 500); }
            else if (v.canReact) { await sleep(150 + Math.random() * 350); await p.tap('#d-slap', { timeout: 1500 }); busy.set(p, Date.now() + 500); }
            else if (v.canPass) {
              await p.tap(`.hcard[data-id="${v.pick}"]`, { position: { x: 10, y: 24 }, timeout: 1500 }); await sleep(120);
              await p.tap(`.hcard[data-id="${v.pick}"]`, { position: { x: 10, y: 24 }, timeout: 1500 }); busy.set(p, Date.now() + 600);
            } else if (v.canChallenge) { await p.tap('#d-choices button', { timeout: 1500 }); busy.set(p, Date.now() + 600); }
            else if (v.canCall) { await p.tap(`#d-choices [data-call="${v.call}"]`, { timeout: 1500 }); busy.set(p, Date.now() + 600); }
          } else if (v.mode === 'bull') {
            if (v.canBull && v.last && v.last.n >= 3 && Math.random() < 0.5) { await p.tap('#b-bull', { timeout: 1500 }); busy.set(p, Date.now() + 800); }
            else if (v.canPlay && v.open) {
              const pick = v.want.length ? v.want : [v.any];
              for (const id of pick) { await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 8, y: 20 }, timeout: 1500 }); await sleep(80); }
              await p.tap('#b-play', { timeout: 2500 }); busy.set(p, Date.now() + 700);
            }
          } else {
            if ((v.canLead || v.canFollow) && v.playable.length && !(v.mayDraw && Math.random() < 0.2)) {
              const id = v.playable[Math.floor(Math.random() * v.playable.length)];
              await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 10, y: 24 }, timeout: 1500 }); await sleep(140);
              await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 10, y: 24 }, timeout: 1500 }); busy.set(p, Date.now() + 500);
            } else if (v.mustDraw || v.mayDraw) { await p.tap('#t-deck', { timeout: 1500 }); busy.set(p, Date.now() + 700); }
            else if (v.canTake) { const t = await p.$('[data-take]'); if (t) await t.tap(); busy.set(p, Date.now() + 500); }
          }
        } catch (e) { /* the moment passed; look again */ }
      };
      const playUntilOver = async (label, during) => {
        const start = Date.now();
        let guard = 0;
        while (guard++ < 20000 && Date.now() - start < 12 * 60000) {
          const vs = [];
          for (const p of pages) vs.push(await look(p));
          if (vs.every(v => v.none || v.phase === 'over')) return Date.now() - start;
          if (during) await during(vs, Date.now() - start);
          for (let i = 0; i < pages.length; i++) await act(pages[i], vs[i]);
          await sleep(40);
        }
        throw new Error(label + ': the game did not finish');
      };

      // part way through, one phone loses its connection for a while
      let dropped = false, back = false;
      const ms1 = await playUntilOver('game 1', async (vs, t) => {
        if (!dropped && t > 15000 && vs[1].phase && vs[1].phase !== 'over') {
          dropped = true;
          await guest.context().setOffline(true);
          await sleep(21000);
          const h = await info(host), g = await info(guest);
          checks.push('guest offline 21 s → host sees ' + JSON.stringify(h.members) + '; guest bar shown = ' + g.bar + ', status = ' + g.status);
          await shot(guest, tag + '-09-guest-offline');
          await guest.context().setOffline(false);
        } else if (dropped && !back) {
          const g = await info(guest);
          if (g.status === 'open') {
            back = true;
            await sleep(600);
            const h = await info(host);
            checks.push('guest back → status ' + g.status + ', bar ' + g.bar + ', host sees ' + JSON.stringify(h.members));
            await shot(guest, tag + '-10-guest-back');
          }
        }
      });
      checks.push('game 1 finished in ' + Math.round(ms1 / 1000) + ' s');
      await sleep(3200);
      await shot(host, tag + '-11-result-host');
      await shot(guest, tag + '-12-result-guest');
      checks.push('result sheets: host ' + (await info(host)).sheet + ' with Play again = ' + !!(await host.$('#r-again')) +
        ' · guest ' + (await info(guest)).sheet + ' waiting = ' + JSON.stringify(await guest.evaluate(() => (document.getElementById('r-wait') || {}).textContent || '')));
      // play again: everyone gets a new game
      await host.tap('#r-again');
      await sleep(1500);
      const g2 = await Promise.all(pages.map(p => info(p)));
      checks.push('play again → ' + g2.map(x => x.screen + '/game ' + x.game + (x.sheet ? '/' + x.sheet : '')).join(' | '));
      // the host's app reloads mid-game (an update): straight back in
      await sleep(2500);
      await host.reload({ waitUntil: 'domcontentloaded' });
      await host.waitForSelector('#screen-table:not([hidden])', { timeout: 15000 });
      await sleep(800);
      checks.push('host reloaded → ' + JSON.stringify(await info(host)));
      await shot(host, tag + '-13-host-after-reload');
      // a guest leaves from the menu; the computer takes their seat
      const leaver = pages[pages.length - 1];
      await leaver.tap(burns ? '#t-menu' : bull ? '#b-menu' : '#d-menu'); await sleep(300);
      await shot(leaver, tag + '-14-menu');
      await leaver.tap('#m-leave'); await sleep(300);
      await shot(leaver, tag + '-15-leave-confirm');
      await leaver.tap('#o-leave'); await sleep(800);
      checks.push('guest left → guest screen ' + (await info(leaver)).screen + '; host sees ' + JSON.stringify((await info(host)).members));
      const ms2 = await playUntilOver('game 2');
      checks.push('game 2 finished in ' + Math.round(ms2 / 1000) + ' s');
      await sleep(3200);
      // back to the room, then leave
      await host.tap('#r-lobby'); await sleep(800);
      await shot(host, tag + '-16-back-in-lobby');
      checks.push('back to the room → ' + JSON.stringify(await info(host)));
      await host.tap('#l-back'); await sleep(300);
      if (await host.$('#o-leave')) await host.tap('#o-leave');
      await sleep(600);
      checks.push('host left → ' + (await info(host)).screen);
      await shot(host, tag + '-17-home-after');
      checks.forEach(c => console.log('  ' + c));
      // the browser's own complaints while a phone was offline on purpose are expected
      const errors = [].concat(...pages.map(p => p.errors)).filter(e => !/ERR_INTERNET_DISCONNECTED/.test(e));
      console.log('  errors:', errors.length ? errors : 'none');
    }

    if (SCENARIO === 'online-chat') {
      // Chat and quick reactions in a room, with three phones of different sizes: in the
      // lobby, then at a Bull table. Run the game server locally (cd server && npm run dev).
      const server = process.env.SERVER || 'ws://127.0.0.1:8787';
      const storage = { 'cardtable.server': server };
      const host = await open(browser, { ctx: { viewport: { width: 390, height: 844 } }, seed: 51, storage });
      const tess = await open(browser, { ctx: { viewport: { width: 360, height: 640 } }, seed: 52, storage });
      const ravi = await open(browser, { ctx: { viewport: { width: 844, height: 390 } }, seed: 53, storage });
      const pages = [host, tess, ravi], names = ['Odane', 'Tess', 'Ravi'];
      const tag = 'oc';
      const checks = [];
      await host.tap('[data-online="create"]'); await sleep(300);
      await host.tap('#overlay [data-mode="bull"]');
      await host.fill('#o-name', names[0]);
      await host.tap('#o-go');
      await host.waitForSelector('.room-code', { timeout: 10000 });
      const code = (await host.textContent('.room-code')).trim();
      for (const [i, p] of [[1, tess], [2, ravi]]) {
        await p.tap('[data-online="join"]'); await sleep(300);
        await p.fill('#o-code', code);
        await p.fill('#o-name', names[i]);
        await p.tap('#o-go');
        await p.waitForSelector('.room-code', { timeout: 10000 });
      }
      await sleep(700);
      const social = p => p.evaluate(() => {
        const s = CT.App.online.social;
        const btn = document.querySelector('.chat-btn');
        const pops = [...document.querySelectorAll('#rx-layer .rxpop')].map(e => e.querySelector('svg').getAttribute('class').replace('rx rx-', '') + (e.classList.contains('named') ? '(top)' : ''));
        const bubbles = [...document.querySelectorAll('#rx-layer .chat-pop')].map(e => e.textContent);
        return { unread: s.unread, badge: btn ? (btn.querySelector('.chat-badge').hidden ? '' : btn.querySelector('.chat-badge').textContent) : 'no button',
          open: s.isOpen, lines: s.lines.map(l => l.sys ? '(' + l.text + ')' : l.name + ': ' + l.text), pops, bubbles, screen: CT.App.screen,
          toast: (document.querySelector('#toast.show') || {}).textContent || '' };
      });
      const send = async (p, text) => {
        if (!(await social(p)).open) { await p.tap('.chat-btn'); await sleep(350); }
        await p.fill('#chat-input', text);
        await p.tap('#chat-send'); await sleep(150);
      };
      const react = async (p, kind) => {
        if (!(await social(p)).open) { await p.tap('.chat-btn'); await sleep(350); }
        await p.tap('.chat-rx [data-rx="' + kind + '"]');
      };
      // the lobby: the chat starts empty
      await host.tap('#l-chat'); await sleep(400);
      await shot(host, tag + '-01-lobby-chat-empty');
      await send(host, 'Hi all! Ready for some Bull?');
      await sleep(500);
      await shot(host, tag + '-02-lobby-host-sent');
      const t1 = await social(tess);
      checks.push('host says hi → Tess: badge ' + t1.badge + ', pop-up ' + JSON.stringify(t1.bubbles) + ' · host sees ' + JSON.stringify((await social(host)).lines));
      await shot(tess, tag + '-03-lobby-tess-popup');
      await host.tap('#chat-close'); await sleep(200);
      // a reaction from Tess, seen by her name on the others' screens
      await react(tess, 'laugh');
      await sleep(450);
      await shot(host, tag + '-04-lobby-host-sees-laugh');
      checks.push('Tess laughs → panel closed on her phone: ' + !(await social(tess)).open + ' · host sees ' + JSON.stringify((await social(host)).pops) + ', Ravi sees ' + JSON.stringify((await social(ravi)).pops));
      // Tess reads and answers
      await tess.tap('#l-chat'); await sleep(400);
      checks.push('Tess opens the chat → badge "' + (await social(tess)).badge + '"');
      await send(tess, 'Let’s go! 😄');
      await sleep(300);
      await shot(tess, tag + '-05-lobby-tess-chat');
      await tess.tap('#chat-close'); await sleep(200);
      // the game
      await host.tap('[data-l-size="3"]'); await sleep(400);
      await host.tap('#l-start');
      for (const p of pages) await p.waitForSelector('#screen-table:not([hidden])', { timeout: 10000 });
      await sleep(1200);
      const bars = await Promise.all(pages.map(p => p.evaluate(() => {
        const bar = document.querySelector('#screen-table .topbar');
        return { button: !!bar.querySelector('.chat-btn'), fits: bar.scrollWidth <= bar.clientWidth + 1, wordmark: getComputedStyle(bar.querySelector('.wordmark')).display !== 'none' };
      })));
      checks.push('table top bars (phone, small, landscape): ' + JSON.stringify(bars));
      await react(ravi, 'cry'); await sleep(500);
      await shot(host, tag + '-06-table-host-sees-cry');
      await shot(tess, tag + '-07-table-tess-sees-cry');
      checks.push('Ravi cries → host ' + JSON.stringify((await social(host)).pops) + ', Tess ' + JSON.stringify((await social(tess)).pops));
      await sleep(3000);
      await react(host, 'love'); await sleep(600);
      await shot(host, tag + '-08-table-host-own-love');
      await shot(ravi, tag + '-09-table-ravi-sees-love');
      checks.push('host loves it → own screen ' + JSON.stringify((await social(host)).pops) + ', Ravi ' + JSON.stringify((await social(ravi)).pops));
      await sleep(2800);
      await send(tess, 'nice bluff, Ravi');
      await tess.tap('#chat-close'); await sleep(500);
      await shot(host, tag + '-10-table-host-sees-message');
      await shot(ravi, tag + '-11-table-ravi-sees-message');
      checks.push('Tess at the table → host badge ' + (await social(host)).badge + ', pop-ups ' + JSON.stringify((await social(host)).bubbles));
      // too many messages at once
      await tess.tap('.chat-btn'); await sleep(300);
      for (let i = 1; i <= 6; i++) { await tess.fill('#chat-input', 'spam ' + i); await tess.press('#chat-input', 'Enter'); await sleep(60); }
      await sleep(500);
      checks.push('six quick messages → host has ' + (await social(host)).lines.filter(l => /spam/.test(l)).length + ', Tess told "' + (await social(tess)).toast + '"');
      await tess.tap('#chat-close'); await sleep(200);
      // Ravi drops off for a few seconds and misses a message
      await ravi.context().setOffline(true);
      await sleep(1500);
      await send(host, 'Ravi, your turn!');
      await host.tap('#chat-close'); await sleep(300);
      await sleep(6000);
      await ravi.context().setOffline(false);
      await ravi.waitForFunction(() => CT.App.online.conn && CT.App.online.conn.status === 'open', null, { timeout: 20000 });
      await sleep(1500);
      checks.push('Ravi back → badge ' + (await social(ravi)).badge + ', has "Ravi, your turn!" = ' + (await social(ravi)).lines.some(l => /your turn!/.test(l)) +
        ' · ' + JSON.stringify(await ravi.evaluate(() => { const s = CT.App.online.social; return { you: CT.App.online.you, lastSeen: s.lastSeen, ids: s.lines.map(l => (l.id || 's') + '/' + l.from) }; })));
      await ravi.tap('.chat-btn'); await sleep(450);
      await shot(ravi, tag + '-12-table-ravi-chat-landscape');
      await tess.tap('.chat-btn'); await sleep(450);
      await shot(tess, tag + '-13-table-tess-chat-small');
      checks.push('Tess’s chat: ' + JSON.stringify((await social(tess)).lines));
      await ravi.tap('#chat-close'); await tess.tap('#chat-close'); await sleep(300);
      // every face, mid-movement
      await host.evaluate(() => {
        const layer = document.getElementById('rx-layer') || document.body;
        CT.UI.reactions.forEach((r, i) => {
          const el = document.createElement('div');
          el.className = 'rxpop gallery';
          el.innerHTML = CT.UI.reactionFace(r.id) + '<span class="rx-name">' + r.label + '</span>';
          el.style.left = (20 + (i % 4) * 90) + 'px';
          el.style.top = (170 + Math.floor(i / 4) * 150) + 'px';
          layer.appendChild(el);
        });
      });
      await sleep(450); await shot(host, tag + '-14-faces-a');
      await sleep(500); await shot(host, tag + '-15-faces-b');
      await sleep(700); await shot(host, tag + '-16-faces-c');
      checks.forEach(c => console.log('  ' + c));
      const errors = [].concat(...pages.map(p => p.errors)).filter(e => !/ERR_INTERNET_DISCONNECTED/.test(e));
      console.log('  errors:', errors.length ? errors : 'none');
    }

    if (SCENARIO === 'online-chat-tables') {
      // The chat button and reactions at each game's table: two phones (a phone and a
      // small phone) play Burns, Donkey and Strip-Me in turn against the local server.
      const server = process.env.SERVER || 'ws://127.0.0.1:8787';
      const storage = { 'cardtable.server': server };
      const checks = [];
      const all = [];
      for (const mode of ['burns', 'donkey', 'stripme']) {
        const host = await open(browser, { ctx: { viewport: { width: 390, height: 844 } }, seed: 61, storage });
        const guest = await open(browser, { ctx: { viewport: { width: 360, height: 640 } }, seed: 62, storage });
        all.push(host, guest);
        await host.tap('[data-online="create"]'); await sleep(300);
        await host.tap('#overlay [data-mode="' + mode + '"]');
        await host.fill('#o-name', 'Odane');
        await host.tap('#o-go');
        await host.waitForSelector('.room-code', { timeout: 10000 });
        const code = (await host.textContent('.room-code')).trim();
        await guest.tap('[data-online="join"]'); await sleep(300);
        await guest.fill('#o-code', code);
        await guest.fill('#o-name', 'Tess');
        await guest.tap('#o-go');
        await guest.waitForSelector('.room-code', { timeout: 10000 });
        await sleep(500);
        await host.tap('#l-start');
        for (const p of [host, guest]) await p.waitForSelector('#screen-table:not([hidden])', { timeout: 10000 });
        await sleep(1600);
        const bar = p => p.evaluate(() => {
          const b = document.querySelector('#screen-table .topbar');
          return (b.querySelector('.chat-btn') ? 'button' : 'NO BUTTON') + (b.scrollWidth <= b.clientWidth + 1 ? ', fits' : ', OVERFLOWS') +
            (getComputedStyle(b.querySelector('.wordmark')).display === 'none' ? ', name hidden' : ', name shown');
        });
        // where a reaction lands: over the sender's seat (not the fallback at the top)
        const landed = (p, pid) => p.evaluate(pid => {
          const pop = document.querySelector('#rx-layer .rxpop');
          if (!pop) return 'nothing';
          if (pop.classList.contains('named')) return 'at the top';
          const r = pop.getBoundingClientRect();
          const root = document.getElementById('screen-table');
          const seat = root.querySelector('[data-pid="' + pid + '"]') || root.querySelector('#t-me, #d-me, #b-me');
          const s = seat.getBoundingClientRect();
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          return cx >= s.left - 10 && cx <= s.right + 10 && cy >= s.top - 40 && cy <= s.bottom + 20 ? 'on the seat' : 'off the seat';
        }, pid);
        const pids = await Promise.all([host, guest].map(p => p.evaluate(() => CT.App.session.me)));
        await guest.tap('.chat-btn'); await sleep(350);
        await guest.tap('.chat-rx [data-rx="wow"]'); await sleep(500);
        const onHost = await landed(host, pids[1]), onGuest = await landed(guest, pids[1]);
        await shot(host, 'oct-' + mode + '-host-sees-wow');
        await sleep(2900);
        await host.tap('.chat-btn'); await sleep(350);
        await host.tap('.chat-rx [data-rx="sleepy"]'); await sleep(500);
        const onGuest2 = await landed(guest, pids[0]), onHost2 = await landed(host, pids[0]);
        await shot(guest, 'oct-' + mode + '-guest-sees-sleepy');
        await sleep(2900);
        await host.tap('.chat-btn'); await sleep(300);
        await host.fill('#chat-input', 'Your turn, Tess!');
        await host.tap('#chat-send'); await sleep(200);
        await host.tap('#chat-close'); await sleep(500);
        await shot(guest, 'oct-' + mode + '-guest-sees-message');
        checks.push(mode + ': bars ' + await bar(host) + ' | ' + await bar(guest) +
          ' · Tess’s wow on the host ' + onHost + ', on hers ' + onGuest + ' · Odane’s sleepy on Tess ' + onGuest2 + ', on his ' + onHost2 +
          ' · message pop-up on Tess: ' + JSON.stringify(await guest.evaluate(() => [...document.querySelectorAll('#rx-layer .chat-pop')].map(e => e.className + ' · ' + e.textContent))));
        for (const p of [guest, host]) {
          await p.tap('[id$="-menu"]'); await sleep(250);
          await p.tap('#m-leave'); await sleep(250);
          if (await p.$('#o-leave')) await p.tap('#o-leave');
          await sleep(400);
        }
      }
      checks.forEach(c => console.log('  ' + c));
      const errors = [].concat(...all.map(p => p.errors));
      console.log('  errors:', errors.length ? errors : 'none');
    }

    if (SCENARIO === 'online-stripme') {
      // Two phones playing Strip-Me through the game server (run it locally: cd server && npm run dev).
      // Strip Mode with two losses and one-minute rounds: the host taps, the guest starts on Auto,
      // drops off for a while (their deck goes on autopilot), comes back, then both tap until
      // someone has lost two garments.
      const server = process.env.SERVER || 'ws://127.0.0.1:8787';
      const phone = { viewport: { width: 390, height: 844 } };
      const storage = { 'cardtable.server': server };
      const host = await open(browser, { ctx: phone, seed: 41, storage });
      const guest = await open(browser, { ctx: phone, seed: 42, storage });
      const pages = [host, guest];
      const tag = 'os';
      const checks = [];
      await host.tap('[data-online="create"]'); await sleep(300);
      await host.tap('#overlay [data-mode="stripme"]');
      await host.fill('#o-name', 'Odane');
      await host.tap('#o-go');
      await host.waitForSelector('.room-code', { timeout: 10000 });
      const code = (await host.textContent('.room-code')).trim();
      await guest.tap('[data-online="join"]'); await sleep(300);
      await guest.fill('#o-code', code);
      await guest.fill('#o-name', 'Tess');
      await guest.tap('#o-go');
      await guest.waitForSelector('.room-code', { timeout: 10000 });
      await sleep(600);
      // the host picks; a guest sees the choices as a list
      const lossesShown = p => p.evaluate(() => !!document.querySelector('[data-l-opt="losses"]') ||
        [...document.querySelectorAll('.lobby-choices li span')].some(s => /Losses/.test(s.textContent)));
      checks.push('room ' + code + ': seat picker shown = ' + !!(await host.$('[data-l-size]')) +
        ', losses shown (host/guest) = ' + await lossesShown(host) + '/' + await lossesShown(guest));
      await host.tap('[data-l-opt="mode"][data-val="quick"]'); await sleep(600);
      checks.push('Quick Play → losses shown (host/guest) = ' + await lossesShown(host) + '/' + await lossesShown(guest));
      await shot(guest, tag + '-01-lobby-guest-quick');
      await host.tap('[data-l-opt="mode"][data-val="strip"]'); await sleep(500);
      await host.tap('[data-l-opt="losses"][data-val="2"]'); await sleep(400);
      await host.tap('[data-l-opt="timer"][data-val="60"]'); await sleep(600);
      checks.push('Strip Mode, 2 losses → guest sees ' + JSON.stringify(await guest.evaluate(() => CT.App.online.room.options)) +
        ', losses shown (host/guest) = ' + await lossesShown(host) + '/' + await lossesShown(guest));
      await shot(host, tag + '-02-lobby-host');
      await shot(guest, tag + '-02-lobby-guest-strip');
      await host.tap('#l-start');
      for (const p of pages) await p.waitForSelector('#screen-table:not([hidden])', { timeout: 10000 });
      await sleep(1800);
      await shot(host, tag + '-03-table-host');
      await shot(guest, tag + '-04-table-guest');
      const look = p => p.evaluate(() => {
        const s = CT.App.session, o = CT.App.online;
        const status = o.conn ? o.conn.status : 'none';
        if (!s || !s.remote) return { none: true, sheet: CT.App.sheet, status };
        const v = s.view(s.me, { events: false });
        const i = v.players.findIndex(x => x.id === s.me);
        const c = document.getElementById('s-clock');
        return { me: s.me, i, phase: v.phase, round: v.round, plays: v.plays, canPlay: v.canPlay, turn: v.turn, game: s.game,
          lost: v.players.map(x => x.lost), counts: v.players.map(x => x.count), idle: v.players.map(x => !!x.idle),
          names: v.players.map(x => x.name + (x.isBot ? '*' : '')), sheet: CT.App.sheet, status,
          flying: !!document.querySelector('.gm.flying'), how: v.result && v.result.how, clock: c && !c.hidden ? c.textContent : '' };
      });
      const tapDeck = async p => { try { await p.tap('#s-deck', { timeout: 1200 }); } catch (e) { /* the moment passed */ } };
      const hostTaps = async ms => { const t = Date.now(); while (Date.now() - t < ms) { const h = await look(host); if (h.canPlay) await tapDeck(host); await sleep(90); } };
      // the guest switches Auto on; only the host taps
      await guest.tap('#s-auto'); await sleep(200);
      const a0 = await look(host);
      await hostTaps(14000);
      const a1 = await look(host);
      checks.push('guest on Auto (pressed = ' + await guest.evaluate(() => document.getElementById('s-auto').getAttribute('aria-pressed')) +
        '), 14 s: round ' + a0.round + ' play ' + a0.plays + ' → round ' + a1.round + ' play ' + a1.plays + ', guest on autopilot = ' + a1.idle[1 - a1.i]);
      // the guest's phone loses its connection: once their time runs out, their deck turns over by itself
      await guest.context().setOffline(true);
      const d0 = await look(host); let idleSeen = false;
      const t1 = Date.now();
      while (Date.now() - t1 < 18000) {
        const h = await look(host);
        if (!idleSeen && h.idle[1 - h.i]) { idleSeen = true; await sleep(300); await shot(host, tag + '-05-host-guest-autopilot'); }
        if (h.canPlay) await tapDeck(host);
        await sleep(90);
      }
      const d1 = await look(host);
      checks.push('guest offline 18 s → host sees the guest on autopilot = ' + idleSeen + ', round ' + d0.round + ' play ' + d0.plays +
        ' → round ' + d1.round + ' play ' + d1.plays + '; guest link ' + (await look(guest)).status);
      await shot(guest, tag + '-06-guest-offline');
      await guest.context().setOffline(false);
      // back online: Auto is still on, so the guest's next card takes their deck off autopilot
      const t2 = Date.now(); let cleared = false;
      while (Date.now() - t2 < 20000) {
        const h = await look(host), g = await look(guest);
        if (g.status === 'open' && !h.idle[1 - h.i]) { cleared = true; break; }
        if (h.canPlay) await tapDeck(host);
        await sleep(90);
      }
      checks.push('guest back → link ' + (await look(guest)).status + ', off autopilot = ' + cleared + ' after ' + Math.round((Date.now() - t2) / 100) / 10 + ' s');
      await sleep(400);
      await shot(guest, tag + '-07-guest-back');
      // Auto off; both tap until it's over
      await guest.tap('#s-auto'); await sleep(150);
      const seen = {};
      const once = async (key, fn) => { if (seen[key]) return; seen[key] = 1; await fn(); };
      const t3 = Date.now();
      while (Date.now() - t3 < 10 * 60000) {
        const h = await look(host), g = await look(guest);
        if ((h.none || h.phase === 'over') && (g.none || g.phase === 'over')) break;
        if (h.flying || g.flying) await once('strip' + h.round, async () => { await sleep(250); await shot(host, tag + '-08-strip-host-r' + h.round); await shot(guest, tag + '-09-strip-guest-r' + h.round); });
        if (h.phase === 'roundOver') await once('ro' + h.round, async () => { const g2 = await look(guest); checks.push('round ' + h.round + ' over (' + h.how + '): garments lost ' + JSON.stringify(h.names) + ' ' + JSON.stringify(h.lost) + ' · clock host "' + h.clock + '", guest "' + g2.clock + '"'); await sleep(1600); await shot(host, tag + '-10-round-over-host-r' + h.round); });
        if (h.phase === 'play' && !seen.clock) { seen.clock = 1; const g2 = await look(guest); checks.push('round ' + h.round + ' clocks: host "' + h.clock + '", guest "' + g2.clock + '"'); }
        if (h.canPlay) await tapDeck(host);
        if (g.canPlay) await tapDeck(guest);
        await sleep(50);
      }
      const end = await look(host);
      checks.push('game over (' + end.how + ') after ' + Math.round((Date.now() - t1) / 1000) + ' s more: garments lost ' + JSON.stringify(end.names) + ' ' + JSON.stringify(end.lost));
      for (const p of pages) await p.waitForFunction(() => CT.App.sheet === 'result', null, { timeout: 20000 }).catch(() => {});
      await sleep(700);
      await shot(host, tag + '-11-result-host');
      await shot(guest, tag + '-12-result-guest');
      const res = p => p.evaluate(() => ({ sheet: CT.App.sheet, title: ((document.querySelector('#overlay h2') || {}).textContent || '').trim(),
        again: !!document.getElementById('r-again'), wait: ((document.getElementById('r-wait') || {}).textContent || '').trim() }));
      checks.push('result host ' + JSON.stringify(await res(host)) + ' · guest ' + JSON.stringify(await res(guest)));
      // play again, then the guest leaves and the computer takes over their deck
      await host.tap('#r-again'); await sleep(1800);
      const g1 = await look(host), g2 = await look(guest);
      checks.push('play again → host game ' + g1.game + ' ' + g1.phase + ' · guest game ' + g2.game + ' ' + g2.phase);
      await guest.tap('#s-menu'); await sleep(300);
      await guest.tap('#m-leave'); await sleep(300);
      await guest.tap('#o-leave'); await sleep(1000);
      const c0 = await look(host);
      await host.tap('#s-auto'); await sleep(8000);
      const c1 = await look(host);
      checks.push('guest left → guest screen ' + await guest.evaluate(() => CT.App.screen) + '; host table ' + JSON.stringify(c1.names) +
        ', host on Auto 8 s: round ' + c0.round + ' play ' + c0.plays + ' → round ' + c1.round + ' play ' + c1.plays);
      await shot(host, tag + '-13-host-vs-computer');
      await host.tap('#s-menu'); await sleep(300);
      await host.tap('#m-leave'); await sleep(300);
      await host.tap('#o-leave'); await sleep(800);
      checks.push('host left → ' + await host.evaluate(() => CT.App.screen));
      checks.forEach(c => console.log('  ' + c));
      const errors = [].concat(...pages.map(p => p.errors)).filter(e => !/ERR_INTERNET_DISCONNECTED/.test(e));
      console.log('  errors:', errors.length ? errors : 'none');
    }

    if (/^stripme(-small|-landscape|-quick)?$/.test(SCENARIO)) {
      // Strip-Me through the screen. Rounds run to hundreds of cards, so each deal is
      // rigged short: an Action Card, a payment cancelled by another, a pile taken,
      // then a last card. -quick: Quick Play, one round.
      const size = /small/.test(SCENARIO) ? { viewport: { width: 360, height: 640 } }
        : /landscape/.test(SCENARIO) ? { viewport: { width: 844, height: 390 } } : { viewport: { width: 390, height: 844 } };
      const quick = /quick/.test(SCENARIO);
      const tag = SCENARIO;
      const p = await open(browser, { ctx: size, seed: 23, settings: { format: 2, stripme: { options: { mode: quick ? 'quick' : 'strip', losses: '2' } } } });
      await shot(p, tag + '-01-home');
      await p.tap('[data-play="stripme"]'); await sleep(300);
      await shot(p, tag + '-02-setup');
      const losses = () => p.evaluate(() => { const h = document.getElementById('help-losses'); return !!h && !h.parentNode.hidden; });
      const checks = [];
      checks.push('setup: losses shown = ' + await losses());
      await p.tap('[data-opt="mode"][data-val="' + (quick ? 'strip' : 'quick') + '"]'); await sleep(150);
      checks.push('switch mode: losses shown = ' + await losses());
      await p.tap('[data-opt="mode"][data-val="' + (quick ? 'quick' : 'strip') + '"]'); await sleep(150);
      await p.tap('#s-deal'); await sleep(200);
      // each round: You 2♠ · Mia Q♦ (You pay 2) · You 3♠, K♥ (cancelled: Mia pays 3) · Mia 4♣ 5♣ 6♣ takes the pile ·
      // You lead 7♠ · Mia 8♣ · You 9♠ (your last card, round 1) — round 2 the other way round
      const rig = round => p.evaluate(round => {
        const st = CT.App.session.state;
        const card = id => ({ id, rank: id.slice(0, -1), suit: id.slice(-1) });
        const mine = ['2S', '3S', 'KH', '7S', '9S'], theirs = ['QD', '4C', '5C', '6C', '8C', '10C', '2C'];
        const used = new Set(mine.concat(theirs));
        const rest = CT.standardDeck().filter(c => !used.has(c.id));
        const a = mine.map(card), b = theirs.map(card);
        // whoever should lose this round keeps the spare cards
        if (round % 2 === 1) { st.players[0].deck = a; st.players[1].deck = b.concat(rest); }
        else { st.players[0].deck = a.concat(rest); st.players[1].deck = b; }
        st.starter = 'p0'; st.turn = st.phase === 'play' ? 'p0' : st.turn;
      }, round);
      const look = () => p.evaluate(() => {
        const s = CT.App.session; if (!s) return null;
        const v = s.view('p0', { events: false });
        return { phase: v.phase, round: v.round, turn: v.turn, owe: v.owe, canPlay: v.canPlay, canShuffle: v.canShuffle, pile: v.pileCount,
          counts: v.players.map(x => x.count), lost: v.players.map(x => x.lost), sheet: CT.App.sheet, banner: document.getElementById('s-banner-what').textContent,
          flying: !!document.querySelector('.gm.flying') };
      });
      let v = await look(), guard = 0, rigged = 0, shuffled = false, autoTried = false;
      const seen = {};
      const once = async (key, name, wait) => { if (seen[key]) return; seen[key] = 1; if (wait) await sleep(wait); await shot(p, tag + '-' + name); };
      while (v && v.sheet !== 'result' && guard++ < 3000) {
        if (v.phase === 'dealing' && rigged < v.round) { rigged = v.round; await rig(v.round); await once('deal' + v.round, '03-deal-r' + v.round, 300); }
        if (v.phase === 'play' && v.owe && v.turn === 'p0') await once('pay', '05-you-pay', 150);
        if (v.phase === 'play' && v.owe && v.turn === 'p1') await once('theypay', '06-mia-pays', 250);
        if (v.phase === 'pickup') await once('pickup', '07-pickup', 200);
        if (v.flying) await once('strip' + v.round, '08-strip-r' + v.round, 250);
        if (v.phase === 'roundOver') await once('roundover' + v.round, '09-round-over-r' + v.round, 1900);
        if (v.canPlay) {
          await once('turn', '04-your-turn', 150);
          if (v.canShuffle && !shuffled && v.counts[0] > 2) { shuffled = true; await p.tap('#s-shuffle'); await sleep(250); checks.push('shuffled: deck still ' + (await look()).counts[0] + ' cards'); }
          else if (!autoTried && v.round === 2) {
            // round 2: let Auto play for a while
            autoTried = true;
            await p.tap('#s-auto'); await sleep(2200);
            const a = await look();
            checks.push('Auto on for 2.2 s: your deck ' + v.counts[0] + ' → ' + a.counts[0]);
            await p.tap('#s-auto'); await sleep(200);
          } else { await p.tap('#s-deck'); await sleep(260); }
        } else await sleep(120);
        v = await look();
      }
      await sleep(600);
      await shot(p, tag + '-10-result');
      const end = await p.evaluate(() => {
        const st = CT.App.session.state;
        return { winner: st.winners && st.winners[0], lost: st.players.map(x => x.lost), rounds: st.round,
          why: (document.querySelector('.result-why') || {}).textContent, title: (document.querySelector('.sheet.result .wordmark') || {}).textContent,
          log: CT.App.table.logItems.slice(-6).map(x => x.html.replace(/<[^>]+>/g, '')) };
      });
      checks.forEach(c => console.log('  ' + c));
      console.log('  game over:', JSON.stringify(end));
      await p.tap('#r-table'); await sleep(300);
      await p.tap('#s-menu'); await sleep(250);
      await p.tap('#m-rules'); await sleep(300);
      await shot(p, tag + '-11-rules');
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    if (/^stripme-timed(-small|-landscape)?$/.test(SCENARIO)) {
      // Strip-Me with one-minute rounds, two losses. Each round is rigged and its clock
      // cut short: round 1 Mia has more cards when time's up; round 2 it's level when time
      // runs out, so sudden death, and You take the pile; round 3 Mia has more again.
      const size = /small/.test(SCENARIO) ? { viewport: { width: 360, height: 640 } }
        : /landscape/.test(SCENARIO) ? { viewport: { width: 844, height: 390 } } : { viewport: { width: 390, height: 844 } };
      const tag = SCENARIO;
      const p = await open(browser, { ctx: size, seed: 29, settings: { format: 2, stripme: { options: { mode: 'strip', losses: '2', timer: '60' } } } });
      await p.tap('[data-play="stripme"]'); await sleep(300);
      await shot(p, tag + '-01-setup');
      const checks = [];
      checks.push('setup: round timer ' + JSON.stringify(await p.evaluate(() =>
        [...document.querySelectorAll('[data-opt="timer"]')].map(b => b.textContent + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')))) +
        ' · ' + await p.evaluate(() => (document.getElementById('help-timer') || {}).textContent));
      await p.tap('#s-deal'); await sleep(150);
      // the computer player doesn't shuffle here, so each rigged round goes as planned
      await p.evaluate(() => { const b = CT.getMode('stripme').bot, d = b.decide; b.decide = function () { const a = d.apply(this, arguments); return a && a.type === 'shuffle' ? { type: 'play', payload: {} } : a; }; });
      const rig = round => p.evaluate(round => {
        const st = CT.App.session.state;
        const card = id => ({ id, rank: id.slice(0, -1), suit: id.slice(-1) });
        const all = CT.standardDeck().map(c => c.id);
        const numbers = all.filter(id => !/^[JQKA]/.test(id)), actions = all.filter(id => /^[JQKA]/.test(id));
        let mine, theirs;
        if (round === 2) {
          // Mia 3♣ · You 2♠ · level, time's up · Mia Q♦ · You pay 4♠ 5♠ and take the pile
          const top = ['2S', '4S', '5S'], miaTop = ['3C', 'QD'];
          const rest = all.filter(id => top.indexOf(id) < 0 && miaTop.indexOf(id) < 0);
          mine = top.concat(rest.filter(id => !/^[JQKA]/.test(id)).slice(0, 23));
          theirs = miaTop.concat(rest.filter(id => mine.indexOf(id) < 0));
        } else {
          mine = numbers.slice(0, 18);                                  // number cards only
          theirs = numbers.slice(18).concat(actions);                   // the Action Cards at the bottom
        }
        st.players[0].deck = mine.map(card); st.players[1].deck = theirs.map(card);
        st.starter = round === 2 ? 'p1' : 'p0';
      }, round);
      const look = () => p.evaluate(() => {
        const s = CT.App.session; if (!s) return null;
        const v = s.view('p0', { events: false });
        const c = document.getElementById('s-clock');
        return { phase: v.phase, round: v.round, plays: v.plays, turn: v.turn, owe: v.owe, canPlay: v.canPlay, overtime: v.overtime,
          left: v.roundEndsAt != null ? v.roundEndsAt - s.now() : null, counts: v.players.map(x => x.count), lost: v.players.map(x => x.lost),
          result: v.result && { how: v.result.how, loser: v.result.loser, overtime: v.result.overtime, counts: v.result.counts },
          sheet: CT.App.sheet, clock: c && !c.hidden ? c.textContent + (c.classList.contains('hot') ? ' (hot)' : '') : '',
          status: document.querySelector('#s-status .status-main').textContent, banner: document.getElementById('s-banner-who').textContent + ' · ' + document.getElementById('s-banner-what').textContent };
      });
      const cut = ms => p.evaluate(ms => { const s = CT.App.session; s.state.roundEndsAt = s.now() + ms; }, ms);
      let v = await look(), guard = 0, rigged = 0;
      const cutDone = {}, seen = {};
      const once = async (key, name, wait) => { if (seen[key]) return; seen[key] = 1; if (wait) await sleep(wait); await shot(p, tag + '-' + name); };
      while (v && v.sheet !== 'result' && guard++ < 3000) {
        if (v.phase === 'dealing' && rigged < v.round) {
          rigged = v.round; await rig(v.round);
          if (v.round === 1) { await sleep(300); checks.push('dealing: clock shows ' + (await look()).clock); await once('deal1', '02-deal', 0); }
        }
        if (v.phase === 'play' && !cutDone[v.round]) {
          if (v.round !== 2) { cutDone[v.round] = 1; await cut(v.round === 1 ? 9000 : 6000); }
          else if (v.plays === 2) { cutDone[2] = 1; checks.push('round 2: level at ' + JSON.stringify(v.counts) + ', time up now'); await cut(150); }
        }
        if (v.round === 1 && v.phase === 'play' && v.left != null && v.left < 8000 && v.left > 5500) await once('run', '03-clock-running', 0);
        if (v.round === 1 && v.phase === 'play' && v.left != null && v.left < 4000 && v.left > 1500) await once('hot', '04-last-seconds', 0);
        if (v.overtime && v.phase === 'play') {
          if (!seen.level) checks.push('sudden death: clock "' + v.clock + '", banner "' + v.banner + '"');
          await once('level', '06-sudden-death', 350);
        }
        if (v.phase === 'roundOver' && !seen['ro' + v.round]) {
          checks.push('round ' + v.round + ' over: ' + JSON.stringify(v.result) + ' · "' + v.status + '" · banner "' + v.banner + '" · clock "' + v.clock + '"');
          await once('ro' + v.round, (v.round === 1 ? '05' : '07') + '-round-over-r' + v.round, 2600);
        }
        if (v.canPlay && !(v.round === 2 && v.plays >= 2 && !v.overtime && !v.owe)) { await p.tap('#s-deck'); await sleep(v.round === 2 ? 450 : 380); }
        else await sleep(100);
        v = await look();
      }
      await sleep(600);
      await shot(p, tag + '-08-result');
      const end = await p.evaluate(() => ({ sheet: CT.App.sheet, why: (document.querySelector('#overlay .result-why') || document.querySelector('#overlay p') || {}).textContent,
        log: CT.App.table.logItems.slice(-8).map(x => x.html.replace(/<[^>]+>/g, '')) }));
      checks.forEach(c => console.log('  ' + c));
      console.log('  game over:', JSON.stringify(end));
      await p.tap('#r-table'); await sleep(300);
      await p.tap('#s-menu'); await sleep(250);
      await p.tap('#m-rules'); await sleep(300);
      await shot(p, tag + '-09-rules');
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    if (SCENARIO === 'first-play') {
      // The first time each mode is played, Play offers its tutorial, once.
      const checks = [];
      const phone = { viewport: { width: 390, height: 844 } };
      const p = await open(browser, { ctx: phone, seed: 6, firstVisit: true });
      const state = pg => pg.evaluate(() => ({ screen: CT.App.screen, sheet: CT.App.sheet, tutorial: CT.App.tutorial ? CT.App.tutorial.modeId : null,
        text: (document.querySelector('.intro-text') || {}).textContent || '', stored: localStorage.getItem('cardtable.tutorials.v1') }));
      // Donkey: offered, then skipped
      await p.tap('[data-play="donkey"]'); await sleep(450);
      let s = await state(p);
      checks.push('Play Donkey, first time → sheet = ' + s.sheet + ' · "' + s.text + '"');
      await shot(p, '80-first-play-donkey');
      await p.tap('#i-skip'); await sleep(350);
      s = await state(p);
      checks.push('Skip to the game → screen = ' + s.screen + ', sheet = ' + s.sheet + ', stored ' + s.stored);
      await p.tap('#s-back'); await sleep(300);
      await p.tap('[data-play="donkey"]'); await sleep(400);
      s = await state(p);
      checks.push('Play Donkey again → screen = ' + s.screen + ', sheet = ' + s.sheet);
      await p.tap('#s-back'); await sleep(300);
      // Burns: offered, then the tutorial taken and left
      await p.tap('[data-play="burns"]'); await sleep(450);
      s = await state(p);
      checks.push('Play Burns, first time → sheet = ' + s.sheet + ' · "' + s.text + '"');
      await shot(p, '81-first-play-burns');
      await p.tap('#i-tutorial'); await sleep(800);
      s = await state(p);
      checks.push('Start the tutorial → tutorial = ' + s.tutorial + ', screen = ' + s.screen + ', stored ' + s.stored);
      await shot(p, '82-first-play-burns-tutorial');
      await p.tap('.coach-skip'); await sleep(400);
      await p.tap('[data-play="burns"]'); await sleep(400);
      s = await state(p);
      checks.push('Leave the tutorial, Play Burns again → screen = ' + s.screen + ', sheet = ' + s.sheet);
      // Bull: offered too
      await p.tap('#s-back'); await sleep(300);
      await p.tap('[data-play="bull"]'); await sleep(450);
      s = await state(p);
      checks.push('Play Bull, first time → sheet = ' + s.sheet + ' · "' + s.text + '"');
      await shot(p, '84-first-play-bull');
      await p.tap('#i-tutorial'); await sleep(800);
      s = await state(p);
      checks.push('Start the Bull tutorial → tutorial = ' + s.tutorial + ', screen = ' + s.screen + ', stored ' + s.stored);
      // Someone who has finished a Burns game isn't asked about Burns, only Donkey
      const q = await open(browser, { ctx: phone, seed: 6, firstVisit: true,
        storage: { 'cardtable.stats.v1': { burns: { played: 3, won: 1, flushWins: 0 } } } });
      await q.tap('[data-play="burns"]'); await sleep(400);
      s = await state(q);
      checks.push('Has played Burns before → screen = ' + s.screen + ', sheet = ' + s.sheet);
      await q.tap('#s-back'); await sleep(300);
      await q.tap('[data-play="donkey"]'); await sleep(400);
      s = await state(q);
      checks.push('…but new to Donkey → sheet = ' + s.sheet);
      await q.touchscreen.tap(195, 20); await sleep(250);   // outside the card
      s = await state(q);
      checks.push('Tap outside the card → sheet = ' + s.sheet);
      await q.tap('#i-rules'); await sleep(350);
      s = await state(q);
      const tutCard = await q.evaluate(() => !!document.getElementById('r-tutorial'));
      checks.push('Read the rules instead → sheet = ' + s.sheet + ', tutorial offered there too = ' + tutCard);
      // A phone on its side
      const w = await open(browser, { ctx: { viewport: { width: 844, height: 390 } }, seed: 6, firstVisit: true });
      await w.tap('[data-play="donkey"]'); await sleep(450);
      await shot(w, '83-first-play-landscape');
      const fits = await w.evaluate(() => { const el = document.querySelector('.sheet.intro'); return el.scrollHeight <= el.clientHeight + 1; });
      checks.push('On its side, the offer fits without scrolling = ' + fits);
      checks.forEach(c => console.log('  ' + c));
      const errors = p.errors.concat(q.errors, w.errors);
      console.log('  errors:', errors.length ? errors : 'none');
    }

    if (SCENARIO === 'settings') {
      // Settings saved by 0.3 stored every rule. After the update, rules left at the old
      // defaults follow the new ones; a real choice (15 seconds) survives.
      const p = await open(browser, { ctx: { viewport: { width: 390, height: 780 } }, seed: 5,
        settings: { music: true, burns: { opponents: 3, options: { leadCard: 'suitOnly', turnTime: '15' } } } });
      const stored = () => p.evaluate(() => JSON.parse(localStorage.getItem('cardtable.settings.v1')));
      console.log('  migrated:', JSON.stringify(await stored()));
      await p.tap('[data-play="burns"]');
      await sleep(300);
      await shot(p, '40-setup-migrated');
      await p.tap('[data-opt="flush"][data-val="on"]');
      await sleep(200);
      await shot(p, '41-setup-flush-on');
      console.log('  after picking Flush on:', JSON.stringify((await stored()).burns));
      await p.tap('#s-deal');
      await sleep(400);
      console.log('  game options:', JSON.stringify(await p.evaluate(() => CT.App.session.state.options)));
      await p.tap('#t-menu');
      await sleep(200);
      await p.tap('#m-rules');
      await sleep(300);
      await shot(p, '42-rules-flush-on');
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    if (/^real-tutorial/.test(SCENARIO)) {
      // The extra Real Burns lesson: on its own from How to play (with Previous
      // at the suit and after the first turn's slaps), then offered at the end of
      // the main tutorial. On a phone, a small phone, a phone on its side or a desktop.
      const size = {
        'real-tutorial': { viewport: { width: 390, height: 844 } },
        'real-tutorial-small': { viewport: { width: 360, height: 640 } },
        'real-tutorial-landscape': { viewport: { width: 844, height: 390 } },
        'real-tutorial-wide': { viewport: { width: 1280, height: 820 }, isMobile: false, deviceScaleFactor: 1 }
      }[SCENARIO];
      const suits = { 'real-tutorial': ['H', 'S'], 'real-tutorial-small': ['D', 'C'], 'real-tutorial-landscape': ['C', 'H'], 'real-tutorial-wide': ['S', 'D'] }[SCENARIO];
      const p = await open(browser, { ctx: size, seed: 6 });
      await p.tap('[data-rules="burns"]');
      await sleep(350);
      await shot(p, '95-rtut-how-to-play');
      const checks = [];
      checks.push('How to play: "' + await p.evaluate(() => document.querySelector('.tut-card p').textContent) + '" · shortcut "' +
        await p.evaluate(() => (document.querySelector('.tut-card [data-lesson]') || {}).textContent) + '"');
      await p.evaluate(() => {
        const T = CT.UI.tutorials.burns.prototype;
        const log = window.__tut = [];
        const render = T.render, check = T.check;
        T.render = function () {
          render.call(this);
          const s = this.current();
          log.push({ key: 'L' + (this.index + 1) + '-S' + (this.step + 1), t: performance.now(), reading: this.readingTime(),
            kind: s.next || s.final ? 'read' : s.watch ? 'watch' : 'act', how: s.next || s.final ? 'next' : 'player' });
        };
        T.check = function () {
          const was = this.advancing;
          check.call(this);
          const s = this.current(), last = log[log.length - 1];
          if (!was && this.advancing && s && s.watch && last) {
            last.how = !this.holding ? 'auto' : document.querySelector('.coach-actions:not([hidden]) .btn-primary') ? 'next' : 'held-auto';
          }
        };
      });
      await p.tap('.tut-card [data-lesson]');
      await sleep(500);
      const state = () => p.evaluate(() => {
        const t = CT.App.tutorial; if (!t) return { done: true };
        const s = t.current(); const v = CT.App.session.view('p0', { events: false });
        const held = !s.next && !s.final && !!document.querySelector('.coach-actions:not([hidden]) .btn-primary');
        const P = v.penalty, stop = document.getElementById('pen-stop');
        return { done: false, lesson: t.index, step: t.step, next: !!s.next, final: !!s.final, held, act: !s.next && !s.final && !s.watch,
          label: document.querySelector('.coach-step').textContent, prev: !!document.querySelector('[data-act="prev"]'),
          extra: (document.querySelector('[data-act="extra"]') || {}).textContent || null,
          phase: v.phase, canFollow: v.canFollow, canStop: v.canStop && !!stop && !stop.disabled, canSuit: v.canSuit,
          pen: P ? { turn: P.turn, step: P.step, soft: P.soft, hard: P.hard, drawn: P.drawn.map(c => c.id).join(' '), lucky: P.lucky } : null };
      });
      const seen = [], back = {};
      let guard = 0, suitNo = 0, first = null;
      while (guard++ < 900) {
        const st = await state();
        if (st.done) break;
        const key = 'L' + (st.lesson + 1) + '-S' + (st.step + 1);
        if (!first) { first = st; checks.push('Started on its own: "' + st.label + '", Previous shown = ' + st.prev); }
        if (!seen.includes(key)) { seen.push(key); await sleep(500); await shot(p, '96-rtut-' + key); }
        if (st.final) break;
        // Previous: from naming the suit back to Stop, and from the first turn's slaps back to the cards turning over
        const tryBack = { 'L7-S6': 'suit', 'L7-S8': 'slaps' }[key];
        if (tryBack && !back[tryBack] && st.prev) {
          back[tryBack] = true;
          await p.tap('[data-act="prev"]'); await sleep(700);
          const w = await state();
          checks.push('Previous from ' + key + ' → L' + (w.lesson + 1) + '-S' + (w.step + 1) + ' (' + w.phase + ', penalty ' + JSON.stringify(w.pen) + ')');
          if (tryBack === 'suit') suitNo = 0;
          continue;
        }
        if (st.next || st.held) { await p.tap('.coach-actions [data-act="next"]'); await sleep(300); continue; }
        if (!st.act) { await sleep(150); continue; }
        if (st.canFollow) {
          await p.tap('.hcard[data-id="6D"]', { position: { x: 10, y: 24 } }); await sleep(200);
          await p.tap('.hcard[data-id="6D"]', { position: { x: 10, y: 24 } }); await sleep(300);
          continue;
        }
        // Stop on its own step (or Dex's turn), the suit on its own step (or Dex's turn)
        if (st.canStop && (key === 'L7-S5' || key === 'L7-S9')) { await sleep(300); await p.tap('#pen-stop'); await sleep(300); continue; }
        if (st.canSuit && (key === 'L7-S6' || key === 'L7-S9')) {
          const suit = suits[st.pen.turn];
          await sleep(300); await p.tap(`[data-suit="${suit}"]`); await sleep(300);
          checks.push('Turn ' + (st.pen.turn + 1) + ': named ' + suit);
          suitNo++;
          continue;
        }
        await sleep(150);
      }
      const end = await state();
      const finalText = await p.evaluate(() => document.querySelector('.coach-title').textContent + ' · ' + document.querySelector('.coach-text').textContent);
      const results = await p.evaluate(() => CT.App.session.view('p0', { events: false }).penalty.results.map(r => r.by + ': ' + r.cards.map(c => c.id).join(' ') + ' → ' + r.soft + ' soft, ' + r.hard + ' hard' + (r.lucky ? ', lucky' : '')));
      checks.push('Final: ' + end.label + ' · Previous = ' + end.prev + ' · extra offer = ' + end.extra);
      checks.push('Turns: ' + results.join(' | '));
      // then the main tutorial's last lesson, whose last note offers Real Burns
      await p.tap('[data-act="home"]'); await sleep(400);
      await p.evaluate(() => CT.App.startTutorial('burns', 5));
      await sleep(500);
      guard = 0;
      while (guard++ < 200) {
        const st = await state();
        if (st.done || st.final) break;
        if (st.next || st.held) { await p.tap('.coach-actions [data-act="next"]'); await sleep(300); continue; }
        const v = await view(p);
        if (v.canLead) {
          const id = v.playable[0];
          await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 10, y: 24 } }); await sleep(200);
          await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 10, y: 24 } }); await sleep(300);
          continue;
        }
        await sleep(200);
      }
      await sleep(400);
      let st = await state();
      checks.push('Main tutorial ends: "' + st.label + '", extra offer = ' + st.extra + ', Previous = ' + st.prev);
      await shot(p, '97-rtut-main-end');
      await p.tap('[data-act="extra"]'); await sleep(600);
      st = await state();
      checks.push('Learn Real Burns → "' + st.label + '" step ' + (st.step + 1) + ', Previous shown = ' + st.prev);
      await p.tap('[data-act="prev"]'); await sleep(600);
      st = await state();
      checks.push('…Previous → L' + (st.lesson + 1) + '-S' + (st.step + 1) + ' "' + st.label + '", final = ' + st.final);
      await p.tap('.coach-skip'); await sleep(400);
      const after = await p.evaluate(() => ({ screen: CT.App.screen, tutorial: !!CT.App.tutorial, save: Object.keys(localStorage).some(k => /^cardtable\.save\./.test(k)), stats: localStorage.getItem('cardtable.stats.v1') }));
      console.log('  steps:', seen.join(' '));
      checks.forEach(c => console.log('  ' + c));
      const notes = await p.evaluate(() => window.__tut.map((e, i, a) => Object.assign({}, e, { shown: a[i + 1] ? Math.round(a[i + 1].t - e.t) : null })));
      notes.filter(n => n.kind === 'watch').forEach(n => console.log('  watch note ' + n.key + ': ' + n.how + ', up ' + n.shown + ' ms, reading time ' + n.reading + ' ms'));
      const rushed = notes.filter(n => (n.how === 'auto' || n.how === 'held-auto') && n.shown != null && n.shown < n.reading);
      console.log('  notes that left before their reading time:', rushed.length ? rushed.map(n => n.key + ' (' + n.shown + '/' + n.reading + ' ms)') : 'none');
      console.log('  final:', finalText);
      console.log('  after leaving:', JSON.stringify(after));
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    if (/^tutorial/.test(SCENARIO)) {
      // Follow the tutorial's instructions from How to play to the end
      // (on a phone, a phone on its side, or a desktop).
      const size = {
        'tutorial': { viewport: { width: 390, height: 844 } },
        'tutorial-landscape': { viewport: { width: 844, height: 390 } },
        'tutorial-wide': { viewport: { width: 1280, height: 820 }, isMobile: false, deviceScaleFactor: 1 }
      }[SCENARIO];
      const p = await open(browser, { ctx: size, seed: 3 });
      await p.tap('[data-rules="burns"]');
      await sleep(350);
      await shot(p, '30-how-to-play');
      // Log each note: when it appeared, how it was meant to end, and its reading time.
      await p.evaluate(() => {
        const T = CT.UI.tutorials.burns.prototype;
        const log = window.__tut = [];
        const render = T.render, check = T.check;
        T.render = function () {
          render.call(this);
          const s = this.current();
          log.push({ key: 'L' + (this.index + 1) + '-S' + (this.step + 1), t: performance.now(), reading: this.readingTime(),
            kind: s.next || s.final ? 'read' : s.watch ? 'watch' : 'act', how: s.next || s.final ? 'next' : 'player' });
        };
        T.check = function () {
          const was = this.advancing;
          check.call(this);
          const s = this.current(), last = log[log.length - 1];
          if (!was && this.advancing && s && s.watch && last) {
            last.how = !this.holding ? 'auto' : document.querySelector('.coach-actions:not([hidden]) .btn-primary') ? 'next' : 'held-auto';
          }
        };
      });
      await p.tap('#r-tutorial');
      await sleep(500);
      const seen = [];
      let guard = 0, drewExtra = false;
      const back = {}, checks = [];
      const where = () => p.evaluate(() => {
        const t = CT.App.tutorial, s = CT.App.session, v = s.view('p0', { events: false });
        const me = v.players.find(x => x.id === 'p0');
        return { at: 'L' + (t.index + 1) + '-S' + (t.step + 1), phase: v.phase, hand: v.hand.map(c => c.id).join(' '), committed: me.committed,
          canLead: v.canLead, secondsLeft: v.turnEndsAt ? Math.round((v.turnEndsAt - s.now()) / 1000) : null };
      });
      while (guard++ < 800) {
        const st = await p.evaluate(() => {
          const t = CT.App.tutorial; if (!t) return { done: true };
          const s = t.current(); const v = CT.App.session.view('p0', { events: false });
          const held = !s.next && !s.final && !!document.querySelector('.coach-actions:not([hidden]) .btn-primary');
          return { done: false, lesson: t.index, step: t.step, next: !!s.next, final: !!s.final, held,
            canLead: v.canLead, canFollow: v.canFollow, mustDraw: v.mustDraw, mayDraw: v.mayDraw, canTake: v.canTake, playable: v.playable };
        });
        if (st.done) break;
        const key = 'L' + (st.lesson + 1) + '-S' + (st.step + 1);
        if (!seen.includes(key)) { seen.push(key); await sleep(500); await shot(p, '31-tut-' + key); }
        if (st.final) break;
        // Previous: from a held note, across a lesson boundary, and back into the time limit
        const tryBack = { 'L1-S6': 'l1', 'L2-S1': 'l2', 'L5-S3': 'l5' }[key];
        if (tryBack && !back[tryBack]) {
          back[tryBack] = true;
          await p.tap('[data-act="prev"]');
          await sleep(600);
          checks.push('Previous from ' + key + ' → ' + JSON.stringify(await where()));
          if (key === 'L1-S6') await shot(p, '32-tut-previous-L1-S5');
          continue;
        }
        if (st.next || st.held) { await p.tap('.coach-actions .btn-primary'); await sleep(300); continue; }
        if (st.canTake) { const t = await p.$('[data-take]'); if (t) await t.tap(); await sleep(300); continue; }
        if (st.mustDraw) { await p.tap('#t-deck'); await sleep(620); continue; }
        if (st.lesson === 2 && st.mayDraw && !drewExtra) { drewExtra = true; await sleep(600); await p.tap('#t-deck'); await sleep(620); continue; }
        if (st.lesson === 4 && st.canLead) { await sleep(400); continue; }      // let the 8-second limit run out
        if (st.canLead || st.canFollow) {
          const id = st.playable[st.playable.length - 1];
          await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 10, y: 24 } }); await sleep(200);
          await p.tap(`.hcard[data-id="${id}"]`, { position: { x: 10, y: 24 } }); await sleep(300);
          continue;
        }
        await sleep(250);
      }
      const finalText = await p.evaluate(() => document.querySelector('.coach-title').textContent);
      await p.tap('[data-act="home"]');
      await sleep(400);
      const after = await p.evaluate(() => ({ screen: CT.App.screen, tutorial: !!CT.App.tutorial, save: Object.keys(localStorage).some(k => /^cardtable\.save\./.test(k)) }));
      console.log('  steps:', seen.join(' '));
      checks.forEach(c => console.log('  ' + c));
      // Notes that left on their own must have stayed up for their reading time.
      const notes = await p.evaluate(() => window.__tut.map((e, i, a) => Object.assign({}, e, { shown: a[i + 1] ? Math.round(a[i + 1].t - e.t) : null })));
      notes.filter(n => n.kind === 'watch').forEach(n => console.log('  watch note ' + n.key + ': ' + n.how + ', up ' + n.shown + ' ms, reading time ' + n.reading + ' ms'));
      const rushed = notes.filter(n => (n.how === 'auto' || n.how === 'held-auto') && n.shown != null && n.shown < n.reading);
      console.log('  notes that left before their reading time:', rushed.length ? rushed.map(n => n.key + ' (' + n.shown + '/' + n.reading + ' ms)') : 'none');
      console.log('  final title:', finalText, '· after leaving:', after);
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    if (SCENARIO === 'timer') {
      // Sit idle with a 15-second limit: the countdown appears, then a card is played for you.
      const p = await open(browser, { ctx: { viewport: { width: 390, height: 844 } }, seed: 31,
        settings: { format: 2, burns: { opponents: 3, options: { leadCard: 'suitOnly', turnTime: '15' } } } });
      await p.tap('[data-play="burns"]');
      await sleep(200);
      await p.tap('#s-deal');
      let v = await view(p), guard = 0;
      while (v.phase === 'over' && guard++ < 6) { await p.waitForSelector('#r-again'); await p.tap('#r-again'); await sleep(2500); v = await view(p); }
      while (!(v.turnLeft != null && v.turnLeft < 8000 && (v.canFollow || v.mustDraw || v.canLead)) && guard++ < 400) { await sleep(200); v = await view(p); }
      await shot(p, '14-timer-running-out');
      const hand = v.hand;
      while ((v.canFollow || v.mustDraw || v.canLead) && guard++ < 600) { await sleep(200); v = await view(p); }
      await sleep(300);
      await shot(p, '15-timed-out');
      const log = await p.evaluate(() => CT.App.table.logItems.map(i => i.html.replace(/<[^>]+>/g, '')).filter(t => /Time ran out|random/.test(t)));
      console.log('  hand before', hand, 'phase now', v.phase, '· log:', log.slice(-3));
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    if (SCENARIO === 'take') {
      // Force a deck-empty take where you are the one who can't follow.
      const p = await open(browser, { ctx: { viewport: { width: 390, height: 844 } }, seed: 77,
        settings: { format: 2, burns: { opponents: 3, options: { leadCard: 'suitOnly' } } } });
      await p.tap('[data-play="burns"]');
      await sleep(200);
      await p.tap('#s-deal');
      await p.evaluate(() => {
        const st = CT.App.session.state;
        const card = id => ({ id, rank: id.slice(0, -1), suit: id.slice(-1) });
        const hands = [['2H', '3H', '4C', '5D'], ['6S', '7S', '8H', '9H'], ['10S', 'JS', 'QC', '2C'], ['AS', '3S', '4D', '5H']];
        const used = new Set([].concat(...hands, ['KS']));
        hands.forEach((h, i) => { st.players[i].hand = h.map(card); });
        st.starter = card('KS');
        st.deck = [];
        st.discard = CT.standardDeck().filter(c => !used.has(c.id));
      });
      let v = await view(p);
      let guard = 0;
      while (!(v.canTake) && guard++ < 200) { await sleep(150); v = await view(p); }
      await sleep(1200);
      await shot(p, '10-take-you');
      const before = (await view(p)).hand;
      const t = await p.$('[data-take]');
      const id = await t.getAttribute('data-take');
      await t.tap();
      await sleep(700);
      const after = await view(p);
      console.log('  took', id, '→ hand', before, '→', after.hand, 'phase', after.phase);
      await shot(p, '11-after-take');
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    if (SCENARIO === 'friends') {
      // Friends and the leaderboard, with three phones against the local game server
      // (cd server && npm run dev): a phone, a small phone and a landscape phone.
      const server = process.env.SERVER || 'ws://127.0.0.1:8787';
      const rec = (played, won, streak, bestStreak, extra, online) => Object.assign({ played, won, streak, bestStreak }, extra, online ? { online } : {});
      const odaneStats = {
        burns: rec(14, 6, 2, 3, { sets: 41, flushWins: 1, slapsGiven: 7, burned: 1, slapsTaken: 3 }, { played: 5, won: 3, streak: 2, bestStreak: 2, sets: 16, slapsGiven: 4 }),
        bull: rec(9, 4, 0, 2, { calls: 12, callsRight: 8, caught: 5, piles: 9 }, { played: 2, won: 1, streak: 1, bestStreak: 1, calls: 3, callsRight: 2, caught: 1, piles: 2 }),
        donkey: rec(3, 1, 1, 1, { fours: 2, bestReact: 512, letters: 9, donkeys: 1 })
      };
      const tessStats = {
        burns: rec(20, 7, 0, 4, { sets: 55, flushWins: 2 }),
        bull: rec(4, 3, 3, 3, { calls: 6, callsRight: 5, caught: 2, piles: 3 }, { played: 4, won: 3, streak: 3, bestStreak: 3, calls: 6, callsRight: 5, caught: 2, piles: 3 }),
        stripme: rec(6, 4, 1, 2, { roundsWon: 13, garmentsTaken: 9, roundsLost: 8, garmentsLost: 5, piles: 30 })
      };
      const base = { 'cardtable.server': server };
      const odane = await open(browser, { ctx: { viewport: { width: 390, height: 844 } }, seed: 71, storage: Object.assign({ 'cardtable.online.v1': { name: 'Odane' }, 'cardtable.stats.v1': odaneStats }, base) });
      const tess = await open(browser, { ctx: { viewport: { width: 360, height: 640 } }, seed: 72, storage: Object.assign({ 'cardtable.online.v1': { name: 'Tess' }, 'cardtable.stats.v1': tessStats }, base) });
      const ravi = await open(browser, { ctx: { viewport: { width: 844, height: 390 } }, seed: 73, speed: 40, storage: base });
      const pages = [odane, tess, ravi];
      const tag = 'fr';
      const checks = [];
      const look = p => p.evaluate(() => {
        const f = CT.App.friends;
        const text = sel => (document.querySelector(sel) || {}).textContent || '';
        return { screen: CT.App.screen, code: f.code(), friends: f.data.friends.map(x => x.name), status: f.status,
          rows: [...document.querySelectorAll('#f-board .board-row')].map(r => (r.querySelector('.rank').textContent || '·') + ' ' + r.querySelector('.name').textContent.trim() + ' ' + r.querySelector('.val').textContent + ' (' + r.querySelector('.sub').textContent + ')'),
          error: text('#f-error:not([hidden])') || text('#o-error:not([hidden])'), note: text('#f-note'), toast: text('#toast.show'), tile: text('.friends-tile .tag'), help: text('.board-help') };
      });
      const settle = async p => { await p.waitForFunction(() => CT.App.friends.status !== 'loading', null, { timeout: 10000 }); await sleep(300); };
      const toBoard = p => p.evaluate(() => { const b = document.getElementById('f-board'); b.closest('.setup-body').scrollTop = b.offsetTop - 60; });

      // home: the Friends tile, before any friends
      await odane.evaluate(() => document.querySelector('.friends-tile').scrollIntoView({ block: 'center' }));
      await sleep(200);
      await shot(odane, tag + '-01-home-tile');
      checks.push('home tile: "' + (await look(odane)).tile + '"');
      await odane.tap('[data-friends]');
      await settle(odane);
      const o1 = await look(odane);
      checks.push('Odane opens Friends → code ' + o1.code + ', leaderboard ' + JSON.stringify(o1.rows));
      await shot(odane, tag + '-02-odane-no-friends');
      // Ravi has never been online: a name first
      await ravi.tap('[data-friends]');
      await sleep(400);
      await shot(ravi, tag + '-03-ravi-name-first');
      await ravi.tap('#f-name-go');
      checks.push('Ravi saves no name → "' + (await look(ravi)).error + '"');
      await ravi.fill('#o-name', 'Ravi');
      await ravi.tap('#f-name-go');
      await settle(ravi);
      const r1 = await look(ravi);
      checks.push('Ravi named → code ' + r1.code + ', his online name now "' + await ravi.evaluate(() => CT.App.online.data.name) + '"');
      await shot(ravi, tag + '-04-ravi-code-landscape');
      // Tess adds Odane by typing his code in lower case, with a dash
      await tess.tap('[data-friends]');
      await settle(tess);
      const typed = o1.code.slice(0, 4).toLowerCase() + '-' + o1.code.slice(4).toLowerCase();
      await tess.fill('#f-code', typed);
      checks.push('Tess types "' + typed + '" → the field shows "' + await tess.inputValue('#f-code') + '"');
      await tess.tap('#f-go');
      await tess.waitForFunction(() => CT.App.friends.data.friends.length === 1, null, { timeout: 10000 });
      await sleep(300);
      const t1 = await look(tess);
      checks.push('Tess adds Odane → toast "' + t1.toast + '", leaderboard ' + JSON.stringify(t1.rows));
      await shot(tess, tag + '-05-tess-added-odane');
      await toBoard(tess); await sleep(200);
      await shot(tess, tag + '-06-tess-board-small');
      // Odane sees Tess too, just by refreshing
      await odane.tap('#f-refresh');
      await settle(odane);
      checks.push('Odane refreshes → friends ' + JSON.stringify((await look(odane)).friends));
      // codes that don't work
      for (const bad of ['ABC', o1.code, 'ZZZZ2222']) {
        await odane.fill('#f-code', bad);
        await odane.tap('#f-go');
        await odane.waitForSelector('#f-error:not([hidden])', { timeout: 10000 });
        checks.push('Odane adds "' + bad + '" → "' + (await look(odane)).error + '"');
        await sleep(150);
      }
      await shot(odane, tag + '-07-odane-bad-code');
      await odane.fill('#f-code', '');
      // Ravi opens Odane's invite link
      await ravi.goto('file://' + wrapperPath + '?friend=' + o1.code, { waitUntil: 'domcontentloaded' });
      await ravi.waitForSelector('#f-code', { timeout: 5000 });
      await sleep(600);
      checks.push('Ravi opens the invite link → ' + JSON.stringify(await ravi.evaluate(() => ({ screen: CT.App.screen, field: document.getElementById('f-code').value, address: location.search, help: document.getElementById('f-help').textContent }))));
      await shot(ravi, tag + '-08-ravi-invite-link');
      await ravi.tap('#f-go');
      await ravi.waitForFunction(() => CT.App.friends.data.friends.length === 1, null, { timeout: 10000 });
      await sleep(300);
      checks.push('Ravi adds Odane → leaderboard ' + JSON.stringify((await look(ravi)).rows));
      // the leaderboard: by game and stat, every game or online only
      await odane.tap('#f-refresh');
      await settle(odane);
      await toBoard(odane); await sleep(200);
      checks.push('Odane overall → ' + JSON.stringify((await look(odane)).rows));
      await shot(odane, tag + '-09-odane-overall');
      await odane.tap('[data-f-mode="burns"]'); await sleep(150);
      await odane.tap('[data-f-metric="sets"]'); await sleep(150);
      checks.push('Burns, sets won → ' + JSON.stringify((await look(odane)).rows));
      await shot(odane, tag + '-10-burns-sets');
      await odane.tap('[data-f-mode="bull"]'); await sleep(150);
      await odane.tap('[data-f-metric="callRate"]'); await sleep(150);
      const bull = await look(odane);
      checks.push('Bull, calls right → ' + JSON.stringify(bull.rows) + ' · "' + bull.help + '"');
      await shot(odane, tag + '-11-bull-call-rate');
      await odane.tap('[data-f-online="1"]'); await sleep(150);
      checks.push('… online only → ' + JSON.stringify((await look(odane)).rows));
      await shot(odane, tag + '-12-bull-online');
      await odane.tap('[data-f-mode="donkey"]'); await sleep(150);
      await odane.tap('[data-f-online="0"]'); await sleep(150);
      await odane.tap('[data-f-metric="bestReact"]'); await sleep(150);
      checks.push('Donkey, fastest put-down (smaller wins) → ' + JSON.stringify((await look(odane)).rows));
      await odane.tap('[data-f-mode="stripme"]'); await sleep(150);
      await shot(odane, tag + '-13-stripme-pills');
      // side by side with Tess, then remove her
      await odane.tap('[data-f-mode="bull"]'); await sleep(150);
      const tessCode = (await look(tess)).code;
      await odane.tap('.board-row[data-who="' + tessCode + '"]');
      await sleep(450);
      await shot(odane, tag + '-14-compare-tess');
      checks.push('Tess and Odane, Bull → ' + JSON.stringify(await odane.evaluate(() => [...document.querySelectorAll('.vs tbody tr')].map(tr => [...tr.children].map(c => (c.className === 'better' ? '▲' : '') + c.textContent).join(' | ')))));
      await odane.tap('#f-remove'); await sleep(250);
      await shot(odane, tag + '-15-remove-confirm');
      await odane.tap('#f-remove-yes');
      await odane.waitForFunction(() => !CT.App.sheet, null, { timeout: 10000 });
      await sleep(200);
      const o3 = await look(odane);
      checks.push('Odane removes Tess → friends ' + JSON.stringify(o3.friends) + ', toast "' + o3.toast + '"');
      await tess.tap('#f-refresh');
      await settle(tess);
      checks.push('… and Tess’s list after refreshing: ' + JSON.stringify((await look(tess)).friends));
      // your own stats on the small phone
      await toBoard(tess); await sleep(150);
      await tess.tap('.board-row.me');
      await sleep(450);
      await shot(tess, tag + '-16-tess-own-stats');
      await tess.tap('#overlay [data-close]'); await sleep(200);
      // Ravi plays a quick game of Donkey on his own (fast-forwarded); his stats reach Odane
      await ravi.tap('#f-back'); await sleep(300);
      await ravi.tap('[data-play="donkey"]'); await sleep(300);
      await ravi.tap('#s-deal');
      await ravi.waitForFunction(() => CT.App.sheet === 'result', null, { timeout: 180000 });
      const rd = await ravi.evaluate(() => CT.App.stats.donkey);
      checks.push('Ravi finishes a game of Donkey → his record ' + JSON.stringify(rd));
      await sleep(3000);
      await odane.tap('#f-refresh');
      await settle(odane);
      await odane.tap('[data-f-mode="donkey"]'); await sleep(150);
      await odane.tap('[data-f-metric="played"]'); await sleep(150);
      const od = await look(odane);
      checks.push('Odane sees Ravi’s game → ' + JSON.stringify(od.rows));
      await shot(odane, tag + '-17-ravi-donkey-arrives');
      // offline: what was saved is still there
      await odane.context().setOffline(true);
      await odane.tap('#f-refresh');
      await settle(odane);
      const off = await look(odane);
      checks.push('Odane offline → status ' + off.status + ', note "' + off.note + '", rows still ' + off.rows.length);
      await odane.evaluate(() => { document.querySelector('.friends-body').scrollTop = 0; });
      await shot(odane, tag + '-18-offline');
      await odane.context().setOffline(false);
      await odane.tap('#f-retry');
      await settle(odane);
      checks.push('… back online → status ' + (await look(odane)).status);
      // in a room: Add next to someone who isn't a friend yet
      await odane.tap('#f-back'); await sleep(300);
      checks.push('home tile now: "' + (await look(odane)).tile + '"');
      await odane.tap('[data-online="create"]'); await sleep(300);
      await odane.tap('#o-go');
      await odane.waitForSelector('.room-code', { timeout: 10000 });
      const room = (await odane.textContent('.room-code')).trim();
      await tess.tap('#f-back'); await sleep(300);
      await tess.tap('[data-online="join"]'); await sleep(300);
      await tess.fill('#o-code', room);
      await tess.tap('#o-go');
      await tess.waitForSelector('.room-code', { timeout: 10000 });
      await sleep(900);
      const seats = p => p.evaluate(() => [...document.querySelectorAll('.lobby-seat')].map(li => li.querySelector('.who').textContent + (li.querySelector('.add-friend') ? ' [Add]' : '')));
      checks.push('Odane’s room → ' + JSON.stringify(await seats(odane)) + ' · Tess’s → ' + JSON.stringify(await seats(tess)));
      await odane.evaluate(() => document.querySelector('.lobby-seats').scrollIntoView({ block: 'center' }));
      await sleep(200);
      await shot(odane, tag + '-19-lobby-add');
      await odane.tap('.add-friend');
      await odane.waitForFunction(() => CT.App.friends.data.friends.some(f => f.name === 'Tess'), null, { timeout: 10000 });
      await tess.waitForFunction(() => CT.App.friends.data.friends.some(f => f.name === 'Odane'), null, { timeout: 10000 });
      await sleep(300);
      checks.push('Odane taps Add → his room ' + JSON.stringify(await seats(odane)) + ', toast "' + (await look(odane)).toast + '" · Tess’s room ' + JSON.stringify(await seats(tess)) + ', toast "' + (await look(tess)).toast + '"');
      await shot(odane, tag + '-20-lobby-friends');
      await tess.evaluate(() => document.querySelector('.lobby-seats').scrollIntoView({ block: 'center' }));
      await sleep(200);
      await shot(tess, tag + '-21-tess-told');
      checks.forEach(c => console.log('  ' + c));
      const errors = [].concat(...pages.map(p => p.errors)).filter(e => !/ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(e));
      console.log('  errors:', errors.length ? errors : 'none');
    }

    /* Flicking cards: a card flicked up is played from where it was let go, a small or slow
       lift goes back to the hand, one you may not play explains why, and nothing is left behind. */
    if (SCENARIO === 'flick') {
      const p = await open(browser, { ctx: { viewport: { width: 390, height: 844 } }, seed: 11 });
      const cdp = await p.context().newCDPSession(p);
      const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      // where to put a finger on a card: a spot of it that no other card covers
      const spot = id => p.evaluate(id => {
        const el = CT.App.table.handEls[id], r = el.getBoundingClientRect();
        for (let y = r.top + 14; y < r.bottom - 8; y += 9) for (let x = r.left + 8; x < r.right - 6; x += 7) if (document.elementFromPoint(x, y) && document.elementFromPoint(x, y).closest('.hcard') === el) return { x, y };
        return null;
      }, id);
      const drag = async (id, dx, dy, steps, gap) => {
        const at = await spot(id);
        await touch('touchStart', at.x, at.y);
        for (let i = 1; i <= steps; i++) { await touch('touchMove', at.x + dx * i / steps, at.y + dy * i / steps); await sleep(gap); }
        const mid = await p.evaluate(() => ({ ghosts: document.querySelectorAll('#fx .dragged').length, held: document.querySelectorAll('.hcard.held').length, armed: document.querySelectorAll('.armed').length }));
        await touch('touchEnd');
        return mid;
      };
      const left = () => p.evaluate(() => ({ dragged: document.querySelectorAll('#fx .dragged').length, held: document.querySelectorAll('.hcard.held').length, sel: CT.App.table.selected }));
      const state = () => p.evaluate(() => { const v = CT.App.table.v; return { n: v.hand.length, ids: v.hand.map(c => c.id), playable: v.playable || [], canPlay: !!(v.canLead || v.canFollow || v.canPass || v.canPlay), phase: v.phase }; });
      const until = async (what, fn, ms) => { for (let t = 0; t < (ms || 40000); t += 60) { const v = await p.evaluate(fn); if (v) return v; await sleep(60); } throw new Error('never: ' + what); };

      // Burns
      await p.tap('[data-play="burns"]'); await sleep(350); await p.tap('#s-deal');
      const ready = () => { const t = CT.App.table, v = t && t.v; if (v && v.mustDraw && !document.querySelector('.deck.cooling')) t.tapDeck(); if (v && v.canTake) t.take(v.table.find(e => e.card && !e.takenBy).card.id); return v && (v.canLead || v.canFollow) && v.playable.length && v.playable.length < v.hand.length && !Object.keys(t.hidden).length; };
      await until('a card to follow with', ready);
      await sleep(700);
      let s = await state();
      const id = s.playable[0], not = s.ids.find(x => !s.playable.includes(x));
      let mid = await drag(id, 6, -34, 8, 40);        // a slow, short lift
      await sleep(500);
      check(mid.ghosts === 1 && mid.held === 1 && !mid.armed, 'a lifted card follows the finger');
      check((await state()).n === s.n && !(await left()).dragged && !(await left()).held, 'let go too soon, it goes back to the hand');
      await drag(not, 4, -90, 8, 16);
      await sleep(400);
      check((await state()).n === s.n && /Follow/.test(await p.textContent('#toast')), 'a card of another suit isn’t played, and says why: ' + (await p.textContent('#toast')).trim());
      await shot(p, 'flick-1-not-that-one');
      await drag(id, 60, -5, 6, 16);                  // sideways: nothing
      check((await state()).n === s.n && !(await left()).dragged, 'sliding sideways plays nothing');
      const at = await spot(id);
      await touch('touchStart', at.x, at.y);
      for (let i = 1; i <= 7; i++) { await touch('touchMove', at.x + i * 4, at.y - i * 14); await sleep(16); }
      await shot(p, 'flick-2-held');
      check(await p.evaluate(() => document.querySelectorAll('.armed').length === 1), 'lifted far enough, it glows');
      await touch('touchEnd');
      await sleep(60);
      check((await state()).n === s.n - 1, 'let go, it is played');
      await sleep(600);
      const l = await left();
      check(!l.dragged && !l.held && !l.sel, 'nothing left behind in the hand or in the air');
      // a quick, short flick counts as well
      await until('the next card to play', ready);
      await sleep(700);
      s = await state();
      await drag(s.playable[0], 0, -60, 2, 0);       // short of the glow, but fast
      await sleep(120);
      check((await state()).n === s.n - 1, 'a quick flick plays too');
      // tapping still works
      await until('one more card to play', ready);
      await sleep(700);
      s = await state();
      for (let i = 0; i < 2; i++) { const a = await spot(s.playable[0]); await p.touchscreen.tap(a.x, a.y); await sleep(500); }
      check((await state()).n === s.n - 1, 'tapping a card twice still plays it');
      await p.evaluate(() => CT.App.showHome());

      // Donkey
      await sleep(400);
      await p.tap('[data-play="donkey"]'); await sleep(350); await p.tap('#s-deal');
      await until('your turn to pass', () => { const t = CT.App.table, v = t && t.v; return v && v.canPass && !v.canDeclare && !Object.keys(t.hidden).length; });
      await sleep(500);
      s = await state();
      await drag(s.ids[0], 8, -100, 7, 14);
      await sleep(150);
      check((await state()).n === s.n - 1, 'Donkey: a flicked card is passed');
      await sleep(600);
      check(!(await left()).dragged && !(await left()).held, 'Donkey: nothing left behind');
      await p.evaluate(() => CT.App.showHome());

      // Bull: along with the ones already picked
      await sleep(400);
      await p.tap('[data-play="bull"]'); await sleep(350); await p.tap('#s-deal');
      await until('your turn in Bull', () => { const t = CT.App.table, v = t && t.v; return v && v.canPlay && (v.openAt == null || t.session.now() >= v.openAt) && !Object.keys(t.hidden).length; }, 90000);
      await sleep(400);
      s = await state();
      const a = await spot(s.ids[2]);
      await p.touchscreen.tap(a.x, a.y);
      await sleep(450);
      check(await p.evaluate(() => CT.App.table.selected.length === 1), 'Bull: one card picked by tapping');
      await drag(s.ids[5], 0, -110, 7, 14);
      await sleep(150);
      check((await state()).n === s.n - 2, 'Bull: a flick plays that card and the one picked');
      await shot(p, 'flick-3-bull');
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    /* Settings: volumes, the table's colour and the card backs, changed at once, kept on the
       phone, and reachable from a game (which waits meanwhile). */
    if (SCENARIO === 'look') {
      const p = await open(browser, { ctx: { viewport: { width: 390, height: 844 } }, seed: 11 });
      const look = () => p.evaluate(() => ({ table: document.documentElement.dataset.table, back: document.documentElement.dataset.back, board: getComputedStyle(document.body).backgroundColor, bar: (document.querySelector('meta[name="theme-color"]') || {}).content, vol: CT.UI.Sound.volume, music: CT.UI.Music.volume, on: CT.UI.Sound.on, saved: JSON.parse(localStorage.getItem('cardtable.settings.v1') || '{}') }));
      const start = await look();
      check(start.table === 'teal' && start.back === 'flame' && start.vol === 1, 'starts as it always was: teal, the flame, full volume');
      await p.tap('#h-settings');
      await sleep(600);
      await shot(p, 'look-1-settings');
      await p.tap('[data-table-pick="wine"]');
      await p.tap('[data-back-pick="sea"]');
      await p.evaluate(() => { const r = document.getElementById('set-sound-v'); r.value = 40; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); const m = document.getElementById('set-music-v'); m.value = 25; m.dispatchEvent(new Event('input', { bubbles: true })); });
      await sleep(400);
      await shot(p, 'look-2-changed');
      let now = await look();
      check(now.table === 'wine' && now.bar === '#4A1C2A' && now.board !== start.board, 'the table changes colour, and the status bar with it');
      check(now.back === 'sea' && now.vol === 0.4 && now.music === 0.25, 'card backs and volumes change');
      await p.tap('[data-mute="sound"]');
      check(!(await look()).on, 'effects off');
      await p.tap('[data-mute="sound"]');
      check((await look()).on, '…and on again');
      const slide = (id, v) => p.evaluate(([id, v]) => { const r = document.getElementById(id); r.value = v; r.dispatchEvent(new Event('input', { bubbles: true })); }, [id, v]);
      await slide('set-music-v', 0);
      check(await p.evaluate(() => !CT.UI.Music.on && document.querySelector('#set-music').classList.contains('muted')), 'music turned right down is off');
      await p.tap('[data-mute="music"]');
      check(await p.evaluate(() => CT.UI.Music.on && CT.UI.Music.volume === 0.6 && document.getElementById('set-music-v').value === '60'), 'turned on again, you can hear it');
      await slide('set-music-v', 25);
      await p.tap('#overlay .btn[data-close]');
      await sleep(400);
      await shot(p, 'look-3-home');
      await p.reload({ waitUntil: 'domcontentloaded' });
      await sleep(500);
      now = await look();
      check(now.table === 'wine' && now.back === 'sea' && now.vol === 0.4 && now.music === 0.25, 'all kept after closing the app');
      for (const m of ['burns', 'donkey', 'bull', 'stripme']) {
        await p.tap(`[data-play="${m}"]`); await sleep(400); await p.tap('#s-deal'); await sleep(3200);
        await shot(p, 'look-4-' + m);
        await p.evaluate(() => CT.App.showHome());
        await sleep(400);
      }
      await p.tap('[data-play="burns"]'); await sleep(400); await p.tap('#s-deal'); await sleep(2600);
      await p.tap('#t-menu'); await sleep(500);
      await p.tap('#m-settings'); await sleep(500);
      const clock = await p.evaluate(() => CT.App.session.now());
      await p.tap('[data-table-pick="teal"]');
      await sleep(700);
      check(clock === await p.evaluate(() => CT.App.session.now()), 'the game waits while the settings are open');
      await p.tap('#overlay .btn[data-close]'); await sleep(400);
      check(clock < await p.evaluate(() => CT.App.session.now()) && (await look()).table === 'teal', '…and carries on afterwards');
      // a setting from a newer version, or a broken one, doesn't stop the app
      await p.evaluate(() => { localStorage.setItem('cardtable.settings.v1', JSON.stringify({ format: 2, table: 'gold', back: 7, soundVolume: 'loud', musicVolume: 900 })); });
      await p.reload({ waitUntil: 'domcontentloaded' }); await sleep(500);
      now = await look();
      check(now.table === 'teal' && now.back === 'flame' && now.vol === 1 && now.music === 1, 'settings it doesn’t know fall back to the usual ones');
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    /* The installed app (docs/, over http): the phone's Back button, the screen staying on,
       and going home the moment a game ends. */
    if (SCENARIO === 'app') {
      const http = require('http');
      const docs = path.join(__dirname, '..', 'docs');
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
      const web = http.createServer((q, r) => {
        const f = path.join(docs, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
        if (!f.startsWith(docs) || !fs.existsSync(f)) { r.statusCode = 404; r.end(); return; }
        r.setHeader('content-type', types[path.extname(f)] || 'application/octet-stream');
        r.end(fs.readFileSync(f));
      });
      await new Promise(ok => web.listen(0, '127.0.0.1', ok));
      try {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
        const p = await ctx.newPage();
        p.errors = [];
        p.on('pageerror', e => p.errors.push(e.message));
        await p.addInitScript(() => {
          window.__awake = 0;
          Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: () => { window.__awake++; const l = new EventTarget(); l.release = () => { window.__awake--; l.dispatchEvent(new Event('release')); return Promise.resolve(); }; return Promise.resolve(l); } } });
        });
        await p.goto('about:blank');
        await p.goto('http://127.0.0.1:' + web.address().port + '/', { waitUntil: 'load' });
        await p.evaluate(() => localStorage.setItem('cardtable.tutorials.v1', JSON.stringify({ burns: 'offered', donkey: 'offered', bull: 'offered', stripme: 'offered' })));
        await p.reload({ waitUntil: 'load' });
        await sleep(500);
        const where = () => p.evaluate(() => CT.App.screen + (CT.App.sheet ? '/' + CT.App.sheet : ''));
        const back = async () => { await p.evaluate(() => history.back()); await sleep(450); return where(); };
        await p.tap('[data-play="burns"]'); await sleep(450);
        check(await where() === 'setup', 'the setup');
        check(await back() === 'home', 'Back from the setup goes to the games');
        await p.tap('#h-settings'); await sleep(450);
        check(await where() === 'home/settings', 'settings open');
        check(await back() === 'home', 'Back closes the settings');
        await p.tap('[data-play="burns"]'); await sleep(450);
        await p.tap('#s-deal'); await sleep(2600);
        check(await where() === 'table', 'a game');
        check(await p.evaluate(() => window.__awake) === 1, 'the screen is kept on during it');
        check(await back() === 'table/menu', 'Back at the table opens the menu, and the game waits');
        await p.tap('#m-rules'); await sleep(450);
        check(await where() === 'table/rules', 'the rules');
        check(await back() === 'table', 'Back closes them');
        await p.tap('#t-menu'); await sleep(450);
        await p.tap('#m-home'); await sleep(600);
        check(await where() === 'home', 'back to the games from the menu');
        check(await p.evaluate(() => window.__awake) === 0, 'the screen may go off again');
        // at the games there's nothing left to close: Back leaves the app
        await p.evaluate(() => { setTimeout(() => history.back(), 0); }); await sleep(700);
        check(p.url() === 'about:blank', 'Back from the games leaves the app');
        await p.goForward({ waitUntil: 'load' }).catch(() => {}); await sleep(600);
        check(await p.evaluate(() => !!document.querySelector('#h-resume')), 'and the game is still there to resume');

        // a game that ends just as you leave the table: counted once, and no result sheet over the games
        await p.evaluate(() => {
          const players = [{ id: 'p0', name: 'You', isBot: false }, { id: 'p1', name: 'Mia', isBot: true }];
          const s = new CT.Session({ modeId: 'burns', players, options: {}, seed: 5 });
          CT.App.game = { modeId: 'burns', opponents: 1, options: {}, names: ['Mia'] };
          CT.App.attach(s, false);
          s.state.phase = 'over'; s.state.winners = ['p0']; s.state.winReason = 'empty';
          s._changed({ type: 'tick' });
          CT.App.showHome();
        });
        await sleep(3000);
        check(await where() === 'home', 'no result sheet over the games');
        check(await p.evaluate(() => (JSON.parse(localStorage.getItem('cardtable.stats.v1')) || {}).burns.played) === 1, 'the game counted, once');
        console.log('  errors:', p.errors.length ? p.errors : 'none');
        if (p.errors.length) process.exitCode = 1;
      } finally { web.close(); }
    }

    /* "Reduce motion" on: nothing flies, sparks or shakes, and the game plays just the same. */
    if (SCENARIO === 'reduced') {
      const p = await open(browser, { ctx: { viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' }, seed: 11, speed: 3 });
      await p.evaluate(() => {
        window.__moved = 0;
        new MutationObserver(l => l.forEach(m => m.addedNodes.forEach(n => { if (n.id === 'sparks' || (n.classList && n.classList.contains('leaving')) || (m.target.id === 'fx')) window.__moved++; }))).observe(document.body, { childList: true, subtree: true });
      });
      await p.tap('[data-play="burns"]'); await sleep(200);
      await p.tap('#s-deal');
      const v = await playGame(p, 'reduced', ['deal', 'follow', 'reveal', 'result']);
      console.log('  played through →', v.reason, v.winners);
      check(await p.evaluate(() => window.__moved) === 0, 'nothing flew, sparked or slid away');
      check(await p.evaluate(() => CT.App.sheet) === 'result', 'the result shows');
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }

    /* Games left part-way: each keeps its own place, a choice on one game's setup
       stays with that game, and a finished table always has a way on. */
    if (SCENARIO === 'resume') {
      const stats = { burns: { played: 4, won: 2, streak: 1, bestStreak: 1, sets: 9, online: { played: 1, won: 1, streak: 1, bestStreak: 1 } } };
      const p = await open(browser, { ctx: { viewport: { width: 390, height: 844 } }, seed: 11, storage: { 'cardtable.stats.v1': stats } });
      const cards = () => p.evaluate(() => [...document.querySelectorAll('.going .resume')].map(e => e.querySelector('p').firstChild.textContent));
      const settings = () => p.evaluate(() => JSON.parse(localStorage.getItem('cardtable.settings.v1') || '{}'));
      const at = () => p.evaluate(() => CT.App.screen + (CT.App.sheet ? '/' + CT.App.sheet : ''));
      // one game's setup, then another's: only the second one changes
      await p.tap('[data-play="burns"]'); await sleep(350);
      await p.tap('#s-back'); await sleep(350);
      await p.tap('[data-play="bull"]'); await sleep(350);
      await p.tap('[data-opp="5"]'); await p.tap('[data-opt="turnTime"][data-val="15"]'); await sleep(100);
      let set = await settings();
      check(set.bull && set.bull.opponents === 5 && set.bull.options.turnTime === '15' && !set.burns, 'a choice for Bull is only for Bull');
      // two games left part-way
      await p.tap('#s-deal'); await sleep(900);
      await p.tap('#b-menu'); await sleep(350); await p.tap('#m-home'); await sleep(400);
      await p.tap('[data-play="burns"]'); await sleep(350); await p.tap('#s-deal'); await sleep(2700);
      const mine = await p.evaluate(() => CT.App.table.v.hand.map(c => c.id).sort().join());
      await p.tap('#t-menu'); await sleep(350); await p.tap('#m-home'); await sleep(450);
      check(JSON.stringify(await cards()) === '["Burns in progress","Bull in progress"]', 'both are there to resume, the latest first: ' + JSON.stringify(await cards()));
      await shot(p, 'resume-1-home');
      await p.tap('[data-resume="bull"]'); await sleep(500);
      check(await p.evaluate(() => CT.App.session.mode.id === 'bull' && CT.App.table.v.players.length === 6), 'Bull is resumed, all six of them');
      await p.tap('#b-menu'); await sleep(350); await p.tap('#m-home'); await sleep(400);
      // its setup offers it too, and says what dealing would do
      await p.tap('[data-play="burns"]'); await sleep(400);
      check(/Deal a new game/.test(await p.textContent('#s-deal')) && /ends the game in progress/.test(await p.textContent('.setup-foot')), 'the setup says a new deal ends the game in progress');
      await shot(p, 'resume-2-setup');
      await p.tap('#s-record'); await sleep(450);
      const rec = await p.evaluate(() => [...document.querySelectorAll('.sheet .vs tbody tr')].map(r => [...r.children].map(c => c.textContent.trim()).join('|')));
      check(rec[0] === 'Wins|2|1' && rec.some(r => r === 'Sets won|9|0'), 'your record in it, online games on their own: ' + rec.slice(0, 3).join(' · '));
      await shot(p, 'resume-3-record');
      await p.tap('#overlay .btn[data-close]'); await sleep(350);
      await p.tap('#s-resume'); await sleep(500);
      check(await p.evaluate(() => CT.App.table.v.hand.map(c => c.id).sort().join()) === mine, 'Burns is resumed with the same cards');
      // it ends: only that one is done with, and there's a way on from the table
      await p.evaluate(() => { const s = CT.App.session; s.state.phase = 'over'; s.state.winners = ['p0']; s.state.winReason = 'empty'; s.state.players[0].hand = []; s._changed({}); });
      await sleep(700);
      check(await at() === 'table/result' && /2 wins in a row/.test(await p.textContent('.result-form')), 'the result, with how you’re doing: ' + await p.textContent('.result-form'));
      await shot(p, 'resume-4-result');
      check(await p.evaluate(() => !localStorage.getItem('cardtable.save.v2.burns') && !!localStorage.getItem('cardtable.save.v2.bull')), 'the finished game isn’t kept; Bull still is');
      await p.tap('#r-table'); await sleep(400);
      check(!!(await p.$('.next-row #n-again')) && !!(await p.$('.next-row #n-result')), 'the finished table offers another game, and the result again');
      await shot(p, 'resume-5-finished');
      await p.tap('#t-menu'); await sleep(350);
      check(/^Back to the table/.test(await p.textContent('.menu-list')) && /Play again/.test(await p.textContent('#m-new')), 'its menu knows it’s over');
      await p.tap('#overlay .btn[data-close]'); await sleep(350);
      await p.tap('#n-result'); await sleep(400);
      check(await at() === 'table/result' && await p.evaluate(() => JSON.parse(localStorage.getItem('cardtable.stats.v1')).burns.played) === 5, 'the result again, and the game counted once');
      await p.tap('#r-table'); await sleep(350); await p.tap('#n-again'); await sleep(500);
      check(await p.evaluate(() => CT.App.session.state.phase === 'dealing' && !document.querySelector('.next-row')), 'and another game is dealt');
      // a game saved by a version that kept only one
      await p.evaluate(() => { CT.App.showHome(); const k = 'cardtable.save.v2.burns', v = localStorage.getItem(k); CT.App.session = null; localStorage.clear(); localStorage.setItem('cardtable.save.v1', v); });
      await p.reload({ waitUntil: 'domcontentloaded' }); await sleep(500);
      check(JSON.stringify(await cards()) === '["Burns in progress"]' && await p.evaluate(() => !localStorage.getItem('cardtable.save.v1')), 'a game saved before the update is still there');
      await p.tap('#h-resume'); await sleep(500);
      check(await p.evaluate(() => CT.App.session.mode.id === 'burns'), '…and resumes');
      console.log('  errors:', p.errors.length ? p.errors : 'none');
      if (p.errors.length) process.exitCode = 1;
    }

    /* A mouse and keyboard: moving along the hand and playing, each table's own keys,
       sheets that keep the focus and give it back, and a right-click that isn't a move. */
    if (SCENARIO === 'keys') {
      const p = await open(browser, { ctx: { viewport: { width: 1280, height: 820 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 }, seed: 11, speed: 2 });
      const v = f => p.evaluate(f);
      const until = async (what, fn, ms) => { for (let t = 0; t < (ms || 30000); t += 60) { if (await p.evaluate(fn)) return; await sleep(60); } throw new Error('never: ' + what); };
      await p.focus('#h-settings'); await p.keyboard.press('Enter'); await sleep(500);
      const out = new Set();
      for (let i = 0; i < 22; i++) { await p.keyboard.press('Tab'); out.add(await v(() => { const a = document.activeElement; return a === document.body || !!a.closest('#overlay'); })); }
      check(!out.has(false), 'Tab stays inside an open sheet');
      await p.keyboard.press('Escape'); await sleep(300);
      check(await v(() => !CT.App.sheet && document.activeElement.id === 'h-settings'), 'Esc closes it, and the focus is back where it was');
      await v(() => CT.App.openRules('burns', {})); await sleep(400);
      check(/Keyboard/.test(await p.textContent('.rules')) && /draw a card/.test(await p.textContent('.keys')), 'How to play lists the keys');
      await v(() => { document.querySelector('.sheet').scrollTop = 1e4; }); await shot(p, 'keys-1-rules');
      await p.keyboard.press('Escape'); await sleep(300);
      // Burns: D draws, a right-click doesn't, the arrows and Enter play a card
      await v(() => CT.App.startGame('burns', { opponents: 1, options: {} }));
      await until('a draw', () => { const t = CT.App.table; return t.v.canDraw && !Object.keys(t.hidden).length; });
      const n = () => v(() => CT.App.table.v.hand.length);
      let was = await n();
      await p.click('#t-deck', { button: 'right' }); await sleep(120);
      check(await n() === was, 'a right-click on the deck draws nothing');
      await p.keyboard.press('d'); await sleep(120);
      check(await n() === was + 1, 'D draws a card');
      await until('a card to play', () => { const t = CT.App.table; if (t.v.mustDraw && !document.querySelector('.deck.cooling')) t.tapDeck(); return (t.v.canLead || t.v.canFollow) && !Object.keys(t.hidden).length; });
      await sleep(300);
      was = await n();
      await v(() => document.activeElement.blur());
      await p.keyboard.press('ArrowRight'); await sleep(80);
      check(await v(() => document.activeElement.classList.contains('playable')), 'the arrows start from a card that can be played');
      await shot(p, 'keys-2-card');
      await p.keyboard.press('Enter'); await sleep(120);
      check(await v(() => !!CT.App.table.selected), 'Enter picks it');
      await p.keyboard.press('Enter'); await sleep(200);
      check(await n() === was - 1, '…and plays it');
      // with the deck empty and none of the suit, a card is taken from the set
      await v(() => {
        CT.App.startGame('burns', { opponents: 1, options: {} });
        const s = CT.App.session, st = s.state, C = id => ({ id, rank: id.slice(0, -1), suit: id.slice(-1) });
        Object.assign(st, { phase: 'lead', setNo: 3, leader: 'p1', starter: null, deck: [], phaseEndsAt: null, turnEndsAt: null });
        st.players[0].hand = [C('2S'), C('9C')]; st.players[1].hand = [C('KH'), C('3D')]; s._changed({});
      });
      await until('a card to take', () => CT.App.table.v.canTake);
      await sleep(400);
      await p.keyboard.press('ArrowRight'); await sleep(60);
      const label = await v(() => document.activeElement.getAttribute('aria-label'));
      await p.keyboard.press('Enter'); await sleep(200);
      check(/^Take the /.test(label) && await n() === 3, 'the arrows and Enter take a card from the set: “' + label + '”');
      await p.keyboard.press('Escape'); await sleep(350);
      check(await v(() => CT.App.sheet) === 'menu', 'Esc at the table opens the menu');
      await p.keyboard.press('Escape'); await sleep(300);
      check(!(await v(() => CT.App.sheet)), '…and closes it');
      // Strip-Me: the space bar turns a card over
      await v(() => CT.App.startGame('stripme', { opponents: 1, options: {} }));
      await until('your turn', () => CT.App.table.v.canPlay);
      was = await v(() => CT.App.table.v.plays);
      await p.keyboard.press(' '); await sleep(80);
      check(await v(() => CT.App.table.v.plays) > was, 'Space turns a card over in Strip-Me');
      // Bull: P plays what's picked
      await v(() => CT.App.startGame('bull', { opponents: 2, options: {} }));
      await until('your turn in Bull', () => { const t = CT.App.table, v = t.v; return v.canPlay && (v.openAt == null || t.session.now() >= v.openAt) && !Object.keys(t.hidden).length; }, 40000);
      was = await n();
      await v(() => document.activeElement.blur());
      await p.keyboard.press('ArrowRight'); await p.keyboard.press('Enter'); await sleep(80);
      await p.keyboard.press('p'); await sleep(200);
      check(await n() === was - 1, 'P plays the card picked in Bull');
      console.log('  errors:', p.errors.length ? p.errors : 'none');
      if (p.errors.length) process.exitCode = 1;
    }

    /* The four-colour deck, and the cards put aside in Burns. */
    if (SCENARIO === 'cards') {
      const p = await open(browser, { ctx: { viewport: { width: 390, height: 844 } }, seed: 11, speed: 3 });
      const ink = () => p.evaluate(() => { const o = {}; 'SHCD'.split('').forEach(s => { const c = CT.UI.makeCard({ id: '7' + s, rank: '7', suit: s }); document.body.appendChild(c); o[s] = getComputedStyle(c).color; c.remove(); }); return o; });
      let c = await ink();
      check(c.S === c.C && c.H === c.D && c.S !== c.H, 'two colours to begin with');
      await p.tap('#h-settings'); await sleep(500);
      await p.evaluate(() => document.querySelector('[data-suits-pick="four"]').scrollIntoView());
      await p.tap('[data-suits-pick="four"]'); await sleep(200);
      c = await ink();
      check(new Set(Object.values(c)).size === 4, 'four colours: no two suits alike');
      await shot(p, 'cards-1-settings');
      await p.reload({ waitUntil: 'domcontentloaded' }); await sleep(500);
      check(new Set(Object.values(await ink())).size === 4, 'kept after closing the app');
      await p.evaluate(() => CT.App.startGame('burns', { opponents: 3, options: { real: 'on' } })); await sleep(900);
      await p.tap('#t-aside'); await sleep(200);
      check(!(await p.evaluate(() => CT.App.sheet)) && /Nothing put aside yet/.test(await p.textContent('#toast')), 'an empty pile says what it’s for');
      // on to a set or two later
      for (let i = 0; i < 900; i++) {
        const v = await p.evaluate(() => { const t = CT.App.table, v = t.v; if (v.setNo > 2 && v.phase === 'follow') return true; if (!t.sending) { if (v.canLead || v.canFollow) t.play(v.playable[0]); else if (v.mustDraw && !document.querySelector('.deck.cooling')) t.tapDeck(); else if (v.canTake) t.take(v.table.find(e => e.card && !e.takenBy).card.id); } return v.phase === 'over' || v.phase === 'penalty'; });
        if (v) break;
        await sleep(50);
      }
      await p.tap('#t-aside'); await sleep(500);
      const gone = await p.evaluate(() => ({ crossed: document.querySelectorAll('.aside-grid .gone').length, ringed: document.querySelectorAll('.aside-grid .mine').length, cells: document.querySelectorAll('.aside-grid i').length,
        aside: CT.App.table.v.discard.length, seen: CT.App.table.v.table.filter(e => e.card && !e.takenBy).length, hand: CT.App.table.v.hand.length, set: (document.querySelector('.aside-sheet h3') || {}).textContent, won: document.querySelectorAll('.aside-set .won').length }));
      check(gone.cells === 52 && gone.crossed === gone.aside + gone.seen && gone.ringed === gone.hand, 'the cards gone and the ones you hold: ' + JSON.stringify(gone));
      check(/^Set \d/.test(gone.set) && gone.won === 1, 'the last set, and who won it');
      await shot(p, 'cards-2-aside');
      await p.tap('#overlay .btn[data-close]'); await sleep(300);
      // the penalty round counts slaps by red and black, so it stays in two colours
      const pen = await p.evaluate(() => { const o = {}; 'HD'.split('').forEach(s => { const c = CT.UI.makeCard({ id: '7' + s, rank: '7', suit: s }); document.getElementById('t-pen').appendChild(c); o[s] = getComputedStyle(c).color; c.remove(); }); return o; });
      check(pen.H === pen.D, 'red is red in the penalty round');
      console.log('  errors:', p.errors.length ? p.errors : 'none');
      if (p.errors.length) process.exitCode = 1;
    }

    /* Long names and full tables on small screens: nothing runs off a sheet, or under a seat. */
    if (SCENARIO === 'fit') {
      const p = await open(browser, { ctx: { viewport: { width: 360, height: 640 } }, seed: 7 });
      for (const [mode, n] of [['burns', 5], ['donkey', 3], ['bull', 5], ['stripme', 1]]) {
        await p.evaluate(([mode, n]) => {
          const names = ['Christopher', 'WWWWWWWWWWWWWWWW', 'Bartholomew Jone', 'Mia', 'Dex'].slice(0, n);
          CT.App.startGame(mode, { opponents: n, options: CT.resolveOptions(CT.getMode(mode).options, {}), names });
          const s = CT.App.session, st = s.state; st.phase = 'over'; st.winners = [n > 1 ? 'p2' : 'p1'];
          if (mode === 'burns') { st.winReason = 'empty'; st.setNo = 4; }
          if (mode === 'donkey') { st.players[1].letters = 6; st.standings = ['p2', 'p0', 'p3', 'p1']; }
          if (mode === 'stripme') { st.players[0].lost = 3; st.result = { round: 3, winner: 'p1', loser: 'p0', garment: 3, plays: 90, final: true, how: 'out', counts: { p0: 40, p1: 0 } }; }
          s._changed({}); CT.App.table.overShown = true; CT.App.showResult(CT.App.table.v);
        }, [mode, n]);
        await sleep(1500);
        const wide = await p.evaluate(() => { const s = document.querySelector('.sheet.result'), w = s.getBoundingClientRect(); const out = [...s.querySelectorAll('*')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > w.right + 1; }).map(e => e.className || e.tagName); return { sideways: s.scrollWidth - s.clientWidth, out: out.slice(0, 3) }; });
        check(wide.sideways <= 0 && !wide.out.length, mode + ': long names stay inside the result ' + (wide.out.length ? JSON.stringify(wide) : ''));
        await shot(p, 'fit-result-' + mode);
        await p.evaluate(() => { CT.App.closeSheet(true); CT.App.showHome(); });
      }
      for (const [w, h] of [[360, 640], [390, 844]]) {
        await p.setViewportSize({ width: w, height: h });
        for (const n of [4, 5, 6]) {
          await p.evaluate(n => CT.App.startGame('bull', { opponents: n - 1, options: {} }), n); await sleep(300);
          const under = await p.evaluate(async n => {
            const s = CT.App.session, st = s.state, out = []; s.pause();
            const over = (parts, what) => { const seats = [...document.querySelectorAll('.bl-seat .plate')].map(e => e.getBoundingClientRect());
              document.querySelectorAll(parts).forEach(e => { if (getComputedStyle(e).visibility === 'hidden') return; const g = document.createRange(); g.selectNodeContents(e); const q = (/rank|cards|stamp/.test(e.className) ? e : g).getBoundingClientRect(); if (q.width && seats.some(r => Math.min(r.right, q.right) - Math.max(r.left, q.left) > 1 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 1)) out.push(what + ' ' + e.className); }); };
            const pile = no => [{ by: 'p2', rank: 11, no, cards: ['2S', '3S', '4S', '5S'].map(i => ({ id: i, rank: i[0], suit: 'S' })) }];
            Object.assign(st, { phase: 'play', rank: 12, turn: 'p0', openAt: 0, turnEndsAt: null, plays: 50, last: { by: 'p2', rank: 11, n: 3, at: 0, no: 50 }, pile: pile(50) });
            s._changed({}); await new Promise(r => setTimeout(r, 520)); over('.bl-claim .who, .bl-claim .what, .bl-rank, .bl-turn, .bl-now .lbl, .bl-pilecount', 'the claim:');
            Object.assign(st, { phase: 'reveal', last: null, reveal: { challenger: 'p1', accused: 'p2', rank: 'Q', n: 4, cards: pile(51)[0].cards, lie: true, taker: 'p2', count: 9, wasLast: false, no: 51 } });
            s._changed({}); await new Promise(r => setTimeout(r, 1500)); over('.bl-reveal-head, .bl-reveal-cards, .bl-stamp', 'the call:');
            return out;
          }, n);
          check(!under.length, 'Bull, ' + n + ' players at ' + w + '×' + h + ': the middle keeps clear of the seats ' + under.join(', '));
          if (n === 6) await shot(p, 'fit-bull-6-' + w);
        }
      }
      console.log('  errors:', p.errors.length ? p.errors : 'none');
      if (p.errors.length) process.exitCode = 1;
    }

    /* When the room or the server isn't there any more (run the server locally, as above). */
    if (SCENARIO === 'online-gone') {
      const server = process.env.SERVER || 'ws://127.0.0.1:8787';
      const at = p => p.evaluate(() => CT.App.screen + (CT.App.sheet ? '/' + CT.App.sheet : ''));
      const room = { code: 'ABCD', mode: 'burns', at: Date.now() - 600000 };
      const lost = await open(browser, { ctx: { viewport: { width: 390, height: 844 } }, seed: 3, storage: { 'cardtable.server': 'ws://127.0.0.1:9', 'cardtable.online.v1': { token: 'online-gone-test-token', name: 'Odane', room } } });
      await lost.tap('#o-rejoin');                 // (it gives up after 12 seconds: meanwhile, the rest)
      const p = await open(browser, { ctx: { viewport: { width: 390, height: 844 } }, seed: 4, storage: { 'cardtable.server': server } });
      const create = async mode => {
        await p.tap('[data-online="create"]'); await sleep(350);
        await p.tap('#overlay [data-mode="' + mode + '"]'); await p.fill('#o-name', 'Odane'); await p.tap('#o-go');
        await p.waitForSelector('.room-code', { timeout: 10000 }); await sleep(300);
        await p.tap('#l-start'); await p.waitForSelector('#screen-table:not([hidden])', { timeout: 10000 }); await sleep(1800);
      };
      const closed = () => p.evaluate(() => CT.App.online.conn.receive(JSON.stringify({ t: 'error', code: 'closed', message: 'This room has closed.' })));
      // the game carries on behind an open menu, so the table does too: Auto, and the clock
      await create('stripme');
      await p.evaluate(() => CT.App.table.setAuto(true)); await sleep(900);
      await p.tap('#s-menu'); await sleep(300);
      const plays = () => p.evaluate(() => CT.App.table.v.plays);
      const was = await plays(); await sleep(3500);
      check(await plays() > was + 1, 'Auto keeps turning cards over behind the menu: ' + was + ' → ' + await plays());
      await p.keyboard.press('Escape'); await sleep(300);
      // the room closes under the table, and the notice is put away with Back or Esc, not its button
      await closed(); await sleep(400);
      check(await at(p) === 'home/confirm', 'the room closed: back at the games, with a word about why');
      await shot(p, 'gone-1-closed');
      await p.keyboard.press('Escape'); await sleep(350);
      check(await at(p) === 'home' && await p.evaluate(() => !!document.querySelector('.mode-tile')), 'and the games are there however it’s closed');
      // a game against the computer is never swept away by a room
      await p.evaluate(() => CT.App.startGame('burns', { opponents: 1, options: {} })); await sleep(500);
      await p.evaluate(() => { CT.App.online.connect('ZZZZ', {}); });
      for (let i = 0; i < 40 && await at(p) === 'table'; i++) await sleep(100);
      check(await at(p) === 'table/confirm' && await p.evaluate(() => !CT.App.session.remote), 'told about a room that’s gone, you’re still at your own table');
      await p.tap('#overlay .btn[data-close]'); await sleep(300);
      check(await at(p) === 'table' && await p.evaluate(() => CT.App.session.clock.running), '…and the game goes on');
      // no server at all
      for (let i = 0; i < 80 && await lost.evaluate(() => (document.getElementById('o-rejoin') || {}).disabled); i++) await sleep(200);
      check(await lost.evaluate(() => { const b = document.getElementById('o-rejoin'); return b && !b.disabled && b.textContent === 'Rejoin' && /Can’t reach the game server/.test(document.getElementById('toast').textContent); }), 'Rejoin with no server gives up, says so, and can be tried again');
      await shot(lost, 'gone-2-no-server');
      const errors = p.errors.concat(lost.errors).filter(e => !/WebSocket|ERR_/.test(e));
      console.log('  errors:', errors.length ? errors : 'none');
      if (errors.length) process.exitCode = 1;
    }

    if (SCENARIO === 'desktop') {
      const p = await open(browser, { ctx: { viewport: { width: 1280, height: 820 }, isMobile: false, hasTouch: true, deviceScaleFactor: 1 }, seed: 5, speed: 1 });
      await shot(p, '08-desktop-home');
      await p.tap('[data-play="burns"]');
      await sleep(200);
      await p.tap('#s-deal');
      await sleep(3300);
      await shot(p, '09-desktop-table');
      // resume after reload: the save should come back
      const before = await p.evaluate(() => { try { const s = JSON.parse(localStorage.getItem('cardtable.save.v2.burns')); return s ? s.session.state.phase + ' set ' + s.session.state.setNo : 'none'; } catch (e) { return 'err ' + e.message; } });
      console.log('  saved before reload:', before);
      await p.reload({ waitUntil: 'domcontentloaded' });
      await sleep(600);
      const after = await p.evaluate(() => { try { const raw = localStorage.getItem('cardtable.save.v2.burns'); if (!raw) return 'no save'; const s = JSON.parse(raw); const ok = !!CT.Session.restore(s.session); return s.session.state.phase + ' set ' + s.session.state.setNo + ' restorable=' + ok + ' screen=' + CT.App.screen; } catch (e) { return 'err ' + e.message; } });
      console.log('  after reload:', after);
      const resume = await p.$('#h-resume');
      console.log('  resume offered after reload:', !!resume);
      if (resume) {
        await resume.tap();
        await sleep(1500);
        const v = await view(p);
        console.log('  resumed → phase', v.phase, 'set', v.setNo, 'hand', v.hand);
        await shot(p, '12-desktop-resumed');
      }
      await p.setViewportSize({ width: 800, height: 380 });
      await sleep(500);
      await shot(p, '13-landscape');
      console.log('  errors:', p.errors.length ? p.errors : 'none');
    }
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
