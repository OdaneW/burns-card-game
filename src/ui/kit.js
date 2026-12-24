/* ==========================================================================
   UI KIT — shared by every mode's table: card elements, suit icons,
   toasts and per-device storage. Movement (cards in flight, screens, sparks)
   is in motion.js, the cards you hold in hand.js, and the sounds in sound.js.
   ========================================================================== */
(function (CT) {
  'use strict';
  var UI = CT.UI = CT.UI || {};

  var PLURAL = { S: 'spades', H: 'hearts', C: 'clubs', D: 'diamonds' };
  var SINGLE = { S: 'spade', H: 'heart', C: 'club', D: 'diamond' };

  UI.esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  UI.isRed = function (suit) { return suit === 'H' || suit === 'D'; };
  UI.suitPlural = function (s) { return PLURAL[s]; };
  UI.suitSingle = function (s) { return SINGLE[s]; };

  UI.suitSvg = function (suit) {
    return '<svg class="si" viewBox="0 0 100 100" aria-hidden="true"><use href="#suit-' + suit + '"/></svg>';
  };
  /* Something of a suit in running text, coloured for the dark board (data-suit
     is for the four-colour deck, in Settings), and read out by its name. */
  function inSuit(suit, cls, name, html) {
    return '<span class="' + cls + (UI.isRed(suit) ? 'suit-red' : 'suit-black') + '" data-suit="' + suit + '" role="img" aria-label="' + UI.esc(name) + '">' + html + '</span>';
  }
  /** Suit icon for running text. */
  UI.suit = function (suit) { return inSuit(suit, '', PLURAL[suit], UI.suitSvg(suit)); };
  /** "K♥" for running text. */
  UI.cardText = function (card) { return inSuit(card.suit, 'ct ', CT.cardName(card), card.rank + UI.suitSvg(card.suit)); };

  UI.cardFace = function (card) {
    var r = card.rank;
    var idx = '<b' + (r === '10' ? ' class="ten"' : '') + '>' + r + '</b>' + UI.suitSvg(card.suit);
    var center;
    if (r === 'J' || r === 'Q' || r === 'K') center = '<span class="court"><svg viewBox="0 0 84 180" aria-hidden="true"><use href="#court-' + r + '"/></svg></span>';
    else center = '<span class="pip' + (r === 'A' ? ' ace' : '') + '">' + UI.suitSvg(card.suit) + '</span>';
    return '<span class="ci">' + idx + '</span>' + center + '<span class="ci ci-b">' + idx + '</span>';
  };

  /** A card element; pass null for a face-down card. */
  UI.makeCard = function (card, tag) {
    var el = document.createElement(tag || 'div');
    UI.setCard(el, card);
    return el;
  };
  UI.setCard = function (el, card) {
    var key = card ? card.id : 'back';
    if (el.dataset.card === key) return el;
    el.dataset.card = key;
    if (el.tagName !== 'BUTTON') el.setAttribute('role', 'img');
    el.classList.remove('red', 'back');
    el.classList.add('card');
    if (card) {
      if (UI.isRed(card.suit)) el.classList.add('red');
      el.innerHTML = UI.cardFace(card);
      el.setAttribute('aria-label', CT.cardName(card));
    } else {
      el.classList.add('back');
      el.innerHTML = '';
      el.setAttribute('aria-label', 'Face-down card');
    }
    return el;
  };

  /** A card with both its sides, to turn over: put a card on .front, then set data-up on .flip. */
  UI.makeFlip = function () {
    var flip = document.createElement('div'), inner = document.createElement('div');
    flip.className = 'flip';
    flip.dataset.up = '0';
    inner.className = 'flip-in';
    var front = UI.makeCard(null), back = UI.makeCard(null);
    front.classList.add('front');
    back.setAttribute('aria-hidden', 'true');   // the front says which card it is, once anyone may know
    inner.appendChild(back);
    inner.appendChild(front);
    flip.appendChild(inner);
    return { flip: flip, inner: inner, front: front };
  };
  /** A card that turns itself over where it lies, after so many ms (null: it's face up already). */
  UI.turnUp = function (card, ms) {
    var f = UI.makeFlip();
    f.flip.classList.add('turns-up');
    if (ms == null) f.flip.classList.add('is-up');
    else f.flip.style.setProperty('--at', ms + 'ms');
    UI.setCard(f.front, card);
    return f.flip;
  };

  /* ---------- toast ---------- */
  var toastTimer = null, toastFollow = null;
  /* At a table it sits on the felt just above the element marked data-toast (your row,
     or the line that says what's happening), so it never covers a card or a button; and
     clear of the tutorial's note, if one's up. */
  function placeToast(el) {
    var mark = document.querySelector('#screen-table:not([hidden]) [data-toast]'), r = mark && mark.getBoundingClientRect();
    var ok = r && r.width && document.getElementById('overlay').hidden;
    el.style.left = ok ? (r.left + r.width / 2) + 'px' : '';
    el.style.maxWidth = ok ? Math.round(Math.min(330, r.width - 24)) + 'px' : '';
    el.style.bottom = '';
    if (!ok || (window.innerWidth > window.innerHeight && window.innerHeight <= 560)) return;   // (a phone on its side: over your hand's column)
    var bottom = r.top - 12, tall = el.offsetHeight;
    var note = document.querySelector('.coach-bubble'), n = note && note.getBoundingClientRect();
    if (n && n.height && bottom > n.top - 6 && bottom - tall < n.bottom + 6) bottom = n.top > tall + 20 ? n.top - 12 : n.bottom + tall + 14;
    el.style.bottom = Math.round(window.innerHeight - bottom) + 'px';
  }
  UI.toast = function (html, ms) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.innerHTML = html;
    placeToast(el);
    UI.again(el, 'show');
    // what it sits above can grow or move meanwhile (one line of status becoming three)
    clearInterval(toastFollow);
    toastFollow = setInterval(function () { placeToast(el); }, 100);
    clearTimeout(toastTimer);
    // up for at least as long as it takes to read; longer messages stay longer
    var read = 1200 + 55 * (el.textContent || '').length;
    toastTimer = setTimeout(UI.toastHide, Math.max(ms || 1900, read));
  };
  /* Take a toast down early, e.g. when the tutorial moves on to a new note. */
  UI.toastHide = function () {
    var el = document.getElementById('toast');
    clearTimeout(toastTimer);
    clearInterval(toastFollow);
    if (el) el.classList.remove('show');
  };

  /* ---------- storage (per device; may be unavailable) ---------- */
  UI.store = {
    get: function (key, fallback) {
      try { var v = window.localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch (e) { return fallback; }
    },
    set: function (key, value) {
      try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage blocked */ }
    },
    del: function (key) {
      try { window.localStorage.removeItem(key); } catch (e) { /* storage blocked */ }
    }
  };

  UI.buzzOn = true;   // Settings
  UI.buzz = function (ms) {
    if (!UI.buzzOn) return;
    try { if (navigator.vibrate) navigator.vibrate(ms || 12); } catch (e) { /* not allowed here */ }
  };

  /* A pack of cards looks as thick as the number of cards in it. */
  UI.setPack = function (el, n) {
    el.classList.toggle('none', !n);
    el.style.setProperty('--depth', (n ? Math.min(9, 0.8 + n * 0.17) : 0).toFixed(1) + 'px');
  };

  /* Small inline icons used by the shell and tables. */
  UI.icon = {
    menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h11"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    soundOn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" stroke="none"/><path d="M15.5 9a4 4 0 010 6M18 6.5a7.5 7.5 0 010 11"/></svg>',
    soundOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" stroke="none"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>',
    musicOn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 17.5V6.5l10-2.5v11"/><circle cx="6.5" cy="17.5" r="2.6" fill="currentColor" stroke="none"/><circle cx="16.5" cy="15" r="2.6" fill="currentColor" stroke="none"/></svg>',
    musicOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 17.5V6.5l10-2.5v11"/><circle cx="6.5" cy="17.5" r="2.6" fill="currentColor" stroke="none"/><circle cx="16.5" cy="15" r="2.6" fill="currentColor" stroke="none"/><path d="M3.5 3.5l17 17"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><path d="M4 4l16 16"/></svg>',
    people: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.4"/><path d="M2.8 20c.6-3.6 3.2-5.6 6.2-5.6s5.6 2 6.2 5.6"/><circle cx="17.2" cy="9" r="2.6"/><path d="M16.4 14.6c2.5.2 4.3 1.9 4.8 5"/></svg>',
    cup: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3.5h10v5a5 5 0 01-10 0z"/><path d="M7 5.5H4.5v1.2a3.3 3.3 0 003.1 3.3M17 5.5h2.5v1.2a3.3 3.3 0 01-3.1 3.3"/><path d="M12 13.5v3.5M8 20.5h8M9.2 20.5c.3-2 1.4-3.4 2.8-3.4s2.5 1.4 2.8 3.4"/></svg>',
    next: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M10.3 2.6h3.4l.6 2.6a7.3 7.3 0 011.9 1.1l2.6-.8 1.7 3-2 1.8a7.4 7.4 0 010 2.2l2 1.8-1.7 3-2.6-.8a7.3 7.3 0 01-1.9 1.1l-.6 2.6h-3.4l-.6-2.6a7.3 7.3 0 01-1.9-1.1l-2.6.8-1.7-3 2-1.8a7.4 7.4 0 010-2.2l-2-1.8 1.7-3 2.6.8a7.3 7.3 0 011.9-1.1zM12 8.4a3.6 3.6 0 100 7.2 3.6 3.6 0 000-7.2z" transform="translate(0 .4)"/></svg>',
    flame: '<svg class="flame" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-flame"/></svg>',
    stopwatch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="13.5" r="7.5"/><path d="M9.5 2.5h5M12 2.5V6M12 13.5V9.5M18.3 6.7l1.6-1.6"/></svg>'
  };
})(window.CT);
