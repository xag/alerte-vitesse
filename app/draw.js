/** Les six affichages de l'app Android, dessinés sur une toile. Une unité = un pixel CSS = un dp. */
const BG = '#101114', RED = '#E4002B', GREY = '#B8BCC6', SLATE = '#3A4152', DARK_RED = '#7A0017', WHITE = '#FFFFFF';
const FONT = 'system-ui, -apple-system, Roboto, sans-serif';
export const DISPLAYS = [['sign', 'Panneau'], ['rings', 'Cercles'], ['gauge', 'Compteur'], ['level', 'Niveau'], ['gap', 'Écart'], ['tape', 'Ruban']];

let c, s;                                        // la toile et l'état, le temps d'un dessin

function rect(color, l, t, r, b) { c.fillStyle = color; c.fillRect(l, t, r - l, b - t); }
function disc(color, x, y, r) { c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, 2 * Math.PI); c.fill(); }
function line(color, width, x1, y1, x2, y2) { c.strokeStyle = color; c.lineWidth = width; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); }
function arc(color, width, x, y, r, from, sweep) { c.strokeStyle = color; c.lineWidth = width; c.beginPath(); c.arc(x, y, r, from * Math.PI / 180, (from + sweep) * Math.PI / 180); c.stroke(); }

/** Un texte centré en x, sa hauteur de chiffre centrée en y. Rend sa largeur. */
function text(str, x, y, size, color, weight = 400, align = 'center') {
  c.font = `${weight} ${size}px ${FONT}`;
  c.fillStyle = color;
  c.textAlign = align;
  c.fillText(str, x, y + size * 0.355);
  return c.measureText(str).width;
}

/** Le nom de la route, coupé là où la place manque. */
function road(x, y, width, color = GREY, align = 'center') {
  c.font = `400 16px ${FONT}`;
  let str = s.road;
  while (str.length > 1 && c.measureText(str).width > width) str = str.replace(/.…?$/u, '…');
  text(str, x, y, 16, color, 400, align);
}

function sign(x, y, r, rim = r * 0.05) {
  const str = s.limitText;
  disc(WHITE, x, y, r);
  disc(RED, x, y, r - rim);
  disc(WHITE, x, y, r - rim - r * 0.17);
  text(str, x, y, r * (str.length > 3 ? 0.5 : str.length > 2 ? 0.62 : 0.74), '#000', 700);
}

const speedText = () => s.speed >= 0 ? String(s.speed) : '–';

/** Le chiffre de la vitesse et « km/h » sur la même ligne de base, centrés ensemble. */
function speedBlock(x, y, size) {
  c.font = `300 ${size}px ${FONT}`;
  const n = c.measureText(speedText()).width;
  c.font = `400 24px ${FONT}`;
  const left = x - (n + 8 + c.measureText('km/h').width) / 2;
  text(speedText(), left, y, size, WHITE, 300, 'left');
  text('km/h', left + n + 8, y + (size - 24) * 0.355, 24, s.over ? WHITE : GREY, 400, 'left');
}

/** Vitesse dans un cercle inachevé : l'arc tracé est la part de la limite atteinte, fermé à la limite. */
function ring(x, y, r) {
  const stroke = r * 0.2;
  c.lineCap = 'round';
  if (s.speed > 0 && s.limit >= 0) arc(WHITE, stroke, x, y, r - stroke / 2, -90, 360 * (s.limit === 0 ? 1 : Math.min(1, s.speed / s.limit)));
  text(speedText(), x, y - r * 0.075, r * 0.72, WHITE, 700);
  text('km/h', x, y + r * 0.18 + 18, 16, GREY);
}

