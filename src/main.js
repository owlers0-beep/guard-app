import './style.css';
import { App as CapApp } from '@capacitor/app';
import { dbGet, dbSet, dbSetMany, dbDel } from './db.js';
import { createSync } from './sync.js';
import { sounds, unlockAudio } from './sound.js';
import { esc, normSku, numKey, resolveScan, matchLine } from './util.js';
import { snapshot, restore, clearCounts, touchedCount, summary } from './sessions.js';
import { parseSallaRows, parseOrderPage, parseInvoicePage, mergeInvoiceLines } from './parsers.js';
import { readPdf } from './pdfio.js';
import { parseInvoiceOcr } from './ocr.js';
import { startScanner, stopScanner, isNative, hasWebCamera, webCameraOn } from './scanner.js';
import { readSheet, exportCount, saveAndShare, saveAndShareMany, strToB64, exportMonthlyReport, PAYMENT_GROUPS } from './io.js';
import { landedCosts } from './landed.js';
import { startPlexus } from './plexus.js';
import { icon } from './icons.js';
import { debtTotal, debtStatus, DEBT_LABEL } from './debts.js';
import { EXP_CATS, needsImage, groupByMonth } from './expenses.js';
import { monthlySummary } from './summary.js';
import logoUrl from './logo.png';
import { buildLabelsPdf, buildLabelPngs, drawLabel } from './labels.js';
import { parseCostCatalogRows, mergeCostCatalog, parseRoaaInvoices, parseSallaInvoicePages, recalculateAccountingRecord, combineSources, orderProducts, applyProductEdit } from './accounting.js';

/* ================= الحالة ================= */
const S = { items: [], sessions: [], docs: [], meta: {}, queue: [], debts: [], openDebt: null, expenses: [], accounting: { catalog: [], orders: [], sources: {}, filter: 'all', query: '', roaaPaymentCleared: true }, tab: 'home', filter: 'all', q: '', lq: '', openDoc: null };
let itemMap = new Map();
let numIndex = new Map();
let scan = null;
const SC = icon('scan');
const COOL = 900; // نفس الباركود ما يتعدّ مرة ثانية إلا بعد ما يغيب عن الكاميرا ~ ثانية

const $ = (s, el = document) => el.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

function buildIndex() {
  itemMap = new Map(S.items.map((i) => [i.sku, i]));
  numIndex = new Map();
  for (const i of S.items) {
    const m = i.sku.match(/^[db](\d{6})$/);
    if (m) {
      const a = numIndex.get(m[1]) || [];
      a.push(i.sku);
      numIndex.set(m[1], a);
    }
  }
}

let saveT;
function save(now) {
  clearTimeout(saveT);
  if (now) persist();
  else saveT = setTimeout(persist, 200);
  if (cloud.sync) { cloud.sync.changed(); if (cloud.status === 'synced') setCloudStatus('syncing'); }
}
function loadState(st) {
  S.items = st.items || []; S.sessions = st.sessions || []; S.docs = st.docs || []; S.meta = st.meta || {}; S.queue = st.queue || []; S.debts = st.debts || []; S.expenses = st.expenses || [];
  S.accounting = st.accounting || { catalog: [], orders: [], sources: {}, filter: 'all', query: '', roaaPaymentCleared: true };
}
const stateData = () => ({ items: S.items, sessions: S.sessions, docs: S.docs, meta: S.meta, queue: S.queue, accounting: S.accounting, debts: S.debts, expenses: S.expenses });
// الحالة ونسخة المزامنة ينحفظون مع بعض: لو انحفظت وحدة بس، المزامنة تحسب القديم تعديلاً جديداً
function persist() {
  clearTimeout(saveT);
  return dbSetMany(cloud.base ? [['state', stateData()], ['sync-base', cloud.base]] : [['state', stateData()]]);
}

/* ================= المزامنة السحابية ================= */
// root: حساب البيانات (حسابك، أو حساب صاحب المحل لو أنت موظف). shop: قائمة موظفين المحل
const cloud = { api: null, user: null, root: null, shop: null, sync: null, base: null, status: 'off', error: '', loaded: false };
const CLOUD_LABEL = { off: 'محفوظ على هذا الجهاز', syncing: 'جاري المزامنة…', synced: 'متزامن مع السحابة', offline: 'بدون اتصال، والبيانات محفوظة على الجهاز', error: 'المزامنة متوقفة' };

function setCloudStatus(status, err) {
  cloud.status = status;
  cloud.error = err && cloud.api ? cloud.api.errorText(err) : '';
  document.querySelectorAll('.cloud-status').forEach((el) => { el.textContent = CLOUD_LABEL[status] + (cloud.error && !el.closest('#side, #topbar') ? ' • ' + cloud.error : ''); });
  document.querySelectorAll('.side-foot .dot').forEach((d) => { d.className = 'dot ' + status; });
}

async function loadCloud() {
  if (!cloud.api) {
    cloud.api = await import('./cloud.js');
    cloud.api.onUser(cloudUser);
  }
  return cloud.api;
}

async function cloudUser(user) {
  if (cloud.sync) { cloud.sync.stop(); cloud.sync = null; }
  cloud.user = user; cloud.root = null; cloud.shop = null;
  if (!user) { setCloudStatus('off'); if (S.tab === 'settings') remoteRender(); return; }
  // لو ما قدرنا نقرأ بيانات الجهاز ما نزامن أبداً، عشان ما ينحسب الفراغ حذفاً
  if (!cloud.loaded) { setCloudStatus('error', new Error('تعذّرت قراءة بيانات الجهاز، أعد فتح التطبيق')); return; }
  // موظف في محل؟ بياناته هي بيانات صاحب المحل. بدون نت نمشي على آخر جواب
  let root = user.uid;
  try {
    const shop = await Promise.race([cloud.api.findShop(user.uid), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 8000))]);
    if (shop) { root = shop.owner; cloud.shop = shop; }
    await dbSet('root:' + user.uid, root);
  } catch (e) { root = (await dbGet('root:' + user.uid).catch(() => null)) || user.uid; }
  if (cloud.user !== user) return;
  cloud.root = root;
  if (root === user.uid) cloud.api.getShop(root).then((s) => { if (cloud.root === root) { cloud.shop = s; if (S.tab === 'settings') remoteRender(); } }).catch(() => {});
  if (cloud.base ? cloud.base.uid !== root : root !== user.uid) {
    // حساب ثاني أو محل على نفس الجهاز: بيانات كل واحد لحالها، وترجع لما يرجع.
    // وموظف يدخل محل أول مرة يبدأ من بيانات المحل، وبيانات جهازه ما تنخلط فيها
    try {
      const mine = await dbGet('account:' + root);
      await dbSet('account:' + (cloud.base ? cloud.base.uid : 'local'), { state: stateData(), base: cloud.base });
      if (cloud.user !== user) return;
      loadState(mine ? mine.state : {});
      cloud.base = mine ? mine.base : { uid: root, buckets: new Map() };
      S.openDoc = null; S.openDebt = null;
      buildIndex();
      await persist();
    } catch (e) { setCloudStatus('error', e); return; }
    if (cloud.user !== user) return;
    remoteRender();
  } else if (!cloud.base) {
    // أول ربط: نحتفظ بنسخة من بيانات الجهاز قبل ما تندمج مع السحابة
    try {
      await dbSetMany([['pre-sync', JSON.stringify({ app: 'guard', v: 1, date: new Date().toISOString(), state: stateData(), images: {} })], ['cloud-on', true]]);
    } catch (e) { setCloudStatus('error', e); return; }
    if (cloud.user !== user) return;
    cloud.base = { uid: user.uid, buckets: new Map() };
  }
  cloud.sync = createSync({
    state: S, base: cloud.base, transport: cloud.api.transportFor(root),
    persist: () => { clearTimeout(saveT); saveT = setTimeout(persist, 200); },
    onRemote: () => { buildIndex(); remoteRender(); },
    onStatus: setCloudStatus,
    online: () => navigator.onLine !== false,
  });
  cloud.sync.start();
  dbSet('cloud-on', true).catch(() => {});
  uploadImages();
  if (S.tab === 'settings') remoteRender();
}

// صور المصروفات تترفع لحساب السحابة، وعلامة imgCloud على المصروف تخلي باقي الأجهزة تعرف إنها هناك
const cloudImages = () => (cloud.root && cloud.api ? cloud.api.imagesFor(cloud.root) : null);
async function uploadImages() {
  const api = cloudImages();
  if (!api || uploadImages.busy || navigator.onLine === false) return;
  uploadImages.busy = true;
  let error = '';
  try {
    for (const e of S.expenses.filter((x) => x.hasImg && !x.imgCloud)) {
      try {
        let im = await dbGet('img:' + e.id);
        if (!im) continue; // الصورة على جهاز ثاني، وهو اللي يرفعها
        if (im.length > IMG_MAX) { im = await shrinkImage(await (await fetch(im)).blob()); await dbSet('img:' + e.id, im); }
        await api.put(e.id, im);
        if (cloudImages() !== null && S.expenses.includes(e)) { e.imgCloud = 1; save(); }
      } catch (err) {
        // صورة وحدة خربانة ما توقف الباقي، بس رفض السحابة أو انقطاع النت يوقف المحاولة كلها
        error = typeof (err && err.code) === 'string' ? cloud.api.errorText(err) : 'فيه صورة تالفة ما قدرت أقرأها'; console.warn('رفع الصور', e.id, err);
        if (/permission|unauthenticated|unavailable|resource-exhausted/.test((err && err.code) || '')) break;
      }
    }
  } finally { uploadImages.error = error; uploadImages.busy = false; showImgSync(); }
}
// كم صورة على هذا الجهاز تنتظر الرفع، وسبب آخر فشل
async function showImgSync() {
  const box = $('#imgSyncInfo');
  if (!box) return;
  const waiting = [];
  for (const e of S.expenses) if (e.hasImg && !e.imgCloud && (await dbGet('img:' + e.id))) waiting.push(e);
  const done = S.expenses.filter((e) => e.imgCloud).length;
  box.textContent = `مرفوعة للحساب: ${done} • تنتظر الرفع من هذا الجهاز: ${waiting.length}`
    + (uploadImages.busy ? ' • جاري الرفع…' : '') + (uploadImages.error && waiting.length ? ` • آخر محاولة فشلت: ${uploadImages.error}` : '');
}

// تحديث الصفحة بعد تغيير جاي من جهاز ثاني، بدون ما نقطع كتابة أو مسح أو نافذة مفتوحة
let remoteT;
function remoteRender() {
  clearTimeout(remoteT);
  remoteT = setTimeout(() => {
    if (scan) { if (scan.mode === 'doc') refreshDocList(); return remoteRender.wait(); }
    const a = document.activeElement;
    if (document.querySelector('.modal') || document.querySelector('.launch') || S.accounting.printing || (a && a.closest('#view') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return remoteRender.wait();
    if (S.tab === 'home') return; // الرئيسية تقرأ البيانات من جديد مع كل فتح
    if (S.openDoc && !docById(S.openDoc)) S.openDoc = null;
    if (S.openDebt && !debtById(S.openDebt)) S.openDebt = null;
    const y = window.scrollY;
    render();
    window.scrollTo(0, y);
  }, 150);
}
remoteRender.wait = () => { remoteT = setTimeout(remoteRender, 1000); };
window.addEventListener('online', () => { if (cloud.sync) { cloud.sync.push(); uploadImages(); } });
window.addEventListener('offline', () => { if (cloud.sync) setCloudStatus('offline'); });

function shopSection() {
  if (!cloud.root) return '';
  if (cloud.root !== cloud.user.uid) return `<div class="sec shop-box"><b>حساب المحل</b>
    <div class="hint">أنت موظف في محل <bdi dir="ltr">${esc((cloud.shop && cloud.shop.ownerEmail) || '')}</bdi>، وتشوف بياناته وصوره وتضيف عليها.</div></div>`;
  const emails = (cloud.shop && cloud.shop.emails) || {};
  const staff = ((cloud.shop && cloud.shop.members) || []).map((u) => [u, emails[u] || u]);
  return `<div class="sec shop-box"><b>حساب المحل</b>
    <div class="hint">الموظفين يدخلون بإيميلاتهم ويشوفون بيانات المحل نفسها وصورها. أنت بس تضيف وتشيل.</div>
    ${staff.map(([u, e]) => `<div class="staff-row"><bdi dir="ltr">${esc(e)}</bdi><button class="ghost" data-act="staff-del" data-uid="${esc(u)}">شيل</button></div>`).join('') || '<div class="hint">ما فيه موظفين للحين.</div>'}
    <button class="ghost" data-act="staff-add">${icon('plus')} إضافة موظف</button></div>`;
}
function addStaff() {
  const m = modal(`<h3>إضافة موظف</h3>
    <form id="s_form">
      <label>إيميل الموظف<input id="s_email" type="email" dir="ltr" autocomplete="off" required></label>
      <label>كلمة مرور له (8 أحرف أو أكثر)<input id="s_pass" type="text" dir="ltr" autocomplete="off" minlength="8" required></label>
      <div class="hint">أعطه الإيميل وكلمة المرور، ويدخل فيها من الإعدادات. لو عنده حساب جارد من قبل، اكتب كلمة مروره الحالية.</div>
      <div class="note" id="s_err" role="alert" hidden></div>
      <div class="btns"><button class="big green" id="s_ok" type="submit">إضافة</button><button class="ghost" type="button" data-act="close-modal">إلغاء</button></div>
    </form>`);
  $('#s_form', m).onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = $('#s_ok', m), err = $('#s_err', m);
    btn.disabled = true; err.hidden = true;
    try {
      await cloud.api.addStaff(cloud.root, cloud.user.email || '', $('#s_email', m).value.trim(), $('#s_pass', m).value);
      cloud.shop = await cloud.api.getShop(cloud.root);
      m.remove(); toast('انضاف الموظف'); render();
    } catch (e) { err.textContent = cloud.api.errorText(e); err.hidden = false; } finally { btn.disabled = false; }
  };
}

function cloudSection() {
  if (cloud.user) return `<div class="sec">
      <h3>المزامنة السحابية</h3>
      <div class="hint">الحساب: <bdi>${esc(cloud.user.email || '')}</bdi></div>
      <div class="hint cloud-status">${esc(CLOUD_LABEL[cloud.status] + (cloud.error ? ' • ' + cloud.error : ''))}</div>
      <div class="hint">صور الطلبات والفواتير تبقى على الجهاز اللي أضافها. انقلها بالنسخة الاحتياطية.</div>
      ${shopSection()}
      <div class="sec img-sync"><b>صور المصروفات</b>
        <div class="hint" id="imgSyncInfo">جاري الحساب…</div>
        <button class="ghost" data-act="img-upload">${icon('upload')} ارفع الصور الحين</button></div>
      <div class="btns"><button class="ghost" data-act="cloud-backup">نسخة ما قبل المزامنة</button><button class="ghost" data-act="cloud-logout">تسجيل الخروج</button></div>
    </div>`;
  return `<div class="sec">
      <h3>المزامنة السحابية</h3>
      <div class="hint">سجّل دخولك عشان تتزامن بياناتك بين أجهزتك. التطبيق يشتغل عادي بدونها وبدون إنترنت.</div>
      <button class="big green" data-act="cloud-login">تسجيل الدخول</button>
      <button class="big" data-act="cloud-signup">إنشاء حساب جديد</button>
    </div>`;
}

const cloudWarn = () => (cloud.user ? '\n⚠️ المزامنة شغّالة: التغيير بينطبق على السحابة وكل أجهزتك.' : '');

function cloudLogin(signup) {
  const m = modal(`<h3>${signup ? 'إنشاء حساب جديد' : 'تسجيل الدخول'}</h3>
    <form id="c_form">
      <label>الإيميل<input id="c_email" type="email" dir="ltr" autocomplete="username" required></label>
      <label>كلمة المرور${signup ? ' (8 أحرف أو أكثر)' : ''}<input id="c_pass" type="password" dir="ltr" autocomplete="${signup ? 'new-password' : 'current-password'}" ${signup ? 'minlength="8"' : ''} required></label>
      ${signup ? '<label>تأكيد كلمة المرور<input id="c_pass2" type="password" dir="ltr" autocomplete="new-password" required></label>' : ''}
      <div class="note" id="c_err" role="alert" hidden></div>
      <div class="btns"><button class="big green" id="c_ok" type="submit">${signup ? 'إنشاء الحساب' : 'دخول'}</button><button class="ghost" type="button" data-act="close-modal">إلغاء</button></div>
      <div class="btns"><button class="ghost" type="button" id="c_swap">${signup ? 'عندي حساب' : 'إنشاء حساب جديد'}</button>${signup ? '' : '<button class="ghost" type="button" id="c_reset">نسيت كلمة المرور</button>'}</div>
    </form>`);
  const say = (t) => { const e = $('#c_err', m); e.textContent = t; e.hidden = !t; };
  const attempt = async (fn) => {
    const btn = $('#c_ok', m);
    say(''); btn.disabled = true;
    try { await fn(await loadCloud()); } catch (e) { say(cloud.api ? cloud.api.errorText(e) : 'تعذّر تحميل المزامنة، تأكد من الإنترنت'); } finally { btn.disabled = false; }
  };
  $('#c_form', m).onsubmit = (ev) => {
    ev.preventDefault();
    const email = $('#c_email', m).value.trim(), pass = $('#c_pass', m).value;
    if (signup && pass !== $('#c_pass2', m).value) return say('كلمتا المرور غير متطابقتين');
    attempt(async (api) => { await (signup ? api.signup : api.login)(email, pass); m.remove(); toast(signup ? 'تم إنشاء حسابك وتسجيل دخولك' : 'تم تسجيل الدخول'); });
  };
  $('#c_swap', m).onclick = () => { m.remove(); cloudLogin(!signup); };
  if (!signup) $('#c_reset', m).onclick = () => {
    const email = $('#c_email', m).value.trim();
    if (!email) return say('اكتب إيميلك أول');
    attempt(async (api) => { await api.resetPassword(email); say('إذا الإيميل مسجّل، بيوصلك رابط تغيير كلمة المرور'); });
  };
}
// نتذكر إذا قسم حساب التكلفة مفتوح عشان ما يتسكّر مع كل تحديث للصفحة
document.addEventListener('toggle', (e) => { if (e.target.classList && e.target.classList.contains('cost')) S.costOpen = e.target.open; }, true);
document.addEventListener('visibilitychange', () => { if (document.hidden) { persist(); if (cloud.sync) cloud.sync.push(); } });

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), 2600);
}
function busy(msg) {
  const b = $('#busy');
  if (!msg) { b.hidden = true; return; }
  b.textContent = msg;
  b.hidden = false;
}
function modal(html) {
  const d = document.createElement('div');
  d.className = 'modal barcode-scanner-modal';
  d.innerHTML = `<div class="sheet">${html}</div>`;
  document.body.appendChild(d);
  return d;
}

