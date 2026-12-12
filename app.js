'use strict';
const $ = s => document.querySelector(s);
const FULL = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
const copy = c => c.map(p => ({ ...p }));
let pages = [], pdfBlob = null, pdfAuto = '';

/* ---------- yardımcılar ---------- */
function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id)); window.scrollTo(0, 0); }
function toast(t) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(e.timer); e.timer = setTimeout(() => e.hidden = true, 3500); }
async function busy(fn) {
  $('#busy').hidden = false;
  await new Promise(r => requestAnimationFrame(() => setTimeout(r, 30)));   // yazı ekrana çizilsin
  try { return await fn(); }
  catch (e) { console.error(e); toast('İşlem tamamlanamadı. Tekrar dene.'); }
  finally { $('#busy').hidden = true; }
}
function loadImg(blob) {
  return new Promise((ok, no) => {
    const url = URL.createObjectURL(blob), im = new Image();
    im.onload = () => { URL.revokeObjectURL(url); ok(im); };
    im.onerror = () => { URL.revokeObjectURL(url); no(new Error('görüntü okunamadı')); };
    im.src = url;
  });
}
const toJpeg = (c, q = .85) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('jpeg')), 'image/jpeg', q));

/* ---------- taslak: yalnızca bu cihazda (IndexedDB) ---------- */
const dbp = new Promise((ok, no) => {
  const r = indexedDB.open('belge-tara', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('draft');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function store(mode, fn) {
  const db = await dbp;
  return new Promise((ok, no) => {
    const t = db.transaction('draft', mode), req = fn(t.objectStore('draft'));
    t.oncomplete = () => ok(req.result); t.onerror = () => no(t.error); t.onabort = () => no(t.error);
  });
}
async function save() {
  try {
    const data = pages.map(({ url, ...p }) => p);
    await store('readwrite', s => data.length ? s.put(data, 'pages') : s.delete('pages'));
  } catch (e) { console.warn(e); toast('Taslak saklanamadı; uygulamayı kapatmadan PDF al.'); }
}

/* ---------- sayfalar ---------- */
async function render(p) {
  const src = await loadImg(p.source);
  const flat = Scan.rotate(Scan.warp(src, p.corners), p.turn);
  const out = Scan.filter(flat, p.filter);
  p.output = await toJpeg(out); p.w = out.width; p.h = out.height;
  if (p.url) URL.revokeObjectURL(p.url);
  p.url = URL.createObjectURL(p.output);
}
async function addFiles(files, kind = 'page') {
  await busy(async () => {
    let missed = 0;
    for (const f of files) {
      const img = await loadImg(f);
      // Bellek için kaynak fotoğraf en fazla 2600 px tutulur
      const k = Math.min(1, 2600 / Math.max(img.width, img.height));
      const c = Scan.canvas(img.width * k, img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const found = Scan.detect(c);
      if (!found) missed++;
      const p = { source: await toJpeg(c, .9), corners: found || copy(FULL), turn: 0, filter: kind === 'id' ? 'color' : 'doc', kind };
      await render(p);
      pages.push(p);
    }
    await save();
    if (missed) toast('Kenar bulunamadı. Sayfada "Kırp" ile köşeleri ayarla.');
  });
  refresh(); if (pages.length) show('editor');
}
function refresh() {
  const list = $('#list'); list.textContent = '';
  pages.forEach((p, i) => {
    const card = document.createElement('article'); card.className = 'card';
    const thumb = document.createElement('button'); thumb.className = 'thumb'; thumb.onclick = () => openCrop(i);
    const im = document.createElement('img'); im.src = p.url; im.alt = `Sayfa ${i + 1}`; thumb.append(im);
    const title = document.createElement('div'); title.className = 'title';
    title.textContent = `${i + 1}${p.kind === 'id' ? ' · Kimlik' : ''}`;
    const row = (...items) => {
      const r = document.createElement('div'); r.className = 'row';
      for (const [label, fn, cls, off] of items) {
        const b = document.createElement('button'); b.textContent = label; b.onclick = fn; b.className = cls || ''; b.disabled = !!off; r.append(b);
      }
      return r;
    };
    card.append(thumb, title,
      row(['Kırp', () => openCrop(i)], ['Filtre', () => openFilter(i)]),
      row(['◀', () => move(i, -1), '', i === 0], ['Sil', () => remove(i), 'danger'], ['▶', () => move(i, 1), '', i === pages.length - 1]));
    list.append(card);
  });
  const n = pages.length;
  $('#count').textContent = `${n} sayfa`;
  $('#resume').hidden = $('#wipe').hidden = !n;
  $('#resume').textContent = `↩ Taramaya devam et (${n} sayfa)`;
}
async function move(i, d) { [pages[i], pages[i + d]] = [pages[i + d], pages[i]]; refresh(); await save(); }
async function remove(i) {
  if (!confirm(`${i + 1}. sayfa silinsin mi?`)) return;
  URL.revokeObjectURL(pages[i].url); pages.splice(i, 1); refresh(); await save();
  if (!pages.length) show('home');
}
async function clearAll() {
  pages.forEach(p => URL.revokeObjectURL(p.url)); pages = []; pdfBlob = null; $('#name').value = '';
  await save(); refresh(); show('home');
}

/* ---------- kırpma (İptal'e basılırsa sayfa değişmez) ---------- */
let edit = null;
const cv = $('#cropCanvas');
async function openCrop(i) {
  const p = pages[i];
  show('crop');
  edit = { i, img: await loadImg(p.source), corners: copy(p.corners), turn: p.turn, drag: -1 };
  drawCrop();
}
const PAD = 16;
function drawCrop() {
  const stage = $('#stage'), rot = Scan.rotate(edit.img, edit.turn);
  const k = Math.min((stage.clientWidth - PAD * 2) / rot.width, (stage.clientHeight - PAD * 2) / rot.height);
  const w = rot.width * k, h = rot.height * k, dpr = devicePixelRatio || 1;
  cv.style.width = w + PAD * 2 + 'px'; cv.style.height = h + PAD * 2 + 'px';
  cv.width = (w + PAD * 2) * dpr; cv.height = (h + PAD * 2) * dpr;
  edit.base = rot; edit.view = { w, h };
  paintCrop();
}
/* köşeler döndürülmemiş fotoğrafa göre saklanır; ekranda döndürülmüş gösterilir */
function toView(p) { let { x, y } = p; for (let t = 0; t < edit.turn; t++) [x, y] = [1 - y, x]; return { x: PAD + x * edit.view.w, y: PAD + y * edit.view.h }; }
function fromView(v) {
  let x = Math.min(1, Math.max(0, (v.x - PAD) / edit.view.w)), y = Math.min(1, Math.max(0, (v.y - PAD) / edit.view.h));
  for (let t = 0; t < edit.turn; t++) [x, y] = [y, 1 - x];
  return { x, y };
}
function paintCrop() {
  const x = cv.getContext('2d'), dpr = devicePixelRatio || 1;
  x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, cv.width, cv.height);
  x.drawImage(edit.base, PAD, PAD, edit.view.w, edit.view.h);
  const pts = edit.corners.map(toView);
  x.beginPath(); pts.forEach((p, i) => i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)); x.closePath();
  x.fillStyle = '#1687e822'; x.fill(); x.strokeStyle = '#2a9bff'; x.lineWidth = 2; x.stroke();
  for (const p of pts) { x.beginPath(); x.arc(p.x, p.y, 11, 0, 7); x.fillStyle = '#1687e8'; x.fill(); x.strokeStyle = '#fff'; x.stroke(); }
  if (edit.drag >= 0) {                                   // büyüteç: parmağın altı görünsün
    const p = pts[edit.drag], R = 48, cx = p.x < (edit.view.w / 2 + PAD) ? edit.view.w + PAD * 2 - R - 4 : R + 4, cy = R + 4;
    const sx = (p.x - PAD) / edit.view.w * edit.base.width, sy = (p.y - PAD) / edit.view.h * edit.base.height;
    const s = R / 2.2 * edit.base.width / edit.view.w;
    x.save(); x.beginPath(); x.arc(cx, cy, R, 0, 7); x.clip(); x.fillStyle = '#000'; x.fillRect(cx - R, cy - R, R * 2, R * 2);
    x.drawImage(edit.base, sx - s, sy - s, s * 2, s * 2, cx - R, cy - R, R * 2, R * 2); x.restore();
    x.beginPath(); x.moveTo(cx - 10, cy); x.lineTo(cx + 10, cy); x.moveTo(cx, cy - 10); x.lineTo(cx, cy + 10); x.strokeStyle = '#2a9bff'; x.stroke();
    x.beginPath(); x.arc(cx, cy, R, 0, 7); x.strokeStyle = '#fff'; x.stroke();
  }
}
const at = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
cv.onpointerdown = e => {
  const p = at(e), d = edit.corners.map(toView).map(q => Math.hypot(q.x - p.x, q.y - p.y)), m = Math.min(...d);
  if (m > 55) return;
  edit.drag = d.indexOf(m); cv.setPointerCapture(e.pointerId); paintCrop();
};
cv.onpointermove = e => { if (!edit || edit.drag < 0) return; edit.corners[edit.drag] = fromView(at(e)); paintCrop(); };
cv.onpointerup = cv.onpointercancel = () => { if (!edit) return; edit.drag = -1; paintCrop(); };
$('#cropCancel').onclick = () => { edit = null; show('editor'); };
$('#cropRotate').onclick = () => { edit.turn = (edit.turn + 1) % 4; drawCrop(); };
$('#cropFull').onclick = () => { edit.corners = copy(FULL); paintCrop(); };
$('#cropAuto').onclick = () => busy(() => { const f = Scan.detect(edit.img); if (f) { edit.corners = f; paintCrop(); } else toast('Kenar bulunamadı; elle ayarla.'); });
$('#cropOk').onclick = async () => {
  const p = pages[edit.i];
  await busy(async () => {
    const next = { ...p, corners: edit.corners, turn: edit.turn, url: null };
    await render(next);
    URL.revokeObjectURL(p.url); pages[edit.i] = next; await save();
  });
  edit = null; refresh(); show('editor');
};

/* ---------- filtre ---------- */
let fil = null;
async function openFilter(i) {
  const p = pages[i];
  show('filter'); $('#filterAll').checked = false;
  await busy(async () => {
    const src = await loadImg(p.source);
    fil = { i, mode: p.filter, flat: Scan.rotate(Scan.warp(src, p.corners, 1000), p.turn) };
    await preview();
  });
}
async function preview() {
  document.querySelectorAll('#filters button').forEach(b => b.classList.toggle('on', b.dataset.f === fil.mode));
  const blob = await toJpeg(Scan.filter(fil.flat, fil.mode)), img = $('#filterImg');
  if (img.src) URL.revokeObjectURL(img.src);
  img.src = URL.createObjectURL(blob);
}
document.querySelectorAll('#filters button').forEach(b => b.onclick = () => busy(() => { fil.mode = b.dataset.f; return preview(); }));
$('#filterCancel').onclick = () => show('editor');
$('#filterOk').onclick = async () => {
  await busy(async () => {
    for (const p of $('#filterAll').checked ? pages : [pages[fil.i]]) { p.filter = fil.mode; await render(p); }
    await save();
  });
  refresh(); show('editor');
};

/* ---------- PDF ---------- */
/* Belge sayfaları A4'ü doldurur; ardışık iki kimlik yüzü tek A4'e 85,6 × 54 mm yerleşir. */
async function makeSheets() {
  const sheets = [];
  let idSheet = null;
  for (const p of pages) {
    const img = { bytes: new Uint8Array(await p.output.arrayBuffer()), px: p.w, py: p.h };
    if (p.kind === 'id') {
      const land = p.w >= p.h, w = (land ? 85.6 : 54) * MM, h = w * p.h / p.w;
      if (!idSheet || idSheet.images.length === 2) { idSheet = { ...A4, images: [] }; sheets.push(idSheet); }
      const top = A4.h - (idSheet.images.length ? 150 : 40) * MM;
      idSheet.images.push({ ...img, w, h, x: (A4.w - w) / 2, y: top - h });
    } else {
      idSheet = null;
      const land = p.w > p.h, pw = land ? A4.h : A4.w, ph = land ? A4.w : A4.h, m = 14;
      const k = Math.min((pw - 2 * m) / p.w, (ph - 2 * m) / p.h), w = p.w * k, h = p.h * k;
      sheets.push({ w: pw, h: ph, images: [{ ...img, w, h, x: (pw - w) / 2, y: (ph - h) / 2 }] });
    }
  }
  return sheets;
}
function stamp() {
  const d = new Date(), z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}`;
}
$('#makePdf').onclick = () => busy(async () => {
  const sheets = await makeSheets();
  pdfBlob = buildPdf(sheets);
  if (!$('#name').value || $('#name').value === pdfAuto) $('#name').value = pdfAuto = 'Belge_' + stamp();
  const kb = pdfBlob.size / 1024;
  $('#info').textContent = `${sheets.length} A4 sayfa · ${kb > 1024 ? (kb / 1024).toFixed(1) + ' MB' : Math.round(kb) + ' KB'}`;
  show('done');
});
$('#share').onclick = async () => {
  const name = ($('#name').value.trim().replace(/[\\/:*?"<>|]/g, '-').replace(/\.pdf$/i, '') || 'Belge') + '.pdf';
  const file = new File([pdfBlob], name, { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); }
    catch (e) { if (e.name !== 'AbortError') toast('Paylaşım açılamadı.'); }
  } else {
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
};

/* ---------- ekran düğmeleri ---------- */
document.querySelectorAll('.camera').forEach(i => i.onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) addFiles(f); });
$('#gallery').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) addFiles(f); };
/* Kimlik: her yüz için ayrı dokunuş gerekir (iOS kamerayı kendiliğinden açtırmaz) */
const idInput = document.createElement('input');
idInput.type = 'file'; idInput.accept = 'image/*'; idInput.capture = 'environment'; idInput.hidden = true; document.body.append(idInput);
idInput.onchange = async () => {
  const f = [...idInput.files]; idInput.value = '';
  if (!f.length) return;
  await addFiles(f, 'id');
  if (pages.filter(p => p.kind === 'id').length % 2 && confirm('Ön yüz eklendi. Şimdi arka yüzü çekilsin mi?')) idInput.click();
};
$('#idStart').onclick = () => idInput.click();
$('#resume').onclick = () => show('editor');
$('#toHome').onclick = () => show('home');
$('#backEdit').onclick = () => show('editor');
$('#wipe').onclick = $('#clearAll').onclick = () => { if (confirm('Tüm sayfalar bu telefondan silinsin mi?')) clearAll(); };
$('#finish').onclick = () => { if (confirm('PDF\'yi kaydettin mi? Tarama silinecek.')) clearAll(); };

(async () => {
  try {
    pages = (await store('readonly', s => s.get('pages'))) || [];
    pages.forEach(p => p.url = URL.createObjectURL(p.output));
  } catch (e) { console.warn(e); }
  refresh();
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