/** Panneau, puis la vitesse ou son cercle ; l'un sous l'autre debout, côte à côte couché. */
function signScreen(b, rings) {
  if (b.land) {
    const left = b.l + 24, right = b.r - 72, half = (right - left) / 2, cy = (b.t + b.b) / 2;
    const size = Math.min(b.b - b.t - 72, half - 32), c1 = left + half / 2, c2 = c1 + half;
    sign(c1, cy, size / 2, 4);
    road(c1, cy + size / 2 + 18, half);
    if (rings) ring(c2, cy, size / 2 - 2); else speedBlock(c2, cy, Math.min(144, half * 0.45));
    return;
  }
  const x = (b.l + b.r) / 2, big = rings ? 200 : 240, second = rings ? 200 : 112, gap = rings ? 48 : 72;
  const k = Math.min(1, (b.b - b.t - 128) / (big + gap + second)), top = (b.t + b.b - k * (big + gap + second)) / 2;
  sign(x, top + k * big / 2, k * big / 2, 4);
  road(x, top + k * big + 20, b.r - b.l - 48);
  const y = top + k * (big + gap + second / 2);
  if (rings) ring(x, y, k * second / 2 - 2); else speedBlock(x, y, k * 112);
}

/** Compteur à aiguille, 0 à 180 km/h : cadran entier debout, demi-cadran couché. La plage interdite est rouge. */
function gauge(b) {
  const MAX = 180, w = b.r - b.l, h = b.b - b.t, half = b.land, start = half ? 180 : 135, sweep = half ? 180 : 270;
  let cx = (b.l + b.r) / 2, cy, r;
  if (half) {
    const l = b.l + 24, t = b.t + 16, gw = w - 96, gh = h - 32;
    cx = l + gw / 2; r = Math.min(gw / 2 * 0.98, gh / 1.1); cy = t + gh - r * 0.1;
    road(l + 4, t + 18, cx - Math.sqrt(Math.max(0, r * r - (cy - t - 30) ** 2)) - l - 12, GREY, 'left');   // jusqu'au bord du cadran
  } else {
    r = Math.min(w - 48, h - 144) / 2; cy = (b.t + b.b) / 2 - 16;
    road(cx, cy + r + 20, w - 48);
  }
  const angle = v => (start + sweep * v / MAX) * Math.PI / 180, X = (a, d) => cx + Math.cos(a) * d, Y = (a, d) => cy + Math.sin(a) * d;
  c.save();
  if (half) { c.beginPath(); c.rect(b.l, b.t - 16, w, cy + r * 0.1 - b.t + 16); c.clip(); }
  disc('#181A20', cx, cy, r);
  c.restore();
  const known = s.limit >= 0 && s.limit <= MAX, band = r * 0.035, rb = r * 0.95;
  c.lineCap = 'butt';
  arc('#3A3E48', band, cx, cy, rb, start, sweep);
  if (known) arc(RED, band * 1.8, cx, cy, rb, start + sweep * s.limit / MAX, sweep - sweep * s.limit / MAX);
  c.lineCap = 'round';
  for (let v = 0; v <= MAX; v += 10) {
    const major = v % 20 === 0, forbidden = known && v > s.limit, a = angle(v), r1 = rb - band * 1.2, r2 = r1 - r * (major ? 0.06 : 0.03);
    line(forbidden ? RED : major ? '#D0D3DA' : '#6A6E78', r * (major ? 0.012 : 0.007), X(a, r1), Y(a, r1), X(a, r2), Y(a, r2));
    if (major) text(String(v), X(a, r2 - r * 0.11), Y(a, r2 - r * 0.11), r * 0.11, forbidden ? RED : '#D0D3DA');
  }
  if (known) {
    const a = angle(s.limit), r1 = rb + band * 1.4, r2 = rb - band * 1.2 - r * 0.08;
    line(RED, r * 0.02, X(a, r1), Y(a, r1), X(a, r2), Y(a, r2));
    text(s.limitText, X(a, r * 0.52), Y(a, r * 0.52), r * 0.11, RED, 700);
  }
  if (!half) text('km/h', cx, cy + r * 0.277, r * 0.065, '#6A6E78');
  const a = angle(Math.min(MAX, s.shown)), ca = Math.cos(a), sa = Math.sin(a), tip = r * 0.84, tail = -r * 0.16;
  c.fillStyle = s.speed < 0 ? '#5A5E68' : '#FF6A1F';
  c.beginPath();
  for (const [d, e] of [[tip, 0.006], [0, 0.028], [tail, 0.02], [tail, -0.02], [0, -0.028], [tip, -0.006]]) c.lineTo(cx + ca * d - sa * r * e, cy + sa * d + ca * r * e);
  c.fill();
  disc('#2A2D35', cx, cy, r * 0.07);
  arc('#5A5E68', r * 0.01, cx, cy, r * 0.07, 0, 360);
}

