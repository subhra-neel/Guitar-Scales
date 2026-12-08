/* Store edition: 3-day free trial, then a one-time Google Play purchase unlocks everything.
   Only runs when config.js sets window.STORE_MODE = true (the Play Store build on Vercel).
   The personal copy ships config.js with STORE_MODE = false, so none of this runs there. */
(function () {
  if (!window.STORE_MODE) return;

  var SKU = 'full_unlock';                       // the in-app product ID you create in Play Console
  var BILLING = 'https://play.google.com/billing';
  var TRIAL_DAYS = 3;
  var PLAY_URL = 'https://play.google.com/store/apps/details?id=' + (window.STORE_PACKAGE || 'com.subhraneel.guitarpath');

  // What stays free after the trial (about 30% of the app)
  var FREE_UNITS = { u1: 1, u2: 1 };                         // First notes, First chords
  var LOCKED_VIEWS = { scales: 1, neck: 1, learn: 1, rec: 1, songs: 1, songbook: 1 };
  var FREE_DRILL_PANELS = { strum: 1, changes: 1 };          // Strumming, One-minute changes
  var FREE_EAR_PANELS = { tuner: 1 };                        // Tuner

  // ---------- storage ----------
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  var DAY = 86400000;
  var start = +get('gs-trial-start');
  if (!start) { start = Date.now(); set('gs-trial-start', String(start)); }
  function trialLeftMs() { return Math.max(0, start + TRIAL_DAYS * DAY - Date.now()); }
  function owned() { return get('gs-owned') === '1'; }
  function locked() { return !owned() && trialLeftMs() === 0; }

  // ---------- what is locked ----------
  function unitLocked(id) {
    try { var u = unitOf(id); return !!u && !FREE_UNITS[u.id]; } catch (e) { return false; }
  }
  function viewLocked(v, p) {
    p = p || {};
    if (p.fromPath && !unitLocked(p.fromPath)) return false;   // a free path step may open its tool
    if (LOCKED_VIEWS[v]) return true;
    if (v === 'drills') return !FREE_DRILL_PANELS[p.panel || DR.panel];
    if (v === 'ear') return !FREE_EAR_PANELS[p.panel || EAR.panel];
    return false;
  }

  // ---------- billing ----------
  var svc = null;
  function getService() {
    if (svc) return Promise.resolve(svc);
    if (!('getDigitalGoodsService' in window)) return Promise.resolve(null);
    return window.getDigitalGoodsService(BILLING).then(function (s) { svc = s; return s; }).catch(function () { return null; });
  }
  function verify(token) {
    return fetch('/api/verify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token, sku: SKU })
    }).then(function (r) { return r.json(); }).then(function (j) { return j && j.ok === true ? true : (j && j.ok === false ? false : null); }).catch(function () { return null; });
  }
  function grant() {
    set('gs-owned', '1'); decorate(); updBadge();
    try { closeSheet(); toast('Thank you! Everything is unlocked.'); renderView(VIEW); } catch (e) {}
  }
  function revoke() { set('gs-owned', '0'); decorate(); updBadge(); }

  // On each start: ask Google Play what this account owns and check it on the server.
  function restore(manual) {
    return getService().then(function (s) {
      if (!s) { if (manual) toast('Restoring works in the app from Google Play.'); return; }
      return s.listPurchases().then(function (list) {
        var p = (list || []).find(function (x) { return x.itemId === SKU; });
        if (!p) { if (owned()) revoke(); if (manual) toast('No purchase found on this Google account.'); return; }
        return verify(p.purchaseToken).then(function (ok) {
          if (ok === true) grant();
          else if (ok === false) revoke();          // null = offline: keep what we had
        });
      });
    }).catch(function () {});
  }

  function buy() {
    getService().then(function (s) {
      if (!s || !window.PaymentRequest) { window.open(PLAY_URL, '_blank'); return; }
      var req = new PaymentRequest(
        [{ supportedMethods: BILLING, data: { sku: SKU } }],
        { total: { label: 'Total', amount: { currency: 'INR', value: '0' } } }   // Play shows the real price
      );
      req.show().then(function (res) {
        var token = res.details && res.details.purchaseToken;
        return verify(token).then(function (ok) {
          res.complete(ok === true ? 'success' : 'fail');
          if (ok === true) grant(); else toast('The purchase could not be confirmed. Try “Restore purchase” in a moment.');
        });
      }).catch(function (e) { if (e && e.name !== 'AbortError') toast('Purchase did not go through.'); });
    });
  }

  // ---------- paywall ----------
  function paywall() {
    var price = PRICE ? ' for ' + PRICE : '';
    openSheet(
      '<span class="kicker">Your free trial has ended</span>' +
      '<h2>Unlock the full guitar course</h2>' +
      '<p>One payment' + price + ', yours for good. No subscription.</p>' +
      '<ul class="note" style="padding-left:18px;line-height:1.7;margin:6px 0 14px">' +
      '<li>All 8 path units: strumming, fingerpicking, scales and soloing, the whole neck, colour and barre chords</li>' +
      '<li>Songs, Jam, Your track and chord sheets</li>' +
      '<li>Scales, note finder, ear training, every drill and lesson</li>' +
      '<li>Record yourself and listen back</li></ul>' +
      '<p class="note">Still free: the first two units, the tuner, the chord library, strumming and one-minute changes, stretches, warm-ups and your progress.</p>' +
      '<div class="row" style="gap:10px;flex-wrap:wrap;margin-top:8px">' +
      '<button class="pbtn go big" data-store="buy">Unlock everything' + price + '</button>' +
      '<button class="pbtn" data-store="restore">Restore purchase</button></div>'
    );
  }
  var PRICE = '';
  getService().then(function (s) {
    if (!s) return;
    s.getDetails([SKU]).then(function (d) {
      if (d && d[0] && d[0].price) {
        try { PRICE = new Intl.NumberFormat(undefined, { style: 'currency', currency: d[0].price.currency }).format(d[0].price.value); } catch (e) {}
      }
    }).catch(function () {});
  });

  // ---------- gates ----------
  var _go = window.go;
  window.go = function (v, p) {
    if (locked() && viewLocked(v, p)) { paywall(); return; }
    return _go.apply(this, arguments);
  };
  var _show = window.show;
  window.show = function (v) {
    if (locked() && LOCKED_VIEWS[v]) { paywall(); return; }
    return _show.apply(this, arguments);
  };
  var _exSheet = window.exSheet;
  window.exSheet = function (id) {
    if (locked() && unitLocked(id)) { paywall(); return; }
    return _exSheet.apply(this, arguments);
  };
  var _openPlayer = window.openPlayer;
  window.openPlayer = function (id) {
    if (locked() && typeof id === 'string' && unitLocked(id)) { paywall(); return; }
    return _openPlayer.apply(this, arguments);
  };
  if (typeof SEG !== "undefined") {
    var _drill = SEG.drill, _ear = SEG.ear;
    SEG.drill = function (v) { if (locked() && !FREE_DRILL_PANELS[v]) { paywall(); return; } return _drill(v); };
    SEG.ear = function (v) { if (locked() && !FREE_EAR_PANELS[v]) { paywall(); return; } return _ear(v); };
  }

  // Catch taps that skip the functions above (next-exercise buttons, path steps, tabs)
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-store]');
    if (b) { e.preventDefault(); if (b.dataset.store === 'buy') buy(); else restore(true); return; }
    if (!locked()) return;
    var el = e.target.closest('[data-act],[data-go]');
    if (!el) return;
    var stop = false, act = el.dataset.act, id = el.dataset.id;
    if (el.dataset.go && LOCKED_VIEWS[el.dataset.go]) stop = true;
    else if (id && (act === 'p-next' || act === 'ex-play' || act === 'ex-open' || act === 'tool-item') && unitLocked(id)) stop = true;
    else if (act === 'tool' && el.dataset.k != null) { var t = TILES[+el.dataset.k]; if (t && viewLocked(t[0], t[1])) stop = true; }
    if (stop) { e.preventDefault(); e.stopImmediatePropagation(); paywall(); }
  }, true);

  // ---------- lock badges and trial banner ----------
  var css = document.createElement('style');
  css.textContent =
    '.gs-lk{position:relative}.gs-lk::after{content:"🔒";position:absolute;top:6px;right:8px;font-size:13px;opacity:.85;pointer-events:none}' +
    '#gs-badge{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(64px + env(safe-area-inset-bottom));z-index:40;' +
    'background:var(--card,#1b1f2a);color:var(--text,#fff);border:1px solid rgba(255,255,255,.15);border-radius:999px;padding:6px 14px;font-size:13px;box-shadow:0 4px 16px rgba(0,0,0,.3)}' +
    '#gs-badge button{background:none;border:0;color:#39D98A;font-weight:700;margin-left:8px;font-size:13px}';
  document.head.appendChild(css);

  function decorate() {
    var on = locked();
    document.querySelectorAll('[data-go],[data-act="tool"],[data-act="ex-open"],[data-act="ex-play"],[data-act="tool-item"]').forEach(function (el) {
      var l = false;
      if (on) {
        if (el.dataset.go) l = !!LOCKED_VIEWS[el.dataset.go];
        else if (el.dataset.act === 'tool' && el.dataset.k != null) { var t = TILES[+el.dataset.k]; l = !!t && viewLocked(t[0], t[1]); }
        else if (el.dataset.id) l = unitLocked(el.dataset.id);
      }
      el.classList.toggle('gs-lk', l);
    });
  }
  var badge = document.createElement('div');
  badge.id = 'gs-badge'; badge.hidden = true;
  document.body.appendChild(badge);
  function updBadge() {
    if (owned()) { badge.hidden = true; return; }
    var ms = trialLeftMs();
    if (ms > 0) {
      var d = Math.ceil(ms / DAY);
      badge.innerHTML = 'Free trial: ' + d + ' day' + (d === 1 ? '' : 's') + ' left<button data-store="buy">Unlock</button>';
    } else {
      badge.innerHTML = 'Trial ended · some lessons are locked<button data-store="buy">Unlock</button>';
    }
    badge.hidden = false;
  }

  var t = null;
  new MutationObserver(function () { clearTimeout(t); t = setTimeout(decorate, 60); })
    .observe(document.body, { childList: true, subtree: true });
  decorate(); updBadge();
  setInterval(function () { updBadge(); decorate(); }, 60000);

  // If the app opened straight into a locked screen, go home.
  try { if (locked() && LOCKED_VIEWS[VIEW]) _show('home'); } catch (e) {}

  restore(false);
  window.GS_STORE = { buy: buy, restore: restore, locked: locked, trialLeftMs: trialLeftMs };
})();