function invItemByCode(code) {
  const c = normSku(code);
  if (itemMap.has(c)) return itemMap.get(c);
  const a = numIndex.get(numKey(c)) || [];
  return a.length === 1 ? itemMap.get(a[0]) : null;
}

/* ================= الواجهة العامة ================= */
// [المفتاح، الأيقونة، الاسم، المجموعة في القائمة]
const TABS = [
  ['home', 'home', 'الرئيسية', 'main'],
  ['inv', 'box', 'الجرد', 'ops'], ['orders', 'clipboard', 'الطلبات', 'ops'], ['invoices', 'truck', 'الفواتير', 'ops'], ['labels', 'tag', 'الملصقات', 'ops'],
  ['accounting', 'calc', 'المحاسبة', 'money'], ['summary', 'chart', 'الأرباح', 'money'], ['debts', 'card', 'الديون', 'money'], ['expenses', 'receipt', 'المصروفات', 'money'],
  ['settings', 'sliders', 'الإعدادات', 'sys'],
];
const GROUPS = [['main', ''], ['ops', 'العمليات'], ['money', 'المالية'], ['sys', 'النظام']];
const BOTTOM = ['home', 'inv', 'orders', 'invoices']; // شريط الجوال السفلي، والباقي في «المزيد»
const tabInfo = (k) => TABS.find((t) => t[0] === k) || TABS[0];

// المظهر: فاتح أو داكن أو حسب الجهاز (الافتراضي). ينحفظ على الجهاز، ويطبّقه index.html قبل الرسم
const THEMES = [['light', 'فاتح'], ['dark', 'داكن'], ['auto', 'حسب الجهاز']];
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
function themePref() { try { return localStorage.getItem('guard-theme') || 'auto'; } catch (e) { return 'auto'; } }
function applyTheme(pref = themePref()) {
  try { localStorage.setItem('guard-theme', pref); } catch (e) { /* وضع التصفح الخاص */ }
  document.documentElement.classList.toggle('dark', pref === 'dark' || (pref === 'auto' && darkQuery.matches));
}
darkQuery.addEventListener?.('change', () => { if (themePref() === 'auto') { applyTheme('auto'); render(); } });
const isDark = () => document.documentElement.classList.contains('dark');

// القائمة الجانبية (الكمبيوتر، ودرج في الجوال) + شريط الجوال العلوي والسفلي
function renderShell() {
  const navBtn = ([k, ic, t]) => `<button class="nav-item${S.tab === k ? ' on' : ''}" data-tab="${k}" title="${t}"><span class="nav-ic">${icon(ic)}</span><span class="nav-txt">${t}</span></button>`;
  $('#side').innerHTML = `
    <div class="side-head"><button class="side-brand" data-tab="home" aria-label="جارد: الرئيسية"><img src="./icon-192.png" alt=""><span>جارد</span></button>
      <button class="side-toggle" data-act="side-toggle" aria-label="تصغير القائمة وتكبيرها">${icon('chevron')}</button></div>
    <nav class="side-nav">${GROUPS.map(([g, t]) => (t ? `<div class="side-group">${t}</div>` : '') + TABS.filter((x) => x[3] === g).map(navBtn).join('')).join('')}</nav>
    <div class="side-foot"><i class="dot ${cloud.status}"></i><span class="cloud-status">${CLOUD_LABEL[cloud.status]}</span>
      <button class="theme-toggle" data-act="theme-toggle" aria-label="${isDark() ? 'الوضع الفاتح' : 'الوضع الداكن'}" title="${isDark() ? 'الوضع الفاتح' : 'الوضع الداكن'}">${icon(isDark() ? 'sun' : 'moon')}</button></div>`;
  $('#topbar').innerHTML = `<button class="top-brand" data-tab="home"><img src="./icon-192.png" alt=""><span>جارد</span></button>
    <span class="top-title">${S.tab === 'home' ? '' : tabInfo(S.tab)[2]}</span>
    <button class="top-menu" data-act="menu" aria-label="القائمة">${icon('menu')}</button>`;
  const more = !BOTTOM.includes(S.tab);
  $('#tabs').innerHTML = BOTTOM.map((k) => { const [, ic, t] = tabInfo(k); return `<button data-tab="${k}" class="${S.tab === k ? 'on' : ''}"><span class="tab-ic">${icon(ic)}</span><span>${t}</span></button>`; }).join('') +
    `<button data-act="menu" class="${more ? 'on' : ''}"><span class="tab-ic">${icon('grid')}</span><span>${more ? tabInfo(S.tab)[2] : 'المزيد'}</span></button>`;
}

// الواجهة: لوحة اليوم — ربح الشهر، جلسة الجرد، اللي ينتظرك، إجراءات سريعة، وآخر النشاط
function viewHome() {
  const fmt = (v) => new Intl.NumberFormat('en-US').format(v);
  const money = (v) => `<bdi dir="ltr">${v < 0 ? '−' : ''}${sar(Math.abs(v))}</bdi>`;
  const mk = new Date().toLocaleDateString('en-CA').slice(0, 7);
  const months = (S.accounting.orders || []).length || S.expenses.length ? monthlySummary(accountingOrders(), S.expenses) : [];
  const m = months.find((x) => x.month === mk) || months.find((x) => x.month) || null;
  const total = S.items.length, touched = touchedCount(S.items), pieces = S.items.reduce((a, i) => a + i.counted, 0);
  const pct = total ? Math.round((touched / total) * 100) : 0;
  const open = (type) => S.docs.filter((d) => d.type === type && !docComplete(d));
  const left = (list) => list.reduce((a, d) => a + Math.max(0, docNeed(d) - docGot(d)), 0);
  const invs = open('invoice'), ords = open('order');
  const unpaid = S.debts.filter((d) => !d.done);
  const overdue = unpaid.filter((d) => debtStatus(d) === 'overdue').length;
  const expMonth = S.expenses.filter((e) => String(e.date || '').startsWith(mk)).reduce((a, e) => a + (Number(e.amount) || 0), 0);
  const when = (t) => new Date(t).toLocaleString('ar-SA-u-ca-gregory-nu-latn', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const recent = [
    ...S.docs.map((d) => ({ t: d.created, tab: d.type === 'order' ? 'orders' : 'invoices', ic: d.type === 'order' ? 'clipboard' : 'truck', kind: d.type === 'order' ? 'طلب' : 'فاتورة', text: (d.type === 'order' ? '#' : '') + (d.number || '—') + (d.customer ? ' • ' + d.customer : ''), val: `${docGot(d)}/${docNeed(d)} قطعة` })),
    ...S.debts.map((d) => ({ t: d.created, tab: 'debts', ic: 'card', kind: 'دين', text: d.no + (d.customer ? ' • ' + d.customer : ''), val: money(debtTotal(d)) + ' ر.س' })),
    ...S.expenses.map((e) => ({ t: e.created, tab: 'expenses', ic: 'receipt', kind: EXP_CATS[e.cat] || 'مصروف', text: e.cat === 'used' ? `${e.name} × ${e.qty}` : e.note || EXP_CATS[e.cat] || 'مصروف', val: money(Number(e.amount) || 0) + ' ر.س' })),
    ...S.sessions.map((x) => ({ t: x.closed || x.created, tab: 'inv', ic: 'box', kind: 'جلسة جرد', text: x.name, val: summary(x.rows).items + ' صنف' })),
  ].filter((r) => r.t).sort((a, b) => b.t - a.t).slice(0, 6);
  const quick = [
    ['scan', 'مسح الجرد', 'عدّ بالكاميرا', 'inv', 'scan-inv'], ['truck', 'استلام فاتورة', 'ارفع PDF المورّد', 'invoices', ''],
    ['clipboard', 'تجهيز الطلبات', 'افتح الطلب وامسحه', 'orders', ''], ['card', 'دين جديد', 'فاتورة آجلة لعميل', 'debts', 'new-debt'],
    ['receipt', 'مصروف جديد', 'سجّل مصروف اليوم', 'expenses', 'exp-new'], ['tag', 'طباعة ملصقات', 'باركود للأصناف', 'labels', ''],
  ];
  const stat = (tab, ic, label, value, sub) => `<button class="home-stat" data-tab="${tab}"><span class="stat-ic">${icon(ic)}</span><span>${label}</span><strong>${value}</strong><small>${sub}</small></button>`;
  $('#view').innerHTML = `
    <section class="home">
      <div class="page-heading home-head">
        <div><span class="eyebrow">${new Date().toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span><h1>أهلاً بك في جارد</h1><p>كل شغل المحل في مكان واحد.</p></div>
        <button class="big green inventory-scan" data-tab="inv" data-then="scan-inv">${icon('scan')} ابدأ مسح الجرد</button>
      </div>
      <div class="home-top">
        <article class="hero-card">
          <div class="hero-pills"><span>${m ? monthName(m.month) : 'هذا الشهر'}</span>${m ? `<span class="live">${m.month === mk ? 'الشهر الحالي' : 'آخر شهر فيه بيانات'}</span>` : ''}</div>
          <h2>صافي الربح</h2>
          <strong class="${m && m.net < 0 ? 'neg' : ''}">${m ? money(m.net) : '—'} <small>ر.س</small></strong>
          <p>${m ? `المبيعات ${money(m.revenue)} ر.س • ${fmt(m.orders)} طلب • المصروفات ${money(m.expenses)} ر.س` : 'ارفع فواتير سلة في المحاسبة عشان يظهر ربحك هنا.'}</p>
          <button class="hero-go" data-tab="${m ? 'summary' : 'accounting'}">${m ? 'تفاصيل الأرباح' : 'افتح المحاسبة'} ${icon('arrow')}</button>
          ${icon('chart', 'hero-art')}
        </article>
        <article class="home-card session-card">
          <header><span>جلسة الجرد المفتوحة</span><button class="icon-btn" data-tab="inv" aria-label="افتح الجرد">${icon('arrow')}</button></header>
          <b>${esc(curSession().name)}</b>
          <strong>${fmt(touched)} <small>/ ${fmt(total)} صنف</small></strong>
          <div class="progress"><i style="width:${pct}%"></i></div>
          <small>${fmt(pieces)} قطعة معدودة • ${pct}%</small>
        </article>
      </div>
      <div class="home-stats">
        ${stat('invoices', 'truck', 'فواتير قيد الاستلام', fmt(invs.length), `${fmt(left(invs))} قطعة باقية`)}
        ${stat('orders', 'clipboard', 'طلبات قيد التجهيز', fmt(ords.length), `${fmt(left(ords))} قطعة باقية`)}
        ${stat('debts', 'card', 'ديون مفتوحة', money(unpaid.reduce((a, d) => a + debtTotal(d), 0)), `${fmt(unpaid.length)} فاتورة${overdue ? ' • ' + overdue + ' متأخرة' : ''}`)}
        ${stat('expenses', 'receipt', 'مصروفات الشهر', money(expMonth), monthName(mk))}
      </div>
      <section class="home-panel">
        <div class="panel-heading"><div><h2>إجراءات سريعة</h2><span>أكثر شي تسويه كل يوم</span></div></div>
        <div class="quick-grid">${quick.map(([ic, t, sub, tab, then]) => `<button class="quick" data-tab="${tab}"${then ? ` data-then="${then}"` : ''}><span class="stat-ic">${icon(ic)}</span><b>${t}</b><small>${sub}</small></button>`).join('')}</div>
      </section>
      <section class="home-panel">
        <div class="panel-heading"><div><h2>آخر النشاط</h2><span>آخر الطلبات والفواتير والديون والمصروفات</span></div></div>
        <div class="recent-list">${recent.map((r) => `<button class="recent-row" data-tab="${r.tab}"><span class="stat-ic">${icon(r.ic)}</span><span class="recent-main"><b>${esc(r.text)}</b><small>${esc(r.kind)} • ${when(r.t)}</small></span><span class="recent-val">${r.val}</span></button>`).join('') || '<div class="hint">ما فيه نشاط بعد. ابدأ من الإجراءات السريعة فوق.</div>'}</div>
      </section>
    </section>`;
}

function navigate(update, after) {
  const run = () => {
    update(); render();
    if (after) after();
    const v = $('#view');
    v.scrollTop = 0;
    v.classList.add('view-anim');
    clearTimeout(navigate.t);
    navigate.t = setTimeout(() => v.classList.remove('view-anim', 'view-enter'), 900);
  };
  $('#app').classList.remove('menu-open');
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return run();
  if (document.startViewTransition && !navigate.vt) {
    const vt = navigate.vt = document.startViewTransition(run);
    vt.ready.catch(() => {});
    vt.finished.finally(() => { navigate.vt = null; });
    return;
  }
  if (navigate.vt) return run();
  run();
  const v = $('#view');
  v.classList.remove('view-enter'); void v.offsetWidth; v.classList.add('view-enter');
}

function render() {
  renderShell();
  if (S.tab === 'home') viewHome();
  else if (S.tab === 'inv') viewInv();
  else if (S.tab === 'orders') (S.openDoc ? viewDoc() : viewDocs('order'));
  else if (S.tab === 'invoices') (S.openDoc ? viewDoc() : viewDocs('invoice'));
  else if (S.tab === 'labels') viewLabels();
  else if (S.tab === 'accounting') viewAccounting();
  else if (S.tab === 'debts') viewDebts();
  else if (S.tab === 'expenses') viewExpenses();
  else if (S.tab === 'summary') viewSummary();
  else viewSettings();
}

/* ================= الجرد ================= */
function viewInv() {
  const total = S.items.length;
  const touched = S.items.filter((i) => i.t || i.counted > 0).length;
  const sum = S.items.reduce((a, i) => a + i.counted, 0);
  $('#view').innerHTML = `
    <section class="inventory-page">
      <div class="page-heading">
        <div><span class="eyebrow">مساحة العمل <b>／</b> المخزون</span><h1>الجرد</h1><p>راجع الكميات وسجّل الفروقات مباشرة من قائمة الأصناف.</p></div>
        <button class="big green inventory-scan" data-act="scan-inv">${SC} ابدأ مسح الجرد</button>
      </div>
      <div class="session-bar">
        <div><span class="eyebrow">جلسة الجرد المفتوحة</span><b>${esc(curSession().name)}</b><small>${curSession().created ? 'بدأت ' + dayOf(curSession().created) : 'كل العدّ اللي قبل الجلسات'}</small></div>
        <div class="session-actions"><button class="ghost" data-act="session-list">الجلسات السابقة (${S.sessions.length})</button><button class="big green" data-act="session-new">${icon('plus')} جلسة جديدة</button></div>
      </div>
      <div class="inventory-metrics">
        <article class="metric-card"><span>إجمالي الأصناف</span><strong>${total}</strong><small>في ملف المخزون</small></article>
        <article class="metric-card"><span>أصناف تمت مراجعتها</span><strong>${touched}<small> / ${total}</small></strong><small>خلال هذه الجلسة</small></article>
        <article class="metric-card metric-accent"><span>القطع المعدودة</span><strong>${sum}</strong><small>إجمالي الكميات المسجلة</small></article>
      </div>
      ${total ? '' : '<div class="empty">ما فيه أصناف بعد. روح للإعدادات ⚙️ واستورد ملف المنتجات من سلة.</div>'}
      <section class="inventory-panel">
        <div class="panel-heading"><div><h2>قائمة الأصناف</h2><span>${total} صنف في المخزون</span></div><button class="ghost" data-act="export">${icon('download')} تصدير Excel</button></div>
        <div class="bar"><input id="q" placeholder="ابحث باسم الصنف أو رقم SKU" value="${esc(S.q)}"><span class="search-shortcut">⌕</span></div>
        <div class="chips">
      ${[['all', 'الكل'], ['counted', 'المعدود'], ['diff', 'فيه فرق']].map(([k, t]) => `<button data-filter="${k}" class="${S.filter === k ? 'on' : ''}">${t}</button>`).join('')}
        </div>
        <div class="list-head"><span>الصنف</span><span>كمية النظام</span><span>الكمية المعدودة</span><span>الحالة</span></div>
        <div id="list"></div>
      </section>
    </section>`;
  renderList();
}

/* ================= جلسات الجرد ================= */
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const curSession = () => S.meta.session || { id: 'first', name: 'الجلسة الأولى' };

// الجلسة المفتوحة تنحفظ في السابقة (لو فيها عدّ) قبل ما نفتح غيرها
function archiveSession() {
  const cur = curSession();
  S.sessions = S.sessions.filter((x) => x.id !== cur.id);
  if (!touchedCount(S.items)) return false;
  S.sessions.push({ id: cur.id, name: cur.name, created: cur.created || Date.now(), closed: Date.now(), rows: snapshot(S.items) });
  return true;
}
function newSession() {
  const m = modal(`<h3>جلسة جرد جديدة</h3>
    <label>اسم الجلسة<input id="ss_name" value="جرد ${dayOf(Date.now())}"></label>
    <div class="hint">الكميات المعدودة تبدأ من صفر بنفس قائمة الأصناف. الجلسة الحالية (${esc(curSession().name)}) تنحفظ في الجلسات السابقة.</div>
    <div class="btns"><button class="big green" id="ss_ok">ابدأ الجلسة</button><button class="ghost" data-act="close-modal">إلغاء</button></div>`);
  $('#ss_ok', m).onclick = () => {
    const name = $('#ss_name', m).value.trim() || 'جرد ' + dayOf(Date.now());
    const kept = archiveSession();
    clearCounts(S.items);
    S.meta.session = { id: uid(), name, created: Date.now() };
    m.remove(); save(true); render();
    toast('بدأت ' + name + (kept ? ' • الجلسة السابقة انحفظت' : ''));
  };
}
function sessionList() {
  const list = [...S.sessions].sort((a, b) => (b.created || 0) - (a.created || 0));
  modal(`<h3>الجلسات السابقة</h3>
    <div class="hint">المفتوحة الحين: <b>${esc(curSession().name)}</b>. لما تفتح جلسة سابقة، المفتوحة تنحفظ هنا.</div>
    <div class="session-list">${list.map((x) => {
      const sm = summary(x.rows);
      return `<div class="session-row"><div><b>${esc(x.name)}</b><small>${dayOf(x.created)} • ${sm.items} صنف • ${sm.pieces} قطعة • ${sm.diffs} فيها فرق</small></div>
        <div class="session-actions"><button class="ghost" data-act="session-open" data-id="${esc(x.id)}">فتح</button><button class="ghost" data-act="session-export" data-id="${esc(x.id)}">${icon('download')} Excel</button><button class="red" data-act="session-del" data-id="${esc(x.id)}">حذف</button></div></div>`;
    }).join('') || '<div class="hint">ما فيه جلسات سابقة بعد.</div>'}</div>
    <div class="btns"><button class="ghost" data-act="close-modal">إغلاق</button></div>`);
}
function openSession(id) {
  const x = S.sessions.find((s) => s.id === id);
  if (!x) return;
  archiveSession();
  S.sessions = S.sessions.filter((s) => s.id !== id);
  S.items = restore(S.items, x.rows);
  S.meta.session = { id: x.id, name: x.name, created: x.created };
  buildIndex(); save(true); render();
  toast('فتحت ' + x.name);
}

function filteredItems() {
  let a = S.items;
  const q = S.q.trim().toLowerCase();
  if (q) a = a.filter((i) => i.sku.includes(q) || i.name.toLowerCase().includes(q) || numKey(i.sku).includes(q));
  if (S.filter === 'counted') a = a.filter((i) => i.t || i.counted > 0);
  if (S.filter === 'diff') a = a.filter((i) => (i.t || i.counted > 0) && i.counted !== i.expected);
  return a;
}

function renderList() {
  const el = $('#list');
  if (!el) return;
  const a = filteredItems();
  const shown = a.slice(0, 100);
  el.innerHTML =
    shown.map((i) => {
      const touched = i.t || i.counted > 0;
      const cls = !touched ? '' : i.counted === i.expected ? 'ok' : i.counted > i.expected ? 'warn' : 'bad';
      return `<div class="row inventory-row" data-sku="${esc(i.sku)}">
        <div class="info" data-act="edit"><b>${esc(i.name)}</b><small>${esc(i.sku)} • النظام: ${i.expected}${i.dup ? ' • مكرر في الملف' : ''}${i.note ? ' • 📝 ' + esc(i.note) : ''}</small></div>
        <span class="expected-qty">${i.expected}</span>
        <div class="qty"><button data-act="dec">−</button><span class="cnt ${cls}">${i.counted}</span><button data-act="inc">+</button></div>
        <span class="inventory-status ${!touched ? 'pending' : cls}">${!touched ? 'بانتظار العد' : i.counted === i.expected ? 'مطابق' : i.counted > i.expected ? 'زيادة' : 'نقص'}</span>
      </div>`;
    }).join('') +
    (a.length > 100 ? `<div class="hint">يعرض أول 100 من ${a.length} — استخدم البحث.</div>` : '') +
    (!a.length ? '<div class="hint">ما فيه نتائج.</div>' : '');
}

function addCount(it, d) {
  it.counted = Math.max(0, it.counted + d);
  it.t = true;
  save();
}

function editItem(sku) {
  const it = itemMap.get(sku);
  if (!it) return;
  const m = modal(`<h3>تعديل الصنف</h3>
    <label>الاسم<input id="e_name" value="${esc(it.name)}"></label>
    <label>الكود<input value="${esc(it.sku)}" disabled></label>
    <label>الكمية في النظام<input id="e_exp" type="number" inputmode="numeric" value="${it.expected}"></label>
    <label>الكمية المعدودة<input id="e_cnt" type="number" inputmode="numeric" value="${it.counted}"></label>
    <label>ملاحظة (تالف، منتهي...)<input id="e_note" value="${esc(it.note)}"></label>
    <div class="btns"><button class="big green" id="e_ok">حفظ</button><button class="ghost" data-act="close-modal">إلغاء</button>${it.custom ? '<button class="red" id="e_del">حذف</button>' : ''}</div>`);
  $('#e_ok', m).onclick = () => {
    it.name = $('#e_name', m).value.trim() || it.name;
    it.expected = parseInt($('#e_exp', m).value, 10) || 0;
    const c = parseInt($('#e_cnt', m).value, 10);
    if (!isNaN(c) && c !== it.counted) { it.counted = Math.max(0, c); it.t = true; }
    it.note = $('#e_note', m).value.trim();
    m.remove();
    save();
    renderList();
  };
  const del = $('#e_del', m);
  if (del) del.onclick = () => {
    if (!confirm('حذف هذا الصنف؟')) return;
    S.items = S.items.filter((x) => x.sku !== sku);
    buildIndex();
    m.remove();
    save();
    renderList();
  };
}

/* ================= الطلبات والفواتير ================= */
const docById = (id) => S.docs.find((d) => d.id === id);
const docNeed = (d) => d.lines.reduce((a, l) => a + l.need, 0);
const docGot = (d) => d.lines.reduce((a, l) => a + Math.min(l.got, l.need), 0);
const docComplete = (d) => d.lines.length > 0 && d.lines.every((l) => l.got >= l.need);

function viewDocs(type) {
  const isOrder = type === 'order';
  const list = S.docs.filter((d) => d.type === type);
  $('#view').innerHTML = `
    <h1>${isOrder ? 'تجهيز الطلبات' : 'استلام الفواتير'}</h1>
    <div class="hint">${isOrder ? 'ارفع ملف PDF الطلبات من سلة، افتح الطلب وامسح كل قطعة تحطها فيه.' : 'ارفع فاتورة المورّد PDF، وامسح البضاعة اللي توصل وطابقها مع الفاتورة.'}</div>
    <label class="big green" style="cursor:pointer">${icon('upload')} رفع ملف PDF ${isOrder ? 'للطلبات' : 'للفاتورة'}<input type="file" id="fDoc" accept="application/pdf,.pdf" hidden></label>
    ${isOrder ? `<button class="big" data-act="find-order">${SC} امسح باركود الطلب لفتحه</button>` : ''}
    ${list.map((d) => {
      const ok = docComplete(d);
      return `<div class="card" data-id="${d.id}"><div class="info" data-act="open-doc"><b>${isOrder ? '#' : ''}${esc(d.number || '—')}${d.customer ? ' • ' + esc(d.customer) : ''}</b><br><small>${docGot(d)} / ${docNeed(d)} قطعة • ${d.lines.length} صنف</small></div><span class="chip ${ok ? 'ok' : ''}">${ok ? 'مكتمل ✓' : 'قيد التجهيز'}</span><button class="x" data-act="del-doc">✕</button></div>`;
    }).join('') || '<div class="hint">ما فيه ملفات بعد.</div>'}`;
  $('#fDoc').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importDoc(f, type); };
}

