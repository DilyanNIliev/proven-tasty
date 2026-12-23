#!/usr/bin/env node
/* ==========================================================================
   Доказано Вкусно — генератор на сайта
   ---------------------------------------------------------------------------
   Чете:   data/site.json, data/recipes.json, data/articles.json, content/*.html
   Пише:   всички .html страници в корена, assets/recipes-data.js, sitemap.xml,
           robots.txt

   Стартиране:  node tools/build.mjs
   ========================================================================== */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const readJSON = (p) => JSON.parse(read(p));
const write = (p, s) => {
  const full = path.join(ROOT, p);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, s);
};

const site = readJSON('data/site.json');
const BASE = (site.url || '').replace(/\/$/, '');
/** Пълен адрес за canonical, sitemap и structured data; без домейн — празно. */
const absUrl = (p) => (BASE && p ? (/^https?:/.test(p) ? p : `${BASE}/${p === 'index.html' ? '' : p}`) : '');

/** Рецепта със собствена снимка (качена в images/recipes/), а не от фотобанка или заместител. */
const hasOwnPhoto = (r) => /^images\/recipes\//.test(r.image || '');

// Първо рецептите със собствена снимка, после останалите; във всяка група
// най-новите първи, а при еднаква дата по-късно добавената се води по-нова.
const recipes = readJSON('data/recipes.json')
  .map((r, i) => ({ r, i }))
  .filter(({ r }) => r.published !== false)
  .sort((a, b) =>
    Number(hasOwnPhoto(b.r)) - Number(hasOwnPhoto(a.r)) ||
    String(b.r.date).localeCompare(String(a.r.date)) || b.i - a.i)
  .map(({ r }) => r);
const articles = readJSON('data/articles.json').filter((a) => a.published !== false);

const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const recipeHref = (r) => `recipe-${r.slug}.html`;

/**
 * Адрес на CSS/JS файл с отпечатък от съдържанието му (напр. site.js?v=3f9a1c2e).
 * Браузърите и GitHub Pages кешират тези файлове, затова без отпечатъка телефонът
 * може да показва старата търсачка или стария списък с рецепти дори след ново
 * публикуване. Щом файлът се промени, адресът се сменя и браузърът го тегли наново.
 */
function asset(p) {
  const hash = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, p))).digest('hex').slice(0, 8);
  return `${p}?v=${hash}`;
}

/** Рецепта без снимка получава заместител, вместо счупено изображение. */
const PLACEHOLDER = 'images/placeholder.svg';
const cardImage = (r) => r.image || PLACEHOLDER;
const heroImage = (r) => r.hero || r.image || PLACEHOLDER;
/** Заместителят се показва цял, вместо да се отреже при различните пропорции. */
const imgClass = (src) => (src === PLACEHOLDER ? ' class="is-placeholder"' : '');

/* ---------- адаптивни снимки ----------
   За всяка собствена снимка генераторът прави по-малки WebP копия в
   images/recipes/r/ (480, 800 и 1200 px широки), за да не тегли телефонът
   снимка от 1400 px за картичка от 350 px. Нужен е пакетът sharp — в GitHub
   Actions се инсталира автоматично. Без него страниците ползват оригинала. */
const VARIANT_WIDTHS = [480, 800, 1200];
const VARIANT_DIR = 'images/recipes/r';
const variants = new Map(); // src → [{ w, file }]

async function buildImageVariants() {
  let sharp;
  try { sharp = (await import('sharp')).default; }
  catch { console.log('  (без sharp — снимките остават само в оригиналния размер)'); return; }
  const dir = path.join(ROOT, 'images/recipes');
  if (!fs.existsSync(dir)) return;
  const sources = fs.readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
  fs.mkdirSync(path.join(ROOT, VARIANT_DIR), { recursive: true });
  const keep = new Set();
  for (const f of sources) {
    const src = `images/recipes/${f}`;
    const full = path.join(ROOT, src);
    const { width = 0 } = await sharp(full).metadata();
    const list = [];
    for (const w of VARIANT_WIDTHS) {
      if (w >= width) continue;
      const file = `${VARIANT_DIR}/${f.replace(/\.[^.]+$/, '')}-${w}.webp`;
      keep.add(path.basename(file));
      const out = path.join(ROOT, file);
      if (!fs.existsSync(out) || fs.statSync(out).mtimeMs < fs.statSync(full).mtimeMs) {
        await sharp(full).rotate().resize({ width: w }).webp({ quality: 78 }).toFile(out);
      }
      list.push({ w, file });
    }
    // и самият оригинал като WebP, за най-широките екрани
    const fullWebp = `${VARIANT_DIR}/${f.replace(/\.[^.]+$/, '')}-${width}.webp`;
    keep.add(path.basename(fullWebp));
    const outFull = path.join(ROOT, fullWebp);
    if (!fs.existsSync(outFull) || fs.statSync(outFull).mtimeMs < fs.statSync(full).mtimeMs) {
      await sharp(full).rotate().webp({ quality: 80 }).toFile(outFull);
    }
    list.push({ w: width, file: fullWebp });
    variants.set(src, list);
  }
  // махаме копия на изтрити снимки
  for (const f of fs.readdirSync(path.join(ROOT, VARIANT_DIR))) {
    if (!keep.has(f)) fs.unlinkSync(path.join(ROOT, VARIANT_DIR, f));
  }
}

