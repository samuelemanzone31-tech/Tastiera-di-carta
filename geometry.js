// Omografia (trasformazione prospettica tra il piano del foglio e l'immagine) e calibrazione.
import { FRAME, MARKER, WHITE_REF } from './layout.js?v=3';

export class Homography {
  constructor(m) { this.m = m; } // 9 elementi per righe

  // Omografia che porta i 4 punti `from` nei 4 punti `to`.
  static fromPoints(from, to) {
    const a = [];
    for (let i = 0; i < 4; i++) {
      const { x, y } = from[i], { x: u, y: v } = to[i];
      a.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
      a.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    }
    const h = solve(a);
    return h ? new Homography([...h, 1]) : null;
  }

  apply(p) {
    const m = this.m, w = m[6] * p.x + m[7] * p.y + m[8];
    return { x: (m[0] * p.x + m[1] * p.y + m[2]) / w, y: (m[3] * p.x + m[4] * p.y + m[5]) / w };
  }

  inverse() {
    const [a, b, c, d, e, f, g, h, i] = this.m;
    const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if (Math.abs(det) < 1e-12) return null;
    return new Homography([
      e * i - f * h, -(b * i - c * h), b * f - c * e,
      -(d * i - f * g), a * i - c * g, -(a * f - c * d),
      d * h - e * g, -(a * h - b * g), a * e - b * d,
    ].map(v => v / det));
  }
}

// Eliminazione di Gauss con pivot parziale su matrice aumentata n x (n+1).
function solve(a) {
  const n = a.length;
  for (let col = 0; col < n; col++) {
    let p = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[p][col])) p = r;
    if (Math.abs(a[p][col]) < 1e-12) return null;
    [a[col], a[p]] = [a[p], a[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r][col] / a[col][col];
      if (f) for (let k = col; k <= n; k++) a[r][k] -= f * a[col][k];
    }
  }
  return a.map((row, i) => row[n] / row[i]);
}

// Ordina 4 punti in senso orario come appaiono a schermo, partendo da quello in alto a sinistra.
export function sortClockwise(pts) {
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4, cy = pts.reduce((s, p) => s + p.y, 0) / 4;
  return [...pts].sort((p, q) => Math.atan2(p.y - cy, p.x - cx) - Math.atan2(q.y - cy, q.x - cx));
}

/**
 * Calibrazione dai 4 angoli della cornice nell'immagine (pixel, in qualsiasi ordine).
 * `luminance(p)` restituisce la luminosità 0..1 attorno a un punto dell'immagine.
 * Prova le 4 rotazioni possibili del foglio e sceglie quella in cui il marcatore è scuro.
 */
export function calibrate(imageCorners, luminance) {
  const corners = sortClockwise(imageCorners);
  const sheet = [
    { x: FRAME.x, y: FRAME.y }, { x: FRAME.x + FRAME.w, y: FRAME.y },
    { x: FRAME.x + FRAME.w, y: FRAME.y + FRAME.h }, { x: FRAME.x, y: FRAME.y + FRAME.h },
  ];
  const marker = { x: MARKER.x + MARKER.w / 2, y: MARKER.y + MARKER.h / 2 };
  let best = null;
  for (let r = 0; r < 4; r++) {
    const rotated = [0, 1, 2, 3].map(i => corners[(i + r) % 4]);
    const h = Homography.fromPoints(sheet, rotated);
    if (!h) continue;
    const dark = luminance(h.apply(marker)), light = luminance(h.apply(WHITE_REF));
    if (dark == null || light == null) continue;
    const contrast = light - dark;
    if (!best || contrast > best.contrast) best = { contrast, h };
  }
  if (!best) return null;
  const inv = best.h.inverse();
  if (!inv) return null;
  return {
    sheetToImage: best.h,
    imageToSheet: inv,
    contrast: best.contrast,
    // Direzione (unitaria, sul foglio) che corrisponde a "verso il basso" nell'immagine:
    // è dove si sposta l'immagine di un dito mentre scende verso la carta.
    downDirection(p) {
      const a = inv.apply(p), b = inv.apply({ x: p.x, y: p.y + 10 });
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
      return len > 0 ? { x: dx / len, y: dy / len } : { x: 0, y: -1 };
    },
  };
}
