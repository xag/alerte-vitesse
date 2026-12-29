/**
 * Les zones de danger, là où la Sécurité routière contrôle la vitesse : le Zones de l'app Android. zones.txt est le fichier
 * qu'écrit tools/zones.py de l'app Android ; il ne dit pas où sont les radars : des ronds écartés d'eux, et des itinéraires entiers.
 */
const UNIT_M = 1.1132;           // 1e-5 degré, en mètres
const ROUTE_M = 50;              // à cette distance du tracé, on est sur l'itinéraire
const SAME_ROAD_KMH = 30;        // une limite plus éloignée que cela : une autre route que celle du contrôle
const ALONG = Math.cos(40 * Math.PI / 180);

export class Zones {
  constructor(text) {
    const [head, ...lines] = text.trim().split('\n');
    this.day = head.slice(head.lastIndexOf(' ') + 1);                 // « 2026-12-29 »
    this.spots = [];                                                  // lat, lon, rayon, limite
    this.routes = [];
    for (const line of lines) {
      const [kind, ...v] = line.split(' ').map((w, i) => i ? +w : w);
      if (kind === 'z') { this.spots.push(v); continue; }
      for (let i = 2; i < v.length; i++) v[i] += v[i - 2];
      const box = [Infinity, -Infinity, Infinity, -Infinity];         // sud, nord, ouest, est
      v.forEach((x, i) => { const side = i % 2 * 2; box[side] = Math.min(box[side], x); box[side + 1] = Math.max(box[side + 1], x); });
      this.routes.push({ v, box });
    }
  }

  /** `heading` : le sens de la marche, NaN quand il n'est pas connu ; `limit` : la limite de la route, -1 quand elle ne l'est pas. */
  at(lat, lon, heading, limit) {
    const y = lat * 1e5, x = lon * 1e5, k = Math.cos(lat * Math.PI / 180), margin = ROUTE_M / UNIT_M / k;
    return this.spots.some(([a, b, radius, kmh]) => Math.hypot(a - y, (b - x) * k) * UNIT_M <= radius
        && (limit < 0 || kmh === 0 || Math.abs(limit - kmh) <= SAME_ROAD_KMH))
      || this.routes.some(({ v, box: [s, n, w, e] }) => y >= s - margin && y <= n + margin && x >= w - margin && x <= e + margin && on(v, y, x, k, heading));
  }
}

function on(p, y, x, k, heading) {
  for (let j = 0; j + 3 < p.length; j += 2) {
    const ay = (p[j] - y) * UNIT_M, ax = (p[j + 1] - x) * k * UNIT_M;
    const dy = (p[j + 2] - p[j]) * UNIT_M, dx = (p[j + 3] - p[j + 1]) * k * UNIT_M, len = dx * dx + dy * dy;
    const u = len === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len));
    if (Math.hypot(ax + u * dx, ay + u * dy) > ROUTE_M) continue;
    if (Number.isNaN(heading) || len === 0) return true;
    const a = heading * Math.PI / 180;
    if (Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) >= ALONG * Math.sqrt(len)) return true;      // une route qui la croise n'en est pas
  }
  return false;
}
