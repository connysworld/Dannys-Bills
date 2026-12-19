'use strict';
{
const APP_VERSION = '1.0.0';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nf = new Intl.NumberFormat('de-AT', {style:'currency', currency:'EUR'});
const nf0 = new Intl.NumberFormat('de-AT', {style:'currency', currency:'EUR', maximumFractionDigits:0});
const eur = n => nf.format(n || 0);
const eur0 = n => (n || 0) >= 1000 ? nf0.format(n) : nf.format(n || 0);
const pdfEur = n => (n || 0).toFixed(2).replace('.', ',') + ' EUR';
const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const fmtD = s => { if (!s) return ''; const [y, m, d] = s.split('-'); return d + '.' + m + '.' + y; };
const parseAmt = s => { s = String(s ?? '').replace(/[^\d,.\-]/g, ''); if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); const n = parseFloat(s); return isFinite(n) ? Math.round(n * 100) / 100 : 0; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const MONTHS = ['Jan','Feb','Mär','Apr','Mai','Jun','Jul','Aug','Sep','Okt','Nov','Dez'];
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

let rows = [], ready = false;
let q = '', storeF = '', period = 'all', current = null, editing = null, pendingBlob = null, pendingUrl = '';
let confirmAction = null, readyFile = null, installEvt = null;

/* ---------- kleine Helfer ---------- */
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), ms); }
function open(id) { $(id).classList.add('open'); }
function close(id) { $(id).classList.remove('open'); }
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('.sheet').classList.remove('open')));
document.querySelectorAll('.sheet').forEach(s => s.addEventListener('click', e => { if (e.target === s) s.classList.remove('open'); }));
document.addEventListener('keydown', e => { if (e.key === 'Escape') { const o = [...document.querySelectorAll('.sheet.open')].pop(); if (o) o.classList.remove('open'); } });
async function busy(btn, label, fn) { const t = btn.textContent; btn.disabled = true; btn.textContent = label; try { await fn(); } catch (err) { console.error(err); toast(String(err?.message || err), 4000); } finally { btn.disabled = false; btn.textContent = t; } }

/* Foto-URLs aus dem lokalen Speicher (zwischengespeichert) */
const urlCache = new Map();
async function photoUrl(key) {
  if (!key) return '';
  if (urlCache.has(key)) return urlCache.get(key);
  const b = await DB.getPhoto(key);
  if (!b) return '';
  const u = URL.createObjectURL(b); urlCache.set(key, u); return u;
}
function dropUrl(key) { const u = urlCache.get(key); if (u) { URL.revokeObjectURL(u); urlCache.delete(key); } }
const thumbKey = id => id + '_t';

async function loadImage(blob) {
  const url = URL.createObjectURL(blob);
  try { const img = new Image(); img.src = url; await img.decode(); return img; } finally { URL.revokeObjectURL(url); }
}
async function resize(blob, max, qual) {
  const img = await loadImage(blob);
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * s)), h = Math.max(1, Math.round(img.naturalHeight * s));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
  return await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Bild konnte nicht verarbeitet werden')), 'image/jpeg', qual));
}

/* ---------- Teilen / Speichern ---------- */
function download(file) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
async function shareFile(blob, filename) {
  const file = new File([blob], filename, {type: blob.type || 'application/octet-stream'});
  if (navigator.canShare && navigator.canShare({files: [file]})) {
    try { await navigator.share({files: [file], title: filename}); return; }
    catch (e) {
      if (e?.name === 'AbortError') return;
      if (e?.name === 'NotAllowedError') { readyFile = file; $('#r-name').textContent = filename; $('#r-share').hidden = false; open('#sh-ready'); return; }
    }
  }
  download(file);
}
$('#r-share').addEventListener('click', async () => {
  const f = readyFile; if (!f) return;
  try { await navigator.share({files: [f], title: f.name}); close('#sh-ready'); }
  catch (e) { if (e?.name !== 'AbortError') { toast('Teilen nicht möglich, die Datei wird heruntergeladen.'); download(f); close('#sh-ready'); } }
});
$('#r-dl').addEventListener('click', () => { if (readyFile) download(readyFile); close('#sh-ready'); });

/* ---------- Daten ---------- */
const sorted = () => [...rows].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
const sum = list => list.reduce((s, r) => s + (Number(r.amount) || 0), 0);
const stores = () => { const m = new Map(); for (const r of rows) { const k = (r.store || '').trim(); if (k) m.set(k, (m.get(k) || 0) + 1); } return [...m.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]); };