/** Le niveau : l'écran entier se remplit avec la vitesse jusqu'à la ligne de la limite. */
function level(w, h, land) {
  const LINE = 0.70, { limit, shown, over } = s;
  rect(over ? DARK_RED : BG, 0, 0, w, h);
  const part = limit < 0 ? 0 : limit === 0 ? (shown > 0 ? 1 : 0) : Math.min(1, LINE * shown / limit), soft = over ? WHITE : GREY;
  if (land) {
    rect(over ? RED : SLATE, 0, 0, w * part, h);
    const x = w * LINE, size = Math.min(h * 0.5, w * 0.22), y = h * 0.46;
    if (limit >= 0) rect(WHITE, x - 2, 0, x + 2, h);
    sign(x, h * 0.5, Math.min(h * 0.17, 60));
    text(speedText(), w * 0.36, y, size, WHITE, 300);
    text('km/h', w * 0.36, y + size * 0.62, 22, soft);
    road(w * 0.36, y + size * 0.62 + 32, w * 0.5, soft);
  } else {
    rect(over ? RED : SLATE, 0, h * (1 - part), w, h);
    const y = h * (1 - LINE), size = Math.min(w * 0.44, h * 0.24);
    if (limit >= 0) rect(WHITE, 0, y - 2, w, y + 2);
    sign(w * 0.2, y, Math.min(w * 0.12, h * 0.07));
    text(speedText(), w / 2, h * 0.58, size, WHITE, 300);
    text('km/h', w / 2, h * 0.58 + size * 0.62, 22, soft);
    road(w / 2, h * 0.58 + size * 0.62 + 34, w - 48, soft);
  }
}

/** L'écart : le grand chiffre est ce qui reste avant la limite, ou ce qui la dépasse. */
function gap(w, h, land) {
  const { speed, limit, over } = s, soft = over ? WHITE : GREY, known = limit >= 0 && speed >= 0, d = speed - limit;
  const big = !known ? '–' : d > 0 ? '+' + d : String(-d);
  const under = limit < 0 ? 'limite inconnue' : speed < 0 ? 'km/h' : d > 0 ? 'km/h au-dessus' : 'km/h de marge';
  const fit = (size, width) => { c.font = `300 ${size}px ${FONT}`; return Math.min(size, size * width / c.measureText(big).width); };
  let size, bx, by, r, sx, sy, vx, vy;
  if (land) {
    size = fit(h * 0.62, w * 0.44); bx = w * 0.32; by = h * 0.43; r = Math.min(h * 0.17, w * 0.09);
    sx = vx = w * 0.72; sy = h * 0.34; vy = h * 0.70;
  } else {
    size = fit(Math.min(w * 0.66, h * 0.32), w * 0.84); bx = w / 2; by = h * 0.40; r = Math.min(w * 0.12, h * 0.07);
    sx = w * 0.32; vx = w * 0.68; sy = vy = h * 0.745;
  }
  text(big, bx, by, size, WHITE, 300);
  text(under, bx, by + size * 0.42 + 26, 22, soft);
  sign(sx, sy, r);
  text(speedText(), vx, vy, r * 1.25, WHITE, 300);
  text('km/h', vx, vy + r * 0.6875 + 8, 15, soft);
  road(land ? bx : w / 2, land ? h * 0.93 : h * 0.86, land ? w * 0.55 : w - 48, soft);
}

