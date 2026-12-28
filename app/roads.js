/**
 * Les routes et leurs limites, gardées sur le téléphone : le RoadStore de l'app Android, pour un navigateur.
 * Un fichier par carré de 1° (github.com/xag/speed-limit-tiles, format décrit dans son build.py). Les carrés à moins
 * de 30 km de la position sont téléchargés ; un carré est retéléchargé quand son empreinte dans le manifeste a changé.
 */
export const BASE = 'https://xag.github.io/speed-limit-tiles/data2/';
const NEAR_KM = 30;              // on garde les carrés à moins de cette distance
const MAX_M = 30;                // route la plus proche : au plus à cette distance
const ACROSS_M = 25;             // ce que coûte, en mètres, une route en travers du sens de la marche
const DAY = 24 * 3600 * 1000;
const ALONG_ASSUMED = 1, AGAINST_ASSUMED = 2, ONE_WAY = 4;
const rad = Math.PI / 180;

export const cell = (lat, lon) => Math.floor(lat) + '_' + Math.floor(lon);

/** Les carrés à moins de 30 km de la position. */
export function near(lat, lon) {
  const dLat = NEAR_KM / 111.32, dLon = NEAR_KM / (111.32 * Math.cos(lat * rad));
  const cells = new Set([cell(lat, lon)]);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) cells.add(cell(lat + i * dLat, lon + j * dLon));
  return cells;
}

/** Un dixième de carré, lu dans le fichier : [{along, against, flags, name, ys, xs}], coordonnées en 1e-5 degré. */
export async function readTile(pack, idx) {
  const head = new DataView(pack);
  if (head.getUint32(0) !== 0x53504432) throw new Error('format inconnu');          // « SPD2 »
  const offset = head.getUint32(4 + idx * 8), length = head.getUint32(8 + idx * 8);
  if (length === 0) return [];
  const unzipped = new Blob([new Uint8Array(pack, offset, length)]).stream().pipeThrough(new DecompressionStream('gzip'));
  const b = new Uint8Array(await new Response(unzipped).arrayBuffer());
  let p = 0;
  const varint = () => {
    let v = 0, shift = 0;
    for (;;) {
      const c = b[p++];
      v |= (c & 0x7f) << shift;
      if (c < 0x80) return v >>> 0;
      shift += 7;
    }
  };
  const zigzag = () => { const v = varint(); return (v >>> 1) ^ -(v & 1); };
  const utf8 = new TextDecoder();
  const names = Array.from({ length: varint() }, () => { const n = varint(); p += n; return utf8.decode(b.subarray(p - n, p)); });
  return Array.from({ length: varint() }, () => {
    const along = b[p++], against = b[p++], flags = b[p++], name = names[varint()], n = varint();
    const ys = new Int32Array(n), xs = new Int32Array(n);
    for (let j = 0, y = 0, x = 0; j < n; j++) { ys[j] = y += zigzag(); xs[j] = x += zigzag(); }
    return { along, against, flags, name, ys, xs };
  });
}

/**
 * La route suivie, à moins de 30 m, et sa limite dans ce sens (-1 : inconnue). `heading` : le sens de la marche en
 * degrés, NaN quand il n'est pas connu. Une route en travers, ou un sens unique pris à l'envers, ne l'emporte qu'à
 * 25 m près : une rue croisée ne passe pas pour la route.
 */
export function roadAt(tile, lat, lon, heading) {
  const k = Math.cos(lat * rad), px = lon * 1e5 * k, py = lat * 1e5, moving = !Number.isNaN(heading);
  const hx = moving ? Math.sin(heading * rad) : 0, hy = moving ? Math.cos(heading * rad) : 0;
  let best = Infinity, w = null, along = true;
  for (const t of tile) {
    const { ys, xs } = t;
    for (let j = 0; j + 1 < ys.length; j++) {
      const ax = xs[j] * k - px, ay = ys[j] - py, dx = xs[j + 1] * k - px - ax, dy = ys[j + 1] - py - ay, len = dx * dx + dy * dy;
      const u = len === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len));
      const qx = ax + u * dx, qy = ay + u * dy, d = Math.sqrt(qx * qx + qy * qy) * 1.1132;      // 1e-5 degré = 1,1132 m
      if (d > MAX_M) continue;
      const dot = moving && len > 0 ? (dx * hx + dy * hy) / Math.sqrt(len) : 1;
      const cost = d + ACROSS_M * (1 - (t.flags & ONE_WAY ? Math.max(0, dot) : Math.abs(dot)));
      if (cost < best) { best = cost; w = t; along = dot >= 0; }
    }
  }
  if (!w) return { limit: -1, road: '', assumed: false };
  if (w.flags & ONE_WAY) along = w.along !== 0 || w.against === 0;
  let limit = along ? w.along : w.against;
  // Sans sens de marche, deux limites différentes : la plus haute, pour ne pas sonner à tort.
  if (!moving && w.against > limit) { limit = w.against; along = false; }
  if (limit === 0) return { limit: -1, road: w.name, assumed: false };
  return { limit, road: w.name, assumed: (w.flags & (along ? ALONG_ASSUMED : AGAINST_ASSUMED)) !== 0 };
}