function filtered() {
  const toks = q.toLowerCase().split(/\s+/).filter(Boolean);
  return sorted().filter(r => {
    if (storeF && (r.store || '').trim() !== storeF) return false;
    const hay = [r.store, r.items, r.note, fmtD(r.date), String(r.amount ?? '').replace('.', ',')].join(' ').toLowerCase();
    return toks.every(t => hay.includes(t));
  });
}

/* ---------- Anzeige ---------- */
function render() {
  $('#h-total').textContent = eur(sum(rows));
  $('#h-count').textContent = rows.length;
  const st = stores();
  if (storeF && !st.includes(storeF)) storeF = '';
  $('#chips').innerHTML = st.length > 1 ? ['<button class="chip" data-s="" aria-pressed="' + (!storeF) + '">Alle</button>'].concat(st.map(s => '<button class="chip" data-s="' + esc(s) + '" aria-pressed="' + (s === storeF) + '">' + esc(s) + '</button>')).join('') : '';
  $('#stores').innerHTML = st.map(s => '<option value="' + esc(s) + '">').join('');
  const list = filtered();
  $('#m-count').textContent = rows.length ? list.length + (list.length === 1 ? ' Rechnung' : ' Rechnungen') : '';
  $('#m-sum').textContent = rows.length ? 'Summe ' + eur(sum(list)) : '';
  $('#list-export').hidden = !list.length;
  if (!ready) {
    $('#list').innerHTML = '<div class="empty"><p>Rechnungen werden geladen …</p></div>';
  } else if (!rows.length) {
    $('#list').innerHTML = '<div class="empty"><h2>Noch keine Rechnungen</h2><p>Tippe unten auf „+ Rechnung“ und fotografiere deinen ersten Kassenbon.</p></div>';
  } else if (!list.length) {
    $('#list').innerHTML = '<div class="empty"><h2>Nichts gefunden</h2><p>Versuch einen anderen Suchbegriff.</p></div>';
  } else {
    $('#list').innerHTML = list.map(r => '<button class="item" data-id="' + esc(r.id) + '">' +
      (r.photoId ? '<img class="thumb" alt="" data-pid="' + esc(r.photoId) + '">' : '<span class="thumb"></span>') +
      '<span><h3>' + esc(r.store || 'Ohne Geschäft') + '</h3><p>' + esc(r.items || '–') + '</p><p>' + esc(fmtD(r.date)) + '</p></span>' +
      '<span class="amt">' + esc(eur(r.amount)) + '</span></button>').join('');
    loadThumbs();
  }
  renderStats();
}

let thumbObs = null;
function loadThumbs() {
  thumbObs?.disconnect();
  const fill = async img => {
    const pid = img.dataset.pid;
    const u = (await photoUrl(thumbKey(pid)).catch(() => '')) || (await photoUrl(pid).catch(() => ''));
    if (u && img.isConnected) img.src = u;
  };
  const imgs = document.querySelectorAll('#list img[data-pid]');
  if (!('IntersectionObserver' in window)) { imgs.forEach(fill); return; }
  thumbObs = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { thumbObs.unobserve(e.target); fill(e.target); } }), {rootMargin: '400px'});
  imgs.forEach(i => thumbObs.observe(i));
}