async function importDoc(file, type) {
  try {
    busy('جاري قراءة الملف…');
    const buf = await file.arrayBuffer();
    const pages = await readPdf(buf, { images: type === 'order', ocr: type === 'invoice', onProgress: (i, n) => busy(`جاري قراءة الصفحة ${i} من ${n}…`) });
    if (type === 'order') {
      let added = 0, dups = 0, skipped = 0;
      for (const p of pages) {
        const o = parseOrderPage(p.items);
        if (!o.lines.length) { skipped++; continue; }
        if (o.number && S.docs.some((d) => d.type === 'order' && d.number === o.number)) { dups++; continue; }
        const id = uid();
        if (p.img) await dbSet('img:' + id, p.img);
        S.docs.unshift({ id, type: 'order', number: o.number, customer: o.customer, lines: o.lines, created: Date.now() });
        added++;
      }
      save(true);
      busy();
      render();
      toast(`تمت إضافة ${added} طلب` + (dups ? ` • ${dups} مكرر` : '') + (skipped ? ` • ${skipped} صفحة ما قدرت أقرأها` : ''));
    } else {
      // ملف PDF واحد = فاتورة وحدة بكل أصنافه، عشان المصاريف الجانبية تتوزع على كل منتجات الملف
      let lines = [], totalQty = null, unsure = 0;
      const titles = [];
      for (const p of pages) {
        const ocr = p.ocrText !== null && p.ocrText !== undefined;
        const r = ocr ? parseInvoiceOcr(p.ocrText) : parseInvoicePage(p.items);
        lines = lines.concat(r.lines);
        if (r.title && !titles.includes(r.title)) titles.push(r.title);
        // كل عرض سعر يكتب مجموع كمياته مرة وحدة، فنجمعها
        if (r.totalQty !== null && r.totalQty !== undefined) totalQty = (totalQty || 0) + r.totalQty;
        if (ocr && r.lines.length && !r.complete) unsure++;
      }
      busy();
      const before = lines.length;
      lines = mergeInvoiceLines(lines);
      const merged = before - lines.length;
      if (!lines.length) { alert('ما قدرت أقرأ أصناف من هذي الفاتورة. ممكن شكلها مختلف — ارسلها لي وأضبط القراءة.'); return; }
      const number = titles.length === 1 ? titles[0] : file.name.replace(/\.pdf$/i, '');
      S.docs.unshift({ id: uid(), type: 'invoice', number, customer: '', lines, totalQty, created: Date.now() });
      save(true);
      render();
      toast(`تمت قراءة ${lines.length} صنف` + (merged ? ` • دمجت ${merged} سطر مكرر` : '') + (unsure ? ` • ⚠️ ${unsure} صفحة مجموعها ما يطابق، راجع أصنافها` : ' — راجعها قبل ما تبدأ'));
    }
  } catch (e) {
    busy();
    alert('صار خطأ في قراءة الملف: ' + (e && e.message ? e.message : e));
  }
}

function viewDoc() {
  const d = docById(S.openDoc);
  if (!d) { S.openDoc = null; return render(); }
  const need = docNeed(d), got = docGot(d), pct = need ? Math.round((got / need) * 100) : 0;
  // فواتير انرفعت قبل الدمج أو قبل ما يصير يتحمّل أخطاء القراءة
  const dupes = d.type === 'invoice' ? d.lines.length - mergeInvoiceLines(d.lines).length : 0;
  const warn = d.type === 'invoice' && d.totalQty !== null && d.totalQty !== undefined && d.totalQty !== need
    ? `<div class="note">⚠️ مجموع الكميات اللي قرأتها (${need}) ما يطابق المكتوب في الفاتورة (${d.totalQty}). راجع الأصناف وعدّل اللي فيه غلط.</div>` : '';
  $('#view').innerHTML = `
    <button class="back" data-act="back-docs">← رجوع</button>
    <h1>${d.type === 'order' ? '#' : 'فاتورة '}${esc(d.number || '—')}</h1>
    ${d.customer ? `<div style="font-size:18px;font-weight:700">${esc(d.customer)}</div>` : ''}
    <div class="stats">${got} / ${need} قطعة • ${pct}%</div>
    <div class="progress"><i style="width:${pct}%"></i></div>
    ${warn}
    ${dupes ? `<div class="note">فيه ${dupes} سطر مكرر لنفس المنتج في هذي الفاتورة. <button class="ghost" data-act="merge-lines">ادمجها</button></div>` : ''}
    <button class="big green" data-act="scan-doc">${SC} ${got ? 'كمّل المسح' : 'ابدأ المسح'}</button>
    <div class="bar">
      ${d.type === 'order' ? '<button class="ghost" data-act="show-img">' + icon('image') + ' صفحة الطلب الأصلية</button>' : '<button class="ghost" data-act="add-line">' + icon('plus') + ' إضافة صنف</button>'}
      <button class="ghost" data-act="reset-doc">${icon('reset')} تصفير</button>
    </div>
    ${d.type === 'invoice' ? costSection(d) : ''}
    ${d.lines.map((l, i) => {
      const it = invItemByCode(l.code);
      const nm = d.type === 'order' ? (it ? it.name : l.name || '') : l.name;
      const sub = d.type === 'invoice' && it ? `<br><small>${esc(it.name)}</small>` : '';
      const cls = l.got > l.need ? 'over' : l.got === l.need ? 'done' : '';
      return `<div class="row ${cls}" data-i="${i}">
        <div class="info" data-act="edit-line"><b>${esc(nm || l.code)}${!it ? '<span class="tag">غير موجود في الأصناف</span>' : ''}</b><small>${esc(l.code)}</small>${sub}</div>
        <div class="qty"><button data-act="line-dec">−</button><span class="cnt ${l.got >= l.need ? 'ok' : ''}">${l.got}/${l.need}</span><button data-act="line-inc">+</button></div>
      </div>`;
    }).join('')}`;
  if (d.type === 'invoice') renderCostTable(d);
}

/* ================= حساب تكلفة المنتجات (الفواتير) ================= */
const COST_PRESETS = ['شحن', 'توصيل', 'جمارك', 'تخليص جمركي', 'ضريبة', 'أخرى'];
const sar = (v) => new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
const docCost = (d) => (d.cost ||= { rate: 1, extras: [] });

function costSection(d) {
  const c = docCost(d);
  return `<details class="sec cost"${S.costOpen ? ' open' : ''}>
    <summary>💰 حساب تكلفة المنتجات</summary>
    <label class="cost-rate">سعر صرف عملة الفاتورة إلى الريال<input id="lc_rate" type="number" step="0.0001" min="0" inputmode="decimal" value="${c.rate}"></label>
    <small class="hint">مثلاً الدرهم ≈ 1.02 ريال. لو الفاتورة بالريال خلّه 1.</small>
    <h4>المصاريف الجانبية (بالريال)</h4>
    ${c.extras.map((x, k) => `<div class="cost-x" data-x="${k}"><input class="lc-name" value="${esc(x.name)}" placeholder="البند"><input class="lc-amt" type="number" step="0.01" min="0" inputmode="decimal" value="${x.amount}" placeholder="0.00"><button class="ghost" data-act="lc-del" aria-label="حذف">✕</button></div>`).join('') || '<div class="hint">ما فيه مصاريف بعد. اختر بند تحت.</div>'}
    <div class="chips">${COST_PRESETS.map((n) => `<button data-act="lc-add" data-name="${n}">＋ ${n}</button>`).join('')}</div>
    <div id="lcTable"></div>
  </details>`;
}

function renderCostTable(d) {
  const el = $('#lcTable');
  if (!el) return;
  const c = docCost(d);
  const r = landedCosts(d.lines, c.rate, c.extras);
  const noPrice = d.lines.filter((l) => !(Number(l.price) > 0)).length;
  el.innerHTML = `
    ${noPrice ? `<div class="note">⚠️ ${noPrice} صنف بدون سعر. اضغط على الصنف تحت وأضف سعره عشان تنحسب تكلفته صح.</div>` : ''}
    <div class="cost-sum"><span>البضاعة <b>${sar(r.goods)}</b></span><span>المصاريف <b>${sar(r.extrasTotal)}</b></span><span>الإجمالي <b>${sar(r.total)} ر.س</b></span></div>
    <div class="cost-wrap"><table class="cost-table">
      <thead><tr><th>الصنف</th><th>الكمية</th><th>سعر الفاتورة</th><th>تكلفة الوحدة (ر.س)</th></tr></thead>
      <tbody>${r.rows.map((x) => `<tr><td>${esc(x.name || x.code)}<small>${esc(x.code)}</small></td><td>${x.need}</td><td>${Number(x.price) > 0 ? sar(x.price) : '—'}</td><td><b>${sar(x.unit)}</b></td></tr>`).join('')}</tbody>
    </table></div>
    <small class="hint">${r.byValue ? 'المصاريف موزعة حسب قيمة كل صنف.' : 'ما فيه أسعار، فالمصاريف موزعة حسب الكمية.'}</small>`;
}

/* ================= محصّل الديون ================= */
const debtById = (id) => S.debts.find((d) => d.id === id);
const orgName = () => S.meta.orgName || 'BHP';
const skuName = (sku) => {
  const c = normSku(sku);
  if (!c) return '';
  const p = (S.accounting.catalog || []).find((x) => normSku(x.sku) === c);
  return p ? p.name : (invItemByCode(c) || {}).name || '';
};

