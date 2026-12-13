'use strict';
const $ = s => document.querySelector(s);
const FULL = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
const copy = c => c.map(p => ({ x: p.x, y: p.y }));
// Köşe bulunamazsa: her kenardan %3,5 içeride (alanın yaklaşık %86'sı), elle ayarlanabilir çerçeve
const INSET = .035;
const DEFAULT_QUAD = [{ x: INSET, y: INSET }, { x: 1 - INSET, y: INSET }, { x: 1 - INSET, y: 1 - INSET }, { x: INSET, y: 1 - INSET }];
const MAX_SOURCE = 3200, MAX_OUTPUT = 2600;   // uzun kenar, piksel
function findCorners(img, kind) {
  try { const q = Scan.detect(img, kind); return q && validQuad(q) ? q : null; }
  catch (e) { console.warn('Köşe algılama:', e); return null; }
}
let pages = [], pdfBlob = null, pdfAuto = '', activeIndex = 0;
let edit = null, fil = null, filterPreviewUrl = null;
let thumbDrag = null, cropPaintFrame = 0, idInput = null, pendingIdGroup = null, idGroupCounter = 0;

/* ---------- yardımcılar ---------- */
function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  if (id === 'editor') requestAnimationFrame(scrollActiveIntoView);
}
function toast(t) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(e.timer); e.timer = setTimeout(() => e.hidden = true, 3800); }
async function busy(fn) {
  $('#busy').hidden = false;
  await new Promise(r => requestAnimationFrame(() => setTimeout(r, 25)));
  try { return await fn(); }
  catch (e) { console.error(e); toast(e && e.message ? e.message : 'İşlem tamamlanamadı. Tekrar dene.'); return undefined; }
  finally { $('#busy').hidden = true; }
}
function loadImg(blob) {
  return new Promise((ok, no) => {
    const url = URL.createObjectURL(blob), im = new Image();
    im.onload = () => { URL.revokeObjectURL(url); ok(im); };
    im.onerror = () => { URL.revokeObjectURL(url); no(new Error('Görüntü okunamadı.')); };
    im.src = url;
  });
}
const toJpeg = (c, q = .92) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('Görüntü JPEG olarak kaydedilemedi.')), 'image/jpeg', q));
function areaOf(q) { let a = 0; for (let i = 0; i < 4; i++) { const p = q[i], n = q[(i + 1) % 4]; a += p.x * n.y - n.x * p.y; } return Math.abs(a) / 2; }
function validQuad(q) {
  if (!Array.isArray(q) || q.length !== 4 || q.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)) return false;
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < .0005) return false;
    const next = Math.sign(cross); if (sign && next !== sign) return false; sign = next;
  }
  return areaOf(q) > .005;
}
function centeredCorners(w, h, ratio) {
  let rw = w * .9, rh = rw / ratio;
  if (rh > h * .9) { rh = h * .9; rw = rh * ratio; }
  const x = (w - rw) / 2, y = (h - rh) / 2;
  return [{ x: x / w, y: y / h }, { x: (x + rw) / w, y: y / h }, { x: (x + rw) / w, y: (y + rh) / h }, { x: x / w, y: (y + rh) / h }];
}

/* ---------- cihaz içi taslak ---------- */
const dbp = new Promise((ok, no) => {
  if (!('indexedDB' in window)) { no(new Error('Bu tarayıcı yerel taslak saklamayı desteklemiyor.')); return; }
  const r = indexedDB.open('belge-tara', 1);
  r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('draft')) r.result.createObjectStore('draft'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error || new Error('Yerel kayıt açılamadı.'));
});
async function store(mode, fn) {
  const db = await dbp;
  return new Promise((ok, no) => {
    const t = db.transaction('draft', mode), req = fn(t.objectStore('draft'));
    t.oncomplete = () => ok(req && req.result); t.onerror = () => no(t.error || new Error('Yerel kayıt hatası.')); t.onabort = () => no(t.error || new Error('Yerel kayıt iptal edildi.'));
  });
}
async function save() {
  try {
    const data = pages.map(({ url, ...p }) => p);
    await store('readwrite', s => data.length ? s.put(data, 'pages') : s.delete('pages'));
  } catch (e) { console.warn(e); toast('Taslak saklanamadı. PDF’yi kaydetmeden sayfayı kapatma.'); }
}