function renderStats() {
  const t = today(), ym = t.slice(0, 7), y = t.slice(0, 4);
  $('#s-total').textContent = eur(sum(rows));
  $('#s-month').textContent = eur0(sum(rows.filter(r => (r.date || '').startsWith(ym))));
  $('#s-year').textContent = eur0(sum(rows.filter(r => (r.date || '').startsWith(y))));
  $('#s-avg').textContent = eur0(rows.length ? sum(rows) / rows.length : 0);
  const pr = rows.filter(r => period === 'all' || (r.date || '').startsWith(period === 'year' ? y : ym));
  const m = new Map();
  for (const r of pr) { const k = (r.store || '').trim() || 'Ohne Geschäft'; const o = m.get(k) || {s: 0, n: 0}; o.s += Number(r.amount) || 0; o.n++; m.set(k, o); }
  const arr = [...m.entries()].sort((a, b) => b[1].s - a[1].s);
  const max = arr.length ? arr[0][1].s || 1 : 1, tot = sum(pr) || 1;
  $('#bars').innerHTML = arr.length ? arr.map(([k, o]) => '<div class="bar"><div class="top"><span>' + esc(k) + '</span><b>' + esc(eur(o.s)) + '</b></div><div class="track"><div class="fill" style="width:' + Math.max(1, o.s / max * 100).toFixed(1) + '%"></div></div><small>' + o.n + (o.n === 1 ? ' Rechnung' : ' Rechnungen') + ' · ' + Math.round(o.s / tot * 100) + ' %</small></div>').join('') : '<p class="hint">Für diesen Zeitraum gibt es noch keine Rechnungen.</p>';
  const now = new Date(), ms = [];
  for (let i = 11; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); ms.push({k: d.getFullYear() + '-' + pad(d.getMonth() + 1), l: MONTHS[d.getMonth()]}); }
  ms.forEach(o => o.s = sum(rows.filter(r => (r.date || '').startsWith(o.k))));
  const mm = Math.max(1, ...ms.map(o => o.s));
  $('#months').innerHTML = ms.map(o => '<div class="mcol" title="' + esc(o.l + ': ' + eur(o.s)) + '"><i style="height:' + (o.s / mm * 100).toFixed(1) + '%"></i><span>' + o.l.slice(0, 1) + '</span></div>').join('');
}

/* ---------- Navigation ---------- */
function show(v) {
  $('#v-list').hidden = v !== 'list'; $('#v-stats').hidden = v !== 'stats';
  $('#t-list').setAttribute('aria-current', v === 'list'); $('#t-stats').setAttribute('aria-current', v === 'stats');
  scrollTo(0, 0);
}
$('#t-list').addEventListener('click', () => show('list'));
$('#t-stats').addEventListener('click', () => show('stats'));
$('#q').addEventListener('input', e => { q = e.target.value; render(); });
$('#chips').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; storeF = b.dataset.s; render(); });
$('#seg').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; period = b.dataset.p; $('#seg').querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', c === b)); renderStats(); });
$('#list').addEventListener('click', e => { const b = e.target.closest('.item'); if (b) openDetail(b.dataset.id); });

/* ---------- Formular ---------- */
function setPreview(src) { const i = $('#f-prev'); if (src) { i.src = src; i.hidden = false; } else { i.removeAttribute('src'); i.hidden = true; } $('#f-scan').hidden = !pendingBlob; }
async function openForm(r) {
  editing = r || null; pendingBlob = null; if (pendingUrl) URL.revokeObjectURL(pendingUrl); pendingUrl = '';
  $('#f-title').textContent = r ? 'Rechnung bearbeiten' : 'Neue Rechnung';
  $('#f-store').value = r?.store || ''; $('#f-items').value = r?.items || '';
  $('#f-amount').value = r && r.amount ? Number(r.amount).toFixed(2).replace('.', ',') : '';
  $('#f-date').value = r?.date || today(); $('#f-note').value = r?.note || '';
  $('#f-scan-hint').hidden = true; $('#f-prog').hidden = true;
  setPreview(r?.photoId ? await photoUrl(r.photoId).catch(() => '') : '');
  open('#sh-form');
}
$('#t-add').addEventListener('click', () => openForm(null));
$('#f-cam').addEventListener('click', () => $('#f-file-cam').click());
$('#f-gal').addEventListener('click', () => $('#f-file-gal').click());

async function onFile(e) {
  const f = e.target.files?.[0]; e.target.value = '';
  if (!f) return;
  try { pendingBlob = await resize(f, 1800, 0.82); }
  catch { toast('Dieses Bild kann nicht geöffnet werden. Bitte ein JPG oder PNG wählen.', 4000); return; }
  if (pendingUrl) URL.revokeObjectURL(pendingUrl);
  pendingUrl = URL.createObjectURL(pendingBlob);
  setPreview(pendingUrl);
  const hint = $('#f-scan-hint');
  if (!$('#f-store').value && !$('#f-amount').value) { hint.hidden = false; hint.textContent = 'Tipp: „Felder automatisch ausfüllen“ liest Geschäft, Artikel, Betrag und Datum vom Foto.'; }
}
$('#f-file-cam').addEventListener('change', onFile);
$('#f-file-gal').addEventListener('change', onFile);