function viewDebts() {
  const d = S.openDebt && debtById(S.openDebt);
  if (d) return viewDebt(d);
  const list = [...S.debts].sort((a, b) => (a.done - b.done) || b.created - a.created);
  const unpaid = S.debts.filter((x) => !x.done).reduce((a, x) => a + debtTotal(x), 0);
  $('#view').innerHTML = `
    <h1>محصّل الديون</h1>
    <div class="hint">فواتير للمنتجات اللي انأخذت وتنسدد لاحقاً.</div>
    <label class="debt-org">اسم المؤسسة في الفاتورة<input id="debt_org" value="${esc(orgName())}"></label>
    <button class="big green" data-act="new-debt">${icon('plus')} فاتورة دين جديدة</button>
    <div class="stats">المتبقي على العملاء: ${sar(unpaid)} ر.س</div>
    ${list.map((x) => {
      const st = debtStatus(x);
      return `<div class="card" data-id="${x.id}"><div class="info" data-act="open-debt"><b>${esc(x.customer || 'بدون اسم')}</b><br><small>${esc(x.no)} • ${sar(debtTotal(x))} ر.س${x.due ? ' • يستحق ' + esc(x.due) : ''}</small></div><span class="chip debt-${st}">${DEBT_LABEL[st]}</span><button class="x" data-act="del-debt" aria-label="حذف">✕</button></div>`;
    }).join('') || '<div class="hint">ما فيه فواتير ديون بعد.</div>'}`;
}

function viewDebt(d) {
  $('#view').innerHTML = `
    <button class="back" data-act="back-debts">← رجوع</button>
    <h1>فاتورة دين ${esc(d.no)}</h1>
    <div class="debt-form sec">
      <label>اسم العميل<input data-f="customer" value="${esc(d.customer)}"></label>
      <h4>المنتجات</h4>
      ${d.lines.map((l, k) => `<div class="debt-line" data-l="${k}">
        <label class="dl-name">المنتج<input data-lf="name" value="${esc(l.name)}"></label>
        <label>SKU<input data-lf="sku" value="${esc(l.sku)}" dir="ltr"></label>
        <label>الكمية<input data-lf="qty" type="number" min="0" inputmode="decimal" value="${esc(l.qty)}"></label>
        <label>السعر<input data-lf="price" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(l.price)}"></label>
        <button class="ghost" data-act="debt-line-del" aria-label="حذف المنتج">✕</button>
      </div>`).join('')}
      <button class="ghost" data-act="debt-line-add">${icon('plus')} إضافة منتج</button>
      <div class="debt-total">الإجمالي: <b id="debtTotal">${sar(debtTotal(d))}</b> ر.س</div>
      <h4>مدة السداد</h4>
      <label class="check"><input type="checkbox" data-f="open" ${d.due ? '' : 'checked'}> مفتوحة بدون موعد</label>
      <label>تاريخ الاستحقاق<input type="date" data-f="due" value="${esc(d.due)}" ${d.due ? '' : 'disabled'}></label>
      <label class="check done"><input type="checkbox" data-f="done" ${d.done ? 'checked' : ''}> تم السداد (أُنجزت الفاتورة)</label>
    </div>
    <button class="big green" data-act="debt-pdf">${icon('file')} إصدار الفاتورة PDF</button>`;
}

function debtInput(e) {
  const d = debtById(S.openDebt);
  if (!d) return;
  const t = e.target, f = t.dataset.f, row = t.closest('.debt-line');
  if (row) {
    const l = d.lines[+row.dataset.l], lf = t.dataset.lf;
    l[lf] = t.value;
    // اسم المنتج يتعبى من الـ SKU لو موجود في الكتالوج أو الجرد، إلا لو كتبته بنفسك
    if (lf === 'sku' && (!l.name || l.auto)) { l.name = skuName(t.value); l.auto = !!l.name; row.querySelector('[data-lf="name"]').value = l.name; }
    if (lf === 'name') l.auto = false;
  } else if (f === 'customer') d.customer = t.value;
  else if (f === 'open') { const due = $('[data-f="due"]'); due.disabled = t.checked; d.due = t.checked ? '' : due.value; }
  else if (f === 'due') d.due = t.value;
  else if (f === 'done') d.done = t.checked;
  $('#debtTotal').textContent = sar(debtTotal(d));
  save();
}

async function debtPdf(d) {
  busy('جاري إصدار الفاتورة…');
  try {
    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
    const st = debtStatus(d);
    const el = document.createElement('div');
    el.className = 'debt-print';
    el.innerHTML = `
      <header><img src="${logoUrl}" alt=""><div><b>${esc(orgName())}</b><span>فاتورة آجلة</span></div></header>
      <div class="dp-meta">
        <span>رقم الفاتورة: <b>${esc(d.no)}</b></span><span>التاريخ: <b dir="ltr">${new Date(d.created).toLocaleDateString('en-CA')}</b></span>
        <span>العميل: <b>${esc(d.customer || '—')}</b></span><span>مدة السداد: <b>${d.due ? 'حتى' : 'مفتوحة'}</b> ${d.due ? `<b dir="ltr">${esc(d.due)}</b>` : ''}</span>
        <span>الحالة: <b class="dp-${st}">${st === 'paid' ? 'تم السداد' : 'غير مسددة'}</b></span>
      </div>
      <table><thead><tr><th>#</th><th>المنتج</th><th>SKU</th><th>الكمية</th><th>السعر</th><th>المجموع</th></tr></thead>
      <tbody>${d.lines.map((l, k) => `<tr><td>${k + 1}</td><td>${esc(l.name)}</td><td dir="ltr">${esc(l.sku)}</td><td>${Number(l.qty) || 0}</td><td>${sar(Number(l.price) || 0)}</td><td>${sar((Number(l.qty) || 0) * (Number(l.price) || 0))}</td></tr>`).join('')}</tbody></table>
      <div class="dp-total">الإجمالي: <b>${sar(debtTotal(d))} ر.س</b></div>
      <div class="dp-sign"><span>توقيع العميل</span><span>توقيع ${esc(orgName())}</span></div>`;
    document.body.appendChild(el);
    await el.querySelector('img').decode().catch(() => {});
    const canvas = await html2canvas(el, { scale: 2, backgroundColor: '#ffffff' });
    el.remove();
    const h = (canvas.height * 210) / canvas.width;
    const pdf = new jsPDF({ unit: 'mm', format: [210, Math.max(297, h)] }); // فاتورة طويلة = صفحة أطول بدل ما ينقص منها شي
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, h);
    busy();
    // حروف ممنوعة في أسماء الملفات تنشال؛ بدون اسم عميل ناخذ رقم الفاتورة
    const file = (d.customer || '').replace(/[\\/:*?"<>|]+/g, ' ').trim() || d.no;
    await saveAndShare(`${file}.pdf`, pdf.output('datauristring').split(',')[1], 'فاتورة ' + d.no);
  } catch (e) {
    busy();
    alert('ما قدرت أصدر الفاتورة: ' + (e && e.message ? e.message : e));
  }
}

/* ================= المصروفات ================= */
const monthName = (k) => new Date(k + '-01T12:00:00').toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', { month: 'long', year: 'numeric' });

function viewExpenses() {
  const months = groupByMonth(S.expenses);
  $('#view').innerHTML = `
    <h1>المصروفات</h1>
    <div class="hint">سجّل المصروفات، وتنقسم تلقائياً على الأشهر.</div>
    <button class="big green" data-act="exp-new">${icon('plus')} مصروف جديد</button>
    ${months.map((g) => `<section class="sec exp-month">
      <div class="exp-head"><b>${esc(monthName(g.month))}</b><span>${sar(g.total)} ر.س</span></div>
      <div class="exp-cats">${Object.keys(EXP_CATS).filter((c) => g.byCat[c]).map((c) => `<span>${EXP_CATS[c]}: <b>${sar(g.byCat[c])}</b></span>`).join('')}</div>
      ${g.items.map((e) => `<div class="exp-row" data-id="${e.id}" data-act="exp-open">
        <button class="info" data-act="exp-open"><b>${esc(e.cat === 'used' ? `${e.name} × ${e.qty}` : e.note || EXP_CATS[e.cat])}</b><small>${EXP_CATS[e.cat]}${e.invoiced ? ' • مفوترة' : ''} • <bdi dir="ltr">${esc(e.date)}</bdi>${e.sku ? ' • ' + esc(e.sku) : ''}</small></button>
        <span class="exp-amt">${sar(Number(e.amount) || 0)}</span>
        ${e.hasImg ? `<span class="exp-has-img" title="فيه صورة">${icon('image')}</span>` : ''}
        <button class="x" data-act="exp-del" aria-label="حذف">✕</button>
      </div>`).join('')}
    </section>`).join('') || '<div class="hint">ما فيه مصروفات بعد.</div>'}`;
}

// الصور تنصغّر قبل الحفظ عشان ما تثقل الجهاز، وتدخل في مستند سحابي واحد (حدّه 1 ميجا)
const IMG_MAX = 900000;
async function shrinkImage(file) {
  const bmp = await createImageBitmap(file);
  let out = '';
  for (const [side, q] of [[1600, 0.8], [1600, 0.65], [1200, 0.65], [900, 0.6], [700, 0.5]]) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    out = c.toDataURL('image/jpeg', q);
    if (out.length <= IMG_MAX) break;
  }
  return out;
}

// تفاصيل المصروف مع صورته: من الجهاز، وإلا من السحابة (وتنحفظ على الجهاز بعدها)
async function openExpense(e) {
  const isUsed = e.cat === 'used', imgName = isUsed ? 'صورة المنتج' : 'صورة الفاتورة';
  const row = (k, v) => (v === '' || v == null ? '' : `<div><span>${k}</span><b>${v}</b></div>`);
  const m = modal(`<h3>${esc(isUsed ? e.name : e.note || EXP_CATS[e.cat])}</h3>
    <div class="exp-detail">
      ${row('النوع', EXP_CATS[e.cat] + (e.invoiced ? ' • مفوترة' : ''))}
      ${row('التاريخ', `<bdi dir="ltr">${esc(e.date)}</bdi>`)}
      ${row('المبلغ', sar(Number(e.amount) || 0) + ' ر.س')}
      ${isUsed ? row('رقم المخزون', `<bdi dir="ltr">${esc(e.sku || '')}</bdi>`) + row('الكمية', e.qty) + row('تكلفة الوحدة', sar(Number(e.unitCost) || 0) + ' ر.س') : row('الوصف', e.note ? esc(e.note) : '')}
      ${row('أُضيف', e.created ? new Date(e.created).toLocaleString('ar-SA-u-ca-gregory-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }) : '')}
      ${e.hasImg ? row('الصورة في السحابة', e.imgCloud ? 'مرفوعة' : `ما ترفعت${uploadImages.error ? ' • ' + esc(uploadImages.error) : ''}`) : ''}
    </div>
    ${e.hasImg ? `<h4 class="exp-photo-title">${imgName}</h4><div class="exp-photo"><div class="hint">جاري تحميل الصورة…</div></div>` : ''}
    <div class="btns"><button class="ghost" data-act="close-modal">إغلاق</button></div>`);
  if (!e.hasImg) return;
  const box = $('.exp-photo', m);
  const show = (im) => { box.innerHTML = `<img src="${im}" alt="${imgName}">`; };
  let im = await dbGet('img:' + e.id);
  if (!im && e.imgCloud && cloudImages()) {
    try { im = await cloudImages().get(e.id); if (im) dbSet('img:' + e.id, im); } catch (err) { box.innerHTML = `<div class="hint">ما قدرت أحمّل الصورة: ${esc(cloud.api.errorText(err))}</div>`; return; }
  }
  if (im) return show(im);
  box.innerHTML = `<div class="hint">${e.imgCloud && !cloud.user ? 'الصورة محفوظة في حسابك السحابي. سجّل دخولك من الإعدادات عشان تشوفها.'
    : e.imgCloud ? 'ما لقيت الصورة في السحابة.'
    : 'الصورة على الجهاز اللي صوّرها وما ترفعت للحين. افتح جارد على ذاك الجهاز وهو متصل بالإنترنت ومسجّل دخول، وبتترفع تلقائياً.'}</div>`;
}

// المنتجات المحفوظة: الكتالوج (فيه التكلفة) + أصناف الجرد (فيها المخزون)
function savedProducts() {
  const out = new Map();
  for (const p of S.accounting.catalog || []) out.set(normSku(p.sku), { sku: p.sku, name: p.name, cost: p.cost });
  for (const i of S.items) { const k = normSku(i.sku); if (!out.has(k)) out.set(k, { sku: i.sku, name: i.name, cost: null }); }
  return [...out.values()];
}

function viewSummary() {
  const all = monthlySummary(accountingOrders(), S.expenses);
  if (!all.length) {
    $('#view').innerHTML = '<div class="dash"><h1>الأرباح الشهرية</h1><div class="dash-empty">ما فيه بيانات بعد. ارفع الفواتير في المحاسبة وسجّل المصروفات.</div></div>';
    return;
  }
  const g = all.find((x) => x.month === S.sumMonth) || all[0];
  const label = (x) => (x.month ? monthName(x.month) : 'بدون تاريخ');
  const num = (v) => (v < 0 ? '−' : '') + sar(Math.abs(v));
  const money = (v) => `<bdi dir="ltr">${num(v)}</bdi>`; // الإشارة السالبة تبقى قبل الرقم
  const pct = (a, b) => (b ? (a / b) * 100 : 0);
  const pctTxt = (v) => `<bdi dir="ltr">${v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}%</bdi>`;
  // حلقة نسبة مثل لوحات التحليل: الأخضر ربح والوردي خسارة
  const ring = (p, loss) => {
    const c = 2 * Math.PI * 52, f = Math.min(100, Math.abs(p)) / 100;
    return `<svg viewBox="0 0 120 120" aria-hidden="true"><circle class="ring-bg" cx="60" cy="60" r="52"/><circle class="ring-fg${loss ? ' loss' : ''}" cx="60" cy="60" r="52" stroke-dasharray="${(f * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 60 60)"/></svg>`;
  };
  const margin = pct(g.net, g.revenue), profitMargin = pct(g.profit, g.revenue), expShare = pct(g.expenses, g.profit);
  const meter = (p) => `<span class="meter"><i style="--w:${Math.max(0, Math.min(100, p)).toFixed(1)}%"></i></span>`;
  // الأقدم يمين والأحدث يسار، مثل اتجاه القراءة
  const series = all.filter((x) => x.month).slice().reverse();
  const max = Math.max(1, ...series.map((x) => Math.abs(x.net)));
  const hasNeg = series.some((x) => x.net < 0), hasPos = series.some((x) => x.net > 0);
  const cats = Object.keys(EXP_CATS).filter((c) => g.byCat[c]).sort((a, b) => g.byCat[b] - g.byCat[a]);
  const catMax = Math.max(1, ...cats.map((c) => g.byCat[c]));
  $('#view').innerHTML = `<div class="dash">
    <div class="dash-top"><span class="dash-eyebrow">لوحة الأداء</span><h1>الأرباح الشهرية</h1></div>
    <div class="dash-months" role="tablist" aria-label="اختر الشهر">${all.map((x) => `<button role="tab" aria-selected="${x === g}" data-act="sum-month" data-m="${x.month}" class="${x === g ? 'on' : ''}">${esc(label(x))}</button>`).join('')}</div>

    <section class="dash-sec dash-hero">
      <div class="ring">${ring(margin, g.net < 0)}<div class="ring-txt"><b>${g.revenue ? pctTxt(margin) : '—'}</b><span>هامش صافي الربح</span></div></div>
      <div class="hero-main">
        <span class="hero-lbl">صافي الربح · ${esc(label(g))}</span>
        <b class="hero-num${g.net < 0 ? ' loss' : ''}">${money(g.net)}</b>
        <span class="hero-sub">ر.س · ربح المبيعات − المصروفات</span>
      </div>
    </section>

    <section class="dash-sec">
      <h2>مؤشرات الشهر</h2>
      <div class="kpis">
        <div class="kpi"><span>إجمالي المبيعات</span><b>${money(g.revenue)}</b><small>${g.orders} طلب</small></div>
        <div class="kpi"><span>ربح المبيعات</span><b>${money(g.profit)}</b><small>هامش ${pctTxt(profitMargin)}</small>${meter(profitMargin)}</div>
        <div class="kpi"><span>المصروفات</span><b>${money(g.expenses)}</b><small>${g.profit ? `${pctTxt(expShare)} من الربح` : 'كل الأنواع'}</small>${meter(expShare)}</div>
      </div>
      ${g.noCost ? `<div class="dash-note">⚠️ ${g.noCost} طلب بدون تكلفة، فربحه مو داخل في الحساب. أضف تكلفة منتجاته في المحاسبة.</div>` : ''}
    </section>

    <section class="dash-sec">
      <h2>صافي الربح لكل شهر</h2>
      ${series.length ? `<div class="vbars${hasNeg ? (hasPos ? ' has-neg' : ' all-neg') : ''}">${series.map((x) => `<button class="vbar${x === g ? ' on' : ''}" data-act="sum-month" data-m="${x.month}" aria-label="${esc(label(x))}: صافي الربح ${num(x.net)} ر.س" data-tip="${esc(label(x))}&#10;المبيعات ${sar(x.revenue)}&#10;الربح ${sar(x.profit)}&#10;المصروفات ${sar(x.expenses)}&#10;الصافي ${num(x.net)}">
        <span class="vbar-val">${money(x.net)}</span>
        <span class="vbar-track"><i class="${x.net < 0 ? 'neg' : ''}" style="--h:${Math.round((Math.abs(x.net) / max) * 100)}%"></i></span>
        <span class="vbar-lbl">${esc(label(x))}</span></button>`).join('')}</div>` : '<div class="dash-empty">ما فيه أشهر بتاريخ.</div>'}
    </section>

    <section class="dash-sec">
      <h2>توزيع مصروفات ${esc(label(g))}</h2>
      ${cats.length ? cats.map((c) => `<div class="hbar" title="${EXP_CATS[c]}: ${sar(g.byCat[c])} ر.س"><span class="hbar-lbl">${EXP_CATS[c]}</span><span class="hbar-track"><i style="--w:${Math.round((g.byCat[c] / catMax) * 100)}%"></i></span><b>${money(g.byCat[c])}</b><small>${pctTxt(pct(g.byCat[c], g.expenses))}</small></div>`).join('') : '<div class="dash-empty">ما فيه مصروفات مسجلة في هذا الشهر.</div>'}
    </section>

    <section class="dash-sec">
      <h2>كل الأشهر</h2>
      <div class="dash-table-wrap"><table class="dash-table">
        <thead><tr><th>الشهر</th><th>المبيعات</th><th>الربح</th><th>المصروفات</th><th>الصافي</th></tr></thead>
        <tbody>${all.map((x) => `<tr class="${x === g ? 'on' : ''}"><td>${esc(label(x))}</td><td>${money(x.revenue)}</td><td>${money(x.profit)}</td><td>${money(x.expenses)}</td><td class="${x.net < 0 ? 'loss' : 'gain'}">${money(x.net)}</td></tr>`).join('')}</tbody>
      </table></div>
    </section>
  </div>`;
}