/**
 * <img> или <picture> с WebP копия, ако ги има.
 * opts: { alt, cls, sizes, width, height, eager, extra }
 */
function pictureTag(src, opts) {
  const { alt = '', sizes = '100vw', width, height, eager = false, extra = '' } = opts;
  const cls = src === PLACEHOLDER ? ' class="is-placeholder"' : '';
  const loading = eager ? ' fetchpriority="high"' : ' loading="lazy"';
  const img = `<img src="${esc(src)}"${cls} alt="${esc(alt)}"${loading} decoding="async" width="${width}" height="${height}"${extra}>`;
  const list = variants.get(src);
  if (!list || !list.length) return img;
  const srcset = list.map((v) => `${v.file} ${v.w}w`).join(', ');
  return `<picture><source type="image/webp" srcset="${esc(srcset)}" sizes="${esc(sizes)}">${img}</picture>`;
}
const webpSrcset = (src) => (variants.get(src) || []).map((v) => `${v.file} ${v.w}w`).join(', ');

const CARD_SIZES = '(max-width: 640px) calc(100vw - 48px), (max-width: 1000px) 46vw, 360px';
const HERO_SIZES = '(max-width: 1188px) calc(100vw - 48px), 1140px';

const MONTHS = ['януари', 'февруари', 'март', 'април', 'май', 'юни', 'юли', 'август', 'септември', 'октомври', 'ноември', 'декември'];
function formatDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '';
}

function formatTime(min) {
  if (!min) return '';
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} ч ${m} мин` : `${h} ч`;
}

/** ISO 8601 продължителност за structured data (PT1H30M) */
function isoDuration(min) {
  if (!min) return undefined;
  const h = Math.floor(min / 60), m = min % 60;
  return 'PT' + (h ? h + 'H' : '') + (m ? m + 'M' : (h ? '' : '0M'));
}

/* ==========================================================================
   ЧАСТИ ОТ СТРАНИЦАТА
   ========================================================================== */

function head({ title, description, canonical, image, imageAlt, type = 'website', published, robots, jsonld = [], extraHead = '' }) {
  const fullTitle = title === site.name ? title : `${title} — ${site.name}`;
  const url = absUrl(canonical);
  // og:image трябва да е пълен адрес — без домейн просто пропускаме тага
  const ogImage = image && image !== PLACEHOLDER ? absUrl(image) : '';

  return `<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(description)}">
