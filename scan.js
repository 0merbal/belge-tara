/* Görüntü işleme: tamamı cihazda, harici kütüphane yok. */
'use strict';
const Scan = (() => {
  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    return c;
  }
  const ctxOf = c => c.getContext('2d', { willReadFrequently: true });

  function grayOf(data, n) {
    const g = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = .299 * data[j] + .587 * data[j + 1] + .114 * data[j + 2];
    return g;
  }
  function boxBlur(src, w, h, r) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      let s = 0; const row = y * w;
      for (let x = -r; x <= r; x++) s += src[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = s / (2 * r + 1);
        s += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = s / (2 * r + 1);
        s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
    return out;
  }

  /* ---- Köşe algılama: kenar haritası + Hough çizgileri + en iyi dörtgen ---- */
  function detect(img, kind = 'page') {
    const isId = kind === 'id';
    const sc = Math.min(1, (isId ? 640 : 480) / Math.max(img.width, img.height));
    const c = canvas(img.width * sc, img.height * sc), x = ctxOf(c);
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, c.width, c.height);
    const w = c.width, h = c.height, d = x.getImageData(0, 0, w, h).data;
    // Üç renk kanalı: aynı parlaklıkta farklı renkli zemin de ayrılsın
    const ch = [0, 1, 2].map(k => {
      const a = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) a[i] = d[i * 4 + k];
      return boxBlur(boxBlur(a, w, h, 1), w, h, 1);
    });
    const mag = new Float32Array(w * h), ang = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let X = 1; X < w - 1; X++) {
      const i = y * w + X;
      for (const g of ch) {
        const gx = g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1];
        const gy = g[i + w - 1] + 2 * g[i + w] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - w] - g[i - w + 1];
        const m = Math.hypot(gx, gy);
        if (m > mag[i]) { mag[i] = m; ang[i] = Math.atan2(gy, gx); }
      }
    }
    const sorted = Array.from(mag).sort((a, b) => a - b);
    const base = Math.max(28, sorted[Math.floor(sorted.length * .90)]);
    // Gölgede kalan soluk kenarlar için daha düşük eşiklerle de dene, en iyisini al
    let best = null;
    for (const thr of [base, Math.max(24, base * .65), Math.max(20, base * .4)]) {
    const edge = new Uint8Array(w * h), pts = [];
    for (let y = 2; y < h - 2; y++) for (let X = 2; X < w - 2; X++) {
      const i = y * w + X;
      if (mag[i] < thr) continue;
      const dx = Math.round(Math.cos(ang[i])), dy = Math.round(Math.sin(ang[i]));
      if (mag[i] >= mag[i + dy * w + dx] && mag[i] >= mag[i - dy * w - dx]) { edge[i] = 1; pts.push(i); }
    }
    const NT = 180, diag = Math.ceil(Math.hypot(w, h)), NR = 2 * diag + 1;
    const acc = new Int32Array(NT * NR);
    const cos = [], sin = [];
    for (let t = 0; t < NT; t++) { cos.push(Math.cos(t * Math.PI / NT)); sin.push(Math.sin(t * Math.PI / NT)); }
    for (const i of pts) {
      const X = i % w, y = (i / w) | 0;
      const t0 = Math.round(((ang[i] + Math.PI) % Math.PI) * NT / Math.PI);
      for (let k = -4; k <= 4; k++) {
        const t = (t0 + k + NT) % NT;
        acc[t * NR + Math.round(X * cos[t] + y * sin[t]) + diag]++;
      }
    }
    const peaks = [], minVotes = Math.max(10, Math.min(w, h) * (isId ? .075 : .18));
    for (let i = 0; i < acc.length; i++) if (acc[i] >= minVotes) peaks.push(i);
    peaks.sort((a, b) => acc[b] - acc[a]);
    const hor = [], ver = [];
    for (const i of peaks) {
      const t = (i / NR) | 0, r = i % NR - diag;
      const isH = t >= 45 && t < 135, list = isH ? hor : ver;
      if (list.length >= 14) continue;
      const near = list.some(l => {
        let dt = Math.abs(l.t - t), rr = l.r;
        if (dt > NT / 2) { dt = NT - dt; rr = -rr; }
        return dt < 8 && Math.abs(rr - r) < 12;
      });
      if (!near) list.push({ t, r });
    }
    const cross = (a, b) => {
      const det = cos[a.t] * sin[b.t] - sin[a.t] * cos[b.t];
      if (Math.abs(det) < .3) return null;
      return { x: (a.r * sin[b.t] - b.r * sin[a.t]) / det, y: (cos[a.t] * b.r - cos[b.t] * a.r) / det };
    };
    const support = (p, q) => {
      const len = Math.hypot(q.x - p.x, q.y - p.y), n = Math.max(8, len | 0);
      let hit = 0;
      for (let s = 0; s <= n; s++) {
        const X = Math.round(p.x + (q.x - p.x) * s / n), y = Math.round(p.y + (q.y - p.y) * s / n);
        if (X < 1 || y < 1 || X >= w - 1 || y >= h - 1) continue;
        let f = 0;
        for (let v = -1; v <= 1 && !f; v++) for (let u = -1; u <= 1; u++) if (edge[(y + v) * w + X + u]) { f = 1; break; }
        hit += f;
      }
      return hit / (n + 1);
    };
    const midY = l => (l.r - cos[l.t] * w / 2) / sin[l.t];
    const midX = l => (l.r - sin[l.t] * h / 2) / cos[l.t];
    hor.sort((a, b) => midY(a) - midY(b)); ver.sort((a, b) => midX(a) - midX(b));
    for (let a = 0; a < hor.length; a++) for (let b = a + 1; b < hor.length; b++) {
      if (midY(hor[b]) - midY(hor[a]) < h * (isId ? .055 : .12)) continue;
      for (let e = 0; e < ver.length; e++) for (let f = e + 1; f < ver.length; f++) {
        if (midX(ver[f]) - midX(ver[e]) < w * (isId ? .055 : .12)) continue;
        const q = [cross(hor[a], ver[e]), cross(hor[a], ver[f]), cross(hor[b], ver[f]), cross(hor[b], ver[e])];
        if (q.some(p => !p || p.x < -w * .03 || p.y < -h * .03 || p.x > w * 1.03 || p.y > h * 1.03)) continue;
        let area = 0;
        for (let i = 0; i < 4; i++) { const p = q[i], n = q[(i + 1) % 4]; area += p.x * n.y - n.x * p.y; }
        area = Math.abs(area) / 2 / (w * h);
        if (area < (isId ? .012 : .08)) continue;
        const s = [0, 1, 2, 3].map(i => support(q[i], q[(i + 1) % 4]));
        const min = Math.min(...s), avg = (s[0] + s[1] + s[2] + s[3]) / 4;
        if (min < .35 || avg < .55) continue;
        let score = Math.pow(avg, 3) * (.5 + min) * Math.sqrt(area);
        if (isId) {
          const top = Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y);
          const bottom = Math.hypot(q[2].x - q[3].x, q[2].y - q[3].y);
          const left = Math.hypot(q[3].x - q[0].x, q[3].y - q[0].y);
          const right = Math.hypot(q[2].x - q[1].x, q[2].y - q[1].y);
          const ratio = ((top + bottom) / 2) / Math.max(1, (left + right) / 2);
          const longRatio = Math.max(ratio, 1 / Math.max(.01, ratio));
          const ratioFit = Math.exp(-Math.abs(Math.log(longRatio / 1.586)) * 1.35);
          score *= .48 + .52 * ratioFit;
        }
        if (!best || score > best.score) best = { q, score };
      }
    }
    }
    if (!best) return null;
    // Kenar içeri doğru çok az alınır; küçük kimlik kartlarında aşırı kırpmadan kaçın.
    const mx = best.q.reduce((s, p) => s + p.x, 0) / 4, my = best.q.reduce((s, p) => s + p.y, 0) / 4;
    const inset = isId ? 0.7 : 1.4;
    return best.q.map(p => {
      const len = Math.hypot(p.x - mx, p.y - my), k = len > 0 ? Math.max(0, len - inset) / len : 0;
      return { x: Math.min(1, Math.max(0, (mx + (p.x - mx) * k) / w)), y: Math.min(1, Math.max(0, (my + (p.y - my) * k) / h)) };
    });
  }

  /* ---- Perspektif düzeltme. Köşeler 0..1 aralığında: SolÜst, SağÜst, SağAlt, SolAlt ---- */
  function solve(A, b) {
    const n = b.length;
    for (let i = 0; i < n; i++) {
      let p = i;
      for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
      if (Math.abs(A[i][i]) < 1e-10) throw new Error('Perspektif düzeltme hesaplanamadı.');
      for (let r = i + 1; r < n; r++) {
        const f = A[r][i] / A[i][i];
        for (let k = i; k < n; k++) A[r][k] -= f * A[i][k];
        b[r] -= f * b[i];
      }
    }
    const x = new Array(n);
    for (let i = n - 1; i >= 0; i--) {
      let s = b[i];
      for (let k = i + 1; k < n; k++) s -= A[i][k] * x[k];
      x[i] = s / A[i][i];
    }
    return x;
  }
  function warp(img, corners, maxSide = 2200) {
    if (!Array.isArray(corners) || corners.length !== 4 || corners.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)) throw new Error('Geçersiz kırpma köşeleri.');
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = corners[i], b = corners[(i + 1) % 4], c = corners[(i + 2) % 4];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(cross) < .0005 || (sign && Math.sign(cross) !== sign)) throw new Error('Köşeler kesişiyor; lütfen dört köşeyi düzelt.');
      sign = Math.sign(cross);
    }
    const W = img.width, H = img.height;
    const p = corners.map(c => ({ x: c.x * (W - 1), y: c.y * (H - 1) }));
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    let ow = Math.max(dist(p[0], p[1]), dist(p[3], p[2])), oh = Math.max(dist(p[0], p[3]), dist(p[1], p[2]));
    const k = Math.min(1, maxSide / Math.max(ow, oh));
    ow = Math.max(60, Math.round(ow * k)); oh = Math.max(60, Math.round(oh * k));
    const A = [], b = [], dst = [[0, 0], [ow - 1, 0], [ow - 1, oh - 1], [0, oh - 1]];
    dst.forEach(([u, v], i) => {
      A.push([u, v, 1, 0, 0, 0, -u * p[i].x, -v * p[i].x]); b.push(p[i].x);
      A.push([0, 0, 0, u, v, 1, -u * p[i].y, -v * p[i].y]); b.push(p[i].y);
    });
    const m = solve(A, b);
    if (m.some(v => !Number.isFinite(v))) throw new Error('Perspektif dönüşümü geçersiz.');
    const sc = canvas(W, H), sx = ctxOf(sc);
    sx.drawImage(img, 0, 0);
    const s = sx.getImageData(0, 0, W, H).data;
    const oc = canvas(ow, oh), ox = ctxOf(oc), out = ox.createImageData(ow, oh), o = out.data;
    for (let v = 0, j = 0; v < oh; v++) for (let u = 0; u < ow; u++, j += 4) {
      const z = m[6] * u + m[7] * v + 1;
      const X = Math.min(W - 1.001, Math.max(0, (m[0] * u + m[1] * v + m[2]) / z));
      const Y = Math.min(H - 1.001, Math.max(0, (m[3] * u + m[4] * v + m[5]) / z));
      const x0 = X | 0, y0 = Y | 0, fx = X - x0, fy = Y - y0, i = (y0 * W + x0) * 4, n = i + W * 4;
      for (let c = 0; c < 3; c++)
        o[j + c] = (s[i + c] * (1 - fx) + s[i + 4 + c] * fx) * (1 - fy) + (s[n + c] * (1 - fx) + s[n + 4 + c] * fx) * fy;
      o[j + 3] = 255;
    }
    ox.putImageData(out, 0, 0);
    sc.width = sc.height = 1;
    return oc;
  }

  /* ---- Gölge haritası: küçük kopyada "en açık komşu" (kağıt rengi) bulunur ---- */
  function background(src) {
    const sc = Math.min(1, 220 / Math.max(src.width, src.height));
    const c = canvas(src.width * sc, src.height * sc), x = ctxOf(c);
    x.drawImage(src, 0, 0, c.width, c.height);
    const w = c.width, h = c.height, d = x.getImageData(0, 0, w, h).data, R = 5;
    const maps = [0, 1, 2].map(k => {
      let a = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) a[i] = d[i * 4 + k];
      for (const horiz of [true, false]) {
        const out = new Float32Array(w * h);
        for (let y = 0; y < h; y++) for (let X = 0; X < w; X++) {
          let m = 0;
          for (let r = -R; r <= R; r++) {
            const xx = horiz ? Math.min(w - 1, Math.max(0, X + r)) : X;
            const yy = horiz ? y : Math.min(h - 1, Math.max(0, y + r));
            if (a[yy * w + xx] > m) m = a[yy * w + xx];
          }
          out[y * w + X] = m;
        }
        a = out;
      }
      return boxBlur(boxBlur(a, w, h, R), w, h, R);
    });
    return { w, h, maps };
  }

  /* mode: doc | orig | color | gray | bw */
  function filter(src, mode) {
    const w = src.width, h = src.height, c = canvas(w, h), x = ctxOf(c);
    x.drawImage(src, 0, 0);
    if (mode === 'orig') return c;
    const im = x.getImageData(0, 0, w, h), d = im.data;
    if (mode === 'color') {                       // canlı renk, gölgeye dokunmaz
      for (let i = 0; i < d.length; i += 4) {
        const y = .299 * d[i] + .587 * d[i + 1] + .114 * d[i + 2];
        for (let k = 0; k < 3; k++) d[i + k] = ((y + (d[i + k] - y) * 1.25) - 128) * 1.12 + 132;
      }
    } else {
      const bg = background(src);
      const at = (m, fx, fy) => {
        const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(bg.w - 1, x0 + 1), y1 = Math.min(bg.h - 1, y0 + 1);
        const ax = fx - x0, ay = fy - y0;
        return (m[y0 * bg.w + x0] * (1 - ax) + m[y0 * bg.w + x1] * ax) * (1 - ay) +
               (m[y1 * bg.w + x0] * (1 - ax) + m[y1 * bg.w + x1] * ax) * ay;
      };
      for (let y = 0, i = 0; y < h; y++) for (let X = 0; X < w; X++, i += 4) {
        const fx = X * (bg.w - 1) / Math.max(1, w - 1), fy = y * (bg.h - 1) / Math.max(1, h - 1);
        for (let k = 0; k < 3; k++) d[i + k] = d[i + k] * 255 / Math.max(40, at(bg.maps[k], fx, fy));
        if (mode === 'doc') {
          for (let k = 0; k < 3; k++) d[i + k] = (d[i + k] - 35) * 255 / 195;
        } else {
          const g = .299 * d[i] + .587 * d[i + 1] + .114 * d[i + 2];
          const v = mode === 'gray' ? (g - 25) * 255 / 215 : (g - 150) * 255 / 70;
          d[i] = d[i + 1] = d[i + 2] = v;
        }
      }
    }
    x.putImageData(im, 0, 0);
    return c;
  }

  function rotate(src, quarter) {
    const q = ((quarter % 4) + 4) % 4;
    const c = canvas(q % 2 ? src.height : src.width, q % 2 ? src.width : src.height), x = ctxOf(c);
    x.translate(c.width / 2, c.height / 2); x.rotate(q * Math.PI / 2);
    x.drawImage(src, -src.width / 2, -src.height / 2);
    return c;
  }
  return { canvas, detect, warp, filter, rotate };
})();