function newExpense() {
  const e = { cat: 'purchases', date: new Date().toLocaleDateString('en-CA'), invoiced: false, qty: 1 };
  let img = null, prod = null;
  const m = modal(`<h3>مصروف جديد</h3>
    <div class="exp-types">${Object.entries(EXP_CATS).map(([k, t]) => `<button data-cat="${k}" class="${k === e.cat ? 'on' : ''}">${t}</button>`).join('')}</div>
    <label>التاريخ<input id="x_date" type="date" value="${e.date}"></label>
    <div class="x-money">
      <label class="check x-inv"><input id="x_inv" type="checkbox"> مشتريات مفوترة</label>
      <label>المبلغ (ر.س)<input id="x_amt" type="number" min="0" step="0.01" inputmode="decimal"></label>
      <label>الوصف<input id="x_note" placeholder="مثلاً: كراتين تغليف"></label>
    </div>
    <div class="x-prod" hidden>
      <label>ابحث عن المنتج بالاسم أو الرقم المخزوني<input id="x_q" autocomplete="off"></label>
      <div id="x_res"></div>
      <div id="x_card"></div>
    </div>
    <div class="x-img"><b id="x_imgt">صورة الفاتورة</b> <span id="x_req"></span>
      <div class="x-img-btns">
        <label class="ghost">${icon('camera')} تصوير بالكاميرا<input class="x-file" type="file" accept="image/*" capture="environment" hidden></label>
        <label class="ghost">${icon('image')} من المعرض<input class="x-file" type="file" accept="image/*" hidden></label>
      </div></div>
    <img id="x_prev" class="prev" hidden alt="">
    <div class="btns"><button class="big green" id="x_ok">حفظ</button><button class="ghost" data-act="close-modal">إلغاء</button></div>`);
  const sync = () => {
    m.querySelectorAll('[data-cat]').forEach((b) => b.classList.toggle('on', b.dataset.cat === e.cat));
    $('.x-money', m).hidden = e.cat === 'used';
    $('.x-prod', m).hidden = e.cat !== 'used';
    $('.x-inv', m).hidden = e.cat !== 'purchases';
    e.invoiced = e.cat === 'purchases' && $('#x_inv', m).checked;
    $('#x_imgt', m).textContent = e.cat === 'used' ? 'صورة المنتج' : 'صورة الفاتورة';
    $('#x_req', m).textContent = needsImage(e) ? '(إجبارية)' : '(اختيارية)';
  };
  const card = () => {
    const it = prod && invItemByCode(prod.sku);
    $('#x_card', m).innerHTML = prod ? `<div class="sec x-pcard">
      <b>${esc(prod.name)}</b><small>${esc(prod.sku)} • في المخزون: ${it ? it.expected : 'غير موجود في الجرد'}</small>
      <label>الكمية<input id="x_qty" type="number" min="1" inputmode="numeric" value="${e.qty}"></label>
      <label>سعر التكلفة للوحدة (ر.س)<input id="x_cost" type="number" min="0" step="0.01" inputmode="decimal" value="${prod.cost ?? ''}"></label>
      <div>الإجمالي بسعر التكلفة: <b id="x_tot">${sar((Number(prod.cost) || 0) * e.qty)}</b> ر.س</div></div>` : '';
  };
  m.addEventListener('click', (ev) => {
    const c = ev.target.closest('[data-cat]');
    if (c) { e.cat = c.dataset.cat; sync(); return; }
    const r = ev.target.closest('[data-pi]');
    if (r) { prod = savedProducts().find((p) => p.sku === r.dataset.pi); $('#x_res', m).innerHTML = ''; $('#x_q', m).value = prod.name; card(); }
  });
  m.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.id === 'x_inv') sync();
    else if (t.id === 'x_q') {
      const q = t.value.trim().toLowerCase();
      const hits = q ? savedProducts().filter((p) => p.name.toLowerCase().includes(q) || normSku(p.sku).toLowerCase().includes(q)).slice(0, 8) : [];
      $('#x_res', m).innerHTML = hits.map((p) => `<button class="x-hit" data-pi="${esc(p.sku)}"><b>${esc(p.name)}</b><small>${esc(p.sku)}</small></button>`).join('') || (q ? '<div class="hint">ما لقيت منتج بهذا الاسم أو الرقم.</div>' : '');
    } else if (t.id === 'x_qty' || t.id === 'x_cost') {
      e.qty = Math.max(1, parseInt($('#x_qty', m).value, 10) || 1);
      prod.cost = parseFloat($('#x_cost', m).value);
      $('#x_tot', m).textContent = sar((Number(prod.cost) || 0) * e.qty);
    }
  });
  m.querySelectorAll('.x-file').forEach((inp) => inp.onchange = async (ev) => {
    const f = ev.target.files[0];
    ev.target.value = ''; // نفس الصورة مرة ثانية لازم تشغّل الحدث بعد
    if (!f) return;
    try { img = await shrinkImage(f); const p = $('#x_prev', m); p.src = img; p.hidden = false; } catch (err) { alert('ما قدرت أقرأ الصورة.'); }
  });
  $('#x_ok', m).onclick = async () => {
    e.date = $('#x_date', m).value;
    if (!e.date) return toast('اختر التاريخ');
    if (e.cat === 'used') {
      if (!prod) return toast('اختر المنتج');
      if (!(Number(prod.cost) > 0)) return toast('اكتب سعر التكلفة');
      Object.assign(e, { sku: prod.sku, name: prod.name, unitCost: Number(prod.cost), amount: Number(prod.cost) * e.qty, note: '' });
    } else {
      e.amount = parseFloat($('#x_amt', m).value);
      if (!(e.amount > 0)) return toast('اكتب المبلغ');
      e.note = $('#x_note', m).value.trim();
      delete e.qty;
    }
    if (needsImage(e) && !img) return toast('صورة الفاتورة إجبارية لهذا النوع');
    e.id = uid(); e.created = Date.now(); e.hasImg = !!img;
    if (img) await dbSet('img:' + e.id, img);
    if (e.cat === 'used') {
      const it = invItemByCode(e.sku);
      if (it) { it.expected -= e.qty; e.stockSku = it.sku; } // ينقص من المخزون مباشرة
      else toast('المنتج مو موجود في الجرد، فما نقص المخزون');
    }
    S.expenses.push(e);
    m.remove(); save(true); render();
    if (img) uploadImages();
  };
  sync();
}

function editLine(d, i) {
  const l = i === null ? { code: '', name: '', need: 1, got: 0 } : d.lines[i];
  const m = modal(`<h3>${i === null ? 'إضافة صنف' : 'تعديل البند'}</h3>
    <label>الكود<input id="l_code" value="${esc(l.code)}"></label>
    <label>الاسم<input id="l_name" value="${esc(l.name)}"></label>
    <label>الكمية المطلوبة<input id="l_need" type="number" inputmode="numeric" value="${l.need}"></label>
    ${d.type === 'invoice' ? `<label>سعر الوحدة (بعملة الفاتورة)<input id="l_price" type="number" step="0.01" inputmode="decimal" value="${l.price ?? ''}"></label>` : ''}
    <div class="btns"><button class="big green" id="l_ok">حفظ</button><button class="ghost" data-act="close-modal">إلغاء</button>${i !== null ? '<button class="red" id="l_del">حذف</button>' : ''}</div>`);
  $('#l_ok', m).onclick = () => {
    const code = normSku($('#l_code', m).value);
    if (!code) { toast('اكتب الكود'); return; }
    l.code = code;
    l.name = $('#l_name', m).value.trim();
    l.need = Math.max(0, parseFloat($('#l_need', m).value) || 0);
    if ($('#l_price', m)) l.price = Math.max(0, parseFloat($('#l_price', m).value) || 0);
    if (i === null) d.lines.push(l);
    m.remove(); save(true); render();
  };
  const del = $('#l_del', m);
  if (del) del.onclick = () => { if (!confirm('حذف هذا البند؟')) return; d.lines.splice(i, 1); m.remove(); save(true); render(); };
}

async function showImg(d) {
  const img = await dbGet('img:' + d.id);
  const m = modal(`<h3>صفحة الطلب الأصلية</h3>${img ? `<img class="prev" style="max-width:100%" src="${img}">` : '<div class="hint">الصورة غير متوفرة.</div>'}<div class="btns"><button class="ghost" data-act="close-modal">إغلاق</button></div>`);
  return m;
}

/* ================= الملصقات ================= */
function viewLabels() {
  const total = S.queue.reduce((a, q) => a + q.copies, 0);
  $('#view').innerHTML = `
    <h1>طباعة الباركودات</h1>
    <div class="hint">ملصق 50×20 مم. تسوي ملف PDF وترسله للكمبيوتر وتطبعه من طابعة Ezpos.</div>
    <div class="bar"><input id="lq" placeholder="ابحث عن صنف لإضافته" value="${esc(S.lq)}"></div>
    <div id="lres"></div>
    <h3>قائمة الطباعة (${total} ملصق)</h3>
    ${S.queue.map((q, i) => `<div class="row" data-qi="${i}"><div class="info"><b>${esc(q.name)}</b><small>${esc(q.sku)}</small></div><div class="qty"><button data-act="q-dec">−</button><span class="cnt">${q.copies}</span><button data-act="q-inc">+</button><button data-act="q-del">✕</button></div></div>`).join('') || '<div class="hint">القائمة فاضية — ابحث وأضف أصناف.</div>'}
    ${S.queue.length ? '<div class="hint">معاينة أول ملصق:</div><img class="prev" id="prev"><button class="big green" data-act="make-pdf">' + icon('file') + ' إنشاء PDF وإرساله</button><button class="big" data-act="make-png">' + icon('image') + ' تصدير كصور PNG</button><button class="ghost" data-act="q-clear">مسح القائمة</button>' : ''}`;
  renderLres();
  if (S.queue.length) {
    drawLabel(S.queue[0].sku, S.queue[0].name).then((c) => { const el = $('#prev'); if (el) el.src = c.toDataURL('image/png'); }).catch(() => {});
  }
}
function renderLres() {
  const el = $('#lres');
  if (!el) return;
  const q = S.lq.trim().toLowerCase();
  if (!q) { el.innerHTML = ''; return; }
  const a = S.items.filter((i) => i.sku.includes(q) || i.name.toLowerCase().includes(q) || numKey(i.sku).includes(q)).slice(0, 15);
  el.innerHTML = a.map((i) => `<div class="row" data-sku="${esc(i.sku)}" data-act="q-add"><div class="info"><b>${esc(i.name)}</b><small>${esc(i.sku)}</small></div><span class="chip">＋ إضافة</span></div>`).join('') || '<div class="hint">ما فيه نتائج.</div>';
}

/* ================= الإعدادات ================= */
function accountingMoney(value) {
  return value == null ? '—' : new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value) + ' ر.س';
}

function accountingMergeOrders(existing, incoming) {
  const byId = new Map((existing || []).map((order) => [order.id, order]));
  for (const order of incoming || []) byId.set(order.id, order);
  return [...byId.values()].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

// يُعاد الحساب فقط لما تتغيّر قائمة الفواتير (كل تعديل يسوي مصفوفة جديدة)
let combinedFor = null, combined = [];
function accountingOrders() {
  const orders = S.accounting.orders || [];
  if (combinedFor !== orders) {
    combinedFor = orders;
    // ترتيب القالب الشهري: حسب رقم الطلب
    combined = combineSources(orders, S.accounting.catalog || []).sort((a, b) => String(a.orderNo).localeCompare(String(b.orderNo), 'en', { numeric: true }));
  }
  return combined;
}

function refreshAccountingCatalog() {
  S.accounting.orders = (S.accounting.orders || []).map((order) => recalculateAccountingRecord(order, S.accounting.catalog || []));
}


function editAccountingOrder(orderId) {
  const order = accountingOrders().find((o) => o.id === orderId);
  if (!order) return;
  const itemFields = (order.items || []).map((item, index) =>
    '<label class="accounting-edit-line"><span>' + esc(item.name || item.sku || 'منتج') + ' · ' + esc(item.quantity) + ' حبة</span><input type="number" min="0" step="0.01" data-item-cost="' + index + '" placeholder="تكلفة الوحدة" value="' + (item.manualUnitCost ?? item.unitCost ?? '') + '"></label>'
  ).join('');
  const d = modal('<form class="accounting-edit-form"><header><div><span class="eyebrow">تعديل يدوي</span><h2>فاتورة ' + esc(order.orderNo || '') + '</h2></div><button type="button" class="icon-btn" data-act="close-modal">×</button></header><label>رقم الفاتورة<input name="orderNo" value="' + esc(order.orderNo || '') + '"></label><label>التاريخ<input name="date" value="' + esc(order.date || '') + '"></label><label>إجمالي الطلب<input name="revenue" type="number" step="0.01" value="' + (order.revenue ?? '') + '"></label><label>وسيلة الدفع<input name="paymentMethod" value="' + esc(order.paymentMethod || '') + '"></label><label>رسوم الشحن<input name="shippingAmount" type="number" step="0.01" value="' + (order.shippingAmount ?? '') + '"></label><h3>تكلفة كل منتج</h3>' + itemFields + '<footer><button type="button" class="ghost" data-act="close-modal">إلغاء</button><button type="submit" class="big green">حفظ التعديلات</button></footer></form>');
  d.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const optionalNumber = (value) => value === '' ? null : Number(value);
    const updated = { ...order, orderNo: String(form.get('orderNo') || '').trim(), date: String(form.get('date') || '').trim(), revenue: optionalNumber(form.get('revenue')), paymentMethod: String(form.get('paymentMethod') || '').trim(), shippingAmount: optionalNumber(form.get('shippingAmount')), items: (order.items || []).map((item, index) => { const input = d.querySelector('[data-item-cost="' + index + '"]'); const value = input?.value ?? ''; return { ...item, manualUnitCost: value === '' ? null : Number(value) }; }), baseFlags: [...(order.baseFlags || []), 'تم تعديل بيانات الفاتورة يدوياً'] };
    S.accounting.orders = S.accounting.orders.map((o) => o.id === order.id ? recalculateAccountingRecord(updated, S.accounting.catalog || []) : o);
    save(true); d.remove(); render(); toast('تم حفظ تعديل الفاتورة');
  };
}
// منتجات الطلبات: اللي فيها مشكلة أول، وتعديل المنتج يتطبق على كل طلباته ويتحفظ في الكتالوج
function accountingProductsPanel(orders) {
  const ac = S.accounting;
  // اسم الكتالوج أوضح من اسم الفاتورة (PDF سلة يخربط بعض الأسماء)
  const catName = new Map((ac.catalog || []).map((c) => [normSku(c.sku), c.name]));
  const all = orderProducts(orders).map((g) => ({ ...g, name: catName.get(normSku(g.sku)) || g.name }))
    .sort((a, b) => b.issues.length - a.issues.length || b.orders - a.orders);
  const withIssues = all.filter((g) => g.issues.length);
  const mode = ac.prodFilter || 'issues';
  const q = String(ac.prodQuery || '').trim().toLowerCase();
  let list = mode === 'issues' ? withIssues : all;
  if (q) list = list.filter((g) => (g.name + ' ' + g.sku).toLowerCase().includes(q));
  if (!all.length) return '';
  const rows = list.slice(0, 100).map((g) => '<tr class="accounting-row' + (g.issues.length ? ' needs-review' : '') + '">' +
    // المشكلة وزر التعديل تحت الاسم عشان يبانون في الجوال بدون تمرير الجدول
    '<td class="product-cell"><strong>' + esc(g.name || '—') + '</strong><small' + (g.sku ? ' dir="ltr"' : '') + '>' + esc(g.sku || 'بدون SKU') + '</small>' +
    '<div class="accounting-flags">' + (g.issues.map((t) => '<span class="accounting-flag">' + esc(t) + '</span>').join(' ') || '<span class="accounting-ok">سليم</span>') + '</div>' +
    '<button class="accounting-edit-btn" data-act="product-edit" data-key="' + esc(g.key) + '">تعديل المنتج</button></td>' +
    '<td>' + g.orders + '</td><td>' + g.qty + '</td><td>' + accountingMoney(g.unitCost) + '</td></tr>').join('');
  return '<section class="accounting-table-panel accounting-products">' +
    '<div class="panel-heading"><div><h2>منتجات الطلبات</h2><span>' + withIssues.length + ' منتج فيه مشكلة من ' + all.length + ' · عدّل المنتج مرة وحدة ويتطبق على كل طلباته</span></div>' +
    '<div class="accounting-toolbar"><input id="accountingProdQ" value="' + esc(ac.prodQuery || '') + '" placeholder="ابحث باسم المنتج أو SKU">' +
    '<button data-prod-filter="issues" class="' + (mode === 'issues' ? 'on' : '') + '">فيها مشكلة (' + withIssues.length + ')</button>' +
    '<button data-prod-filter="all" class="' + (mode === 'all' ? 'on' : '') + '">الكل (' + all.length + ')</button></div></div>' +
    '<div class="accounting-table-wrap"><table class="accounting-table"><thead><tr><th>المنتج</th><th>الطلبات</th><th>الكمية</th><th>تكلفة الوحدة</th></tr></thead><tbody>' +
    (rows || '<tr><td colspan="4" class="accounting-empty">' + (mode === 'issues' && !q ? 'كل المنتجات سليمة 👌' : 'ما فيه نتائج') + '</td></tr>') +
    '</tbody></table></div>' +
    (list.length > 100 ? '<div class="hint accounting-limit">يعرض أول 100 من ' + list.length + '. استخدم البحث.</div>' : '') +
    '</section>';
}