${robots ? `<meta name="robots" content="${esc(robots)}">` : ''}
${url ? `<link rel="canonical" href="${esc(url)}">` : ''}
<meta property="og:type" content="${type}">
<meta property="og:locale" content="bg_BG">
<meta property="og:site_name" content="${esc(site.name)}">
<meta property="og:title" content="${esc(fullTitle)}">
<meta property="og:description" content="${esc(description)}">
${url ? `<meta property="og:url" content="${esc(url)}">` : ''}
${ogImage ? `<meta property="og:image" content="${esc(ogImage)}">` : ''}
${ogImage && imageAlt ? `<meta property="og:image:alt" content="${esc(imageAlt)}">` : ''}
${published ? `<meta property="article:published_time" content="${esc(published)}">` : ''}
<meta name="twitter:card" content="${ogImage ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${esc(fullTitle)}">
<meta name="twitter:description" content="${esc(description)}">
${ogImage ? `<meta name="twitter:image" content="${esc(ogImage)}">` : ''}
<meta name="theme-color" content="#2F4A3B">
<link rel="icon" href="images/icon.svg" type="image/svg+xml">
<link rel="icon" href="images/icon-192.png" type="image/png" sizes="192x192">
<link rel="apple-touch-icon" href="images/icon-180.png">
<link rel="manifest" href="manifest.webmanifest">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,500;0,600;0,700;1,500&family=Jost:wght@300;400;500;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="${asset('assets/site.css')}">
${jsonld.filter(Boolean).map((o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`).join('\n')}
${site.gaMeasurementId ? `<script>window.PT_GA_ID='${site.gaMeasurementId}';window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied'});gtag('js',new Date());gtag('config','${site.gaMeasurementId}');</script>` : ''}
${site.adsenseClient ? `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${site.adsenseClient}" crossorigin="anonymous"></script>` : ''}
${extraHead}`.replace(/\n{2,}/g, '\n');
}

function header(active) {
  const link = (n) =>
    `<li><a href="${esc(n.href)}"${n.href === active ? ' aria-current="page"' : ''}>${esc(n.label)}</a></li>`;
  return `<a class="skip-link" href="#main">Към съдържанието</a>
<header>
  <div class="nav">
    <a href="index.html" aria-label="${esc(site.name)} — начало">
      <div class="logo">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M12 3c-3 3-3 7 0 10 3-3 3-7 0-10z"/><path d="M12 13v8"/></svg>
        <span class="logo-text">Доказано<br>Вкусно</span>
      </div>
    </a>
    <ul class="nav-links">
${site.nav.map(link).join('\n')}
    </ul>
    <a href="search.html" class="nav-cart" title="Търсене" aria-label="Търсене">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
    </a>
    <a href="shopping-list.html" class="nav-cart" title="Пазарски списък" aria-label="Пазарски списък">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 002 1.61h9.72a2 2 0 002-1.61L23 6H6"/></svg>
      <span class="badge hidden" data-cart-badge>0</span>
    </a>
    <button class="burger-btn" id="burgerBtn" onclick="toggleMobileMenu()" aria-label="Меню" aria-expanded="false" aria-controls="mobileMenu">
      <span></span><span></span><span></span>
    </button>
  </div>
</header>

<div class="mobile-menu-overlay" id="mobileMenuOverlay" onclick="closeMobileMenu()"></div>
<div class="mobile-menu" id="mobileMenu">
  <button class="mm-close" onclick="closeMobileMenu()" aria-label="Затвори менюто">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
  </button>
  <div class="mm-section-label">Категории</div>
${site.nav.map((n) => `  <a href="${esc(n.href)}"${n.href === active ? ' aria-current="page"' : ''}>${esc(n.label)}</a>`).join('\n')}
  <div class="mm-section-label">Още</div>
  <a href="recipes.html"${active === 'recipes.html' ? ' aria-current="page"' : ''}>Всички рецепти</a>
  <a href="shopping-list.html">Пазарски списък</a>
  <a href="about.html">За нас</a>
  <a href="contact.html">Контакти</a>
  <a href="search.html">Търсене</a>
</div>`;
}

function ctaBand() {
  return `<section class="cta-band">
  <h2 class="display">Не знаеш какво да сготвиш?</h2>
  <p>Избери няколко рецепти за седмицата и сайтът сам ще събере какво да купиш.</p>
  <div class="cta-actions">
    <a class="cta-btn" href="recipes.html">Виж всички рецепти</a>
    <a class="cta-btn ghost" href="shopping-list.html">Пазарски списък</a>
  </div>
</section>`;
}

function footer() {
  return `<footer>
  <div class="footer-inner">
    <div class="footer-brand">
      <strong>${esc(site.name)}</strong>
      <p>${esc(site.tagline)}</p>
    </div>
    <nav class="footer-links" aria-label="Долна навигация">
${site.footerLinks.map((l) => `      <a href="${esc(l.href)}">${esc(l.label)}</a>`).join('\n')}
    </nav>
  </div>
  <div class="footer-bottom">
    © ${new Date().getFullYear()} ${esc(site.name)} — Приготвено с грижа за твоето хранене.
  </div>
</footer>`;
}

function adSlot(slotId) {
  if (!site.adsenseClient) return '';
  return `<div class="ad-slot">
  <ins class="adsbygoogle" style="display:block" data-ad-client="${esc(site.adsenseClient)}"${slotId ? ` data-ad-slot="${esc(slotId)}"` : ''} data-ad-format="auto" data-full-width-responsive="true"></ins>
  <script>(adsbygoogle = window.adsbygoogle || []).push({});</script>
</div>`;
}

function scripts() {
  return `<script src="${asset('assets/recipes-data.js')}"></script>
<script src="${asset('assets/site.js')}"></script>`;
}

/** Контакти: формата отваря пощата на посетителя към site.contactEmail. */
function contactBlock() {
  const email = site.contactEmail;
  if (!email) {
    return `<div class="contact-pending">
      <p>Имейлът за контакт ще бъде добавен скоро. Дотогава можеш да разгледаш <a href="recipes.html">всички рецепти</a>.</p>
    </div>`;
  }
  return `<form class="contact-form" data-mailto="${esc(email)}">
      <label class="field"><span>Име</span><input type="text" name="name" required></label>
      <label class="field"><span>Тема</span><input type="text" name="subject" placeholder="Въпрос, идея за рецепта…"></label>
      <label class="field"><span>Съобщение</span><textarea name="message" rows="6" required></textarea></label>
      <button type="submit" class="detail-add-btn">Напиши имейл</button>
      <p class="contact-hint">Бутонът отваря пощенската ти програма с готово съобщение.</p>
    </form>
    <p class="contact-direct">Или пиши директно на <a href="mailto:${esc(email)}">${esc(email)}</a></p>`;
}

/** Обвива съдържанието в пълна HTML страница. */
function page({ title, description, canonical, image, imageAlt, type, published, robots, active, body, jsonld, extraHead, showCta = true }) {
  return `<!DOCTYPE html>
<html lang="${site.lang}">
<head>
${head({ title, description, canonical, image, imageAlt, type, published, robots, jsonld, extraHead })}
</head>
<body>
${header(active)}
<main id="main">
${body}
</main>
${showCta ? ctaBand() : ''}
${footer()}
${scripts()}
</body>
</html>
`;
}

/* ==========================================================================
   КАРТИ И МРЕЖИ
   ========================================================================== */

// Картичката е <article>; линкът е в заглавието и чрез ::after покрива цялата
// картичка, а бутонът за пазарския списък е извън линка (бутон в <a> е невалиден HTML).
function recipeCard(r, { eager = false } = {}) {
  const own = hasOwnPhoto(r);
  return `    <article class="card${own ? ' has-photo' : ''}" data-cat="${esc(r.meal)}">
      <div class="card-img">
        <span class="card-tag">${esc(r.badge)}</span>
        ${pictureTag(cardImage(r), { alt: r.imageAlt || r.title, sizes: CARD_SIZES, width: 700, height: 525, eager })}
        ${own ? '<span class="card-own" title="Снимката е от нашата кухня">Наша снимка</span>' : ''}
      </div>
      <button type="button" class="cart-toggle" data-recipe-id="${esc(r.id)}" onclick="toggleCart('${esc(r.id)}', event)" aria-label="Добави „${esc(r.cardTitle || r.title)}“ в пазарския списък" title="Добави в списъка">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
      </button>
      <div class="card-body">
        <h3 class="display"><a class="card-link" href="${esc(recipeHref(r))}">${esc(r.cardTitle || r.title)}</a></h3>
        <p>${esc(r.excerpt)}</p>
        <div class="card-meta">
          <span>⏱ ${esc(formatTime(r.time))}</span>
          ${r.kcal ? `<span>🔥 ${esc(r.kcal)} ккал</span>` : ''}
        </div>
      </div>
    </article>`;
}

function articleCard(a) {
  return `    <article class="card">
      <div class="card-img">
        <span class="card-tag article">Статия</span>
        <img src="${esc(a.image)}" alt="${esc(a.title)}" loading="lazy" decoding="async" width="700" height="525">
      </div>
      <div class="card-body">
        <h3 class="display"><a class="card-link" href="${esc(a.href)}">${esc(a.title)}</a></h3>
        <p>${esc(a.excerpt)}</p>
        <div class="card-meta"><span>📖 ${esc(a.readTime || '5 мин четене')}</span></div>
      </div>
    </article>`;
}

/** Списък от рецепти за structured data (ItemList) — Google го ползва за въртележки. */
function itemListJsonLd(list) {
  if (!BASE || !list.length) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    itemListElement: list.map((r, i) => ({ '@type': 'ListItem', position: i + 1, url: absUrl(recipeHref(r)) })),
  };
}

/** Голямата снимка на началната страница: последната рецепта със собствена снимка. */
function heroArt() {
  const r = recipes.find(hasOwnPhoto);
  if (!r) {
    return `<div class="hero-art"><img src="${PLACEHOLDER}" class="is-placeholder" alt="" width="900" height="900"><div class="frame"></div></div>`;
  }
  return `<a class="hero-art" href="${esc(recipeHref(r))}">
    ${pictureTag(r.image, { alt: r.imageAlt || r.title, sizes: '(max-width: 900px) calc(100vw - 48px), 540px', width: 900, height: 900, eager: true })}
    <div class="frame"></div>
    <span class="hero-badge">От нашата кухня: ${esc(r.cardTitle || r.title)}</span>
  </a>`;
}

function emptyState(text) {
  return `    <div class="empty-state">${text}</div>`;
}

/** Разгръща <!--PT:GRID ...--> и <!--PT:FILTERS--> в съдържанието. */
function expandPlaceholders(html) {
  html = html.replace(/<!--PT:GRID([^>]*?)-->/g, (_, attrs) => {
    const get = (k) => (attrs.match(new RegExp(k + '="([^"]*)"')) || [])[1];
    const mode = get('mode');
    const id = get('id');
    const idAttr = id ? ` id="${id}"` : '';
    let list = [];

    if (mode === 'all') list = recipes;
    else if (mode === 'latest') list = recipes.slice(0, parseInt(get('limit') || '6', 10));
    else if (mode === 'category') list = recipes.filter((r) => (r.categories || []).includes(get('cat')));
    else if (mode === 'articles') {
      return `<div class="grid"${idAttr}>\n${articles.map(articleCard).join('\n')}\n  </div>`;
    }

    const inner = list.length
      ? list.map((r, i) => recipeCard(r, { eager: i === 0 && get('eager') !== 'false' })).join('\n')
      : emptyState('Скоро тук ще има рецепти. Ако имаш любима рецепта, <a href="contact.html">пиши ми</a> и ще я добавя.');
    return `<div class="grid"${idAttr}>\n${inner}\n  </div>`;
  });

  html = html.replace(/<!--PT:FILTERS-->/g, () => {
    const counts = {};
    recipes.forEach((r) => { counts[r.meal] = (counts[r.meal] || 0) + 1; });
    const btns = site.meals
      .filter((m) => m.key === 'all' || counts[m.key])
      .map((m, i) => {
        const n = m.key === 'all' ? recipes.length : counts[m.key];
        return `    <button type="button" data-filter="${m.key}"${i === 0 ? ' class="active" aria-pressed="true"' : ' aria-pressed="false"'}>${esc(m.label)} <span class="count">${n}</span></button>`;
      })
      .join('\n');
    return `<div class="filters" role="group" aria-label="Филтър по вид хранене">\n${btns}\n  </div>`;
  });

  html = html.replace(/<!--PT:HERO-->/g, () => heroArt());
  html = html.replace(/<!--PT:AD(?:\s+slot="([^"]*)")?-->/g, (_, slot) => adSlot(slot));
  html = html.replace(/<!--PT:CONTACT-->/g, () => contactBlock());
  return html;
}

/* ==========================================================================
   СТРАНИЦА НА РЕЦЕПТА
   ========================================================================== */

function ingredientItems(r) {
  return (r.ingredients || [])
    .map((i) => {
      if (i.section) return `        <li class="ing-section">${esc(i.section)}</li>`;
      // site.js мащабира числата в самия текст („1,8 кг“, „½ ч.л.“, „2–3“), затова
      // е достатъчно текстът да съдържа количество
      const scalable = typeof i.amount === 'number' && /[\d½¼¾⅓⅔]/.test(String(i.text));
      const attrs = scalable ? ` data-amount="${i.amount}" data-text="${esc(i.text)}"` : '';
      return `        <li${attrs}>${esc(i.text)}</li>`;
    })
    .join('\n');
}

function relatedRecipes(r) {
  const same = recipes.filter((x) => x.id !== r.id && (x.categories || []).some((c) => (r.categories || []).includes(c)));
  const pool = same.length >= 3 ? same : recipes.filter((x) => x.id !== r.id);
  return pool.slice(0, 3);
}

const MEAL_CATEGORY = { breakfast: 'Закуска', lunch: 'Основно ястие', dinner: 'Основно ястие', salad: 'Салата', dessert: 'Десерт' };

function recipeJsonLd(r) {
  const url = absUrl(recipeHref(r)) || undefined;
  const images = [r.hero || r.image, ...galleryImages(r).map((g) => g.src)]
    .filter((src) => src && src !== PLACEHOLDER)
    .map((src) => absUrl(src) || src);
  const grams = (v) => (v ? String(v).replace(/\s*г$/, ' g') : undefined);
  return {
    '@context': 'https://schema.org',
    '@type': 'Recipe',
    name: r.title,
    description: r.lead || r.excerpt,
    image: images.length ? images : undefined,
    author: { '@type': 'Organization', name: site.author, url: BASE || undefined },
    publisher: { '@type': 'Organization', name: site.name, url: BASE || undefined },
    datePublished: r.date,
    inLanguage: site.lang,
    recipeCategory: MEAL_CATEGORY[r.meal] || r.badge,
    keywords: r.keywords,
    recipeYield: [String(r.servings), `${r.servings} порции`],
    totalTime: isoDuration(r.time),
    url,
    mainEntityOfPage: url,
    nutrition: r.kcal
      ? { '@type': 'NutritionInformation', servingSize: '1 порция', calories: `${r.kcal} kcal`, ...(r.protein ? { proteinContent: grams(r.protein) } : {}) }
      : undefined,
    recipeIngredient: (r.ingredients || []).filter((i) => !i.section).map((i) => i.text),
    recipeInstructions: (r.steps || []).map((s, i) => ({
      '@type': 'HowToStep', position: i + 1, text: s,
      ...(url ? { url: `${url}#step-${i + 1}` } : {}),
    })),
  };
}