/* ---------- görüntü işleme ---------- */
async function render(p) {
  if (!validQuad(p.corners)) throw new Error('Kırpma köşeleri geçerli bir dörtgen oluşturmuyor.');
  const src = await loadImg(p.source);
  const flat = Scan.rotate(Scan.warp(src, p.corners, MAX_OUTPUT), p.turn || 0);
  const out = Scan.filter(flat, p.filter || 'doc');
  p.output = await toJpeg(out, p.kind === 'id' ? .94 : .92);
  p.w = out.width; p.h = out.height;
  if (p.url) URL.revokeObjectURL(p.url);
  p.url = URL.createObjectURL(p.output);
}
async function addFiles(files, kind = 'page', idGroup = null) {
  const picked = [...files].filter(f => f && f.type && f.type.startsWith('image/'));
  if (!picked.length) return;
  await busy(async () => {
    let missed = 0, failures = 0;
    for (const f of picked) {
      try {
        const img = await loadImg(f);
        const k = Math.min(1, MAX_SOURCE / Math.max(img.width, img.height));
        const c = Scan.canvas(img.width * k, img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const found = findCorners(c, kind);
        if (!found) missed++;
        const source = await toJpeg(c, kind === 'id' ? .95 : .92);
        const p = {
          source, corners: found || copy(DEFAULT_QUAD), turn: 0,
          filter: kind === 'id' ? 'color' : 'doc', kind,
          detected: !!found, cropConfirmed: kind !== 'id',
          idGroup: kind === 'id' ? idGroup : null
        };
        await render(p);
        // Kimliğin ikinci yüzü eşinin hemen arkasına girsin ki aynı A4'e düşsün
        const mate = idGroup ? pages.findIndex(q => q.idGroup === idGroup) : -1;
        const pos = mate >= 0 ? mate + 1 : pages.length;
        pages.splice(pos, 0, p); activeIndex = pos;
      } catch (e) { console.error(e); failures++; }
    }
    await save();
    if (failures) toast(`${failures} görüntü okunamadı; diğer sayfalar eklendi.`);
    else if (missed) toast(kind === 'id' ? 'Kimlik kenarları bulunamadı. Kartı kırp ekranında elle çerçevelemeden PDF alınmayacak.' : 'Bazı sayfaların kenarları bulunamadı. Kırp ile elle düzeltebilirsin.');
  });
  refresh();
  if (pages.length) show('editor');
  if (kind === 'id' && idGroup) {
    const count = pages.filter(p => p.kind === 'id' && p.idGroup === idGroup).length;
    if (count === 1) { pendingIdGroup = idGroup; $('#scanIdBack').hidden = false; toast('Ön yüz eklendi. Arka yüz için “Kimliğin diğer yüzünü tara” düğmesine bas.'); }
    else { pendingIdGroup = null; $('#scanIdBack').hidden = true; }
  }
}

/* ---------- yatay sayfa kartları ve alt PDF küçük önizlemeleri ---------- */
function makeButton(text, className, handler, aria) {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.className = className || ''; b.onclick = handler;
  if (aria) b.setAttribute('aria-label', aria);
  return b;
}
function refresh() {
  const list = $('#list'), thumbs = $('#thumbs');
  list.textContent = ''; thumbs.textContent = '';
  if (activeIndex >= pages.length) activeIndex = Math.max(0, pages.length - 1);
  pages.forEach((p, i) => {
    const card = document.createElement('article'); card.className = 'card' + (i === activeIndex ? ' active' : ''); card.dataset.index = String(i);
    const top = document.createElement('div'); top.className = 'card-top';
    const number = document.createElement('div'); number.className = 'page-number'; number.textContent = `Sayfa ${i + 1}`;
    const status = document.createElement('span'); status.className = 'status';
    status.textContent = p.kind === 'id' ? (p.cropConfirmed ? 'Kimlik' : 'Köşe kontrolü gerekli') : (p.detected ? 'Algılandı' : 'Kontrol et');
    number.append(status);
    const del = makeButton('×', 'delete-icon', () => remove(i), `${i + 1}. sayfayı sil`);
    top.append(number, del);
    const picture = makeButton('', 'card-image', () => { setActive(i, false); openCrop(i); }, `Sayfa ${i + 1} köşelerini düzenle`);
    const im = document.createElement('img'); im.src = p.url; im.alt = `Sayfa ${i + 1} ön izlemesi`; picture.append(im);
    const title = document.createElement('div'); title.className = 'card-title';
    title.textContent = p.kind === 'id' ? `Kimlik ${i + 1}` : `Belge sayfası ${i + 1}`;
    const actions = document.createElement('div'); actions.className = 'card-actions';
    actions.append(
      makeButton('✧ Otomatik', 'auto', () => redetect(i)),
      makeButton('Köşeleri', '', () => openCrop(i)),
      makeButton('Filtre', '', () => openFilter(i))
    );
    card.append(top, picture, title, actions); list.append(card);

    const t = document.createElement('div'); t.className = 'pdf-thumb' + (i === activeIndex ? ' active' : ''); t.dataset.index = String(i);
    const ti = document.createElement('img'); ti.src = p.url; ti.alt = `PDF sayfa ${i + 1}`;
    const tn = document.createElement('div'); tn.className = 'thumb-no'; tn.textContent = String(i + 1);
    const grip = makeButton('⠿', 'drag-handle', () => {}, `Sayfa ${i + 1} sıralama tutamacı`);
    grip.addEventListener('pointerdown', startThumbDrag);
    t.append(ti, tn, grip);
    t.addEventListener('click', e => { if (e.target.closest('.drag-handle') || thumbDrag) return; setActive(i, true); });
    thumbs.append(t);
  });
  $('#count').textContent = `${pages.length} sayfa`;
  $('#resume').hidden = $('#wipe').hidden = !pages.length;
  $('#resumeInfo').textContent = `Yarım kalan ${pages.length} sayfa`;
  // Tek yüzü kalan kimlik varsa (silme sonrası dahil) diğer yüz düğmesini göster
  const single = [...pages].reverse().find(p => p.kind === 'id' && pages.filter(q => q.idGroup === p.idGroup).length === 1);
  pendingIdGroup = single ? single.idGroup : null;
  $('#scanIdBack').hidden = !single;
  requestAnimationFrame(scrollActiveIntoView);
}
function scrollActiveIntoView() {
  if (!pages.length || $('#editor').classList.contains('active') === false) return;
  const card = $('#list').querySelector(`.card[data-index="${activeIndex}"]`);
  const thumb = $('#thumbs').querySelector(`.pdf-thumb[data-index="${activeIndex}"]`);
  if (card) card.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  if (thumb) thumb.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
}
let railScrollTimer = null;
$('#list').addEventListener('scroll', () => {
  if (railScrollTimer) clearTimeout(railScrollTimer);
  railScrollTimer = setTimeout(() => {
    const rail = $('#list'), railRect = rail.getBoundingClientRect(), center = railRect.left + rail.clientWidth / 2;
    let nearest = activeIndex, distanceBest = Infinity;
    rail.querySelectorAll('.card').forEach(card => {
      const rect = card.getBoundingClientRect(), centerCard = rect.left + rect.width / 2;
      const d = Math.abs(centerCard - center);
      if (d < distanceBest) { distanceBest = d; nearest = Number(card.dataset.index); }
    });
    if (nearest !== activeIndex) setActive(nearest, false);
  }, 70);
});
function setActive(i, scroll = true) {
  if (i < 0 || i >= pages.length) return;
  activeIndex = i;
  document.querySelectorAll('.card').forEach((el, n) => el.classList.toggle('active', n === i));
  document.querySelectorAll('.pdf-thumb').forEach((el, n) => el.classList.toggle('active', n === i));
  if (scroll) scrollActiveIntoView();
}
async function reorder(from, to) {
  if (from === to || from < 0 || to < 0 || from >= pages.length || to >= pages.length) return;
  const selected = pages[activeIndex];
  const [item] = pages.splice(from, 1); pages.splice(to, 0, item);
  activeIndex = pages.indexOf(selected);
  pdfBlob = null; await save(); refresh();
}
async function move(i, d) { await reorder(i, i + d); }
let undoItems = null, undoTimer = 0;
function hideUndo() { clearTimeout(undoTimer); undoItems = null; $('#undo').hidden = true; }
function offerUndo(items, label) {
  hideUndo(); $('#toast').hidden = true;
  undoItems = items; $('#undoText').textContent = label; $('#undo').hidden = false;
  undoTimer = setTimeout(hideUndo, 10000);
}
async function undoDelete() {
  if (!undoItems) return;
  const items = undoItems; hideUndo(); pdfBlob = null;
  for (const { page, index } of items) {
    page.url = URL.createObjectURL(page.output);
    pages.splice(Math.min(index, pages.length), 0, page);
  }
  activeIndex = Math.min(items[0].index, pages.length - 1);
  await save(); refresh(); show('editor');
}
async function remove(i) {
  if (!pages[i] || !confirm(`${i + 1}. sayfa silinsin mi?`)) return;
  const selected = pages[activeIndex], page = pages[i];
  if (page.url) URL.revokeObjectURL(page.url);
  pages.splice(i, 1); activeIndex = pages.indexOf(selected); pdfBlob = null;
  if (activeIndex < 0) activeIndex = Math.max(0, Math.min(i, pages.length - 1));
  offerUndo([{ page, index: i }], 'Sayfa silindi.');
  await save(); refresh();
  if (!pages.length) show('home');
}
async function clearAll() {
  hideUndo();
  pages.forEach(p => { if (p.url) URL.revokeObjectURL(p.url); });
  pages = []; activeIndex = 0; pdfBlob = null; pendingIdGroup = null;
  if ($('#name')) $('#name').value = '';
  $('#scanIdBack').hidden = true;
  await save(); refresh(); show('home');
}
async function deleteAll() {
  if (!pages.length || !confirm('Tüm sayfalar bu telefondan silinsin mi?')) return;
  const items = pages.map((page, index) => ({ page, index }));
  await clearAll();
  offerUndo(items, 'Tüm sayfalar silindi.');
}
function startThumbDrag(e) {
  if (thumbDrag || (e.button !== undefined && e.button !== 0)) return;
  e.preventDefault();
  const card = e.currentTarget.closest('.pdf-thumb');
  if (!card) return;
  const from = Number(card.dataset.index);
  thumbDrag = { from, to: from, card, pointerId: e.pointerId, x: e.clientX, y: e.clientY, frame: 0 };
  card.classList.add('dragging');
  try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
  document.addEventListener('pointermove', onThumbDragMove, { passive: false });
  document.addEventListener('pointerup', onThumbDragEnd);
  document.addEventListener('pointercancel', onThumbDragEnd);
  document.addEventListener('touchmove', blockScroll, { passive: false });
  thumbDrag.frame = requestAnimationFrame(dragTick);
}
const blockScroll = e => e.preventDefault();
function onThumbDragMove(e) {
  if (!thumbDrag || e.pointerId !== thumbDrag.pointerId) return;
  e.preventDefault();
  thumbDrag.x = e.clientX; thumbDrag.y = e.clientY;
}
/* Parmak şeridin kenarındayken şerit kendiliğinden kayar */
function dragTick() {
  if (!thumbDrag) return;
  const rail = $('#thumbs'), r = rail.getBoundingClientRect(), { x } = thumbDrag;
  if (x < r.left + 40) rail.scrollLeft -= 7;
  else if (x > r.right - 40) rail.scrollLeft += 7;
  const over = document.elementFromPoint(Math.min(r.right - 4, Math.max(r.left + 4, x)), r.top + r.height / 2)?.closest('.pdf-thumb');
  document.querySelectorAll('.pdf-thumb').forEach(t => t.classList.toggle('drag-target', t === over && t !== thumbDrag.card));
  if (over) thumbDrag.to = Number(over.dataset.index);
  thumbDrag.frame = requestAnimationFrame(dragTick);
}
async function onThumbDragEnd(e) {
  if (!thumbDrag || e.pointerId !== thumbDrag.pointerId) return;
  const d = thumbDrag; thumbDrag = null;
  cancelAnimationFrame(d.frame);
  document.removeEventListener('pointermove', onThumbDragMove);
  document.removeEventListener('pointerup', onThumbDragEnd);
  document.removeEventListener('pointercancel', onThumbDragEnd);
  document.removeEventListener('touchmove', blockScroll);
  d.card.classList.remove('dragging');
  document.querySelectorAll('.pdf-thumb').forEach(t => t.classList.remove('drag-target'));
  if (e.type === 'pointerup') await reorder(d.from, d.to);   // iptal olan dokunuş sırayı değiştirmez
}

/* ---------- otomatik yeniden algılama ---------- */
async function redetect(i) {
  const p = pages[i]; if (!p) return;
  await busy(async () => {
    const src = await loadImg(p.source), found = findCorners(src, p.kind);
    if (!found) { toast(p.kind === 'id' ? 'Kimlik köşeleri bulunamadı. Elle düzeltme gerekli.' : 'Belge köşeleri bulunamadı. Elle düzeltmeyi dene.'); return; }
    const next = { ...p, corners: found, detected: true, cropConfirmed: p.kind !== 'id', url: null };
    await render(next);
    if (p.url) URL.revokeObjectURL(p.url);
    pages[i] = next; await save();
  });
  refresh();
}

/* ---------- kırpma / köşe düzeltme: fotoğraf tek kez çizilir, sürüklemede yalnızca katman güncellenir ---------- */
const baseCv = $('#baseCanvas'), cv = $('#cropCanvas');
async function openCrop(i) {
  const p = pages[i]; if (!p) return;
  show('crop');
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const img = await loadImg(p.source);
  edit = { i, img, corners: copy(p.corners), turn: p.turn || 0, drag: -1, changed: false, base: null, view: null, ratioMode: 0 };
  drawCrop();
  $('#cropStatus').textContent = p.kind === 'id' && !p.cropConfirmed ? 'Kimlik kenarları doğrulanmadı; dört köşeyi elle ayarla.' : (p.detected ? 'Otomatik köşeleri kontrol et; gerekirse düzelt.' : 'Köşeleri elle ayarlayabilirsin.');
}
function drawCrop() {
  if (!edit) return;
  const stage = $('#stage'), rot = Scan.rotate(edit.img, edit.turn);
  const maxW = Math.max(40, stage.clientWidth - 18), maxH = Math.max(40, stage.clientHeight - 18);
  const scale = Math.min(maxW / rot.width, maxH / rot.height);
  const w = Math.max(1, rot.width * scale), h = Math.max(1, rot.height * scale), dpr = Math.min(2, window.devicePixelRatio || 1);
  for (const c of [baseCv, cv]) {
    c.style.width = `${w}px`; c.style.height = `${h}px`;
    c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(h * dpr));
    c.style.left = '50%'; c.style.top = '50%';
  }
  edit.base = rot; edit.view = { w, h, dpr };
  const bx = baseCv.getContext('2d'); bx.setTransform(dpr, 0, 0, dpr, 0, 0); bx.clearRect(0, 0, w, h); bx.drawImage(rot, 0, 0, w, h);
  paintCrop();
}
function toView(p) {
  let { x, y } = p;
  for (let t = 0; t < edit.turn; t++) [x, y] = [1 - y, x];
  return { x: x * edit.view.w, y: y * edit.view.h };
}
function fromView(v) {
  let x = Math.min(1, Math.max(0, v.x / edit.view.w)), y = Math.min(1, Math.max(0, v.y / edit.view.h));
  for (let t = 0; t < edit.turn; t++) [x, y] = [y, 1 - x];
  return { x, y };
}
function paintCrop() {
  if (!edit || !edit.view) return;
  const x = cv.getContext('2d'), { w, h, dpr } = edit.view;
  x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h);
  const pts = edit.corners.map(toView);
  x.beginPath(); pts.forEach((p, i) => i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)); x.closePath();
  x.fillStyle = '#1687e81c'; x.fill(); x.strokeStyle = '#1687e8'; x.lineWidth = 2.4; x.setLineDash([6, 3]); x.stroke(); x.setLineDash([]);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]; x.beginPath(); x.arc(p.x, p.y, 13, 0, Math.PI * 2); x.fillStyle = '#1687e8'; x.fill(); x.lineWidth = 3; x.strokeStyle = '#fff'; x.stroke();
    x.fillStyle = '#fff'; x.font = 'bold 11px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(i + 1), p.x, p.y);
  }
  if (edit.drag >= 0) {
    const p = pts[edit.drag], R = 43, cx = p.x < w / 2 ? w - R - 5 : R + 5, cy = R + 5;
    const sx = p.x / w * edit.base.width, sy = p.y / h * edit.base.height, sw = R / 2.1 * edit.base.width / w, sh = R / 2.1 * edit.base.height / h;
    x.save(); x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.clip(); x.fillStyle = '#101820'; x.fillRect(cx - R, cy - R, R * 2, R * 2);
    x.drawImage(edit.base, sx - sw, sy - sh, sw * 2, sh * 2, cx - R, cy - R, R * 2, R * 2); x.restore();
    x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.lineWidth = 2; x.strokeStyle = '#fff'; x.stroke();
  }
}
const at = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
cv.onpointerdown = e => {
  if (!edit) return;
  const p = at(e), d = edit.corners.map(toView).map(q => Math.hypot(q.x - p.x, q.y - p.y)), m = Math.min(...d);
  if (m > 44) return;
  e.preventDefault(); edit.drag = d.indexOf(m); try { cv.setPointerCapture(e.pointerId); } catch (_) {} paintCrop();
};
cv.onpointermove = e => {
  if (!edit || edit.drag < 0) return;
  e.preventDefault();
  const candidate = copy(edit.corners); candidate[edit.drag] = fromView(at(e));
  if (validQuad(candidate)) { edit.corners = candidate; edit.changed = true; }
  if (!cropPaintFrame) cropPaintFrame = requestAnimationFrame(() => { cropPaintFrame = 0; paintCrop(); });
};
cv.onpointerup = cv.onpointercancel = () => { if (!edit) return; edit.drag = -1; paintCrop(); };
$('#cropCancel').onclick = () => { edit = null; show('editor'); };
$('#cropRotate').onclick = () => { if (!edit) return; edit.turn = (edit.turn + 1) % 4; edit.changed = true; drawCrop(); };
$('#cropFull').onclick = () => { if (!edit) return; edit.corners = copy(FULL); edit.changed = true; paintCrop(); };
$('#cropAuto').onclick = () => busy(async () => {
  if (!edit) return;
  const p = pages[edit.i], f = findCorners(edit.img, p.kind);
  if (f) { edit.corners = f; edit.changed = true; paintCrop(); $('#cropStatus').textContent = 'Köşeler yeniden algılandı. Kontrol edip uygula.'; }
  else { edit.corners = copy(DEFAULT_QUAD); paintCrop(); $('#cropStatus').textContent = 'Otomatik algılama bulamadı. Mavi noktaları elle ayarla.'; toast('Köşeler bulunamadı; elle ayarlayabilirsin.'); }
});
$('#cropRatio').onclick = () => {
  if (!edit) return;
  edit.ratioMode = (edit.ratioMode + 1) % 3;
  const p = pages[edit.i], W = edit.img.width, H = edit.img.height;
  // Oran ekranda görünen yöne göre: A4 dikey, kimlik yatay (90° döndürülmüşse tersi)
  let ratio = edit.ratioMode === 1 ? 210 / 297 : edit.ratioMode === 2 ? 1.586 : null;
  if (ratio && edit.turn % 2) ratio = 1 / ratio;
  edit.corners = ratio ? centeredCorners(W, H, ratio) : copy(FULL);
  edit.changed = true; paintCrop();
  $('#cropStatus').textContent = ['Serbest alan', 'A4 oranı', 'Kimlik kartı oranı'][edit.ratioMode] + ' uygulandı; köşeleri kontrol et.';
};
$('#cropOk').onclick = async () => {
  if (!edit) return;
  const p = pages[edit.i];
  if (!validQuad(edit.corners)) { toast('Köşeler kesişiyor. Dört noktayı tekrar düzenle.'); return; }
  if (p.kind === 'id' && !p.detected && !edit.changed) { toast('Kimlik kenarlarını otomatik algıla veya dört köşeyi elle ayarla.'); return; }
  if (p.kind === 'id' && areaOf(edit.corners) > .94 && !p.detected) { toast('Kimlik fotoğrafının tamamı seçilmiş görünüyor. Yalnızca kartın dört kenarını çerçevele.'); return; }
  const oldEdit = edit;
  const ok = await busy(async () => {
    const next = { ...p, corners: copy(oldEdit.corners), turn: oldEdit.turn, detected: p.detected || oldEdit.changed, cropConfirmed: true, url: null };
    await render(next);
    if (p.url) URL.revokeObjectURL(p.url);
    pages[oldEdit.i] = next; await save();
    return true;
  });
  if (ok) { edit = null; refresh(); show('editor'); }
};