$('#f-scan').addEventListener('click', async () => {
  if (!pendingBlob) return;
  const b = $('#f-scan'), hint = $('#f-scan-hint'), prog = $('#f-prog'), bar = prog.firstElementChild;
  b.disabled = true; b.textContent = 'Lese Rechnung …'; hint.hidden = false; prog.hidden = false; bar.style.width = '0';
  hint.textContent = 'Beim ersten Mal dauert es etwas länger, weil die Texterkennung geladen wird.';
  try {
    const r = await OCR.read(pendingBlob, p => { bar.style.width = Math.round(p * 100) + '%'; });
    let n = 0;
    const setIf = (sel, v) => { if (v == null || v === '') return; const el = $(sel); if (!el.value.trim()) { el.value = v; n++; } };
    setIf('#f-store', r.geschaeft);
    setIf('#f-items', r.gegenstaende);
    if (typeof r.betrag === 'number' && isFinite(r.betrag)) setIf('#f-amount', r.betrag.toFixed(2).replace('.', ','));
    if (r.datum) { $('#f-date').value = r.datum; n++; }
    hint.textContent = n ? 'Ausgefüllt. Bitte kurz kontrollieren, die Erkennung ist nicht immer perfekt.' : 'Auf dem Foto war nichts lesbar. Bitte von Hand eintragen.';
  } catch (err) {
    console.error(err);
    hint.textContent = 'Auslesen hat nicht geklappt. Bitte von Hand eintragen.';
  } finally { b.disabled = false; b.textContent = 'Felder automatisch ausfüllen'; prog.hidden = true; }
});

let saving = false;
$('#form').addEventListener('submit', async e => {
  e.preventDefault();
  if (saving) return;
  const store = $('#f-store').value.trim(), items = $('#f-items').value.trim();
  if (!store && !items && !pendingBlob && !editing?.photoId) { toast('Bitte zumindest ein Foto, ein Geschäft oder einen Gegenstand angeben.'); return; }
  saving = true; const btn = $('#f-save'); btn.disabled = true; btn.textContent = 'Speichere …';
  try {
    const oldPhoto = editing?.photoId || '';
    let photoId = oldPhoto, newPhoto = null;
    if (pendingBlob) {
      photoId = uid();
      newPhoto = {id: photoId, blob: pendingBlob};
      const thumb = await resize(pendingBlob, 200, 0.7).catch(() => null);
      if (thumb) await DB.putPhoto(thumbKey(photoId), thumb);
    }
    const id = editing?.id || uid();
    const doc = {id, store, items, amount: parseAmt($('#f-amount').value), date: $('#f-date').value || today(), note: $('#f-note').value.trim(), photoId, createdAt: editing?.createdAt || Date.now(), updatedAt: Date.now()};
    await DB.save(doc, newPhoto, oldPhoto);
    if (oldPhoto && oldPhoto !== photoId) { DB.deletePhoto(thumbKey(oldPhoto)).catch(() => {}); dropUrl(oldPhoto); dropUrl(thumbKey(oldPhoto)); }
    const i = rows.findIndex(r => r.id === id); if (i >= 0) rows[i] = doc; else rows.push(doc);
    pendingBlob = null;
    close('#sh-form'); render(); toast('Gespeichert');
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    if (current && current.id === id && $('#sh-detail').classList.contains('open')) openDetail(id);
    checkBanners();
  } catch (err) {
    console.error(err);
    toast(err?.name === 'QuotaExceededError' ? 'Der Speicher am Gerät ist voll.' : 'Speichern fehlgeschlagen: ' + (err?.message || err), 4500);
  } finally { saving = false; btn.disabled = false; btn.textContent = 'Speichern'; }
});

