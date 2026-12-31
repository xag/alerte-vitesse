import { RoadStore } from './roads.js';
import { Alert } from './alert.js';
import { Zones } from './zones.js';
import { DISPLAYS, draw, swipe } from './draw.js';

const $ = id => document.getElementById(id);
const PAGE = 'https://xag.github.io/alerte-vitesse/';
const CHOICES = {
  repeat: [['once', 'Une seule fois'], ['15s', 'Toutes les 15 secondes'], ['3s', 'Toutes les 3 secondes'], ['faster', 'À chaque +5 km/h']],
  zones: [['same', 'Comme ailleurs'], ['loud', 'Plus fort'], ['other', 'Un autre son'], ['both', 'Les deux sons à la suite'], ['only', 'Seulement dans ces zones']],
  display: DISPLAYS,
};

/** Les réglages, gardés sur le téléphone. `manual` : la limite réglée à la main, -1 pour celle de la route. */
const prefs = { tolerance: 2, zoneTolerance: -1, repeat: '3s', display: 'sign', volume: 100, manual: -1, back: false, say: false, zones: 'same' };
try { Object.assign(prefs, JSON.parse(localStorage.getItem('reglages'))); } catch { /* rien de gardé encore */ }
function save(change) { Object.assign(prefs, change); localStorage.setItem('reglages', JSON.stringify(prefs)); show(); }

const state = { running: false, hasFix: false, denied: false, coarse: false, speed: -1, over: false, map: { limit: -1, road: '', assumed: false }, noMap: false, zone: false, awake: true };
const limit = () => prefs.manual >= 0 ? prefs.manual : state.map.limit;
const assumed = () => prefs.manual < 0 && state.map.assumed;

// ---- Le carillon : mi puis do, deux notes rondes de cabine d'avion ; repassé sous la limite, au choix : si, ré, sol, qui monte, sans aigu ;
// dans une zone de danger, au choix : le même plus fort, un autre (la, ré, deux fois, rapide), ou les deux à la suite ----

const Sound = window.AudioContext || window.webkitAudioContext;
let audio, sounds, gain, ringing;
function openSound() {
  // « transient » : un son bref par-dessus la musique ou le GPS d'une autre app, sans les arrêter.
  if (navigator.audioSession) navigator.audioSession.type = 'transient';
  audio = new Sound();
  audio.onstatechange = show;
  gain = audio.createGain();
  gain.connect(audio.destination);
  const same = tune([659.25, 523.25], 0.42, 1.2, 0.98), other = tune([880, 1174.66, 880, 1174.66], 0.17, 0.5, 0.98);
  sounds = { same, other, back: tune([493.88, 587.33, 783.99], 0.15, 1, 0.7, 0.08, 0), loud: louder(same), both: chain(same, other, 1.3) };
}
/** Des notes rondes, chacune `apart` secondes après la précédente et longue de `long` secondes ; `second` et `third` : leur brillant. */
function tune(notes, apart, long, loud, second = 0.18, third = 0.05) {
  const rate = audio.sampleRate, buffer = audio.createBuffer(1, Math.floor(rate * (apart * (notes.length - 1) + long)), rate);
  const mix = buffer.getChannelData(0);
  notes.forEach((f, n) => {
    const from = Math.floor(rate * apart * n);
    for (let i = 0; i < rate * long && from + i < mix.length; i++) {
      const t = i / rate, w = 2 * Math.PI * f * t;
      mix[from + i] += Math.min(1, t / 0.025) * Math.exp(-t * 3.2) * (Math.sin(w) + second * Math.sin(2 * w) + third * Math.sin(3 * w));
    }
  });
  const peak = mix.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  for (let i = 0; i < mix.length; i++) mix[i] *= loud / peak;
  return buffer;
}
/** Le même son à la même crête, mais plein : trois fois plus fort, arrondi là où il dépasserait. */
function louder(sound) {
  const out = audio.createBuffer(1, sound.length, sound.sampleRate), from = sound.getChannelData(0), to = out.getChannelData(0);
  for (let i = 0; i < to.length; i++) to[i] = 0.98 * Math.tanh(3 * from[i]);
  return out;
}
/** Le premier son, puis l'autre au bout de `at` secondes. */
function chain(first, then, at) {
  const from = Math.floor(first.sampleRate * at), out = audio.createBuffer(1, from + then.length, first.sampleRate), mix = out.getChannelData(0);
  mix.set(first.getChannelData(0).subarray(0, mix.length));
  then.getChannelData(0).forEach((x, i) => { mix[from + i] = Math.max(-1, Math.min(1, mix[from + i] + x)); });
  return out;
}
function chime(name = 'same') {
  if (!Sound) return;
  if (!audio) openSound();
  if (audio.state !== 'running') audio.resume().catch(() => {});
  ringing?.stop();
  gain.gain.value = prefs.volume / 100;
  ringing = audio.createBufferSource();
  ringing.buffer = sounds[name] ?? sounds.same;
  ringing.connect(gain);
  ringing.start();
}