/* ---------- filtre ---------- */
async function openFilter(i) {
  const p = pages[i]; if (!p) return;
  show('filter'); $('#filterAll').checked = false;
  await busy(async () => {
    const src = await loadImg(p.source);
    fil = { i, mode: p.filter || (p.kind === 'id' ? 'color' : 'doc'), flat: Scan.rotate(Scan.warp(src, p.corners), p.turn || 0) };
    await preview();
  });
}
async function preview() {
  document.querySelectorAll('#filters button').forEach(b => b.classList.toggle('on', b.dataset.f === fil.mode));
  const blob = await toJpeg(Scan.filter(fil.flat, fil.mode), .92), img = $('#filterImg');
  if (filterPreviewUrl) URL.revokeObjectURL(filterPreviewUrl);
  filterPreviewUrl = URL.createObjectURL(blob); img.src = filterPreviewUrl;
}
document.querySelectorAll('#filters button').forEach(b => b.onclick = () => busy(() => { if (!fil) return; fil.mode = b.dataset.f; return preview(); }));
$('#filterCancel').onclick = () => show('editor');
$('#filterOk').onclick = async () => {
  if (!fil) return;
  await busy(async () => {
    for (const p of $('#filterAll').checked ? pages : [pages[fil.i]]) { p.filter = fil.mode; await render(p); }
    await save();
  });
  if (filterPreviewUrl) URL.revokeObjectURL(filterPreviewUrl); filterPreviewUrl = null; fil = null;
  refresh(); show('editor');
};