/* ---------- Detail ---------- */
function shareText(r) {
  return ['Rechnung: ' + (r.store || '–'), 'Datum: ' + fmtD(r.date), 'Betrag: ' + eur(r.amount), r.items ? 'Gegenstände: ' + r.items : '', r.note ? 'Notiz: ' + r.note : ''].filter(Boolean).join('\n');
}
async function openDetail(id) {
  const r = rows.find(x => x.id === id); if (!r) return; current = r;
  $('#d-title').textContent = r.store || 'Rechnung';
  const img = $('#d-img');
  img.removeAttribute('src'); img.hidden = !r.photoId;
  $('#d-dl').innerHTML = [['Geschäft', r.store || '–'], ['Gegenstände', r.items || '–'], ['Betrag', eur(r.amount)], ['Datum', fmtD(r.date)], r.note ? ['Notiz', r.note] : null].filter(Boolean).map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('');
  const txt = shareText(r);
  $('#d-mail').href = 'mailto:?subject=' + encodeURIComponent('Rechnung ' + (r.store || '') + ' ' + fmtD(r.date)) + '&body=' + encodeURIComponent(txt);
  $('#d-wa').href = 'https://wa.me/?text=' + encodeURIComponent(txt);
  $('#d-jpg').hidden = !r.photoId;
  open('#sh-detail');
  if (r.photoId) { const u = await photoUrl(r.photoId).catch(() => ''); if (u && current === r) img.src = u; }
}
$('#d-edit').addEventListener('click', () => { close('#sh-detail'); openForm(current); });
function askConfirm(title, text, yes, fn) { $('#c-title').textContent = title; $('#c-text').textContent = text; $('#c-yes').textContent = yes; confirmAction = fn; open('#sh-confirm'); }
$('#c-yes').addEventListener('click', async () => {
  const fn = confirmAction; confirmAction = null; close('#sh-confirm');
  if (fn) try { await fn(); } catch (err) { toast('Fehlgeschlagen: ' + (err?.message || err), 4000); }
});
$('#d-del').addEventListener('click', () => askConfirm('Rechnung löschen?', 'Das Foto und die Angaben werden endgültig entfernt.', 'Ja, löschen', async () => {
  const r = current; if (!r) return;
  await DB.remove(r.id, r.photoId);
  if (r.photoId) { DB.deletePhoto(thumbKey(r.photoId)).catch(() => {}); dropUrl(r.photoId); dropUrl(thumbKey(r.photoId)); }
  rows = rows.filter(x => x.id !== r.id);
  close('#sh-detail'); render(); toast('Gelöscht');
}));

/* ---------- Export ---------- */
const toDataUrl = b => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(fr.error); fr.readAsDataURL(b); });
const fromDataUrl = async u => (await fetch(u)).blob();
let jspdfP = null;
function pdfLib() {
  if (window.jspdf) return Promise.resolve(window.jspdf.jsPDF);
  return jspdfP ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/jspdf.umd.min.js'; s.onload = () => res(window.jspdf.jsPDF); s.onerror = () => { jspdfP = null; rej(new Error('PDF-Funktion konnte nicht geladen werden')); }; document.head.appendChild(s); });
}
const safeName = s => (s || 'Rechnung').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '_').slice(0, 40) || 'Rechnung';

$('#d-jpg').addEventListener('click', e => busy(e.currentTarget, 'Lade …', async () => {
  const r = current, b = await DB.getPhoto(r.photoId);
  if (!b) throw new Error('Foto nicht gefunden');
  await shareFile(b, 'Rechnung_' + safeName(r.store) + '_' + (r.date || '') + '.jpg');
}));

$('#d-pdf').addEventListener('click', e => busy(e.currentTarget, 'Erstelle PDF …', async () => {
  const r = current, JsPDF = await pdfLib();
  const doc = new JsPDF({unit: 'mm', format: 'a4'});
  const W = 210, H = 297, M = 15;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.text(r.store || 'Rechnung', M, 22);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(11);
  let y = 32;
  const line = (k, v) => { doc.setTextColor(90); doc.text(k, M, y); doc.setTextColor(0); const ls = doc.splitTextToSize(v, W - M * 2 - 32); doc.text(ls, M + 32, y); y += 6 * ls.length; };
  line('Datum', fmtD(r.date)); line('Betrag', pdfEur(r.amount)); if (r.items) line('Gegenstände', r.items); if (r.note) line('Notiz', r.note);
  if (r.photoId) {
    try {
      const b = await DB.getPhoto(r.photoId), img = await loadImage(b), url = await toDataUrl(b);
      const top = y + 4, maxW = W - M * 2, maxH = H - top - M, k = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight);
      doc.addImage(url, 'JPEG', M + (maxW - img.naturalWidth * k) / 2, top, img.naturalWidth * k, img.naturalHeight * k);
    } catch { doc.text('(Foto konnte nicht eingefügt werden)', M, y + 6); }
  }
  await shareFile(doc.output('blob'), 'Rechnung_' + safeName(r.store) + '_' + (r.date || '') + '.pdf');
}));