function editAccountingProduct(key) {
  const g = orderProducts(accountingOrders()).find((x) => x.key === key);
  if (!g) return;
  const p = (S.accounting.catalog || []).find((x) => normSku(x.sku) === normSku(g.sku));
  const d = modal('<form class="accounting-edit-form"><header><div><span class="eyebrow">تعديل منتج</span><h2>' + esc(p?.name || g.name || g.sku) + '</h2></div><button type="button" class="icon-btn" data-act="close-modal">×</button></header>' +
    (g.issues.length ? '<div class="note">' + esc(g.issues.join(' · ')) + '</div>' : '') +
    '<label>اسم المنتج<input name="name" value="' + esc(p?.name || g.name || '') + '"></label>' +
    '<label>SKU<input name="sku" dir="ltr" required value="' + esc(p?.sku || g.sku || '') + '"></label>' +
    '<label>الباركود<input name="barcode" dir="ltr" value="' + esc(p?.barcode || '') + '"></label>' +
    '<label>تكلفة الوحدة<input name="cost" type="number" min="0" step="0.01" value="' + (p?.cost ?? g.unitCost ?? '') + '"></label>' +
    '<p class="hint">يتحفظ في كتالوج المنتجات، ويتطبق على ' + g.orders + ' طلب فيه هذا المنتج (والتكلفة اليدوية القديمة في هذي الطلبات تنشال).</p>' +
    '<footer><button type="button" class="ghost" data-act="close-modal">إلغاء</button><button type="submit" class="big green">حفظ وتطبيق على كل الطلبات</button></footer></form>');
  d.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const cost = String(f.get('cost') || '').trim();
    try {
      const out = applyProductEdit(S.accounting.catalog, S.accounting.orders, key, { sku: f.get('sku'), name: f.get('name'), barcode: f.get('barcode'), cost: cost === '' ? null : Number(cost) });
      S.accounting.catalog = out.catalog;
      S.accounting.orders = out.orders;
      if (S.accounting.sources.catalog) S.accounting.sources.catalog.count = out.catalog.length;
    } catch (err) { alert(err.message); return; }
    save(true); d.remove(); render(); toast('تم تحديث المنتج في ' + g.orders + ' طلب وحفظه في الكتالوج');
  };
}

function removeAccountingSource(key) {
  if (!confirm('حذف بيانات هذا الملف المستورد؟')) return;
  if (key === 'catalog') { S.accounting.catalog = []; refreshAccountingCatalog(); }
  else {
    const sourceLabel = key === 'csv' ? 'رواء CSV' : key === 'pdf' ? 'سلة PDF' : '';
    if (sourceLabel) S.accounting.orders = (S.accounting.orders || []).filter((o) => o.source !== sourceLabel);
  }
  delete S.accounting.sources[key]; save(true); render(); toast('تم حذف بيانات الملف');
}
function clearAccountingData() {
  if (!confirm('مسح كل بيانات المحاسبة المستوردة؟ لا يمكن التراجع عن ذلك.')) return;
  S.accounting = { catalog: [], orders: [], sources: {}, filter: 'all', query: '', roaaPaymentCleared: true };
  save(true); render(); toast('تم مسح بيانات المحاسبة');
}

function accountingPaymentLabel(method) {
  const m = String(method || '').normalize('NFKC').toLowerCase().replace(/[\s_-]+/g, '');
  if (!m) return 'غير محدد';
  if (/tamara|tabby|emkan|تابي|تمارا|امكان|إمكان/.test(m)) return 'تابي/تمارا';
  if (/apple|creditcard|card|ابل|بطاقة|فيزا|ماستركارد/.test(m)) return 'ابل باي';
  if (/mada|مدى|مدي/.test(m)) return 'مدى';
  if (/banktransfer|transfer|تحويل/.test(m)) return 'تحويل';
  if (/cash|كاش|نقد/.test(m)) return 'كاش';
  return method;
}

// ملخص حسب طريقة الدفع (مثل "لوحة التحكم" في القالب الشهري)
function paymentSummary(orders) {
  if (!orders.length) return '';
  const groups = new Map([...PAYMENT_GROUPS, 'غير محدد'].map((p) => [p, { count: 0, sales: 0, profit: 0 }]));
  for (const o of orders) {
    const label = accountingPaymentLabel(o.paymentMethod);
    const g = groups.get(PAYMENT_GROUPS.includes(label) ? label : 'غير محدد');
    g.count++; g.sales += o.revenue || 0; g.profit += o.profit || 0;
  }
  const rows = [...groups].filter(([p, g]) => g.count || p !== 'غير محدد')
    .map(([p, g]) => '<tr><td>' + esc(p) + '</td><td>' + g.count + '</td><td>' + accountingMoney(g.sales) + '</td><td>' + accountingMoney(g.profit) + '</td></tr>').join('');
  return '<section class="accounting-table-panel accounting-payments"><div class="panel-heading"><div><h2>حسب طريقة الدفع</h2><span>الربح من الطلبات المكتملة فقط</span></div></div>' +
    '<div class="accounting-table-wrap"><table class="accounting-table"><thead><tr><th>طريقة الدفع</th><th>عدد الطلبات</th><th>إجمالي المبيعات</th><th>إجمالي الربح</th></tr></thead><tbody>' + rows + '</tbody></table></div></section>';
}

function viewAccounting() {
  const ac = S.accounting || { catalog: [], orders: [], sources: {}, filter: 'all', query: '', roaaPaymentCleared: true };
  const orders = accountingOrders();
  const catalog = ac.catalog || [];
  const revenue = orders.reduce((sum, o) => sum + (o.revenue || 0), 0);
  const costKnown = orders.filter((o) => o.cost != null).reduce((sum, o) => sum + o.cost, 0);
  const profitOrders = orders.filter((o) => o.profit != null);
  const profit = profitOrders.reduce((sum, o) => sum + o.profit, 0);
  const flagged = orders.filter((o) => o.needsReview).length;
  const unknownProducts = catalog.filter((p) => p.cost == null).length;
  const conflictProducts = catalog.filter((p) => p.skuConflict).length;
  const query = String(ac.query || '').trim().toLowerCase();
  let filtered = orders.filter((o) => ac.filter !== 'review' || o.needsReview);
  if (query) filtered = filtered.filter((o) => (String(o.orderNo || '') + ' ' + String(o.paymentMethod || '') + ' ' + (o.items || []).map((i) => i.name + ' ' + i.sku).join(' ')).toLowerCase().includes(query));
  const shown = ac.printing ? filtered : filtered.slice(0, 200);
  const rows = shown.map((o) => {
    const flags = (o.flags || []).map((f) => '<span class="accounting-flag">' + esc(f) + '</span>').join(' ');
    const skuConflict = (o.items || []).some((i) => /SKU مختلف|SKU أو اسم|SKU طابق/.test(i.issue || ''));
    return '<tr class="accounting-row' + (o.needsReview ? ' needs-review' : '') + (skuConflict ? ' sku-conflict' : '') + '">' +
      '<td><strong>' + esc(o.orderNo || '—') + '</strong><small>' + esc(o.source || '') + '</small></td>' +
      '<td>' + esc(accountingPaymentLabel(o.paymentMethod)) + '</td>' +
      '<td>' + accountingMoney(o.revenue) + '</td>' +
      '<td>' + accountingMoney(o.cost) + '</td>' +
      '<td>' + accountingMoney(o.paymentFee) + '</td>' +
      '<td>' + accountingMoney(o.shipping) + '</td>' +
      '<td class="' + (o.profit == null ? 'is-blank' : '') + '">' + accountingMoney(o.profit) + '</td>' +
      '<td>' + (o.margin == null ? '—' : new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }).format(o.margin)) + '</td>' +
      '<td class="accounting-flags">' + (flags || '<span class="accounting-ok">مكتمل</span>') + '</td>' +
      '<td><button class="accounting-edit-btn" data-act="accounting-edit" data-order-id="' + esc(o.id) + '">تعديل</button></td>' +
      '</tr>';
  }).join('');
  const sources = Object.entries(ac.sources || {}).map(([key, s]) => '<span class="accounting-source">' + esc(s.label) + ' · ' + esc(s.count) + ' · ' + esc(s.date) + '<button data-act="accounting-remove-source" data-source-key="' + esc(key) + '">حذف</button></span>').join('');
  const skuNotes = new Map();
  for (const order of orders) for (const item of order.items || []) {
    if (!item.issue || !/SKU|مطابقة بالاسم|باركود|متضارب/.test(item.issue)) continue;
    const k = (item.sku || 'بدون SKU') + ' → ' + (item.resolvedSku || 'غير مطابق') + ' · ' + item.name;
    const old = skuNotes.get(k) || { count: 0, issue: item.issue };
    old.count++;
    skuNotes.set(k, old);
  }
  const notes = [...skuNotes.entries()].slice(0, 30).map(([label, v]) => '<li><strong>' + esc(label) + '</strong><span>' + esc(v.issue) + ' · ' + v.count + ' سطر</span></li>').join('');
  const sourceSummary = sources || '<span class="accounting-source">لم يتم استيراد ملفات بعد</span>';
  const accView = ac.view === 'products' ? 'products' : 'orders';
  const productIssues = orderProducts(orders).filter((g) => g.issues.length).length;
  $('#view').innerHTML =
    '<section class="accounting-page">' +
      '<div class="page-heading accounting-heading"><div><span class="eyebrow">مساحة العمل <b>／</b> التقارير المالية</span><h1>المحاسبة</h1><p>احسب تكلفة المنتجات والرسوم وصافي الربح من ملفات سلة ورواء.</p></div>' +
      '<div class="accounting-actions"><button class="big green accounting-print" data-act="accounting-excel">تصدير Excel (القالب الشهري)</button><button class="big accounting-print" data-act="accounting-print">تصدير التقرير PDF</button></div></div>' +
      '<div class="accounting-kpis">' +
        '<article class="metric-card"><span>إجمالي المبيعات</span><strong>' + accountingMoney(revenue) + '</strong><small>' + orders.length + ' فاتورة مستوردة</small></article>' +
        '<article class="metric-card"><span>تكلفة المنتجات المعروفة</span><strong>' + accountingMoney(costKnown) + '</strong><small>' + catalog.length + ' منتج/خيار في الكتالوج</small></article>' +
        '<article class="metric-card metric-accent"><span>صافي الربح المحسوب</span><strong>' + accountingMoney(profit) + '</strong><small>من ' + profitOrders.length + ' فاتورة مكتملة</small></article>' +
        '<article class="metric-card ' + (flagged ? 'metric-warn' : '') + '"><span>تحتاج مراجعة</span><strong>' + flagged + '</strong><small>' + conflictProducts + ' تعارض SKU في الكتالوج · ' + unknownProducts + ' تكلفة غير مسجلة</small></article>' +
      '</div>' +
      paymentSummary(orders) +
      '<section class="accounting-imports">' +
        '<article class="accounting-import-card"><span class="accounting-step">01 · ملف رواء</span><h2>استيراد تقرير الفواتير</h2><p>اقرأ بيانات الفواتير من رواء؛ تُقرأ طريقة الدفع من فواتير سلة حسب قالبك.</p><label class="accounting-upload">اختيار ملف CSV / Excel<input type="file" id="fAccountingCsv" accept=".csv,.xlsx,.xls" hidden></label></article>' +
        '<article class="accounting-import-card"><span class="accounting-step">02 · فواتير سلة</span><h2>استيراد ملف PDF</h2><p>اقرأ الفواتير متعددة الصفحات وطابق أسماء المنتجات مع كتالوج التكاليف.</p><label class="accounting-upload">اختيار ملف PDF<input type="file" id="fAccountingPdf" accept=".pdf,application/pdf" hidden></label></article>' +
        '<article class="accounting-import-card"><span class="accounting-step">03 · كتالوج المنتجات</span><h2>حفظ التكاليف على جهازك</h2><p>استورد simpleProducts وvariableProducts؛ ستبقى البيانات محلياً في هذا الجهاز.</p><label class="accounting-upload">استيراد CSV / Excel<input type="file" id="fAccountingCatalog" accept=".csv,.xlsx,.xls" multiple hidden></label></article>' +
      '</section>' +
      (catalog.length ? '' : '<div class="accounting-catalog-hint">التكاليف غير ظاهرة؟ استورد ملفي simpleProducts وvariableProducts من الخطوة 03. المنتجات بتكلفة صفر أو بلا تكلفة ستبقى فارغة.</div>') +
      '<div class="accounting-source-list">' + sourceSummary + (orders.length || catalog.length ? '<button class="accounting-clear-all" data-act="accounting-clear-all">مسح كل البيانات المستوردة</button>' : '') + '</div>' +
      // الطلبات والمنتجات: وحدة تنعرض في كل مرة عشان ما تدفن وحدة الثانية في الجوال (الطباعة فيها الطلبات دايماً)
      '<div class="chips accounting-view-tabs"><button data-acc-view="orders" class="' + (accView === 'orders' ? 'on' : '') + '">سجل الفواتير (' + orders.length + ')</button>' +
      '<button data-acc-view="products" class="' + (accView === 'products' ? 'on' : '') + '">منتجات الطلبات' + (productIssues ? ' · ' + productIssues + ' فيها مشكلة' : '') + '</button></div>' +
      (accView === 'products' ? accountingProductsPanel(orders) : '') +
      (skuNotes.size ? '<section class="accounting-issues"><div><h2>ملاحظات SKU والمطابقة</h2><p>راجِع الاختلافات قبل اعتماد صافي الربح.</p></div><ul>' + notes + '</ul></section>' : '') +
      '<section class="accounting-table-panel' + (accView === 'orders' ? '' : ' screen-hidden') + '">' +
        '<div class="panel-heading"><div><h2>سجل الفواتير</h2><span>' + filtered.length + ' نتيجة · ' + flagged + ' تحتاج مراجعة</span></div><div class="accounting-toolbar"><input id="accountingQ" value="' + esc(ac.query || '') + '" placeholder="ابحث برقم الفاتورة أو المنتج"><button data-accounting-filter="all" class="' + (ac.filter === 'all' ? 'on' : '') + '">الكل</button><button data-accounting-filter="review" class="' + (ac.filter === 'review' ? 'on' : '') + '">تحتاج مراجعة</button></div></div>' +
        '<div class="accounting-table-wrap"><table class="accounting-table"><thead><tr><th>رقم الطلب</th><th>طريقة الدفع</th><th>قيمة الطلب الإجمالية</th><th>تكلفة الطلب</th><th>رسوم الدفع</th><th>رسوم الشحن</th><th>صافي الربح بعد جميع الرسوم</th><th>هامش الربح %</th><th>الحالة / الملاحظات</th><th>إجراء</th></tr></thead><tbody>' +
        (rows || '<tr><td colspan="10" class="accounting-empty">استورد ملف رواء أو فواتير سلة لعرض التقرير.</td></tr>') +
        '</tbody></table></div>' +
        (filtered.length > shown.length ? '<div class="hint accounting-limit">يعرض أول ' + shown.length + ' من ' + filtered.length + ' فاتورة. استخدم البحث لتحديد النتائج.</div>' : '') +
      '</section>' +
      '<div class="accounting-print-footer">تم إعداد التقرير بواسطة جارد · ' + esc(new Date().toLocaleDateString('ar-SA')) + '</div>' +
    '</section>';
  $('#fAccountingCsv').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importAccountingCsv(f); };
  $('#fAccountingPdf').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importAccountingPdf(f); };
  $('#fAccountingCatalog').onchange = (e) => { const files = [...e.target.files]; e.target.value = ''; if (files.length) importAccountingCatalog(files); };
}

