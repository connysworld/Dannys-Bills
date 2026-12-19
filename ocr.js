/* Texterkennung direkt auf dem Gerät (Tesseract, deutsch) und Auslesen der Felder eines Kassenbons. */
'use strict';
const OCR = (() => {
  let workerP = null, onProgress = null;
  const abs = p => new URL(p, location.href).href;

  function loadScript(src) {
    return new Promise((res, rej) => {
      if (window.Tesseract) return res();
      const s = document.createElement('script'); s.src = src;
      s.onload = () => res(); s.onerror = () => rej(new Error('Texterkennung konnte nicht geladen werden.'));
      document.head.appendChild(s);
    });
  }

  function getWorker() {
    return workerP ||= (async () => {
      await loadScript('vendor/tesseract/tesseract.min.js');
      return Tesseract.createWorker('deu', 1, {
        workerPath: abs('vendor/tesseract/worker.min.js'),
        corePath: abs('vendor/tesseract/core'),
        langPath: abs('vendor/tesseract/lang'),
        workerBlobURL: false,
        gzip: true,
        logger: m => onProgress && onProgress(m),
      });
    })().catch(err => { workerP = null; throw err; });
  }

  /* Bild für die Erkennung vorbereiten: Graustufen, Kontrast strecken, sinnvolle Größe. */
  async function prepare(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image(); img.src = url; await img.decode();
      const long = Math.max(img.naturalWidth, img.naturalHeight);
      const s = Math.min(2, 2200 / long);
      const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d', {willReadFrequently: true});
      g.drawImage(img, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h), p = d.data;
      const hist = new Uint32Array(256);
      for (let i = 0; i < p.length; i += 4) { const v = (p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000 | 0; p[i] = v; hist[v]++; }
      const n = w * h; let lo = 0, hi = 255, acc = 0;
      for (; lo < 255; lo++) { acc += hist[lo]; if (acc > n * 0.01) break; }
      acc = 0; for (; hi > 0; hi--) { acc += hist[hi]; if (acc > n * 0.01) break; }
      const span = Math.max(1, hi - lo);
      for (let i = 0; i < p.length; i += 4) { const v = Math.max(0, Math.min(255, (p[i] - lo) * 255 / span)); p[i] = p[i + 1] = p[i + 2] = v; }
      g.putImageData(d, 0, 0);
      return c;
    } finally { URL.revokeObjectURL(url); }
  }

  /* ---------- Auswertung des erkannten Textes ---------- */
  const MONEY = /(-?\d{1,3}(?:[.' ]\d{3})*[,.]\s?\d{2})(?!\d)/g;
  const toNum = s => { s = s.replace(/\s/g, '').replace(/['.](?=\d{3}(\D|$))/g, ''); s = s.replace(',', '.'); const n = parseFloat(s); return isFinite(n) ? n : null; };
  const moneyIn = line => [...line.matchAll(MONEY)].map(m => toNum(m[1])).filter(n => n !== null);

  const TOTAL_KEYS = [/zu\s*zahlen/i, /gesamt\s*betrag/i, /rechnungs\s*betrag/i, /end\s*betrag/i, /zahl\s*betrag/i, /\bsumme\b/i, /\bsume\b/i, /gesamt/i, /\btotal\b/i, /\bsumme\s*eur/i, /\bbetrag\b/i];
  const NOT_TOTAL = /zwischen|mwst|m\s*w\s*st|ust|netto|steuer|rück\s*geld|rueckgeld|gegeben|wechselgeld|rabatt|pfand\s*rück|brutto\s*netto|%/i;
  const NOT_ITEM = /summe|gesamt|total|zu\s*zahlen|mwst|ust\b|netto|brutto|steuer|bar\b|\bec\b|karte|kartenzahlung|girocard|visa|mastercard|maestro|rück\s*geld|gegeben|wechselgeld|uid|atu\d|tel\.?|fax|www\.|\.at\b|\.de\b|\.com\b|datum|uhrzeit|kasse|bon\s*nr|beleg|filiale|danke|vielen|terminal|trace|autorisierung|betrag|eur\s*$|^eur\b|stk\s*x|kundenbeleg|zahlung/i;

  function parseDate(text) {
    const re = /(?<!\d)(\d{1,2})\s?[.\/-]\s?(\d{1,2})\s?[.\/-]\s?(\d{4}|\d{2})(?!\d)|(?<!\d)(20\d{2})-(\d{2})-(\d{2})(?!\d)/g;
    const now = new Date();
    for (const m of text.matchAll(re)) {
      let y, mo, d;
      if (m[4]) { y = +m[4]; mo = +m[5]; d = +m[6]; }
      else { d = +m[1]; mo = +m[2]; y = +m[3]; if (y < 100) y += 2000; }
      if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > now.getFullYear() + 1) continue;
      const dt = new Date(y, mo - 1, d);
      if (dt.getMonth() !== mo - 1) continue;
      if (dt - now > 2 * 86400000) continue;
      return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    }
    return null;
  }

  function titleCase(s) {
    const letters = s.replace(/[^\p{L}]/gu, '');
    if (letters && letters === letters.toUpperCase() && letters.length > 3) {
      return s.toLowerCase().replace(/(^|[\s\-&/])(\p{L})/gu, (a, b, c) => b + c.toUpperCase());
    }
    return s;
  }

  function parseStore(lines) {
    for (const raw of lines.slice(0, 6)) {
      let l = raw.replace(/[|_*=~#<>«»]+/g, ' ').replace(/\s+/g, ' ').trim();
      const letters = (l.match(/\p{L}/gu) || []).length;
      if (letters < 3 || letters / l.length < 0.5) continue;
      if (/(str\.|straße|strasse|gasse|platz|weg\b|tel|fax|www|@|uid|atu\d|rechnung|beleg|kassa|kasse|filiale|\d{4}\s+\p{L})/iu.test(l)) continue;
      l = l.replace(/\b(gmbh\s*&\s*co\.?\s*kg|gmbh|ges\.?m\.?b\.?h\.?|ag|kg|og|e\.?\s?u\.?|ohg|mbh|co\.?)\b\.?/gi, '').replace(/[\s,.\-]+$/, '').trim();
      if (l.length >= 3) return titleCase(l).slice(0, 60);
    }
    return null;
  }

  function parseTotal(lines) {
    for (const key of TOTAL_KEYS) {
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (!key.test(l) || NOT_TOTAL.test(l)) continue;
        let nums = moneyIn(l);
        if (!nums.length && lines[i + 1]) nums = moneyIn(lines[i + 1]);
        const pos = nums.filter(n => n > 0);
        if (pos.length) return pos[pos.length - 1];
      }
    }
    let best = null;
    for (const l of lines) { if (NOT_TOTAL.test(l)) continue; for (const n of moneyIn(l)) if (n > 0 && n < 100000 && (best === null || n > best)) best = n; }
    return best;
  }

  function parseItems(lines, store) {
    const out = [];
    let endIdx = lines.findIndex(l => /\bsumme\b|zu\s*zahlen|gesamt|\btotal\b/i.test(l));
    if (endIdx < 0) endIdx = lines.length;
    for (const l of lines.slice(0, endIdx)) {
      if (!moneyIn(l).length || NOT_ITEM.test(l)) continue;
      let name = l.replace(MONEY, ' ').replace(/\b\d+\s?[x×*]\s?/gi, ' ').replace(/\b[A-D]\b\s*$/, '').replace(/€|eur\b/gi, ' ')
        .replace(/[|_*=~#<>«»:;]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[\d\s.,\-]+/, '').replace(/[\s\d.,\-]+$/, '').trim();
      const letters = (name.match(/\p{L}/gu) || []).length;
      if (letters < 3 || (store && name.toLowerCase() === store.toLowerCase())) continue;
      name = titleCase(name);
      if (!out.includes(name)) out.push(name);
      if (out.length >= 10) break;
    }
    return out.length ? out.join(', ') : null;
  }

  function parse(text) {
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const store = parseStore(lines);
    return { geschaeft: store, gegenstaende: parseItems(lines, store), betrag: parseTotal(lines), datum: parseDate(text) };
  }

  return {
    parse,
    /* Liest das Foto aus. progress(0..1) wird während des Ladens und Erkennens aufgerufen. */
    async read(blob, progress) {
      onProgress = m => {
        if (!progress) return;
        if (m.status === 'recognizing text') progress(0.3 + 0.7 * (m.progress || 0));
        else if (/load|initializ/.test(m.status || '')) progress(0.3 * (m.progress || 0));
      };
      try {
        const [worker, canvas] = await Promise.all([getWorker(), prepare(blob)]);
        const { data } = await worker.recognize(canvas);
        return { text: data.text || '', ...parse(data.text || '') };
      } finally { onProgress = null; }
    },
  };
})();