$('#exp-list-pdf').addEventListener('click', e => busy(e.currentTarget, 'Erstelle PDF …', async () => {
  const list = filtered(), JsPDF = await pdfLib();
  const doc = new JsPDF({unit: 'mm', format: 'a4'});
  const M = 15, H = 297; let y = 22;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.text('Meine Rechnungen', M, y); y += 7;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(90);
  doc.text('Stand ' + fmtD(today()) + (q || storeF ? ' · Filter: ' + [storeF, q].filter(Boolean).join(', ') : '') + ' · ' + list.length + ' Rechnungen', M, y); y += 10;
  const head = () => { doc.setTextColor(0); doc.setFont('helvetica', 'bold'); doc.text('Datum', M, y); doc.text('Geschäft', M + 24, y); doc.text('Gegenstände', M + 72, y); doc.text('Betrag', 195, y, {align: 'right'}); doc.setFont('helvetica', 'normal'); y += 2; doc.setDrawColor(180); doc.line(M, y, 195, y); y += 5; };
  head();
  for (const r of list) {
    const it = doc.splitTextToSize(r.items || '–', 92), st = doc.splitTextToSize(r.store || '–', 45), h = 5 * Math.max(it.length, st.length);
    if (y + h > H - 20) { doc.addPage(); y = 20; head(); }
    doc.text(fmtD(r.date), M, y); doc.text(st, M + 24, y); doc.text(it, M + 72, y); doc.text(pdfEur(r.amount), 195, y, {align: 'right'}); y += h + 2;
  }
  y += 2; doc.line(M, y, 195, y); y += 6; doc.setFont('helvetica', 'bold'); doc.text('Summe', M, y); doc.text(pdfEur(sum(list)), 195, y, {align: 'right'});
  await shareFile(doc.output('blob'), 'Rechnungen_' + today() + '.pdf');
}));

$('#exp-list-csv').addEventListener('click', e => busy(e.currentTarget, 'Erstelle …', async () => {
  const c = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const lines = [['Datum', 'Geschäft', 'Gegenstände', 'Betrag', 'Notiz'].map(c).join(';')].concat(filtered().map(r => [fmtD(r.date), r.store, r.items, (Number(r.amount) || 0).toFixed(2).replace('.', ','), r.note].map(c).join(';')));
  await shareFile(new Blob(['\ufeff' + lines.join('\r\n')], {type: 'text/csv'}), 'Rechnungen_' + today() + '.csv');
}));

/* ---------- Einstellungen: Sicherung, Installation, Speicher ---------- */
async function openSettings() {
  $('#st-ver').textContent = APP_VERSION;
  const last = await DB.getMeta('lastBackup').catch(() => null);
  $('#st-last').textContent = last ? 'Letzte Sicherung: ' + new Date(last).toLocaleDateString('de-AT') : 'Noch keine Sicherung erstellt.';
  $('#st-install').hidden = isStandalone();
  $('#st-install-btn').hidden = !installEvt;
  $('#st-storage').textContent = rows.length + (rows.length === 1 ? ' Rechnung' : ' Rechnungen') + ' gespeichert.';
  if (navigator.storage?.estimate) navigator.storage.estimate().then(e => { if (e.usage) $('#st-storage').textContent += ' Belegt: ca. ' + (e.usage / 1048576).toFixed(1).replace('.', ',') + ' MB.'; }).catch(() => {});
  open('#sh-settings');
}
$('#t-settings').addEventListener('click', openSettings);

$('#st-export').addEventListener('click', e => busy(e.currentTarget, 'Erstelle Sicherung …', async () => {
  if (!rows.length) { toast('Es gibt noch nichts zu sichern.'); return; }
  const out = [];
  for (const r of rows) {
    const b = r.photoId ? await DB.getPhoto(r.photoId) : null;
    out.push({...r, photo: b ? await toDataUrl(b) : null});
  }
  const json = JSON.stringify({app: 'meine-rechnungen', format: 1, exportedAt: new Date().toISOString(), receipts: out});
  await shareFile(new Blob([json], {type: 'application/json'}), 'Rechnungen_Sicherung_' + today() + '.json');
  await DB.setMeta('lastBackup', Date.now());
  $('#st-last').textContent = 'Letzte Sicherung: ' + new Date().toLocaleDateString('de-AT');
  checkBanners();
}));

