import { FilesetResolver, HandLandmarker } from './vendor/vision_bundle.mjs';
import { KEYS, keyAt, PAGE } from './layout.js?v=3';
import { calibrate } from './geometry.js?v=3';
import { TouchDetector, DEFAULT_TUNING } from './touch.js?v=3';

const $ = id => document.getElementById(id);
const video = $('video'), canvas = $('overlay'), ctx = canvas.getContext('2d');
const statusEl = $('status'), textEl = $('text');

const TIPS = [4, 8, 12, 16, 20];      // pollice, indice, medio, anulare, mignolo
const KNUCKLES = [5, 9, 13, 17];      // nocche, riferimento della mano

const state = {
  landmarker: null,
  calibration: null,
  taps: null,                // punti toccati durante la calibrazione (pixel immagine)
  detector: new TouchDetector(),
  text: '',
  shift: false,
  lastKey: null,             // { id, time }
  rawTips: [],
  fingers: [],
  fps: 0,
  lastFrameTime: 0,
  lastVideoTime: -1,
  size: { w: 0, h: 0 },
};

const setStatus = s => { statusEl.textContent = s; };

// ---------- Avvio ----------

async function start() {
  try {
    setStatus('Avvio della fotocamera…');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 60 } },
    });
    video.srcObject = stream;
    await video.play();
  } catch (e) {
    setStatus(`Fotocamera non disponibile: ${e.message}. Consenti l'accesso alla fotocamera per questo sito.`);
    return;
  }

  try {
    setStatus('Carico il riconoscimento delle mani…');
    const files = await FilesetResolver.forVisionTasks(new URL('./vendor/wasm', import.meta.url).href);
    const options = delegate => ({
      baseOptions: { modelAssetPath: new URL('./vendor/hand_landmarker.task', import.meta.url).href, delegate },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    try {
      state.landmarker = await HandLandmarker.createFromOptions(files, options('GPU'));
    } catch {
      state.landmarker = await HandLandmarker.createFromOptions(files, options('CPU'));
    }
  } catch (e) {
    setStatus(`Errore nel caricare il riconoscimento delle mani: ${e.message}`);
    return;
  }

  keepScreenOn();
  setStatus('Tocca "Calibra", poi i 4 angoli della cornice nera del foglio.');
  nextFrame();
}

function nextFrame() {
  if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(onFrame);
  else requestAnimationFrame(onFrame);
}

// ---------- Ciclo per fotogramma ----------

function onFrame() {
  const now = performance.now();
  const w = video.videoWidth, h = video.videoHeight;

  if (w && h && (w !== state.size.w || h !== state.size.h)) {
    // Nuova risoluzione o iPad ruotato: la calibrazione non vale più.
    state.size = { w, h };
    canvas.width = w; canvas.height = h;
    fitStage();
    if (state.calibration) setStatus('L\'immagine è cambiata: ricalibra.');
    state.calibration = null;
    state.detector.reset();
  }

  if (w && video.currentTime !== state.lastVideoTime) {
    state.lastVideoTime = video.currentTime;
    const result = state.landmarker.detectForVideo(video, now);
    processHands(result, now / 1000);
    if (state.lastFrameTime) state.fps = state.fps * 0.9 + 0.1 * 1000 / (now - state.lastFrameTime);
    state.lastFrameTime = now;
  }

  draw();
  nextFrame();
}

function processHands(result, time) {
  const { w, h } = state.size;
  const cal = state.calibration;
  const px = l => ({ x: l.x * w, y: l.y * h });
  state.rawTips = [];
  const samples = [];
  const hands = result.landmarks || [];

  hands.forEach((lm, i) => {
    const side = result.handedness?.[i]?.[0]?.categoryName;
    const sameSide = (result.handedness || []).filter(c => c?.[0]?.categoryName === side).length;
    const hand = side && sameSide === 1 ? side : `h${i}`;
    const tips = TIPS.map(j => px(lm[j]));
    state.rawTips.push(...tips);
    if (!cal) return;

    const k = KNUCKLES.map(j => px(lm[j]));
    const kMean = { x: k.reduce((s, p) => s + p.x, 0) / k.length, y: k.reduce((s, p) => s + p.y, 0) / k.length };
    const refSheet = cal.imageToSheet.apply(kMean);

    tips.forEach((tip, f) => {
      const pos = cal.imageToSheet.apply(tip);
      // Margine ampio: il dito sollevato appare fuori dal foglio, ma va seguito lo stesso.
      if (!onPage(pos, 150)) return;
      samples.push({
        id: `${hand}-${f}`,
        pos,
        down: cal.downDirection(tip),
        ref: onPage(refSheet, 400) ? refSheet : pos,
      });
    });
  });

  if (!cal) { state.fingers = []; return; }
  const { presses, fingers } = state.detector.update(time, samples);
  state.fingers = fingers;
  for (const p of presses) {
    const key = keyAt(p);
    if (key) press(key);
  }
}

function onPage(p, margin = 20) {
  return Number.isFinite(p.x) && Number.isFinite(p.y) &&
    p.x > -margin && p.y > -margin && p.x < PAGE.w + margin && p.y < PAGE.h + margin;
}

// ---------- Testo ----------

function press(key) {
  const a = key.action;
  if (a.type === 'char') { state.text += state.shift ? a.shifted : a.normal; state.shift = false; }
  else if (a.type === 'space') state.text += ' ';
  else if (a.type === 'backspace') state.text = [...state.text].slice(0, -1).join('');
  else if (a.type === 'enter') state.text += '\n';
  else if (a.type === 'shift') state.shift = !state.shift;
  state.lastKey = { id: key.id, time: performance.now() };
  renderText();
}

function renderText() {
  textEl.textContent = state.text;
  textEl.scrollTop = textEl.scrollHeight;
  $('shift').textContent = state.shift ? '⇧ Maiusc' : '';
}

// Adatta il riquadro del video allo spazio disponibile mantenendo le proporzioni del fotogramma.
function fitStage() {
  const { w, h } = state.size;
  if (!w) return;
  const box = $('stageWrap').getBoundingClientRect();
  const scale = Math.min(box.width / w, box.height / h);
  $('stage').style.width = `${Math.floor(w * scale)}px`;
  $('stage').style.height = `${Math.floor(h * scale)}px`;
}
new ResizeObserver(fitStage).observe($('stageWrap'));

// ---------- Disegno ----------

const PHASE_COLOR = { hover: '#facc15', descending: '#fb923c', down: '#22c55e' };

function draw() {
  const { w, h } = state.size;
  ctx.clearRect(0, 0, w, h);
  const r = Math.max(4, w / 160);
  const cal = state.calibration;

  if (cal) {
    const highlighted = state.lastKey && performance.now() - state.lastKey.time < 300 ? state.lastKey.id : -1;
    ctx.lineWidth = Math.max(1, w / 900);
    for (const k of KEYS) {
      const pts = [[k.x, k.y], [k.x + k.w, k.y], [k.x + k.w, k.y + k.h], [k.x, k.y + k.h]]
        .map(([x, y]) => cal.sheetToImage.apply({ x, y }));
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      if (k.id === highlighted) { ctx.fillStyle = 'rgba(34,197,94,0.6)'; ctx.fill(); }
      ctx.strokeStyle = 'rgba(56,189,248,0.6)';
      ctx.stroke();
    }
    for (const f of state.fingers) dot(cal.sheetToImage.apply(f.pos), r * 1.4, PHASE_COLOR[f.phase]);
  } else {
    for (const p of state.rawTips) dot(p, r, '#ffffff');
  }

  if (state.taps) for (const p of state.taps) dot(p, r * 1.6, '#ef4444');
  $('fps').textContent = state.landmarker ? `${Math.round(state.fps)} fps` : '';
  if (cal) {
    const s = state.detector.stats;
    $('diag').textContent = `Dita viste: ${state.fingers.length} · discesa max ${Math.round(s.peakDown)} mm/s` +
      ` (rispetto alla mano ${Math.round(s.peakRel)})` +
      (s.lastTravel == null ? '' : ` · ultima pressione: corsa ${s.lastTravel.toFixed(1)} mm, ${s.lastResult}`);
  } else {
    $('diag').textContent = `Dita viste: ${state.rawTips.length}`;
  }
}

function dot(p, r, color) {
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

// ---------- Calibrazione ----------

$('calibrate').addEventListener('click', () => {
  state.taps = [];
  state.calibration = null;
  state.detector.reset();
  setStatus('Togli le mani dal foglio e tocca, sul video, i 4 angoli della cornice nera.');
});

canvas.addEventListener('pointerdown', e => {
  if (!state.taps || !state.size.w) return;
  const rect = canvas.getBoundingClientRect();
  state.taps.push({
    x: (e.clientX - rect.left) / rect.width * state.size.w,
    y: (e.clientY - rect.top) / rect.height * state.size.h,
  });
  if (state.taps.length < 4) {
    setStatus(`Angolo ${state.taps.length} di 4…`);
    return;
  }
  const lum = luminanceSampler();
  const cal = calibrate(state.taps, lum);
  state.taps = null;
  if (cal && cal.contrast > 0.15) {
    state.calibration = cal;
    state.detector.reset();
    setStatus('Foglio calibrato: puoi scrivere.');
  } else {
    setStatus('Non trovo il quadratino nero del foglio: tocca "Calibra" e riprova, toccando gli angoli con precisione.');
  }
});

// Legge la luminosità media (0..1) in un quadratino 7x7 attorno a un punto del fotogramma attuale.
function luminanceSampler() {
  const { w, h } = state.size;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(video, 0, 0, w, h);
  return p => {
    const x = Math.round(p.x), y = Math.round(p.y);
    if (!(x >= 3 && y >= 3 && x < w - 3 && y < h - 3)) return null;
    const d = g.getImageData(x - 3, y - 3, 7, 7).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    return sum / 49 / 255;
  };
}

// ---------- Comandi ----------

$('clear').addEventListener('click', () => { state.text = ''; state.shift = false; renderText(); });

$('tuneBtn').addEventListener('click', () => {
  const open = $('tuning').classList.toggle('open');
  $('tuneBtn').textContent = open ? 'Chiudi regolazioni' : 'Regolazioni';
});

for (const name of Object.keys(DEFAULT_TUNING)) {
  const input = $(name), out = input.nextElementSibling;
  const unit = name === 'minTravel' ? 'mm' : 'mm/s';
  input.value = DEFAULT_TUNING[name];
  const show = () => { state.detector.tuning[name] = Number(input.value); out.textContent = `${input.value} ${unit}`; };
  input.addEventListener('input', show);
  show();
}

// Si scrive sulla carta, quindi lo schermo non deve spegnersi.
async function keepScreenOn() {
  try {
    await navigator.wakeLock?.request('screen');
  } catch { /* non supportato: si va avanti lo stesso */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepScreenOn(); });

start();
