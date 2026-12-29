// L'app web décide comme l'app Android : mêmes règles, sur une carte dessinée ici et sur des suites de mesures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { near, readTile, roadAt } from '../app/roads.js';
import { Alert } from '../app/alert.js';
import { Zones } from '../app/zones.js';
import { readFileSync } from 'node:fs';

const LAT = 45.05, LON = 2.05, M_LAT = 1 / 111320, M_LON = 1 / 78650;      // un mètre, en degrés, à cette latitude
const varint = n => { const o = []; while (n >= 128) { o.push(n & 127 | 128); n >>>= 7; } return [...o, n]; };
const zigzag = n => varint(n >= 0 ? n * 2 : -n * 2 - 1);

/** Un carré « SPD2 » : [[nom, limite dans le sens du tracé, dans l'autre, drapeaux, [[est, nord] en mètres]]]. */
function pack(roads) {
  const names = [...new Set(roads.map(r => r[0]))], b = [...varint(names.length)];
  for (const n of names) { const u = Buffer.from(n); b.push(...varint(u.length), ...u); }
  b.push(...varint(roads.length));
  for (const [name, along, against, flags, pts] of roads) {
    b.push(along, against, flags, ...varint(names.indexOf(name)), ...varint(pts.length));
    let y = 0, x = 0;
    for (const [e, n] of pts) {
      const v = Math.round((LAT + n * M_LAT) * 1e5), u = Math.round((LON + e * M_LON) * 1e5);
      b.push(...zigzag(v - y), ...zigzag(u - x)); y = v; x = u;
    }
  }
  const z = gzipSync(Buffer.from(b)), out = Buffer.alloc(804 + z.length);
  out.write('SPD2'); out.writeUInt32BE(804, 4); out.writeUInt32BE(z.length, 8); z.copy(out, 804);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.length);
}
const at = (tile, e, n, h) => { const r = roadAt(tile, LAT + n * M_LAT, LON + e * M_LON, h); return `${r.limit}${r.assumed ? '?' : ''} ${r.road}`; };

const crossed = [['Départementale', 80, 70, 2, [[-600, 0], [600, 0]]]];
for (let e = -500; e <= 500; e += 100) crossed.push(['Rue', 30, 30, 0, [[e, -200], [e, 200]]]);

test('une rue croisée ne passe jamais pour la route, dans les deux sens', async () => {
  const tile = await readTile(pack(crossed), 0);
  for (let e = -60; e <= 60; e += 4) for (const n of [-8, -4, 0, 4, 8]) for (const turn of [-15, 0, 15]) {
    assert.equal(at(tile, e, n, 90 + turn), '80 Départementale');
    assert.equal(at(tile, e, n, 270 + turn), '70? Départementale');
  }
  assert.equal(at(tile, 0, 40, 0), '30 Rue');
  assert.equal(at(tile, 50, 100, 0), '-1 ');
  assert.equal(at(tile, 50, 0, NaN), '80 Départementale');
  assert.deepEqual(await readTile(pack(crossed), 7), []);
});

test('sens unique : sa limite, même pris à l\'envers', async () => {
  const tile = await readTile(pack([['A 7', 130, 0, 4, [[-300, 0], [300, 0]]]]), 0);
  assert.equal(at(tile, 0, 0, 90), '130 A 7');
  assert.equal(at(tile, 0, 0, 270), '130 A 7');
});

test('les carrés à moins de 30 km', () => {
  assert.deepEqual([...near(48.5, 2.5)], ['48_2']);
  assert.deepEqual([...near(48.9, 2.1)].sort(), ['48_1', '48_2', '49_1', '49_2']);
});

/** « 85/80 » : une mesure par seconde. Rend « ! » là où l'app sonne, « + » au-dessus sans sonner, « . » sinon. */
function drive(steps, repeat = 'once', tolerance = 2) {
  const a = new Alert();
  return steps.map((s, i) => { const [v, l] = s.split('/').map(Number), r = a.fix(i * 1000, v / 3.6, l, { repeat, tolerance }); return r.ring ? '!' : r.over ? '+' : '.'; }).join('');
}
const same = (n, s) => Array(n).fill(s);

