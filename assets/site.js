/* ==========================================================================
   Доказано Вкусно — общ скрипт за целия сайт
   Зарежда се след assets/recipes-data.js (където живее window.RECIPES).
   ========================================================================== */
(function () {
  'use strict';

  var RECIPES = window.RECIPES || [];
  var byId = {};
  RECIPES.forEach(function (r) { byId[r.id] = r; });
  window.RECIPE_BY_ID = byId;

  /* ---------- помощни ---------- */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  window.ptEscape = esc;

  function formatTime(min) {
    if (!min) return '';
    if (min < 60) return min + ' мин';
    var h = Math.floor(min / 60), m = min % 60;
    return m ? h + ' ч ' + m + ' мин' : h + ' ч';
  }
  window.ptFormatTime = formatTime;

  /* ---------- мобилно меню ---------- */
  function toggleMobileMenu() {
    var b = document.getElementById('burgerBtn');
    var m = document.getElementById('mobileMenu');
    var o = document.getElementById('mobileMenuOverlay');
    if (!b || !m || !o) return;
    var open = !m.classList.contains('active');
    b.classList.toggle('active', open);
    m.classList.toggle('active', open);
    o.classList.toggle('active', open);
    b.setAttribute('aria-expanded', open ? 'true' : 'false');
    document.body.style.overflow = open ? 'hidden' : '';
  }
  function closeMobileMenu() {
    var b = document.getElementById('burgerBtn');
    var m = document.getElementById('mobileMenu');
    var o = document.getElementById('mobileMenuOverlay');
    if (b) { b.classList.remove('active'); b.setAttribute('aria-expanded', 'false'); }
    if (m) m.classList.remove('active');
    if (o) o.classList.remove('active');
    document.body.style.overflow = '';
  }
  window.toggleMobileMenu = toggleMobileMenu;
  window.closeMobileMenu = closeMobileMenu;

  /* ---------- пазарски списък ---------- */
  var KEY = 'ck_cart';

  function getCart() {
    try { return JSON.parse(localStorage.getItem(KEY) || '[]'); }
    catch (e) { return []; }
  }
  function setCart(arr) {
    try { localStorage.setItem(KEY, JSON.stringify(arr)); } catch (e) {}
    updateCartUI();
  }
  function toggleCart(id, evt) {
    if (evt) { evt.preventDefault(); evt.stopPropagation(); }
    var cart = getCart();
    cart = cart.indexOf(id) > -1 ? cart.filter(function (x) { return x !== id; }) : cart.concat([id]);
    setCart(cart);
  }
  function clearCart() {
    if (confirm('Изчисти целия пазарски списък?')) {
      setCart([]);
      renderShoppingList();
    }
  }
  function updateCartUI() {
    var cart = getCart();
    document.querySelectorAll('[data-cart-badge]').forEach(function (el) {
      el.textContent = cart.length;
      el.classList.toggle('hidden', cart.length === 0);
    });
    document.querySelectorAll('[data-recipe-id]').forEach(function (el) {
      var active = cart.indexOf(el.getAttribute('data-recipe-id')) > -1;
      el.classList.toggle('active', active);
      el.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (el.classList.contains('detail-add-btn')) {
        el.innerHTML = active
          ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg> Добавено в списъка'
          : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg> Добави в пазарски списък';
      } else {
        el.setAttribute('title', active ? 'Премахни от списъка' : 'Добави в списъка');
      }
    });
  }
  window.getCart = getCart;
  window.toggleCart = toggleCart;
  window.clearCart = clearCart;

  /* всички съставки на рецепта, изравнени за пазарски списък */
  function shopIngredients(r) {
    var out = [];
    (r.ingredients || []).forEach(function (i) {
      if (i.section || i.shop === false || !i.name) return;
      out.push({ name: i.name, amount: i.amount, unit: i.unit });
      (i.extra || []).forEach(function (e) { out.push(e); });
    });
    return out;
  }
  window.ptShopIngredients = shopIngredients;

  function label(item) {
    return item.amount !== null && item.amount !== undefined
      ? item.amount + ' ' + item.unit + ' ' + item.name
      : item.name + ' (' + item.unit + ')';
  }

  function renderShoppingList() {
    var container = document.getElementById('shop-content');
    if (!container) return;
    var cart = getCart().filter(function (id) { return byId[id]; });
    var bar = document.getElementById('shop-actions-bar');
    if (bar) bar.style.display = cart.length ? 'flex' : 'none';

    if (!cart.length) {
      container.innerHTML =
        '<div class="shop-empty">Списъкът е празен. <a href="recipes.html">Разгледай рецептите</a> ' +
        'и добави любимите си, за да генерираш списък за пазаруване.</div>';
      return;
    }

    var combined = {};
    cart.forEach(function (id) {
      shopIngredients(byId[id]).forEach(function (ing) {
        var key = ing.name + '|' + ing.unit;
        if (ing.amount === null || ing.amount === undefined) {
          combined[key] = combined[key] || { name: ing.name, unit: ing.unit, amount: null };
        } else {
          if (!combined[key]) combined[key] = { name: ing.name, unit: ing.unit, amount: 0 };
          if (combined[key].amount === null) combined[key].amount = 0;
          combined[key].amount += ing.amount;
        }
      });
    });

    var html = '<div class="shop-recipe-block"><h3>Обобщен списък за пазаруване</h3><ul class="combined-list">';
    Object.keys(combined).forEach(function (k) {
      html += '<li onclick="ptToggleCheck(this)">' +
        '<input type="checkbox" onclick="event.stopPropagation(); this.closest(\'li\').classList.toggle(\'checked\', this.checked);">' +
        '<span>' + esc(label(combined[k])) + '</span></li>';
    });
    html += '</ul></div>';

    html += '<div class="section-head" style="margin-top:40px; margin-bottom:24px;">' +
      '<div class="kicker">Избрани рецепти</div><h2>' + cart.length +
      (cart.length === 1 ? ' рецепта' : ' рецепти') + '</h2></div>';

    cart.forEach(function (id) {
      var r = byId[id];
      html += '<div class="shop-recipe-block"><h3>' +
        '<a href="' + esc(r.slug ? 'recipe-' + r.slug + '.html' : '#') + '" style="color:var(--forest); text-decoration:none;">' +
        esc(r.title) + '</a>' +
        '<button onclick="toggleCart(\'' + esc(id) + '\'); ptRenderShoppingList();">Премахни</button>' +
        '</h3><ul class="shop-ing-list">';
      shopIngredients(r).forEach(function (ing) { html += '<li>' + esc(label(ing)) + '</li>'; });
      html += '</ul></div>';
    });

    container.innerHTML = html;
  }
  window.ptRenderShoppingList = renderShoppingList;
  window.renderShoppingList = renderShoppingList;
  window.ptToggleCheck = function (li) {
    li.classList.toggle('checked');
    var cb = li.querySelector('input');
    if (cb) cb.checked = li.classList.contains('checked');
  };

  /* ---------- карти ---------- */
  function cardHtml(r) {
    var href = 'recipe-' + r.slug + '.html';
    var img = r.image || 'images/placeholder.svg';
    var imgCls = r.image ? '' : ' class="is-placeholder"';
    return '<a class="card" data-cat="' + esc(r.meal) + '" href="' + esc(href) + '">' +
      '<div class="card-img">' +
        '<span class="card-tag">' + esc(r.badge) + '</span>' +
        '<button type="button" class="cart-toggle" data-recipe-id="' + esc(r.id) + '" ' +
          'onclick="toggleCart(\'' + esc(r.id) + '\', event)" aria-label="Добави в пазарския списък" title="Добави в списъка">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>' +
        '</button>' +
        '<img src="' + esc(img) + '"' + imgCls + ' alt="' + esc(r.imageAlt || r.title) + '" loading="lazy" decoding="async">' +
      '</div>' +
      '<div class="card-body">' +
        '<h3 class="display">' + esc(r.cardTitle || r.title) + '</h3>' +
        '<p>' + esc(r.excerpt) + '</p>' +
        '<div class="card-meta"><span>⏱ ' + esc(formatTime(r.time)) + '</span>' +
        (r.kcal ? '<span>🔥 ' + esc(r.kcal) + ' ккал</span>' : '') + '</div>' +
      '</div></a>';
  }
  window.ptCardHtml = cardHtml;

  /* ---------- търсене ---------- */
  function initSearch() {
    var input = document.getElementById('search-input');
    var results = document.getElementById('search-results');
    var count = document.getElementById('search-count');
    if (!input || !results) return;

    // Българските думи сменят окончанията си („закуска“ / „закуски“,
    // „пилешко“ / „пилешка“), затова търсим по корена на думата, а не буква
    // по буква. Всяка дума от заявката трябва да се среща в рецептата.
    // Махаме само последната буква: „основни“ → „основн“ хваща „основни“,
    // но не и „основата“, която би хванала, ако режем повече.
    function stem(word) {
      return word.length >= 4 ? word.slice(0, -1) : word;
    }

    function run() {
      var raw = input.value.trim();
      var q = raw.toLowerCase();
      var stems = q.split(/[\s,.;]+/).filter(Boolean).map(stem);
      var matches = q === '' ? RECIPES : RECIPES.filter(function (r) {
        var text = r.search ||
          (r.title + ' ' + r.excerpt + ' ' + (r.keywords || '') + ' ' + r.badge).toLowerCase();
        return stems.every(function (s) { return text.indexOf(s) > -1; });
      });
      if (count) {
        count.textContent = q === '' ? '' :
          matches.length + (matches.length === 1 ? ' резултат' : ' резултата') + ' за „' + raw + '“';
      }
      results.innerHTML = matches.length
        ? matches.map(cardHtml).join('')
        : '<div class="empty-state">Няма намерени рецепти. Опитай друга дума или разгледай <a href="recipes.html">всички рецепти</a>.</div>';
      updateCartUI();

      var url = new URL(window.location.href);
      if (raw) url.searchParams.set('q', raw); else url.searchParams.delete('q');
      history.replaceState(null, '', url);
    }

    var initial = new URLSearchParams(window.location.search).get('q');
    if (initial) input.value = initial;
    input.addEventListener('input', run);
    window.setQuery = function (q) { input.value = q; run(); input.focus(); };
    run();
  }

  /* ---------- филтри по категория ---------- */
  function initFilters() {
    var wrap = document.querySelector('.filters');
    var grid = document.getElementById('recipe-grid');
    if (!wrap || !grid) return;

    wrap.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-filter]');
      if (!btn) return;
      var cat = btn.getAttribute('data-filter');
      wrap.querySelectorAll('button').forEach(function (b) {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
      var shown = 0;
      grid.querySelectorAll('.card').forEach(function (card) {
        var hit = cat === 'all' || card.dataset.cat === cat;
        card.style.display = hit ? 'flex' : 'none';
        if (hit) shown++;
      });
      var empty = grid.querySelector('.empty-state');
      if (empty) empty.remove();
      if (!shown) {
        grid.insertAdjacentHTML('beforeend',
          '<div class="empty-state">В тази категория още няма рецепти. Скоро ще има!</div>');
      }
    });
  }

  /* ---------- калкулатор за порции ---------- */
  // Мащабира всяко количество в текста на съставката: „1,8 кг“, „½ ч.л.“, „2–3 с.л.“,
  // „(около 320 г)“. Не пипа калории, градуси и „по 40 г на брой“.
  var FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };
  // „1½“ е едно число (1,5), а не 1 и ½ поотделно
  var QTY_RE = /(\d+[½¼¾⅓⅔]|\d+(?:[.,]\d+)?|[½¼¾⅓⅔])(?!\d|[.,]\d)(?!\s*(?:ккал|°|%|см|мин))/g;

  function formatQty(v, hasDecimals) {
    if (hasDecimals) return String(Math.round(v * 10) / 10).replace('.', ',');
    if (v >= 10) return String(Math.round(v));
    // под 1 — до четвъртинки, иначе до половинки
    var q = v < 1 ? Math.max(0.25, Math.round(v * 4) / 4) : Math.round(v * 2) / 2;
    var whole = Math.floor(q);
    var frac = { 0.25: '¼', 0.5: '½', 0.75: '¾' }[q - whole] || '';
    return (whole ? String(whole) : '') + frac;
  }

  function scaleText(text, factor) {
    return text.replace(QTY_RE, function (m, tok, offset, s) {
      if (/по\s*$/.test(s.slice(Math.max(0, offset - 4), offset))) return m;
      var mixed = tok.match(/^(\d+)([½¼¾⅓⅔])$/);
      var val = mixed ? parseInt(mixed[1], 10) + FRACTIONS[mixed[2]]
        : tok in FRACTIONS ? FRACTIONS[tok] : parseFloat(tok.replace(',', '.'));
      return formatQty(val * factor, /[.,]/.test(tok));
    });
  }

  function initServings() {
    var box = document.querySelector('[data-servings]');
    if (!box) return;
    var base = parseInt(box.getAttribute('data-servings'), 10) || 4;
    var cur = base;
    var numEl = box.querySelector('.num');
    var items = document.querySelectorAll('.ing-list li[data-amount]');

    function render() {
      numEl.textContent = cur;
      var factor = cur / base;
      items.forEach(function (li) {
        var text = li.getAttribute('data-text');
        li.textContent = factor === 1 ? text : scaleText(text, factor);
      });
      var servingsOut = document.querySelector('[data-servings-out]');
      if (servingsOut) servingsOut.textContent = cur;
    }

    box.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-step]');
      if (!b) return;
      cur = Math.min(24, Math.max(1, cur + parseInt(b.getAttribute('data-step'), 10)));
      render();
    });
  }

  /* ---------- сянка на хедъра при скрол ---------- */
  function initHeaderShadow() {
    var h = document.querySelector('header');
    if (!h) return;
    var tick = function () { h.classList.toggle('scrolled', window.scrollY > 8); };
    tick();
    window.addEventListener('scroll', tick, { passive: true });
  }

  /* ---------- старт ---------- */
  /* ---------- бисквитки: Google Analytics само след съгласие ---------- */
  var CONSENT_KEY = 'pt_consent';
  function getConsent() { try { return localStorage.getItem(CONSENT_KEY); } catch (e) { return null; } }
  function setConsent(v) { try { localStorage.setItem(CONSENT_KEY, v); } catch (e) {} }

  function loadAnalytics() {
    if (!window.PT_GA_ID || window.ptGaLoaded) return;
    window.ptGaLoaded = true;
    window.gtag('consent', 'update', { analytics_storage: 'granted' });
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(window.PT_GA_ID);
    document.head.appendChild(s);
  }

  function showConsentBanner() {
    if (document.querySelector('.consent-banner')) return;
    var box = document.createElement('div');
    box.className = 'consent-banner';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Бисквитки');
    box.innerHTML =
      '<p>Използваме бисквитки за анонимна статистика (Google Analytics), за да знаем кои рецепти се четат най-много. ' +
      'Включват се само ако ги приемеш. <a href="privacy.html">Научи повече</a></p>' +
      '<div class="consent-actions">' +
      '<button type="button" data-consent="denied">Отказвам</button>' +
      '<button type="button" data-consent="granted">Приемам</button></div>';
    box.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-consent]');
      if (!b) return;
      var v = b.getAttribute('data-consent');
      setConsent(v);
      if (v === 'granted') loadAnalytics();
      box.remove();
    });
    document.body.appendChild(box);
  }

  function initConsent() {
    document.querySelectorAll('[data-consent-reset]').forEach(function (b) {
      b.addEventListener('click', function () {
        try { localStorage.removeItem(CONSENT_KEY); } catch (e) {}
        if (window.PT_GA_ID) showConsentBanner();
        else alert('В момента сайтът не използва бисквитки за статистика.');
      });
    });
    if (!window.PT_GA_ID) return;
    var c = getConsent();
    if (c === 'granted') loadAnalytics();
    else if (c !== 'denied') showConsentBanner();
  }

  /* ---------- контакти: формата отваря пощата с готово писмо ---------- */
  function initContactForm() {
    var form = document.querySelector('form[data-mailto]');
    if (!form) return;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = form.elements.name.value.trim();
      var subject = form.elements.subject.value.trim() || 'Съобщение от сайта';
      var body = form.elements.message.value.trim() + (name ? '\n\n— ' + name : '');
      location.href = 'mailto:' + form.getAttribute('data-mailto') +
        '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
    });
  }

  /* Галерия на рецептата: миниатюри, стрелки и плъзгане сменят голямата снимка */
  function initGallery() {
    var main = document.querySelector('[data-gallery-main]');
    var thumbs = Array.prototype.slice.call(document.querySelectorAll('.gallery-thumb'));
    if (!main || !thumbs.length) return;
    var indexEl = document.querySelector('[data-gallery-index]');
    var current = 0;
    function show(i) {
      current = (i + thumbs.length) % thumbs.length;
      var btn = thumbs[current];
      main.src = btn.getAttribute('data-src');
      main.alt = btn.getAttribute('data-alt');
      main.classList.remove('is-placeholder');
      thumbs.forEach(function (t) {
        t.classList.toggle('active', t === btn);
        t.setAttribute('aria-pressed', t === btn ? 'true' : 'false');
      });
      if (indexEl) indexEl.textContent = String(current + 1);
    }
    thumbs.forEach(function (btn, i) {
      btn.addEventListener('click', function () { show(i); });
    });
    document.querySelectorAll('[data-gallery-step]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        show(current + Number(btn.getAttribute('data-gallery-step')));
      });
    });
    // Плъзгане с пръст по снимката на телефон
    var box = main.parentNode, startX = null, startY = 0;
    box.addEventListener('touchstart', function (e) {
      startX = e.touches[0].clientX; startY = e.touches[0].clientY;
    }, { passive: true });
    box.addEventListener('touchend', function (e) {
      if (startX === null) return;
      var dx = e.changedTouches[0].clientX - startX;
      var dy = e.changedTouches[0].clientY - startY;
      startX = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) show(current + (dx < 0 ? 1 : -1));
    }, { passive: true });
  }

  function init() {
    updateCartUI();
    renderShoppingList();
    initSearch();
    initFilters();
    initServings();
    initHeaderShadow();
    initConsent();
    initContactForm();
    initGallery();
    document.querySelectorAll('.mobile-menu a').forEach(function (a) {
      a.addEventListener('click', closeMobileMenu);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeMobileMenu();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