$('#st-import').addEventListener('click', () => $('#st-file').click());
$('#st-file').addEventListener('change', async e => {
  const f = e.target.files?.[0]; e.target.value = '';
  if (!f) return;
  const btn = $('#st-import');
  await busy(btn, 'Stelle wieder her …', async () => {
    let data;
    try { data = JSON.parse(await f.text()); } catch { throw new Error('Diese Datei ist keine gültige Sicherung.'); }
    if (data?.app !== 'meine-rechnungen' || !Array.isArray(data.receipts)) throw new Error('Diese Datei ist keine Sicherung von „Meine Rechnungen“.');
    let added = 0, updated = 0;
    for (const x of data.receipts) {
      if (!x || typeof x.id !== 'string') continue;
      const doc = {id: x.id, store: String(x.store || ''), items: String(x.items || ''), amount: Number(x.amount) || 0, date: /^\d{4}-\d{2}-\d{2}$/.test(x.date) ? x.date : today(), note: String(x.note || ''), photoId: '', createdAt: Number(x.createdAt) || Date.now(), updatedAt: Number(x.updatedAt) || Date.now()};
      const old = rows.find(r => r.id === doc.id);
      let newPhoto = null;
      if (typeof x.photo === 'string' && x.photo.startsWith('data:image/')) {
        const blob = await fromDataUrl(x.photo);
        doc.photoId = x.photoId && typeof x.photoId === 'string' ? x.photoId : uid();
        newPhoto = {id: doc.photoId, blob};
        const thumb = await resize(blob, 200, 0.7).catch(() => null);
        if (thumb) await DB.putPhoto(thumbKey(doc.photoId), thumb);
        dropUrl(doc.photoId); dropUrl(thumbKey(doc.photoId));
      }
      await DB.save(doc, newPhoto, old?.photoId);
      if (old) { rows[rows.indexOf(old)] = doc; updated++; } else { rows.push(doc); added++; }
    }
    render();
    toast(added + ' neu, ' + updated + ' aktualisiert.', 3500);
    close('#sh-settings');
  });
});

$('#st-wipe').addEventListener('click', () => askConfirm('Alle Rechnungen löschen?', 'Alle ' + rows.length + ' Rechnungen und Fotos werden von diesem Gerät entfernt. Das lässt sich nur mit einer Sicherungsdatei rückgängig machen.', 'Alles löschen', async () => {
  await DB.clear();
  for (const k of [...urlCache.keys()]) dropUrl(k);
  rows = []; close('#sh-settings'); render(); toast('Alle Rechnungen gelöscht');
}));

/* Installieren-Hinweis und Sicherungs-Erinnerung */
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; checkBanners(); });
addEventListener('appinstalled', () => { installEvt = null; $('#install-banner').hidden = true; });
$('#st-install-btn').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; $('#st-install-btn').hidden = true; });
async function checkBanners() {
  const now = Date.now();
  const instDismissed = await DB.getMeta('installDismissed').catch(() => 0);
  const showInstall = !isStandalone() && !instDismissed && (isIOS || installEvt);
  if (showInstall) {
    $('#install-text').innerHTML = isIOS
      ? 'Tipp: Für App-Gefühl in Safari auf <b>Teilen</b> und dann <b>„Zum Home-Bildschirm“</b> tippen.'
      : 'Tipp: Installiere „Meine Rechnungen“ als App. <a href="#" id="install-now">Jetzt installieren</a>';
    $('#install-now')?.addEventListener('click', ev => { ev.preventDefault(); $('#st-install-btn').click(); });
  }
  $('#install-banner').hidden = !showInstall;
  const last = await DB.getMeta('lastBackup').catch(() => 0) || 0;
  const snooze = await DB.getMeta('backupSnooze').catch(() => 0) || 0;
  $('#backup-banner').hidden = !(rows.length >= 5 && now - last > 30 * 86400000 && now > snooze);
}
$('#install-close').addEventListener('click', () => { $('#install-banner').hidden = true; DB.setMeta('installDismissed', Date.now()); });
$('#backup-close').addEventListener('click', () => { $('#backup-banner').hidden = true; DB.setMeta('backupSnooze', Date.now() + 14 * 86400000); });
$('#backup-link').addEventListener('click', e => { e.preventDefault(); openSettings(); });

/* ---------- Start ---------- */
render();
(async () => {
  try {
    rows = await DB.all();
  } catch (err) {
    console.error(err);
    toast('Der Speicher konnte nicht geöffnet werden: ' + (err?.message || err) + (isIOS ? ' (Privates Surfen ist nicht möglich.)' : ''), 8000);
  }
  ready = true; render(); checkBanners();
})();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(err => console.warn('Service Worker:', err)));
}
}