async function importAccountingCsv(file) {
  try {
    busy('جاري قراءة كشف الفواتير…');
    const rows = readSheet(await file.arrayBuffer());
    const imported = parseRoaaInvoices(rows, S.accounting.catalog || []);
    if (!imported.length) { busy(); alert('لم أجد فواتير صالحة في الملف.'); return; }
    S.accounting.orders = accountingMergeOrders(S.accounting.orders, imported);
    S.accounting.sources.csv = { label: 'رواء CSV', count: imported.length, date: new Date().toLocaleString('ar-SA') };
    save(true);
    busy(); render();
    toast('تم استيراد ' + imported.length + ' فاتورة من رواء');
  } catch (e) {
    busy();
    alert('تعذّر قراءة كشف الفواتير: ' + (e && e.message ? e.message : e));
  }
}

async function importAccountingPdf(file) {
  try {
    busy('جاري قراءة صفحات الفواتير…');
    const pages = await readPdf(await file.arrayBuffer());
    const imported = parseSallaInvoicePages(pages, S.accounting.catalog || []);
    if (!imported.length) { busy(); alert('لم أجد فواتير ببيانات منتجات قابلة للقراءة في هذا الملف.'); return; }
    S.accounting.orders = accountingMergeOrders(S.accounting.orders, imported);
    S.accounting.sources.pdf = { label: 'سلة PDF', count: imported.length, date: new Date().toLocaleString('ar-SA') };
    save(true);
    busy(); render();
    toast('تم استيراد ' + imported.length + ' فاتورة من سلة');
  } catch (e) {
    busy();
    alert('تعذّرت قراءة فواتير PDF: ' + (e && e.message ? e.message : e));
  }
}

async function importAccountingCatalog(files) {
  try {
    busy('جاري قراءة كتالوج المنتجات…');
    let incoming = [];
    for (const file of files) {
      const rows = readSheet(await file.arrayBuffer());
      incoming = mergeCostCatalog(incoming, parseCostCatalogRows(rows));
    }
    if (!incoming.length) { busy(); alert('لم أجد SKU وتكلفة في الملفات المحددة.'); return; }
    S.accounting.catalog = mergeCostCatalog(S.accounting.catalog, incoming);
    refreshAccountingCatalog();
    S.accounting.sources.catalog = { label: 'كتالوج المنتجات', count: S.accounting.catalog.length, date: new Date().toLocaleString('ar-SA') };
    save(true);
    busy(); render();
    toast('تم حفظ ' + incoming.length + ' منتج/خيار محلياً');
  } catch (e) {
    busy();
    alert('تعذّرت قراءة كتالوج المنتجات: ' + (e && e.message ? e.message : e));
  }
}

function viewSettings() {
  const im = S.meta.import;
  $('#view').innerHTML = `
    <h1>الإعدادات</h1>
    <div class="sec">
      <h3>المظهر</h3>
      <div class="chips theme-pick">${THEMES.map(([k, t]) => `<button class="${themePref() === k ? 'on' : ''}" data-act="theme-set" data-theme="${k}">${t}</button>`).join('')}</div>
    </div>
    <div class="sec">
      <h3>استيراد منتجات سلة</h3>
      <div class="hint">ارفع ملف Excel اللي تصدّره من سلة. التحديث يحافظ على الكميات المعدودة والملاحظات.</div>
      <label class="big green" style="cursor:pointer">${icon('upload')} استيراد ملف المنتجات<input type="file" id="fSalla" accept=".xlsx,.xls" hidden></label>
      ${im ? `<div class="hint">آخر استيراد: ${esc(im.date)} • ${im.count} صنف${im.dup ? ` • ${im.dup} سطر مكرر` : ''}</div>` : ''}
      ${im && im.both && im.both.length ? `<div class="note">⚠️ هذي الأرقام موجودة تحت D وتحت B معاً: ${esc(im.both.join('، '))}. التطبيق بيسألك أي واحد تقصد وقت المسح.</div>` : ''}
    </div>
    ${cloudSection()}
    <div class="sec">
      <h3>نسخة احتياطية</h3>
      <div class="hint">انقل بياناتك بين الجوال والكمبيوتر: الأصناف والكميات المعدودة والطلبات والفواتير.</div>
      <button class="big" data-act="backup-export">${icon('upload')} تصدير نسخة احتياطية</button>
      <label class="big" style="cursor:pointer">${icon('download')} استيراد نسخة احتياطية<input type="file" id="fBackup" accept=".json,application/json" hidden></label>
    </div>
    <div class="sec">
      <h3>الجرد</h3>
      <button class="ghost" data-act="reset-counts">تصفير كل الكميات المعدودة</button>
    </div>
    <div class="sec">
      <h3>حذف كل البيانات</h3>
      <button class="red" data-act="wipe">حذف الأصناف والطلبات والفواتير</button>
    </div>
    <div class="hint">جارد 1.1 • ${cloud.user ? 'بياناتك على جهازك وفي حسابك السحابي.' : 'كل البيانات محفوظة على جهازك فقط.'}</div>`;
  $('#fSalla').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importSalla(f); };
  $('#fBackup').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importBackup(f); };
  showImgSync();
}

async function exportBackup() {
  try {
    busy('جاري تجهيز النسخة الاحتياطية…');
    await new Promise((r) => setTimeout(r, 50));
    const images = {};
    for (const d of S.docs) {
      if (d.type === 'order') { const im = await dbGet('img:' + d.id); if (im) images[d.id] = im; }
    }
    for (const e of S.expenses) if (e.hasImg) { const im = await dbGet('img:' + e.id); if (im) images[e.id] = im; }
    const data = { app: 'guard', v: 1, date: new Date().toISOString(), state: stateData(), images };
    await saveAndShare(`guard-backup-${new Date().toISOString().slice(0, 10)}.json`, strToB64(JSON.stringify(data)), 'نسخة جارد الاحتياطية');
  } catch (e) {
    alert('تعذّر تصدير النسخة: ' + (e && e.message ? e.message : e));
  } finally { busy(); }
}

async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch (e) { alert('هذا الملف مو نسخة احتياطية صالحة.'); return; }
  if (!data || data.app !== 'guard' || !data.state) { alert('هذا الملف مو نسخة احتياطية من جارد.'); return; }
  const st = data.state;
  if (!confirm(`استيراد النسخة يستبدل كل البيانات الحالية.\nالنسخة فيها ${(st.items || []).length} صنف و${(st.docs || []).length} طلب/فاتورة.${cloudWarn()} تكمّل؟`)) return;
  try {
    busy('جاري الاستيراد…');
    loadState(st);
    for (const [id, img] of Object.entries(data.images || {})) await dbSet('img:' + id, img);
    buildIndex();
    save(true);
    busy();
    render();
    toast('تم استيراد النسخة الاحتياطية');
  } catch (e) {
    busy();
    alert('تعذّر الاستيراد: ' + (e && e.message ? e.message : e));
  }
}

async function importSalla(file) {
  try {
    busy('جاري قراءة ملف المنتجات…');
    await new Promise((r) => setTimeout(r, 50));
    const rows = readSheet(await file.arrayBuffer());
    const { items, dupCount } = parseSallaRows(rows);
    busy();
    if (!items.length) { alert('ما لقيت أصناف فيها رمز SKU في الملف.'); return; }
    const old = new Map(S.items.map((i) => [i.sku, i]));
    const fresh = new Set(items.map((i) => i.sku));
    for (const it of items) {
      const o = old.get(it.sku);
      if (o) { it.counted = o.counted; it.note = o.note; it.t = o.t; }
    }
    for (const o of S.items) if (o.custom && !fresh.has(o.sku)) items.push(o);
    S.items = items;
    buildIndex();
    const both = [...numIndex.entries()].filter(([, v]) => v.length > 1).map(([k]) => k);
    S.meta.import = { date: new Date().toLocaleString('ar-SA'), count: items.length, dup: dupCount, both };
    save(true);
    render();
    toast(`تم استيراد ${items.length} صنف`);
  } catch (e) {
    busy();
    alert('تعذّر قراءة الملف: ' + (e && e.message ? e.message : e));
  }
}

/* ================= المسح بالكاميرا ================= */
async function beginScan(mode, doc) {
  if (scan) return;
  unlockAudio();
  scan = { mode, doc, seen: new Map(), history: [], lock: false, ov: null, last: null, multDone: false };
  const ok = await startScanner(onRaw);
  if (!ok) { scan = null; return; }
  scan.kb = !isNative() && !webCameraOn();
  const ov = document.createElement('div');
  ov.className = 'scan-ov barcode-scanner-modal' + (scan.kb ? ' web' : '');
  const title = mode === 'inv' ? 'مسح الجرد' : mode === 'find' ? 'امسح باركود الطلب' : (doc.type === 'order' ? 'طلب #' : 'فاتورة ') + (doc.number || '');
  ov.innerHTML = `
    <div class="scan-top"><button data-act="stop-scan">✕ إنهاء</button><div>${esc(title)}</div></div>
    <div class="scan-mid"><div id="flash" class="flash"></div></div>
    <div class="scan-panel">
      <div id="scMsg" class="sc-msg">وجّه الكاميرا على الباركود</div>
      <div id="scSub" class="sc-sub">ارفع الكاميرا لحظة بين كل مسحة لنفس الصنف، أو استخدم زر ＋</div>
      ${scan.kb ? '<div class="kb"><input id="kbIn" placeholder="امسح بقارئ USB أو اكتب الكود ثم Enter" autocomplete="off"><button data-act="kb-go">إدخال</button></div>' : ''}
      <div id="scList" class="sc-list"></div>
      ${mode === 'inv' ? '<div class="mult"><span>ضرب آخر صنف:</span>' + [2, 3, 4, 5, 6].map((n) => `<button data-act="mult" data-n="${n}" disabled>×${n}</button>`).join('') + '</div>' : ''}
      <div class="sc-actions">${mode === 'find' ? '' : '<button data-act="sc-undo">↩ تراجع</button>'}</div>
    </div>`;
  document.body.appendChild(ov);
  scan.ov = ov;
  if (scan.kb) {
    const inp = $('#kbIn', ov);
    const submit = () => { const v = inp.value.trim(); inp.value = ''; if (v) onRaw(v); inp.focus(); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
    inp.addEventListener('blur', () => setTimeout(() => { if (scan && scan.kb && !document.querySelector('.modal')) inp.focus(); }, 150));
    scan.kbSubmit = submit;
    inp.focus();
  }
  if (mode === 'doc') refreshDocList();
}

async function endScan() {
  if (!scan) return;
  const ov = scan.ov;
  scan = null;
  await stopScanner();
  if (ov) ov.remove();
  document.querySelectorAll('.modal').forEach((m) => m.remove());
  save(true);
  render();
}

function setMsg(msg, sub, cls) {
  if (!scan || !scan.ov) return;
  const m = $('#scMsg', scan.ov);
  m.textContent = msg;
  m.className = 'sc-msg ' + (cls || '');
  if (sub !== undefined) $('#scSub', scan.ov).textContent = sub;
  const f = $('#flash', scan.ov);
  f.className = 'flash ' + (cls || '');
  clearTimeout(setMsg.t);
  setMsg.t = setTimeout(() => { if (f) f.className = 'flash'; }, 700);
}

function refreshDocList() {
  if (!scan || !scan.ov || scan.mode !== 'doc') return;
  const d = scan.doc;
  $('#scList', scan.ov).innerHTML = d.lines.map((l) => {
    const it = invItemByCode(l.code);
    const nm = d.type === 'order' ? (it ? it.name : l.code) : (l.name || l.code);
    return `<div class="sc-line ${l.got > l.need ? 'over' : l.got === l.need ? 'done' : ''}"><span>${esc(nm)}</span><b>${l.got}/${l.need}</b></div>`;
  }).join('');
}

function onRaw(raw) {
  if (!scan || !scan.ov || scan.lock) return;
  const now = Date.now();
  const key = normSku(raw);
  const last = scan.seen.get(key) || 0;
  scan.seen.set(key, now);
  if (now - last < (scan.kb ? 120 : COOL)) return;
  if (scan.mode === 'inv') invScan(raw);
  else if (scan.mode === 'doc') docScan(raw);
  else findScan(raw);
}

function invScan(raw) {
  const r = resolveScan(raw, itemMap, numIndex);
  if (r.status === 'found') return countItem(itemMap.get(r.sku));
  if (r.status === 'ambiguous') return askAmbiguous(r, raw);
  return askNew(r, raw);
}

function feedback(it, pre) {
  const c = it.counted, e = it.expected;
  const p = pre ? pre + ' → ' : '';
  if (c === e) { sounds.itemDone(); setMsg(it.name, `${p}معدود ${c} من ${e} ✓ اكتمل`, 'ok'); }
  else if (c > e) { sounds.warn(); setMsg(it.name, `${p}زيادة: المعدود ${c} والنظام ${e}`, 'warn'); }
  else { sounds.scan(); setMsg(it.name, `${p}معدود ${c} من ${e}`, 'ok'); }
}

function countItem(it) {
  const prev = it.counted;
  addCount(it, 1);
  scan.history.push({ sku: it.sku, prev });
  scan.last = it.sku;
  scan.multDone = false;
  feedback(it);
  updateMult();
}

// ×n: آخر مسحة تصير n قطع بدل قطعة وحدة (مرة وحدة). أي مسحة بعدها تزيد واحد بس.
function multiplyLast(n) {
  if (!scan || scan.mode !== 'inv' || !scan.last || scan.multDone) return;
  const it = itemMap.get(scan.last);
  if (!it || it.counted < 1) return;
  const prev = it.counted;
  it.counted = prev + n - 1;
  it.t = true;
  save();
  scan.history.push({ sku: it.sku, prev });
  scan.multDone = true;
  feedback(it, `×${n}`);
  updateMult();
}

function updateMult() {
  if (!scan || !scan.ov) return;
  scan.ov.querySelectorAll('.mult button').forEach((b) => { b.disabled = !scan.last || scan.multDone; });
}

function lockPrompt(html, setup) {
  scan.lock = true;
  sounds.warn();
  const m = modal(html);
  const done = () => { m.remove(); if (scan) { scan.lock = false; scan.seen.forEach((v, k) => scan.seen.set(k, Date.now())); } };
  setup(m, done);
}

function askAmbiguous(r, raw) {
  const a = r.cands.map((s) => itemMap.get(s));
  lockPrompt(`<h3>الرقم ${esc(r.number)} موجود تحت أكثر من حرف</h3><div class="hint">أي صنف تقصد؟</div>
    ${a.map((it, i) => `<button class="big" data-c="${i}" style="text-align:right">${esc(it.sku)} — ${esc(it.name)}<br><small>النظام: ${it.expected} • المعدود: ${it.counted}</small></button>`).join('')}
    <button class="ghost" id="amb_x">تجاهل</button>`, (m, done) => {
    m.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => { const it = a[+b.dataset.c]; done(); countItem(it); }));
    $('#amb_x', m).onclick = done;
  });
}

function askNew(r, raw) {
  let letter = r.letter ? r.letter : '';
  const need6 = r.number.length === 6;
  lockPrompt(`<h3>باركود جديد</h3><div class="hint">الرقم <b>${esc(r.raw)}</b> مو موجود في الأصناف.</div>
    ${need6 ? `<div class="pick"><button data-l="d">D</button><button data-l="b">B</button></div>` : ''}
    <label>اسم الصنف<input id="n_name" placeholder="اكتب الاسم"></label>
    <div class="btns"><button class="big green" id="n_ok">إضافة وعدّ</button><button class="ghost" id="n_x">تجاهل</button></div>`, (m, done) => {
    const paint = () => m.querySelectorAll('[data-l]').forEach((b) => b.classList.toggle('on', b.dataset.l === letter));
    m.querySelectorAll('[data-l]').forEach((b) => (b.onclick = () => { letter = b.dataset.l; paint(); }));
    paint();
    $('#n_x', m).onclick = done;
    $('#n_ok', m).onclick = () => {
      if (need6 && !letter) { toast('اختر D أو B'); return; }
      const name = $('#n_name', m).value.trim() || 'صنف جديد ' + r.number;
      const sku = need6 ? letter + r.number : normSku(r.raw);
      if (!itemMap.has(sku)) {
        S.items.push({ sku, name, expected: 0, counted: 0, note: '', dup: false, custom: true, t: true });
        buildIndex();
      }
      done();
      countItem(itemMap.get(sku));
    };
    setTimeout(() => $('#n_name', m).focus(), 100);
  });
}

function docScan(raw) {
  const d = scan.doc;
  const m = matchLine(raw, d.lines);
  if (!m) {
    sounds.error();
    setMsg('✗ ليست من هذا ' + (d.type === 'order' ? 'الطلب' : 'الفاتورة'), `الباركود: ${String(raw).trim()}`, 'bad');
    return;
  }
  const l = d.lines[m.index];
  const it = invItemByCode(l.code);
  const nm = d.type === 'order' ? (it ? it.name : l.code) : (l.name || l.code);
  if (m.over) {
    sounds.error();
    setMsg('✗ زيادة: ' + nm, `اكتملت الكمية (${l.need}) — لا تحط قطعة زيادة`, 'bad');
    return;
  }
  l.got++;
  scan.history.push(m.index);
  const all = docComplete(d);
  if (all) { sounds.allDone(); setMsg('✓ اكتمل ' + (d.type === 'order' ? 'الطلب' : 'استلام الفاتورة'), 'كل الأصناف مطابقة. اضغط إنهاء.', 'ok'); }
  else if (l.got === l.need) { sounds.itemDone(); setMsg('✓ ' + nm, `اكتمل: ${l.got} من ${l.need}`, 'ok'); }
  else { sounds.scan(); setMsg(nm, `${l.got} من ${l.need}`, 'ok'); }
  save();
  refreshDocList();
}