/** Le ruban : l'échelle des vitesses défile derrière la vitesse ; le panneau est posé à la place de la limite. */
function tape(w, h, land) {
  const { limit, shown, over } = s;
  rect(BG, 0, 0, w, h);
  const total = Math.min(w * 0.76, 380), left = (w - total) / 2, wide = total * 0.5;
  const top = land ? h * 0.06 : h * 0.13, bottom = land ? h * 0.94 : h * 0.86, mid = (top + bottom) / 2;
  const half = Math.min(52, (bottom - top) * 0.17), step = (bottom - top) / 48;           // 48 km/h visibles
  c.save();
  c.beginPath(); c.rect(left, top, wide, bottom - top); c.clip();
  rect('#1A1C22', left, top, left + wide, bottom);
  if (limit >= 0) rect(RED, left, top, left + 12, mid - (limit - shown) * step);
  for (let v = 0; v <= 300; v += 5) {
    const y = mid - (v - shown) * step, ten = v % 10 === 0;
    if (y < top - 20 || y > bottom + 20) continue;
    rect(GREY, left + 12, y - 1, left + (ten ? 34 : 24), y + 1);
    // Un nombre à moitié caché par la fenêtre ou coupé par le bord ne s'écrit pas.
    if (ten && Math.abs(y - mid) > half + 11 && y > top + 12 && y < bottom - 12) text(String(v), left + 12 + (wide - 12) * 0.62, y, 26, limit >= 0 && v > limit ? '#FF6B81' : WHITE);
  }
  c.restore();
  const body = left + 22, right = left + total, size = half * 1.55;
  c.beginPath();
  for (const [x, y] of [[left, mid], [body, mid - half], [right, mid - half], [right, mid + half], [body, mid + half]]) c.lineTo(x, y);
  c.closePath();
  c.fillStyle = over ? RED : '#2A2D38'; c.fill();
  c.strokeStyle = WHITE; c.lineWidth = 2; c.stroke();
  text(speedText(), body + (right - body) * 0.42, mid, size, WHITE);
  text('km/h', right - 34, mid + size * 0.24, 16, over ? WHITE : GREY);
  // Le panneau : à la hauteur de la limite, sans jamais couvrir la vitesse ni sortir de l'échelle.
  const r = Math.min(34, (bottom - top) * 0.12), y = limit < 0 ? top + r : mid - (limit - shown) * step;
  sign(left + wide + (total - wide) / 2, limit < 0 || limit >= shown ? Math.max(top + r, Math.min(y, mid - half - r - 6)) : Math.min(bottom - r, Math.max(y, mid + half + r + 6)), r);
  if (land) road(left / 2, h * 0.9, left - 24); else road(w / 2, h * 0.895, w - 48);
}

/**
 * Dessine l'affichage `name`. `state` : speed (-1 inconnue), shown (la vitesse dessinée, entre deux mesures), limit (-1 inconnue),
 * limitText, over, road. `inset` : ce que l'encoche et la barre du bas prennent. Le niveau, l'écart et le ruban vont jusqu'aux bords.
 */
export function draw(ctx, name, state, w, h, inset) {
  c = ctx; s = state;
  c.textBaseline = 'alphabetic';
  const land = w > h, box = { land, l: inset.left, t: inset.top, r: w - inset.right, b: h - inset.bottom };
  if (name === 'level') return level(w, h, land);
  rect(state.over ? RED : BG, 0, 0, w, h);
  if (name === 'gap') gap(w, h, land);
  else if (name === 'tape') tape(w, h, land);
  else if (name === 'gauge') gauge(box);
  else signScreen(box, name === 'rings');
}