/** Dit la limite sur la fin du carillon. Le premier appel doit venir d'un toucher : l'iPhone n'ouvre la voix qu'ainsi. */
let telling;
function tell(text, name = 'same') {
  if (!window.speechSynthesis) return;
  clearTimeout(telling);
  telling = setTimeout(() => { if (state.over) speak(text, prefs.volume / 100); }, sounds ? sounds[name].duration * 1000 - 300 : 0);
}
function speak(text, volume) {
  const said = new SpeechSynthesisUtterance(text);
  said.lang = 'fr-FR';
  said.volume = volume;
  said.onend = said.onerror = () => { if (audio && audio.state !== 'running') audio.resume().catch(() => {}); };      // la voix a pu couper le son du carillon
  speechSynthesis.cancel();
  speechSynthesis.speak(said);
}
const limitSaid = () => `Limite ${assumed() ? 'supposée ' : ''}${limit()}.`;

// ---- La position ----

const roads = new RoadStore(() => show());
let zones = null, outCount = 0;
fetch('zones.txt').then(r => r.text()).then(t => {
  zones = new Zones(t);
  $('zones-day').textContent = `Là où la Sécurité routière contrôle la vitesse, d'après sa liste du ${zones.day.split('-').reverse().join('/')}.`;
}).catch(e => console.warn('zones', e));
/** On sort d'une zone de danger après cinq mesures dehors : une position qui saute ne la fait pas clignoter. */
function inZone(here) {
  outCount = here ? 0 : outCount + 1;
  state.zone = here || state.zone && outCount < 5;
}
const alert = new Alert();
let watching = null, lastFix = 0, heading = NaN, looking = false, syncing = false, lastSync = 0, asking = false;

function watch() {
  if (watching !== null) navigator.geolocation.clearWatch(watching);
  watching = navigator.geolocation.watchPosition(fix, refused, { enableHighAccuracy: true, maximumAge: 0 });
}
function refused(e) {
  if (e.code !== e.PERMISSION_DENIED) return;            // les autres erreurs passent : la surveillance continue
  state.denied = true;
  lost();
}

function fix({ coords }) {
  const now = lastFix = Date.now();
  state.hasFix = true;
  state.denied = false;
  state.coarse = coords.accuracy > 1000;                 // position approximative : pas de vitesse, pas de route
  const { kmh, over, ring, back, first } = alert.fix(now, coords.speed, limit(), prefs, state.zone);
  state.speed = kmh;
  state.over = over;
  // Le sens de la marche désigne la route et le côté dont la limite s'applique. À l'arrêt, le dernier vaut encore.
  if (kmh >= 5 && coords.heading != null && !Number.isNaN(coords.heading)) heading = coords.heading;
  if (ring) chime(ring);
  if (first && prefs.say) tell(limitSaid(), ring);
  else if (back && prefs.back) chime('back');
  if (!state.coarse) look(coords.latitude, coords.longitude, now);
  show();
}

async function look(lat, lon, now) {
  if (!looking) {
    looking = true;
    roads.at(lat, lon, heading).then(r => {
      state.noMap = !r;
      state.map = r ?? { limit: -1, road: '', assumed: false };
      if (zones) inZone(zones.at(lat, lon, heading, state.map.limit));
      show();
    }, e => console.warn('lecture de la carte', e)).finally(() => { looking = false; });
  }
  if (!syncing && now - lastSync > (state.noMap ? 10000 : 60000)) {
    syncing = true;
    lastSync = now;
    roads.sync(lat, lon).catch(e => console.warn('cartes', e)).finally(() => { syncing = false; });
  }
}

function lost() {
  state.hasFix = false;
  state.speed = -1;
  state.over = state.zone = false;
  alert.lost();
  show();
}

/** Six secondes de silence : le téléphone ne bouge peut-être plus. On lui demande sa position ; sans réponse, l'ancienne vitesse s'efface. */
setInterval(() => {
  if (!state.running || !state.hasFix || asking || document.hidden || Date.now() - lastFix < 6000) return;
  asking = true;
  navigator.geolocation.getCurrentPosition(p => { asking = false; fix(p); }, () => { asking = false; lost(); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 5000 });
}, 2000);

// ---- L'écran allumé ----

async function stayAwake() {
  try {
    await navigator.wakeLock.request('screen');
    state.awake = true;
  } catch { state.awake = false; }
  show();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !state.running) return;
  lost();                                                // rien n'a été mesuré pendant l'absence
  watch();
  stayAwake();
  audio?.resume().catch(() => {});
});
// Après un appel ou une autre app, l'iPhone ne rend le son qu'à un toucher.
document.addEventListener('click', () => { if (state.running && audio && audio.state !== 'running') audio.resume().then(show, () => {}); });