async function findScan(raw) {
  const n = String(raw).replace(/\D/g, '');
  const d = S.docs.find((x) => x.type === 'order' && x.number === n);
  if (!d) { sounds.error(); setMsg('✗ ما لقيت هذا الطلب', 'ارفع ملف PDF الطلبات أول', 'bad'); return; }
  sounds.itemDone();
  await endScan();
  S.tab = 'orders';
  S.openDoc = d.id;
  render();
  beginScan('doc', d);
}

function undo() {
  if (!scan || !scan.history.length) return;
  const h = scan.history.pop();
  if (scan.mode === 'inv') {
    const it = itemMap.get(h.sku);
    if (it) {
      it.counted = h.prev;
      it.t = true;
      save();
      scan.last = it.sku;
      scan.multDone = false;
      updateMult();
      setMsg('تراجع: ' + it.name, `المعدود ${it.counted}`, 'warn');
    }
  } else {
    const l = scan.doc.lines[h];
    if (l && l.got > 0) { l.got--; save(); refreshDocList(); setMsg('تراجع', `${l.got} من ${l.need}`, 'warn'); }
  }
}

/* ================= الأحداث ================= */
document.addEventListener('click', async (e) => {
  const tabBtn = e.target.closest('[data-tab]');
  if (tabBtn) {
    const tab = tabBtn.dataset.tab, then = tabBtn.dataset.then;
    // data-then: إجراء يشتغل بعد فتح القسم (مثل «دين جديد» من الواجهة)
    navigate(() => { S.tab = tab; S.openDoc = null; S.openDebt = null; }, then ? () => { const b = document.querySelector(`#view [data-act="${then}"]`); if (b) b.click(); } : null);
    return;
  }
  const af = e.target.closest('[data-accounting-filter]');
  if (af) { S.accounting.filter = af.dataset.accountingFilter; viewAccounting(); return; }
  const av = e.target.closest('[data-acc-view]');
  if (av) { S.accounting.view = av.dataset.accView; viewAccounting(); return; }
  const pf = e.target.closest('[data-prod-filter]');
  if (pf) { S.accounting.prodFilter = pf.dataset.prodFilter; viewAccounting(); return; }
  const f = e.target.closest('[data-filter]');
  if (f) { S.filter = f.dataset.filter; viewInv(); return; }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const rowSku = el.closest('[data-sku]') && el.closest('[data-sku]').dataset.sku;
  const doc = S.openDoc ? docById(S.openDoc) : null;
  const li = el.closest('[data-i]') ? +el.closest('[data-i]').dataset.i : null;
  const qi = el.closest('[data-qi]') ? +el.closest('[data-qi]').dataset.qi : null;

  switch (act) {
    case 'close-modal': el.closest('.modal').remove(); break;
    case 'menu': $('#app').classList.toggle('menu-open'); break;
    case 'theme-toggle': applyTheme(isDark() ? 'light' : 'dark'); render(); break;
    case 'theme-set': applyTheme(el.dataset.theme); render(); break;
    case 'side-toggle': {
      const mini = document.documentElement.classList.toggle('side-mini');
      try { localStorage.setItem('guard-side-mini', mini ? '1' : ''); } catch (err) { /* وضع التصفح الخاص */ }
      break;
    }
    case 'scan-inv':
      if (!S.items.length) { toast('استورد ملف المنتجات أول من الإعدادات'); break; }
      beginScan('inv'); break;
    case 'inc': { const it = itemMap.get(rowSku); if (it) { addCount(it, 1); renderList(); } break; }
    case 'dec': { const it = itemMap.get(rowSku); if (it) { addCount(it, -1); renderList(); } break; }
    case 'edit': editItem(rowSku); break;
    case 'export':
      try { busy('جاري تجهيز الملف…'); await exportCount(S.items); } catch (err) { alert('تعذّر التصدير: ' + (err.message || err)); } finally { busy(); }
      break;
    case 'open-doc': { const id = el.closest('[data-id]').dataset.id; navigate(() => { S.openDoc = id; }); break; }
    case 'del-doc': {
      const id = el.closest('[data-id]').dataset.id;
      if (confirm('حذف هذا من القائمة؟')) { S.docs = S.docs.filter((d) => d.id !== id); dbDel('img:' + id); save(true); render(); }
      break;
    }
    case 'back-docs': navigate(() => { S.openDoc = null; }); break;
    case 'find-order': beginScan('find'); break;
    case 'scan-doc': if (doc) beginScan('doc', doc); break;
    case 'show-img': if (doc) showImg(doc); break;
    case 'add-line': if (doc) editLine(doc, null); break;
    case 'edit-line': if (doc && li !== null) editLine(doc, li); break;
    case 'line-inc': if (doc && li !== null) { doc.lines[li].got++; save(); viewDoc(); } break;
    case 'line-dec': if (doc && li !== null && doc.lines[li].got > 0) { doc.lines[li].got--; save(); viewDoc(); } break;
    case 'lc-add': if (doc) { docCost(doc).extras.push({ name: el.dataset.name === 'أخرى' ? '' : el.dataset.name, amount: '' }); S.costOpen = true; save(true); viewDoc(); const a = document.querySelectorAll('.cost-x .lc-amt'); if (a.length) a[a.length - 1].focus(); } break;
    case 'lc-del': if (doc) { docCost(doc).extras.splice(+el.closest('.cost-x').dataset.x, 1); save(true); viewDoc(); } break;
    case 'new-debt': {
      S.meta.debtSeq = (S.meta.debtSeq || 0) + 1;
      const d = { id: uid(), no: 'D-' + String(S.meta.debtSeq).padStart(4, '0'), customer: '', lines: [{ sku: '', name: '', qty: 1, price: '' }], due: '', done: false, created: Date.now() };
      S.debts.unshift(d); save(true); navigate(() => { S.openDebt = d.id; }); break;
    }
    case 'open-debt': navigate(() => { S.openDebt = el.closest('[data-id]').dataset.id; }); break;
    case 'back-debts': navigate(() => { S.openDebt = null; }); break;
    case 'del-debt': if (confirm('حذف فاتورة الدين؟')) { S.debts = S.debts.filter((x) => x.id !== el.closest('[data-id]').dataset.id); save(true); viewDebts(); } break;
    case 'debt-line-add': { const d = debtById(S.openDebt); d.lines.push({ sku: '', name: '', qty: 1, price: '' }); save(true); viewDebts(); const f = document.querySelectorAll('.debt-line [data-lf="sku"]'); f[f.length - 1].focus(); break; }
    case 'debt-line-del': { const d = debtById(S.openDebt); d.lines.splice(+el.closest('.debt-line').dataset.l, 1); save(true); viewDebts(); break; }
    case 'debt-pdf': debtPdf(debtById(S.openDebt)); break;
    case 'sum-month': S.sumMonth = el.dataset.m; viewSummary(); break;
    case 'exp-new': newExpense(); break;
    case 'img-upload': {
      if (!cloud.user) { toast('سجّل دخولك أول'); break; }
      if (navigator.onLine === false) { toast('ما فيه إنترنت'); break; }
      await uploadImages();
      toast(uploadImages.error ? 'ما قدرت أرفع: ' + uploadImages.error : 'تم، الصور مرفوعة');
      break;
    }
    case 'exp-open': { const e = S.expenses.find((x) => x.id === el.closest('[data-id]').dataset.id); if (e) openExpense(e); break; }
    case 'exp-del': {
      const id = el.closest('[data-id]').dataset.id, e = S.expenses.find((x) => x.id === id);
      if (!e || !confirm('حذف هذا المصروف؟' + (e.stockSku ? ' الكمية بترجع للمخزون.' : ''))) break;
      const it = e.stockSku && itemMap.get(e.stockSku);
      if (it) it.expected += e.qty; // نرجع اللي نقصناه
      // shortcut: لو الحذف بدون نت تبقى الصورة في السحابة بدون مصروف، تنحذف لو احتجنا مساحة
      if (e.imgCloud && cloudImages()) cloudImages().del(id).catch(() => {});
      S.expenses = S.expenses.filter((x) => x !== e); dbDel('img:' + id); save(true); viewExpenses();
      break;
    }
    case 'reset-doc': if (doc && confirm('تصفير المسح لهذا الملف؟')) { doc.lines.forEach((l) => (l.got = 0)); save(true); viewDoc(); } break;
    case 'q-add': {
      const it = itemMap.get(rowSku);
      if (it) {
        const q = S.queue.find((x) => x.sku === it.sku);
        if (q) q.copies++; else S.queue.push({ sku: it.sku, name: it.name, copies: 1 });
        S.lq = ''; save(); viewLabels();
      }
      break;
    }
    case 'q-inc': S.queue[qi].copies++; save(); viewLabels(); break;
    case 'q-dec': S.queue[qi].copies = Math.max(1, S.queue[qi].copies - 1); save(); viewLabels(); break;
    case 'q-del': S.queue.splice(qi, 1); save(); viewLabels(); break;
    case 'q-clear': S.queue = []; save(); viewLabels(); break;
    case 'make-pdf':
      try {
        busy('جاري إنشاء ملف الملصقات…');
        await new Promise((r) => setTimeout(r, 50));
        const b64 = await buildLabelsPdf(S.queue);
        await saveAndShare('guard-labels.pdf', b64, 'ملصقات الباركود');
      } catch (err) { alert('تعذّر إنشاء الملف: ' + (err.message || err)); } finally { busy(); }
      break;
    case 'make-png':
      try {
        busy('جاري إنشاء الصور…');
        await new Promise((r) => setTimeout(r, 50));
        const files = await buildLabelPngs(S.queue);
        await saveAndShareMany(files, 'ملصقات الباركود');
      } catch (err) { alert('تعذّر إنشاء الصور: ' + (err.message || err)); } finally { busy(); }
      break;
    case 'merge-lines': {
      const d = docById(S.openDoc);
      if (!d) break;
      const n = d.lines.length;
      d.lines = mergeInvoiceLines(d.lines); save(true); render();
      toast('دمجت ' + (n - d.lines.length) + ' سطر مكرر');
      break;
    }
    case 'session-new': newSession(); break;
    case 'session-list': sessionList(); break;
    case 'session-open': el.closest('.modal').remove(); openSession(el.dataset.id); break;
    case 'session-export': {
      const x = S.sessions.find((s) => s.id === el.dataset.id);
      if (!x) break;
      try { busy('جاري تجهيز الملف…'); await exportCount(restore(S.items.map((i) => ({ ...i })), x.rows), dayOf(x.created)); } catch (err) { alert('تعذّر التصدير: ' + (err.message || err)); } finally { busy(); }
      break;
    }
    case 'session-del': {
      const x = S.sessions.find((s) => s.id === el.dataset.id);
      if (!x || !confirm('حذف جلسة "' + x.name + '"؟' + cloudWarn() + ' ما يمكن التراجع.')) break;
      S.sessions = S.sessions.filter((s) => s.id !== x.id); save(true);
      el.closest('.modal').remove(); render(); sessionList(); toast('انحذفت الجلسة');
      break;
    }
    case 'reset-counts':
      if (confirm('تصفير كل الكميات المعدودة؟')) { S.items.forEach((i) => { i.counted = 0; i.t = false; }); save(true); toast('تم التصفير'); }
      break;
    case 'wipe':
      if (confirm('حذف كل الأصناف والطلبات والفواتير؟' + cloudWarn() + ' ما يمكن التراجع.')) {
        S.docs.forEach((d) => dbDel('img:' + d.id));
        S.items = []; S.sessions = []; S.docs = []; S.meta = {}; S.queue = []; S.accounting = { catalog: [], orders: [], sources: {}, filter: 'all', query: '', roaaPaymentCleared: true }; buildIndex(); save(true); render(); toast('تم الحذف');
      }
      break;
    case 'stop-scan': endScan(); break;
    case 'sc-undo': undo(); break;
    case 'mult': multiplyLast(+el.dataset.n); break;
    case 'kb-go': if (scan && scan.kbSubmit) scan.kbSubmit(); break;
    case 'accounting-edit': editAccountingOrder(el.dataset.orderId); break;
    case 'product-edit': editAccountingProduct(el.dataset.key); break;
    case 'accounting-remove-source': removeAccountingSource(el.dataset.sourceKey); break;
    case 'accounting-clear-all': clearAccountingData(); break;
    case 'accounting-excel':
      try {
        busy('جاري تجهيز تقرير الشهر…');
        await exportMonthlyReport(accountingOrders().map((o) => ({ orderNo: o.orderNo, payment: accountingPaymentLabel(o.paymentMethod), revenue: o.revenue, cost: o.cost, shipping: o.shipping })));
      } catch (err) { alert('تعذّر التصدير: ' + (err.message || err)); } finally { busy(); }
      break;
    case 'accounting-print':
      S.accounting.printing = true; render();
      document.body.classList.add('printing-accounting');
      window.addEventListener('afterprint', () => { document.body.classList.remove('printing-accounting'); S.accounting.printing = false; render(); }, { once: true });
      window.print();
      setTimeout(() => { document.body.classList.remove('printing-accounting'); S.accounting.printing = false; render(); }, 3000);
      break;
    case 'backup-export': exportBackup(); break;
    case 'cloud-login': cloudLogin(false); break;
    case 'staff-add': if (navigator.onLine === false) toast('ما فيه إنترنت'); else addStaff(); break;
    case 'staff-del': {
      const u = el.dataset.uid, e = (cloud.shop && cloud.shop.emails && cloud.shop.emails[u]) || u;
      if (!confirm(`تشيل ${e} من المحل؟ ما يقدر يشوف بيانات المحل بعدها.`)) break;
      try { await cloud.api.removeStaff(cloud.root, u); cloud.shop = await cloud.api.getShop(cloud.root); render(); } catch (err) { alert('ما قدرت أشيله: ' + cloud.api.errorText(err)); }
      break;
    }
    case 'cloud-signup': cloudLogin(true); break;
    case 'cloud-logout':
      if (confirm('تسجيل الخروج؟ بياناتك تبقى على هذا الجهاز وتوقف المزامنة.')) { try { await cloud.api.logout(); } catch (err) { alert('تعذّر تسجيل الخروج: ' + cloud.api.errorText(err)); } }
      break;
    case 'cloud-backup': {
      const b = await dbGet('pre-sync');
      if (!b) { toast('ما فيه نسخة محفوظة على هذا الجهاز'); break; }
      try { await saveAndShare('guard-before-sync.json', strToB64(b), 'نسخة جارد قبل المزامنة'); } catch (err) { alert('تعذّر تصدير النسخة: ' + (err.message || err)); }
      break;
    }
  }
});

document.addEventListener('input', (e) => {
  if (e.target.closest('.debt-form')) return debtInput(e);
  if (e.target.id === 'debt_org') { S.meta.orgName = e.target.value.trim(); save(); return; }
  if (e.target.closest('.cost')) {
    const d = docById(S.openDoc);
    if (!d) return;
    const c = docCost(d);
    if (e.target.id === 'lc_rate') c.rate = parseFloat(e.target.value) || 0;
    const row = e.target.closest('.cost-x');
    if (row) c.extras[+row.dataset.x][e.target.classList.contains('lc-name') ? 'name' : 'amount'] = e.target.value;
    save();
    renderCostTable(d);
    return;
  }
  if (e.target.id === 'q') { S.q = e.target.value; renderList(); }
  else if (e.target.id === 'lq') { S.lq = e.target.value; renderLres(); }
  else if (e.target.id === 'accountingProdQ') { S.accounting.prodQuery = e.target.value; viewAccounting(); const q = $('#accountingProdQ'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
  else if (e.target.id === 'accountingQ') { S.accounting.query = e.target.value; viewAccounting(); const q = $('#accountingQ'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
});

try {
  CapApp.addListener('backButton', () => {
    if (scan) { endScan(); return; }
    const ms = document.querySelectorAll('.modal');
    if (ms.length) { ms[ms.length - 1].remove(); return; }
    if (S.openDoc) { navigate(() => { S.openDoc = null; }); return; }
    if (S.openDebt) { navigate(() => { S.openDebt = null; }); return; }
    if (S.tab !== 'home') { navigate(() => { S.tab = 'home'; }); return; }
    CapApp.exitApp();
  });
} catch (e) {}

(async function init() {
  let cloudOn = false;
  try {
    const st = await dbGet('state');
    const base = await dbGet('sync-base');
    if (st && base) cloud.base = base;
    cloudOn = await dbGet('cloud-on');
    if (st) {
      loadState(st);
      const catalog = S.accounting.catalog || [];
      const oldOrders = S.accounting.orders || [];
      const migratedOrders = S.accounting.roaaPaymentCleared ? oldOrders : oldOrders.map((order) => order.source === 'رواء CSV' && order.paymentMethod
        ? recalculateAccountingRecord({ ...order, paymentMethod: '', paymentConflict: false }, catalog)
        : order);
      if (!S.accounting.roaaPaymentCleared) {
        S.accounting.orders = migratedOrders;
        S.accounting.roaaPaymentCleared = true;
        save(true);
      }
    }
    cloud.loaded = true;
  } catch (e) {}
  buildIndex();
  try { if (localStorage.getItem('guard-side-mini')) document.documentElement.classList.add('side-mini'); } catch (e) { /* وضع التصفح الخاص */ }
  render();
  // نجوم الخلفية خلف القائمة في الكمبيوتر بس (الجوال يوفّر البطارية)
  if (window.matchMedia('(min-width: 900px)').matches) startPlexus($('#sky'));
  if (cloudOn) loadCloud().catch(() => setCloudStatus('offline'));
  if (!isNative() && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {}); // يفتح بدون نت
})();