test('quand l\'app sonne', () => {
  assert.equal(drive(['82/80', '82/80', '85/80', '85/80', '85/80']), '...!+');                 // la marge, puis deux mesures de suite
  assert.equal(drive(['85/80', '60/80', '85/80']), '...');                                      // un saut du GPS
  assert.equal(drive(same(9, '90/80'), '3s'), '.!++!++!+');
  assert.equal(drive(same(32, '90/80'), '15s').match(/!/g).length, 3);
  assert.equal(drive(['90/80', '90/80', '94/80', '95/80', '99/80', '100/80'], 'faster'), '.!+!+!');
  assert.equal(drive(['90/80', '90/80', '80/80', '90/80', '90/80']), '.!..+');                  // autour de la limite : un seul dépassement
  assert.equal(drive(['90/80', '90/80', ...same(5, '80/80'), '90/80', '90/80']), '.!......!');
  assert.equal(drive(['90/80', '90/80', '90/50', '90/50']), '.!+!');                            // la limite a baissé
  assert.equal(drive(same(4, '90/-1')), '....');
  const a = new Alert();
  assert.deepEqual(a.fix(0, null, 50, { repeat: '3s', tolerance: 0 }), { kmh: -1, over: false, ring: false, back: false, first: false });
});

test('repassé sous la limite : une fois après chaque carillon, à la deuxième mesure', () => {
  const back = steps => { const a = new Alert(); return steps.map((s, i) => { const [v, l] = s.split('/').map(Number); return a.fix(i * 1000, v / 3.6, l, { repeat: '3s', tolerance: 2 }).back ? '~' : '.'; }).join(''); };
  assert.equal(back([...same(3, '85/80'), ...same(8, '80/80')]), '....~......');
  assert.equal(back(['85/80', '80/80', '80/80', '80/80']), '....');                              // aucun carillon avant
  assert.equal(back([...same(3, '85/80'), ...same(3, '85/-1'), '80/80']), '.......');            // limite inconnue : rien à dire
});

test('dans une zone de danger : le carillon choisi, ou aucun ailleurs', () => {
  const drive = zones => { const a = new Alert(); return ['.', '.', '.', 'z', 'z', 'z'].map((s, i) => a.fix(i * 1000, 85 / 3.6, 80, { repeat: 'once', tolerance: 2, zones }, s === 'z').ring || '.').join(' '); };
  assert.equal(drive('same'), '. same . . . .');
  for (const z of ['loud', 'other', 'both']) assert.equal(drive(z), `. same . ${z} . .`);
  assert.equal(drive('only'), '. . . same . .');
});

test('les zones : un rond pour sa route, un itinéraire dans son sens', () => {
  const x = u => Math.round(u * 1e5), z = new Zones(`# essai 2026-12-29\nz ${x(LAT)} ${x(LON)} 2000 130\nr ${x(LAT + 0.1)} ${x(LON)} 0 ${x(1000 * M_LON)}\n`);
  const at = (e, n, h, l) => z.at(LAT + n * M_LAT, LON + e * M_LON, h, l), up = 0.1 / M_LAT;
  assert.deepEqual([-1, 80, 100, 130].map(l => at(500, 0, 90, l)), [true, false, true, true]);
  assert.equal(at(2100, 0, 90, 130), false);
  assert.deepEqual([at(500, up + 10, 270, 80), at(500, up + 10, 0, 80), at(500, up + 70, 90, 80), at(500, up, NaN, 80)], [true, false, false, true]);
  const real = new Zones(readFileSync(new URL('../app/zones.txt', import.meta.url), 'utf8'));
  assert.ok(real.spots.length > 2000 && real.routes.length > 300 && /^\d{4}-\d\d-\d\d$/.test(real.day));
});

test('la limite se dit une fois par dépassement, et quand elle baisse', () => {
  const a = new Alert(), said = [...same(8, '85/80'), ...same(8, '85/50'), ...same(5, '40/50'), ...same(3, '85/50')].map((s, i) => { const [v, l] = s.split('/').map(Number); return a.fix(i * 1000, v / 3.6, l, { repeat: '3s', tolerance: 2 }).first ? i : null; }).filter(i => i !== null);
  assert.deepEqual(said, [1, 9, 22]);              // la deuxième mesure au-dessus, la deuxième à 50, la deuxième du dépassement suivant
});

test('la tolérance, et celle des zones de danger', () => {
  const rings = (kmh, p, zone) => { const a = new Alert(); a.fix(0, kmh / 3.6, 80, { repeat: 'once', ...p }, zone); return !!a.fix(1000, kmh / 3.6, 80, { repeat: 'once', ...p }, zone).ring; };
  for (let t = 0; t <= 50; t++) for (let z = -1; z <= 50; z++) for (const zone of [false, true]) {
    const top = 80 + (zone && z >= 0 ? z : t), p = { tolerance: t, zoneTolerance: z };
    assert.deepEqual([rings(top, p, zone), rings(top + 1, p, zone)], [false, true], JSON.stringify([t, z, zone]));
  }
});