// ---- Ce qui s'affiche ----

/** Le message en bas de l'écran : le premier qui vaut. */
const MESSAGES = [
  [() => !navigator.geolocation, 'Ce navigateur ne donne pas la position : pas de vitesse.'],
  [() => state.denied, "Position refusée : pas de vitesse. Autorisez la position dans les réglages du téléphone, puis rouvrez l'app."],
  [() => !Sound, 'Ce navigateur ne sait pas sonner : pas de carillon.'],
  [() => audio && audio.state !== 'running', "Le son est coupé : touchez l'écran."],
  [() => state.coarse, "Position approximative : pas de vitesse. Autorisez la position exacte dans les réglages du téléphone."],
  [() => !state.hasFix, 'Recherche du GPS…'],
  [() => state.noMap && !navigator.onLine, "La carte d'ici n'est pas sur le téléphone, et il n'y a pas de réseau."],
  [() => !state.awake, "Réglez le verrouillage automatique du téléphone sur « Jamais » : l'app s'arrête quand l'écran s'éteint."],
];

const canvas = $('screen'), ctx = canvas.getContext('2d');
let shown = 0, glide = null, frame = 0, inset = { top: 0, right: 0, bottom: 0, left: 0 };

function show() {
  const speed = Math.max(0, state.speed);
  if (speed !== (glide?.to ?? shown)) glide = { from: shown, to: speed, at: performance.now() };   // jusqu'à la mesure suivante
  if (!frame) frame = requestAnimationFrame(paint);
}

function paint(t) {
  frame = 0;
  if (glide) {
    const part = Math.max(0, Math.min(1, (t - glide.at) / 1000));
    shown = glide.from + (glide.to - glide.from) * part;
    if (part === 1) glide = null; else frame = requestAnimationFrame(paint);
  }
  const k = devicePixelRatio || 1, l = limit(), road = state.map.road;
  const now = { speed: state.speed, shown, limit: l, limitText: l < 0 ? '?' : l + (assumed() ? '?' : ''), over: state.over };
  ctx.setTransform(k, 0, 0, k, 0, 0);                    // à chaque dessin : Safari l'oublie quand il reprend la mémoire de la toile
  draw(ctx, prefs.display, now, canvas.clientWidth, canvas.clientHeight, inset);
  canvas.setAttribute('aria-label', (now.speed >= 0 ? now.speed + ' km/h, ' : '') + (l < 0 ? 'limite inconnue' : (assumed() ? 'limite supposée ' : 'limite ') + l));
  document.body.classList.toggle('over', state.over);
  document.documentElement.classList.toggle('red', state.over && prefs.display !== 'tape');      // jusque sous les barres de Safari
  const say = state.running ? MESSAGES.find(([when]) => when())?.[1] ?? '' : '';
  const name = prefs.manual < 0 ? road : road ? 'manuel · ' + road : 'manuel';
  if ($('road').textContent !== name) $('road').textContent = name;
  $('zone').hidden = !state.zone;
  if ($('status').textContent !== say) $('status').textContent = say;
  if (!$('options').hidden) showMaps();
}

function resize() {
  const k = devicePixelRatio || 1, p = getComputedStyle(document.body);
  canvas.width = canvas.clientWidth * k;
  canvas.height = canvas.clientHeight * k;
  inset = { top: parseFloat(p.paddingTop), right: parseFloat(p.paddingRight), bottom: parseFloat(p.paddingBottom), left: parseFloat(p.paddingLeft) };
  if (!frame) frame = requestAnimationFrame(paint);
}
addEventListener('resize', resize);
resize();

// ---- Glisser de côté : l'affichage suivant ou le précédent ----

let finger = null;
addEventListener('touchstart', e => {
  const free = state.running && $('options').hidden && !$('code').open && e.touches.length === 1;
  finger = free ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
}, { passive: true });
addEventListener('touchend', e => {
  if (!finger) return;
  const dx = e.changedTouches[0].clientX - finger.x, dy = e.changedTouches[0].clientY - finger.y;
  finger = null;
  const way = swipe(dx, dy);
  if (!way) return;
  e.preventDefault();                                    // parti d'un bouton, il ne l'appuie pas
  const keys = DISPLAYS.map(d => d[0]);
  save({ display: keys[(keys.indexOf(prefs.display) + way + keys.length) % keys.length] });
  canvas.animate([{ transform: `translateX(${way * 100}%)` }, { transform: 'none' }], 200);
}, { passive: false });
addEventListener('touchcancel', () => { finger = null; });

// ---- Démarrer ----