function breadcrumbJsonLd(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({
      '@type': 'ListItem', position: i + 1, name: it.name,
      item: absUrl(it.href) || undefined,
    })),
  };
}

/** Допълнителни снимки (до 3) — миниатюри под голямата снимка; клик ги показва в нея. */
function galleryImages(r) {
  return (r.gallery || []).filter((g) => g && g.src).slice(0, 3);
}

function galleryThumbs(r) {
  const extra = galleryImages(r);
  if (!extra.length) return '';
  const all = [{ src: heroImage(r), alt: r.imageAlt || r.title }, ...extra.map((g) => ({ src: g.src, alt: g.alt || r.title }))];
  return `  <div class="recipe-gallery" role="group" aria-label="Снимки на рецептата">
${all.map((g, i) => `    <button type="button" class="gallery-thumb${i === 0 ? ' active' : ''}" data-src="${esc(g.src)}" data-srcset="${esc(webpSrcset(g.src))}" data-alt="${esc(g.alt)}" aria-label="Снимка ${i + 1} от ${all.length}: ${esc(g.alt)}"${i === 0 ? ' aria-pressed="true"' : ' aria-pressed="false"'}>
      ${pictureTag(g.src, { alt: '', sizes: '84px', width: 160, height: 120 })}
    </button>`).join('\n')}
  </div>
`;
}

