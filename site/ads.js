/* Google Ads measurement with consent (UK PECR): nothing is stored until the visitor accepts.
   Consent mode starts "denied"; the banner asks once and remembers the answer in this browser. */
(function () {
  // Cookieless page-view count for our own dashboard: which page and which day only (no cookie, no IP, no identifier).
  try { if (navigator.sendBeacon) navigator.sendBeacon('https://housealmanac-ops.reeceegan02.workers.dev/hit', location.pathname); } catch (e) {}
  // Buy-button clicks, counted the same way (which page, which button, which day; nothing about the visitor). Stripe payment
  // links leave the site at once, so this is the only way to count a checkout started from them.
  var LINKS = { '4gM14p7UJfBSffW9512wU00': 'stripe-framed', '00waEZ1wlblC5Fm3KH2wU01': 'stripe-unframed', '28EcN74IxdtKebS2GD2wU03': 'stripe-gift-framed',
    '6oUdRb0shfBSffW1Cz2wU04': 'stripe-gift-unframed', '00w14pgrf75m1p62GD2wU02': 'stripe-agent' };
  function target(href) {
    var m = href.match(/^https:\/\/buy\.stripe\.com\/([A-Za-z0-9]+)/);
    if (m) return LINKS[m[1]] || 'stripe-other';
    var u; try { u = new URL(href, location.href); } catch (e) { return null; }
    if (u.origin !== location.origin) return null;
    var p = u.pathname.replace(/\.html$/, '');
    if (p === '/order') return /(^|[?&])f=digital/.test(u.search) || u.hash === '#digital' ? 'order-digital' : 'order';
    if (p === '/gift') return 'gift';
    if (p === '/redeem') return 'redeem';
    return null;
  }
  document.addEventListener('click', function (e) {
    try {
      var a = e.target && e.target.closest && e.target.closest('a[href]'); if (!a) return;
      if (!navigator.sendBeacon) return;
      // Where the link goes (stripe-framed, gift, order-digital...), and for named buttons (data-hit) which button it was.
      var names = [target(a.href), a.getAttribute('data-hit')];
      for (var i = 0; i < 2; i++) if (names[i]) navigator.sendBeacon('https://housealmanac-ops.reeceegan02.workers.dev/hit', 'click:' + location.pathname + '>' + names[i]);
    } catch (x) {}
  }, true);
  var AW = 'AW-18582430154';
  window.dataLayer = window.dataLayer || [];
  function gtag() { dataLayer.push(arguments); }
  window.gtag = gtag;
  var saved = null;
  try { saved = localStorage.getItem('ha_consent'); } catch (e) {}
  var granted = saved === 'granted' ? 'granted' : 'denied';
  gtag('consent', 'default', { ad_storage: granted, ad_user_data: granted, ad_personalization: granted, analytics_storage: granted, wait_for_update: 500 });
  gtag('set', 'url_passthrough', true);
  gtag('js', new Date());
  gtag('config', AW);
  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtag/js?id=' + AW;
  document.head.appendChild(s);

  // For visitors who accepted cookies: carry the Google Ads click id into Stripe checkout (client_reference_id), so
  // a sale can be reported back to Google from our server. The id comes from this page's URL or Google's own cookie.
  // The landing page's id is also kept (only once cookies are accepted) for 90 days, so a visitor who lands from an ad,
  // browses and orders on another page or a later visit is still counted even if Google's own cookie is blocked.
  function urlClickId() { var m = location.search.match(/[?&]gclid=([A-Za-z0-9_-]{10,180})/); return m ? m[1] : null; }
  function keepClickId() {
    var id = urlClickId(); if (!id) return;
    try { localStorage.setItem('ha_gclid', JSON.stringify({ id: id, t: Date.now() })); } catch (e) {}
  }
  function clickId() {
    var u = urlClickId();
    if (u) return u;
    try {
      var k = JSON.parse(localStorage.getItem('ha_gclid') || 'null');
      if (k && /^[A-Za-z0-9_-]{10,180}$/.test(k.id) && Date.now() - k.t < 90 * 864e5) return k.id;
    } catch (e) {}
    var c = document.cookie.match(/(?:^|; )_gcl_aw=GCL\.\d+\.([A-Za-z0-9_-]{10,180})/);
    return c ? c[1] : null;
  }
  function tagLinks() {
    var ok = null;
    try { ok = localStorage.getItem('ha_consent'); } catch (e) {}
    if (ok !== 'granted') return; // only for visitors who accepted advertising cookies
    keepClickId();
    var id = clickId();
    if (!id) return;
    var links = document.querySelectorAll('a[href^="https://buy.stripe.com/"]');
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      if (/client_reference_id=/.test(a.href)) continue;
      a.href += (a.href.indexOf('?') < 0 ? '?' : '&') + 'client_reference_id=g-' + id;
    }
  }
  // The order form sends the same id with its checkout request (only for visitors who accepted cookies).
  window.haClickId = function () { var ok = null; try { ok = localStorage.getItem('ha_consent'); } catch (e) {} return ok === 'granted' ? clickId() : null; };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tagLinks); else tagLinks();
  window.addEventListener('pageshow', tagLinks);

  if (saved) return;
  function choose(v) {
    try { localStorage.setItem('ha_consent', v); } catch (e) {}
    if (v === 'granted') gtag('consent', 'update', { ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted', analytics_storage: 'granted' });
    if (v === 'granted') tagLinks();
    var b = document.getElementById('ha-cookie'); if (b) b.remove();
  }
  function show() {
    var b = document.createElement('div');
    b.id = 'ha-cookie';
    b.setAttribute('role', 'dialog');
    b.setAttribute('aria-label', 'Cookies');
    b.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;z-index:50;max-width:560px;margin:0 auto;background:#2a241e;color:#f6f1e7;border-radius:14px;padding:14px 16px;font:14px/1.5 Inter,system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.25);display:flex;gap:12px;align-items:center;flex-wrap:wrap';
    b.innerHTML = '<span style="flex:1 1 260px">We use cookies to see which of our adverts work. Nothing else. <a href="/privacy" style="color:#f6f1e7">More</a></span>' +
      '<button type="button" data-v="denied" style="background:transparent;color:#f6f1e7;border:1.5px solid #f6f1e7;border-radius:999px;padding:7px 14px;font:600 14px Inter,system-ui,sans-serif;cursor:pointer">No thanks</button>' +
      '<button type="button" data-v="granted" style="background:#9c3f2a;color:#fff;border:0;border-radius:999px;padding:8px 16px;font:600 14px Inter,system-ui,sans-serif;cursor:pointer">Accept</button>';
    b.addEventListener('click', function (e) { var v = e.target && e.target.getAttribute && e.target.getAttribute('data-v'); if (v) choose(v); });
    document.body.appendChild(b);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show); else show();
})();
