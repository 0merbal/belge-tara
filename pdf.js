/* Küçük PDF yazıcı: JPEG sayfaları verilen fiziksel ölçülere yerleştirir. */
'use strict';
const A4 = { w: 595.28, h: 841.89 };
const MM = 72 / 25.4;
function buildPdf(sheets) {
  if (!Array.isArray(sheets) || !sheets.length) throw new Error('PDF için sayfa bulunamadı.');
  const enc = new TextEncoder(), parts = [], offsets = [];
  let len = 0;
  const put = d => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); len += b.length; };
  const obj = (id, body, stream) => {
    offsets[id] = len; put(`${id} 0 obj\n${body}\n`);
    if (stream) { put('stream\n'); put(stream); put('\nendstream\n'); }
    put('endobj\n');
  };
  put('%PDF-1.4\n%âãÏÓ\n');
  let next = 3;
  const kids = [];
  for (const s of sheets) {
    if (!Number.isFinite(s.w) || !Number.isFinite(s.h) || s.w <= 0 || s.h <= 0) throw new Error('PDF sayfa ölçüsü geçersiz.');
    const pageId = next++, contentId = next++;
    const imgs = (s.images || []).map(i => ({ ...i, id: next++ }));
    kids.push(`${pageId} 0 R`);
    const content = enc.encode(imgs.map((i, n) =>
      `q ${i.w.toFixed(2)} 0 0 ${i.h.toFixed(2)} ${i.x.toFixed(2)} ${i.y.toFixed(2)} cm /I${n} Do Q`).join('\n'));
    obj(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${s.w.toFixed(2)} ${s.h.toFixed(2)}] /Resources << /XObject << ${imgs.map((i, n) => `/I${n} ${i.id} 0 R`).join(' ')} >> >> /Contents ${contentId} 0 R >>`);
    obj(contentId, `<< /Length ${content.length} >>`, content);
    for (const i of imgs) {
      if (!(i.bytes instanceof Uint8Array) || !i.bytes.length || !i.px || !i.py || i.w <= 0 || i.h <= 0) throw new Error('PDF görüntü verisi geçersiz.');
      obj(i.id, `<< /Type /XObject /Subtype /Image /Width ${i.px} /Height ${i.py} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${i.bytes.length} >>`, i.bytes);
    }
  }
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`);
  const xref = len;
  put(`xref\n0 ${next}\n0000000000 65535 f \n`);
  for (let i = 1; i < next; i++) put(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${next} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