/** Les cartes gardées : dans le cache du navigateur, une entrée par carré, dont l'adresse porte l'empreinte du fichier. */
export class RoadStore {
  constructor(changed = () => {}) {
    this.changed = changed;                    // l'état des téléchargements a changé
    this.busy = this.failed = false;
    this.done = this.total = 0;
    this.packs = new Map();                    // les fichiers lus en dernier
    this.tiles = new Map();
    this.held = null;
    this.queue = Promise.resolve();
  }

  /** carré -> {sha, size, key} de ce qui est gardé. */
  async kept() {
    if (this.held) return this.held;
    this.cache = await caches.open('cartes');
    const held = new Map();
    for (const r of await this.cache.keys()) {
      const m = /\/cartes\/([-\d_]+)\/([0-9a-f]+)\/(\d+)$/.exec(r.url);
      if (m) held.set(m[1], { sha: m[2], size: +m[3], key: r.url });
    }
    return this.held ??= held;
  }

  /** La route et sa limite, ou null quand le carré de cette position n'est pas sur le téléphone. */
  async at(lat, lon, heading) {
    const c = cell(lat, lon), have = (await this.kept()).get(c);
    if (!have) return null;
    const idx = Math.floor((lat - Math.floor(lat)) * 10) * 10 + Math.floor((lon - Math.floor(lon)) * 10);
    const key = have.sha + '#' + idx;
    if (!this.tiles.has(key)) {
      if (!this.packs.has(have.sha)) {
        const r = await this.cache.match(have.key);
        if (!r) { this.held.delete(c); return null; }                  // le navigateur a repris la place : il sera retéléchargé
        keep(this.packs, have.sha, await r.arrayBuffer(), 2);
      }
      keep(this.tiles, key, await readTile(this.packs.get(have.sha), idx), 6);
    }
    return roadAt(this.tiles.get(key), lat, lon, heading);
  }

  /** Télécharge les carrés proches de la position, manquants ou changés. Le manifeste est redemandé au plus une fois par jour. */
  sync(lat, lon) {
    return this.alone(async () => {
      const packs = await this.manifest(false);
      if (packs) await this.fetch(packs, near(lat, lon));
    });
  }

  /** Télécharge ce qui a été demandé : toute la France, ou les cartes gardées qui ont changé. */
  start(all) {
    if (this.busy) return;
    this.busy = true; this.failed = false; this.done = this.total = 0;
    this.changed();
    return this.alone(async () => {
      const packs = await this.manifest(true);
      const ok = packs && await this.fetch(packs, all ? Object.keys(packs) : (await this.kept()).keys(), true);
      this.failed = !ok;
    }).finally(() => { this.busy = false; this.changed(); });
  }

  /** Un seul téléchargement à la fois. */
  alone(work) { return this.queue = this.queue.catch(() => {}).then(work); }

  async missing(packs, among) {
    const held = await this.kept();
    return [...among].filter(c => packs[c] && held.get(c)?.sha !== packs[c].sha256);
  }

  /** Ce que « toute la France » ferait télécharger, en octets ; -1 sans manifeste. */
  async missingBytes() {
    const packs = await this.manifest(false);
    return packs ? (await this.missing(packs, Object.keys(packs))).reduce((n, c) => n + packs[c].size, 0) : -1;
  }

  async fetch(packs, want, shown) {
    const todo = await this.missing(packs, want);
    let ok = true;
    if (shown) { this.total = todo.length; this.changed(); }
    for (const c of todo) {
      const sha = packs[c].sha256;
      try {
        const r = await fetch(BASE + c + '.pack', { cache: 'no-cache' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const data = await r.arrayBuffer();
        const got = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(x => x.toString(16).padStart(2, '0')).join('');
        if (got !== sha) throw new Error('empreinte inattendue');
        const key = new URL(`cartes/${c}/${sha}/${data.byteLength}`, location.href).href, old = this.held.get(c);
        await this.cache.put(key, new Response(data));
        this.held.set(c, { sha, size: data.byteLength, key });
        if (old) await this.cache.delete(old.key);
      } catch (e) {
        console.warn(c, e);
        ok = false;
      }
      if (shown) { this.done++; this.changed(); }
    }
    return ok;
  }

  async manifest(force) {
    await this.kept();
    const kept = new URL('cartes/manifeste', location.href).href;
    const old = await this.cache.match(kept).then(r => r?.json());
    if (!force && old && Date.now() - old.at < DAY) return old.packs;
    try {
      const r = await fetch(BASE + 'manifest.json', { cache: 'no-cache' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const { packs } = await r.json();
      await this.cache.put(kept, new Response(JSON.stringify({ at: Date.now(), packs })));
      return packs;
    } catch (e) {
      console.warn('manifeste', e);
      return force ? null : old?.packs ?? null;
    }
  }
}

function keep(map, key, value, max) {
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value);
}