function recipePage(r) {
  const related = relatedRecipes(r);
  const body = `<article class="recipe">
<div class="page-header" style="padding-bottom:0;">
  <nav class="breadcrumb" aria-label="Навигационен път"><a href="index.html">Начало</a> / <a href="recipes.html">Рецепти</a> / ${esc(r.cardTitle || r.title)}</nav>
  <h1 class="display">${esc(r.title)}</h1>
  <p>${esc(r.lead || r.excerpt)}</p>
  <p class="recipe-dateline"><time datetime="${esc(r.date)}">${esc(formatDate(r.date))}</time>${hasOwnPhoto(r) ? ' · <span>Снимките са от нашата кухня</span>' : ''}</p>
</div>

<div class="recipe-hero">
  <div class="recipe-hero-img">
    ${pictureTag(heroImage(r), { alt: r.imageAlt || r.title, sizes: HERO_SIZES, width: 1400, height: 600, eager: true, extra: ' data-gallery-main' })}
  </div>
${galleryThumbs(r)}

  <div class="recipe-actions">
    <button class="detail-add-btn" data-recipe-id="${esc(r.id)}" onclick="toggleCart('${esc(r.id)}', event)">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
      Добави в пазарски списък
    </button>
    <button class="detail-add-btn" onclick="window.print()">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9V2h12v7M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2M6 14h12v8H6z"/></svg>
      Разпечатай
    </button>
  </div>

  <div class="recipe-meta-bar">
    <div class="item"><div class="val">${esc(r.timeLabel || formatTime(r.time))}</div><div class="lbl">Общо време</div></div>
    <div class="item"><div class="val" data-servings-out>${esc(r.servings)}</div><div class="lbl">Порции</div></div>
    ${r.kcal ? `<div class="item"><div class="val">${esc(r.kcal)}</div><div class="lbl">Ккал / порция</div></div>` : ''}
    ${r.protein ? `<div class="item"><div class="val">${esc(r.protein)}</div><div class="lbl">Протеин</div></div>` : ''}
    ${r.kcal || r.protein ? `<p class="nutri-note">Калориите и протеинът са приблизителни — изчислени по средни стойности за продуктите.</p>` : ''}
  </div>

  <div class="two-col">
    <div>
      <div class="box-title">
        <div class="icon ing" aria-hidden="true">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2l1.5 4M18 2l-1.5 4M4 8h16l-1.6 11.2A2 2 0 0116.4 21H7.6a2 2 0 01-2-1.8L4 8z"/></svg>
        </div>
        <h4>Съставки</h4>
      </div>
      <div class="servings-box" data-servings="${esc(r.servings)}">
        <span class="lbl">Порции</span>
        <span class="servings-ctrl">
          <button type="button" data-step="-1" aria-label="По-малко порции">−</button>
          <span class="num">${esc(r.servings)}</span>
          <button type="button" data-step="1" aria-label="Повече порции">+</button>
        </span>
      </div>
      <ul class="ing-list">
${ingredientItems(r)}
      </ul>
    </div>
    <div>
      <div class="box-title">
        <div class="icon method" aria-hidden="true">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2v6a2 2 0 002 2h0a2 2 0 002-2V2M8 10v12M17 2v20"/></svg>
        </div>
        <h4>Начин на приготвяне</h4>
      </div>
      <ol class="method-list">
${(r.steps || []).map((s, i) => `        <li id="step-${i + 1}">${esc(s)}</li>`).join('\n')}
      </ol>
    </div>
  </div>
${r.note ? `
  <div class="note-strip">${esc(r.note)}</div>` : ''}
  <div class="plating">
    <div class="box-title">
      <div class="icon plate" aria-hidden="true">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/></svg>
      </div>
      <h4>Предложение за сервиране</h4>
    </div>
${r.plating
    ? String(r.plating).split(/\n+/).filter(Boolean).map((t) => `    <p>${esc(t)}</p>`).join('\n')
    : '    <p class="soon">Очаквайте скоро.</p>'}
  </div>
</div>
${adSlot()}
${(r.why || []).length ? `
<section class="section" style="max-width:760px; padding-top:10px;">
  <div class="section-head" style="margin-bottom:30px;">
    <div class="kicker">Полезно да знаеш</div>
    <h2>Защо тази рецепта си заслужава</h2>
    <div class="divider"></div>
  </div>
  <div class="why-block">
${r.why.map((w) => `    <div>
      <h4 class="display">${esc(w.h)}</h4>
      <p>${esc(w.p)}</p>
    </div>`).join('\n')}
  </div>
</section>` : ''}
</article>
${related.length ? `
<section class="section" style="padding-top:20px;">
  <div class="section-head">
    <div class="kicker">Следващото ястие</div>
    <h2>Още рецепти в същия дух</h2>
    <div class="divider"></div>
  </div>
  <div class="grid">
${related.map((x) => recipeCard(x)).join('\n')}
  </div>
</section>` : ''}`;

  return page({
    title: r.title,
    description: r.lead || r.excerpt,
    canonical: recipeHref(r),
    image: r.hero || r.image,
    imageAlt: r.imageAlt || r.title,
    type: 'article',
    published: r.date,
    active: '',
    body,
    jsonld: [
      recipeJsonLd(r),
      breadcrumbJsonLd([
        { name: 'Начало', href: 'index.html' },
        { name: 'Рецепти', href: 'recipes.html' },
        { name: r.cardTitle || r.title, href: recipeHref(r) },
      ]),
    ],
  });
}