/* ---------- PDF ---------- */
async function makeSheets() {
  const sheets = [];
  let idSheet = null;
  for (const p of pages) {
    if (p.kind === 'id' && !p.cropConfirmed) throw new Error('Kimlik sayfasının köşeleri doğrulanmamış. Önce kimlik kartını kırpıp kontrol et.');
    if (!p.output || !p.w || !p.h) throw new Error('Bir sayfanın görüntüsü hazır değil. Sayfayı yeniden taramayı dene.');
    const img = { bytes: new Uint8Array(await p.output.arrayBuffer()), px: p.w, py: p.h };
    if (p.kind === 'id') {
      const land = p.w >= p.h;
      const w = (land ? 85.6 : 53.98) * MM, h = (land ? 53.98 : 85.6) * MM;
      if (!idSheet || idSheet.group !== p.idGroup || idSheet.images.length >= 2) {
        idSheet = { ...A4, images: [], group: p.idGroup || `id-single-${sheets.length}` };
        sheets.push(idSheet);
      }
      let y;
      if (idSheet.images.length === 0) y = A4.h - 28 * MM - h;
      else { const first = idSheet.images[0]; y = first.y - first.h - 22 * MM - h; }
      idSheet.images.push({ ...img, w, h, x: (A4.w - w) / 2, y });
    } else {
      idSheet = null;
      const land = p.w > p.h, pw = land ? A4.h : A4.w, ph = land ? A4.w : A4.h, m = 14;
      const k = Math.min((pw - 2 * m) / p.w, (ph - 2 * m) / p.h), w = p.w * k, h = p.h * k;
      sheets.push({ w: pw, h: ph, images: [{ ...img, w, h, x: (pw - w) / 2, y: (ph - h) / 2 }] });
    }
  }
  if (!sheets.length) throw new Error('PDF oluşturmak için önce sayfa ekle.');
  return sheets;
}
function stamp() {
  const d = new Date(), z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}`;
}
$('#makePdf').onclick = () => {
  const pendingId = pages.findIndex(p => p.kind === 'id' && !p.cropConfirmed);
  if (pendingId >= 0) { toast('Kimlik kartını gerçek ölçüde kullanmadan önce köşelerini kontrol et.'); openCrop(pendingId); return; }
  return busy(async () => {
  const sheets = await makeSheets();
  pdfBlob = buildPdf(sheets);
  if (!$('#name').value || $('#name').value === pdfAuto) $('#name').value = pdfAuto = 'Belge_' + stamp();
  const kb = pdfBlob.size / 1024;
  $('#info').textContent = `${sheets.length} PDF sayfası · ${kb > 1024 ? (kb / 1024).toFixed(1) + ' MB' : Math.round(kb) + ' KB'}`;
  show('done');
  });
};
$('#share').onclick = async () => {
  if (!pdfBlob) { toast('Önce PDF oluştur.'); return; }
  const name = ($('#name').value.trim().replace(/[\\/:*?"<>|]/g, '-').replace(/\.pdf$/i, '') || 'Belge') + '.pdf';
  const file = new File([pdfBlob], name, { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); }
    catch (e) { if (e.name !== 'AbortError') toast('Paylaşım açılamadı.'); }
  } else {
    const a = document.createElement('a'), url = URL.createObjectURL(file); a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
};

/* ---------- dosya seçimi ve kimlik ön/arka yüz akışı ---------- */
document.querySelectorAll('.camera').forEach(i => i.onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) addFiles(f); });
$('#gallery').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) addFiles(f); };
idInput = document.createElement('input');
idInput.type = 'file'; idInput.accept = 'image/*'; idInput.capture = 'environment'; idInput.hidden = true; document.body.append(idInput);
idInput.onchange = async () => {
  const f = [...idInput.files]; idInput.value = '';
  if (!f.length) return;
  if (!pendingIdGroup) pendingIdGroup = `id-${Date.now()}-${++idGroupCounter}`;
  await addFiles(f, 'id', pendingIdGroup);
};
$('#idStart').onclick = () => { pendingIdGroup = `id-${Date.now()}-${++idGroupCounter}`; idInput.click(); };
$('#scanIdBack').onclick = () => { if (!pendingIdGroup) { toast('Ön yüzü olmayan bir kimlik oturumu bulunamadı.'); return; } idInput.click(); };
$('#resume').onclick = () => show('editor');
$('#toHome').onclick = () => show('home');
$('#backEdit').onclick = () => show('editor');
$('#wipe').onclick = $('#clearAll').onclick = deleteAll;
$('#undoBtn').onclick = undoDelete;
$('#finish').onclick = () => { if (confirm('PDF’yi kaydettin mi? Tarama bu telefondan silinecek.')) clearAll(); };

/* ---------- taslak yükleme ---------- */
(async () => {
  try {
    const saved = await store('readonly', s => s.get('pages'));
    pages = Array.isArray(saved) ? saved : [];
    let legacyGroup = null, legacyCount = 0;
    for (const p of pages) {
      if (p.kind === 'id') {
        if (!p.idGroup) {
          if (!legacyGroup || legacyCount >= 2) { legacyGroup = `legacy-id-${Date.now()}-${legacyCount}`; legacyCount = 0; }
          p.idGroup = legacyGroup; legacyCount++;
        }
        if (p.cropConfirmed === undefined) p.cropConfirmed = false;
      } else { legacyGroup = null; legacyCount = 0; }
      if (p.source && !p.output) await render(p);
      if (p.output) p.url = URL.createObjectURL(p.output);
      else if (p.source) await render(p);
    }
    const lastId = [...pages].reverse().find(p => p.kind === 'id');
    if (lastId && pages.filter(p => p.kind === 'id' && p.idGroup === lastId.idGroup).length === 1) {
      pendingIdGroup = lastId.idGroup; $('#scanIdBack').hidden = false;
    }
    await save();
  } catch (e) { console.warn(e); toast('Önceki taslak açılamadı. Yeni tarama başlatabilirsin.'); }
  refresh();
})();

if ('serviceWorker' in navigator) {
  const hadWorker = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadWorker) toast('Yeni sürüm indirildi. Uygulamayı kapatıp açınca geçerli olur.');
  });
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    .then(reg => document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); }))
    .catch(err => console.warn('Service worker:', err)));
}