const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
$('install').hidden = !ios || navigator.standalone === true;
$('go').onclick = () => {
  $('start').remove();
  state.running = true;
  chime();                                               // le toucher ouvre le son : on entend qu'il marche
  if (prefs.say && window.speechSynthesis) speak(' ', 0); // et la voix
  if (navigator.geolocation) watch();
  stayAwake();
  navigator.storage?.persist?.();                        // les cartes ne sont pas effacées pour faire de la place
};

// ---- Partager ----

$('share').onclick = async () => {
  const text = 'Alerte vitesse, une app gratuite pour Android et iPhone : un carillon quand vous dépassez la limite de vitesse.';
  if (!navigator.share) return $('code').showModal();
  try { await navigator.share({ text, url: PAGE }); } catch { /* partage annulé */ }
};
$('qr').onclick = () => $('code').showModal();

// ---- Paramètres ----

for (const [key, values] of Object.entries(CHOICES)) {
  const box = document.querySelector(`[data-key=${key}]`);
  for (const [value, name] of values) {
    const b = document.createElement('button');
    b.textContent = name;
    b.onclick = () => { save({ [key]: value }); showChoices(); if (key === 'zones') chime(value); };      // on entend ce qu'on vient de choisir
    b.dataset.value = value;
    box.append(b);
  }
}
function showChoices() {
  for (const b of document.querySelectorAll('.choice button')) b.setAttribute('aria-pressed', String(prefs[b.parentNode.dataset.key]) === b.dataset.value);
}
/** Les nombres réglés en faisant glisser : le titre, le réglage, sa valeur à un cran, le cran d'une valeur ; `none`, dit pour -1, tout à gauche. */
const SLIDERS = {
  limit: { title: 'Limite de vitesse', key: 'manual', value: p => p ? p * 5 : -1, notch: v => v < 0 ? 0 : Math.round(v / 5), none: 'celle de la route' },
  tolerance: { title: 'Tolérance au-dessus de la limite', key: 'tolerance', value: p => p, notch: v => v },
  'zone-tolerance': { title: 'Tolérance en zone de danger', key: 'zoneTolerance', value: p => p - 1, notch: v => v + 1, none: 'comme ailleurs' },
};
function showSlider(id) {
  const { title, key, notch, none } = SLIDERS[id], v = prefs[key], said = v < 0 ? none : v + ' km/h';
  $(id).value = notch(v);
  $(id).setAttribute('aria-valuetext', said);
  document.querySelector(`label[for=${id}]`).textContent = `${title} : ${said}`;
}
for (const [id, { key, value }] of Object.entries(SLIDERS)) $(id).oninput = () => { save({ [key]: value(+$(id).value) }); showSlider(id); };
$('say').onchange = () => { save({ say: $('say').checked }); if (prefs.say) speak('Limite 80.', prefs.volume / 100); };
$('back').onchange = () => { save({ back: $('back').checked }); if (prefs.back) chime('back'); };
const showVolume = () => { $('volume-label').textContent = `Volume du carillon : ${prefs.volume} %`; };
$('volume').oninput = () => { save({ volume: +$('volume').value }); showVolume(); };
$('volume').onchange = $('test').onclick = () => chime();

let missing = null;                                      // ce qu'il reste à télécharger pour toute la France, en octets
async function countMaps() { missing = await roads.missingBytes(); showMaps(); }
const mo = bytes => Math.max(1, Math.round(bytes / 1e6)) + ' Mo';
let wasBusy = false;
async function showMaps() {
  if (wasBusy && !roads.busy) { wasBusy = false; countMaps(); }
  wasBusy = roads.busy;
  const held = [...(await roads.kept()).values()], size = held.reduce((n, h) => n + h.size, 0);
  $('maps').textContent = roads.busy ? (roads.total ? `Téléchargement ${roads.done} / ${roads.total}` : 'Téléchargement…')
    : roads.failed ? 'Téléchargement incomplet. Vérifiez la connexion et réessayez.'
    : held.length ? `${held.length} ${held.length === 1 ? 'zone' : 'zones'} · ${mo(size)} sur le téléphone` : 'Aucune carte sur le téléphone';
  $('update').disabled = roads.busy || !held.length;
  $('all').disabled = roads.busy || missing === 0;
  $('all').textContent = missing === 0 ? 'Toute la France est sur le téléphone' : 'Télécharger toute la France' + (missing > 0 ? ` (${mo(missing)})` : '');
}
$('update').onclick = () => roads.start(false);
$('all').onclick = () => roads.start(true);
$('settings').onclick = () => {
  Object.keys(SLIDERS).forEach(showSlider);
  $('volume').value = prefs.volume;
  $('back').checked = prefs.back;
  $('say').checked = prefs.say;
  showVolume();
  showChoices();
  $('options').hidden = false;
  $('options').scrollTop = 0;
  countMaps();
};
$('close').onclick = () => { $('options').hidden = true; };

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