/* ==========================================================================
   СТРАНИЦИ ОТ content/
   ========================================================================== */

const PAGES = [
  { file: 'index.html', title: site.name, description: site.description, active: 'index.html', image: (recipes.find(hasOwnPhoto) || recipes[0] || {}).image },
  { file: 'recipes.html', title: 'Всички рецепти', description: 'Всички рецепти на Доказано Вкусно — филтрирай по закуска, обяд, вечеря или десерт.', active: 'recipes.html' },
  { file: 'salads.html', title: 'Салати', description: 'Хрупкави, освежаващи салати за всеки ден — самостоятелно или като допълнение.', active: 'salads.html' },
  { file: 'mains.html', title: 'Основни ястия', description: 'Засищащи основни ястия с ясни стъпки и точни съставки.', active: 'mains.html' },
  { file: 'breakfast.html', title: 'Закуски', description: 'Бързи и засищащи закуски, с които денят започва правилно.', active: 'breakfast.html' },
  { file: 'desserts.html', title: 'Десерти', description: 'Домашни десерти без излишни съставки и без стабилизатори.', active: 'desserts.html' },
  { file: 'lenten.html', title: 'Постни ястия за Коледните пости и Бъдни вечер', description: 'Постни рецепти без месо, мляко и яйца — за Коледните пости и трапезата на Бъдни вечер: леща, булгур, манджи и постни десерти.', active: 'lenten.html' },
  { file: 'athletes.html', title: 'За спортисти', description: 'Високопротеинови ястия, които работят за тренировките ти.', active: 'athletes.html' },
  { file: 'healthy.html', title: 'Полезно', description: 'Кратки статии за храните — какви витамини съдържат и как помагат на тялото.', active: 'healthy.html' },
  { file: 'about.html', title: 'За нас', description: 'Защо създадохме Доказано Вкусно и какви принципи следваме.', active: '' },
  { file: 'contact.html', title: 'Контакти', description: 'Свържи се с нас — въпроси, идеи за рецепти и предложения.', active: '' },
  { file: 'search.html', title: 'Търсене', description: 'Търси рецепта по име, съставка или категория.', active: '', robots: 'noindex, follow', sitemap: false },
  { file: 'shopping-list.html', title: 'Пазарски списък', description: 'Избери рецепти и получи автоматично събран списък за пазаруване.', active: '', showCta: false, robots: 'noindex, follow', sitemap: false },
  { file: 'facts-banana.html', title: '10 факта за банана', description: 'Какви витамини и минерали съдържа бананът и как точно помага на тялото ти.', active: 'healthy.html' },
  { file: 'facts-almonds.html', title: '10 факта за бадемите', description: 'Какви витамини и минерали съдържат бадемите и защо са добра закуска.', active: 'healthy.html' },
  { file: 'facts-walnuts.html', title: '10 факта за орехите', description: 'Какви витамини и минерали съдържат орехите и как помагат на мозъка и сърцето.', active: 'healthy.html' },
  { file: 'privacy.html', title: 'Политика за поверителност', description: 'Какви данни събира сайтът Доказано Вкусно, как се използват бисквитките и какви са правата ти.', active: '' },
  { file: '404.html', title: 'Страницата не е намерена', description: 'Тази страница не съществува или е преместена.', active: '', showCta: false, sitemap: false, robots: 'noindex' },
  { file: 'facts-iron.html', title: 'Храни, богати на желязо', description: 'Кои животински и растителни храни съдържат най-много желязо (мг на 100 г) и как да го усвояваш по-добре.', active: 'healthy.html' },
];

/* ==========================================================================
   ГЕНЕРИРАНЕ
   ========================================================================== */

/** Целият текст, по който търсачката в сайта намира рецептата. */
function searchText(r) {
  const catLabel = (slug) => (site.categories.find((c) => c.slug === slug) || {}).label;
  const mealLabel = (site.meals.find((m) => m.key === r.meal) || {}).label;
  return [
    r.title, r.cardTitle, r.excerpt, r.keywords, r.badge, mealLabel,
    ...(r.categories || []).map(catLabel),
    ...(r.ingredients || []).map((i) => i.name || i.text),
  ].filter(Boolean).join(' ').toLowerCase();
}

function buildDataFile() {
  const payload = recipes.map((r) => ({
    id: r.id, slug: r.slug, title: r.title, cardTitle: r.cardTitle, excerpt: r.excerpt,
    meal: r.meal, categories: r.categories, badge: r.badge, time: r.time, kcal: r.kcal,
    image: r.image, imageAlt: r.imageAlt, keywords: r.keywords,
    ingredients: r.ingredients,
    search: searchText(r),
  }));
  write('assets/recipes-data.js',
    '/* Генериран файл — не го променяй на ръка. Източник: data/recipes.json */\n' +
    'window.RECIPES = ' + JSON.stringify(payload, null, 1) + ';\n');
}

/** ads.txt е задължителен за AdSense; без номер на издател файлът не се публикува. */
function buildAdsTxt() {
  const full = path.join(ROOT, 'ads.txt');
  const pub = (site.adsenseClient || '').replace(/^ca-/, '');
  if (!pub) {
    if (fs.existsSync(full)) fs.unlinkSync(full);
    return;
  }
  write('ads.txt', `google.com, ${pub}, DIRECT, f08c47fec0942fa0\n`);
}

/** Рецептите от една категория (страница) — за ItemList и за датата в sitemap-а. */
function pageRecipes(file) {
  if (file === 'recipes.html') return recipes;
  const cat = site.categories.find((c) => `${c.slug}.html` === file);
  return cat ? recipes.filter((r) => (r.categories || []).includes(cat.slug)) : [];
}

function buildSitemap() {
  // Без зададен адрес sitemap-ът е безсмислен (адресите в него трябва да са
  // пълни). Трием и стар файл, за да не остане да сочи към несъществуващ адрес.
  if (!BASE) {
    for (const f of ['sitemap.xml', 'robots.txt']) {
      const full = path.join(ROOT, f);
      if (fs.existsSync(full)) {
        fs.unlinkSync(full);
        console.log('  изтрит остарял файл:', f);
      }
    }
    return;
  }
  const newest = (list) => list.map((r) => r.date).filter(Boolean).sort().pop();
  const urls = [
    ...PAGES.filter((p) => p.sitemap !== false).map((p) => ({
      loc: absUrl(p.file),
      lastmod: p.file === 'index.html' ? newest(recipes) : newest(pageRecipes(p.file)),
      images: [],
    })),
    ...recipes.map((r) => ({
      loc: absUrl(recipeHref(r)),
      lastmod: r.date,
      images: [r.image, ...galleryImages(r).map((g) => g.src)].filter((src) => src && /^images\//.test(src)).map(absUrl),
    })),
  ];
  write('sitemap.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n` +
    urls.map((u) => `  <url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}` +
      u.images.map((i) => `<image:image><image:loc>${esc(i)}</image:loc></image:image>`).join('') + `</url>`).join('\n') +
    `\n</urlset>\n`);
  write('robots.txt', `User-agent: *\nAllow: /\nDisallow: /admin.html\n\nSitemap: ${BASE}/sitemap.xml\n`);
}

/** Манифест — сайтът може да се добави на началния екран на телефона като приложение. */
function buildManifest() {
  write('manifest.webmanifest', JSON.stringify({
    name: site.name,
    short_name: site.name,
    description: site.description,
    lang: site.lang,
    start_url: './',
    scope: './',
    display: 'standalone',
    background_color: '#F6F1E6',
    theme_color: '#2F4A3B',
    icons: [
      { src: 'images/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: 'images/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: 'images/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }, null, 2) + '\n');
}

async function build() {
  const written = [];

  await buildImageVariants();
  buildDataFile();
  written.push('assets/recipes-data.js');

  for (const p of PAGES) {
    const raw = read(path.join('content', p.file));
    const body = expandPlaceholders(raw);
    const jsonld = [];
    if (p.file === 'index.html') {
      jsonld.push({
        '@context': 'https://schema.org', '@type': 'WebSite',
        name: site.name, description: site.description, inLanguage: site.lang,
        ...(BASE ? {
          url: `${BASE}/`,
          potentialAction: {
            '@type': 'SearchAction',
            target: `${BASE}/search.html?q={search_term_string}`,
            'query-input': 'required name=search_term_string',
          },
        } : {}),
      });
      if (BASE) {
        jsonld.push({
          '@context': 'https://schema.org', '@type': 'Organization',
          name: site.name, url: `${BASE}/`, logo: `${BASE}/images/icon-512.png`,
        });
      }
    }
    jsonld.push(itemListJsonLd(pageRecipes(p.file)));
    write(p.file, page({ ...p, body, jsonld, canonical: p.file }));
    written.push(p.file);
  }

  for (const r of recipes) {
    write(recipeHref(r), recipePage(r));
    written.push(recipeHref(r));
  }

  buildSitemap();
  buildAdsTxt();
  buildManifest();
  written.push('manifest.webmanifest');
  if (BASE) written.push('sitemap.xml', 'robots.txt');

  // изчистваме страници на изтрити рецепти
  const valid = new Set(recipes.map(recipeHref));
  for (const f of fs.readdirSync(ROOT)) {
    if (/^recipe-.+\.html$/.test(f) && !valid.has(f)) {
      fs.unlinkSync(path.join(ROOT, f));
      console.log('  изтрита остаряла страница:', f);
    }
  }

  console.log(`✓ Генерирани ${written.length} файла (${recipes.length} рецепти, ${articles.length} статии)`);
}

build().catch((e) => { console.error(e); process.exit(1); });
