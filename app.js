import * as THREE from './three.module.min.js';

/* =================================================================== */
/*  عناصر الواجهة                                                       */
/* =================================================================== */
const $ = (s) => document.querySelector(s);
const el = {
  cam: $('#cam'), hand: $('#hand'), canvas: $('#gl'), intro: $('#intro'), bar: $('#bar'),
  pill: $('#pill'), pillText: $('#pillText'), dot: $('#dot'), hint: $('#hint'), toast: $('#toast'),
  prog: $('#prog'), progBar: $('#progBar'), progTxt: $('#progTxt'),
  caps: $('#caps'), boot: $('#boot'), bootText: $('#bootText'),
  startBtn: $('#startBtn'), touchBtn: $('#touchBtn'),
  swatches: $('#swatches'), sizeRange: $('#sizeRange'), depthRange: $('#depthRange'),
  touchDepth: $('#touchDepth'),
  undoBtn: $('#undoBtn'), clearBtn: $('#clearBtn'), centerBtn: $('#centerBtn'),
  pngBtn: $('#pngBtn'), objBtn: $('#objBtn'), bExit: $('#bExit'),
  shapesBtn: $('#shapesBtn'), shapesScreen: $('#shapes'), kindRow: $('#kindRow'),
  dimX: $('#dimX'), dimY: $('#dimY'), dimZ: $('#dimZ'), valX: $('#valX'), valY: $('#valY'), valZ: $('#valZ'),
  lblX: $('#lblX'), lblY: $('#lblY'), lblZ: $('#lblZ'),
  shapeInfo: $('#shapeInfo'), addShape: $('#addShape'), dropShape: $('#dropShape'),
  undoShape: $('#undoShape'), clearShapes: $('#clearShapes'), objShapes: $('#objShapes'),
  shapeStatus: $('#shapeStatus'), shapesBack: $('#shapesBack'), editDims: $('#editDims'),
  cadArBtn: $('#cadArBtn'), cadQlBtn: $('#cadQlBtn'), arNote: $('#arNote'), arBar: $('#arBar'), arMsg: $('#arMsg'),
  arMeasure: $('#arMeasure'), arClear: $('#arClear'), arExit: $('#arExit'),
  cadBtn: $('#cadBtn'), cadScreen: $('#cad'), stepFile: $('#stepFile'), dims: $('#dims'),
  lockBtn: $('#lockBtn'), cadStatus: $('#cadStatus'), sampleBtn: $('#sampleBtn'), cadArBtn: $('#cadArBtn'), cadBack: $('#cadBack'),
};

const COLORS = ['#39e0a6', '#4cc9f0', '#ffd166', '#ff6b6b', '#c77dff', '#ffffff'];

const S = {
  mode: 'intro',          // intro | hand | touch
  color: COLORS[0],
  size: 0.02,             // metres
  depthMult: 1.0,         // hand depth sensitivity
  touchDepth: 1.1,        // metres, touch mode
  strokes: [],
  drawing: false,
  cur: null,
  camOn: false,
  handSeen: false,
  drawScore: 0,
  lostFrames: 0,
  view: { yaw: 0, pitch: 0, dist: 0 },
  depthLock: false,
  depthHold: 1.1,
  shapes: [],
  shapeKind: 'cube',
  dims: { x: 100, y: 100, z: 100 },
  held: null,
};

/* =================================================================== */
/*  three.js                                                            */
/* =================================================================== */
const renderer = new THREE.WebGLRenderer({
  canvas: el.canvas, alpha: true, antialias: true,
  preserveDrawingBuffer: true, powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight, false);

const scene = new THREE.Scene();
const PIVOT = new THREE.Vector3(0, 0.06, -1.15);
const inkRoot = new THREE.Group();     // rotates for orbit
inkRoot.position.copy(PIVOT);
const ink = new THREE.Group();         // strokes live here, relative to PIVOT
inkRoot.add(ink);
scene.add(inkRoot);

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.02, 100);
const raycaster = new THREE.Raycaster();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();

function dotTexture() {
  const s = 64;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.55, 'rgba(255,255,255,1)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const DOT = dotTexture();

/* =================================================================== */
/*  الرسم                                                               */
/* =================================================================== */
const MAX_PTS = 4000;

function makeStroke(color, size) {
  const arr = new Float32Array(MAX_PTS * 3);

  const pg = new THREE.BufferGeometry();
  const pa = new THREE.BufferAttribute(arr, 3);
  pa.setUsage(THREE.DynamicDrawUsage);
  pg.setAttribute('position', pa);
  pg.setDrawRange(0, 0);
  const pm = new THREE.PointsMaterial({
    color: new THREE.Color(color), size, map: DOT, sizeAttenuation: true,
    transparent: true, alphaTest: 0.02, depthWrite: false,
  });
  const pts = new THREE.Points(pg, pm);
  pts.frustumCulled = false;

  const lg = new THREE.BufferGeometry();
  const la = new THREE.BufferAttribute(arr, 3);
  la.setUsage(THREE.DynamicDrawUsage);
  lg.setAttribute('position', la);
  lg.setDrawRange(0, 0);
  const lm = new THREE.LineBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0.65 });
  const line = new THREE.Line(lg, lm);
  line.frustumCulled = false;

  ink.add(pts); ink.add(line);
  const s = { arr, count: 0, pg, pa, lg, la, pts, line, last: null, colorHex: color, size, tube: null };
  S.strokes.push(s);
  return s;
}

function writePoint(s, p) {
  if (s.count >= MAX_PTS) return;
  const i = s.count * 3;
  s.arr[i] = p.x; s.arr[i + 1] = p.y; s.arr[i + 2] = p.z;
  s.count++;
  s.pg.setDrawRange(0, s.count); s.pa.needsUpdate = true;
  s.lg.setDrawRange(0, s.count); s.la.needsUpdate = true;
}

function pushPoint(s, p) {
  if (!s || s.count >= MAX_PTS) return;
  if (s.last) {
    const d = s.last.distanceTo(p);
    if (d < 0.004) return;
    if (d > 0.012) {
      const n = Math.min(14, Math.max(2, Math.round(d / 0.012)));
      for (let i = 1; i < n; i++) writePoint(s, _v.copy(s.last).lerp(p, i / n));
    }
  }
  writePoint(s, p);
  s.last = p.clone();
}

function startStroke() {
  if (S.drawing) return;
  S.drawing = true;
  S.cur = makeStroke(S.color, S.size);
}

function finalizeStroke(s) {
  if (!s || s.count < 2 || s.tube) return;
  const pts = [];
  for (let i = 0; i < s.count; i++) pts.push(new THREE.Vector3(s.arr[i * 3], s.arr[i * 3 + 1], s.arr[i * 3 + 2]));
  const curve = new THREE.CatmullRomCurve3(pts);
  const seg = Math.min(700, Math.max(10, s.count * 2));
  const geo = new THREE.TubeGeometry(curve, seg, Math.max(0.0015, s.size * 0.5), 5, false);
  const col = new THREE.Color(s.colorHex);
  const mat = new THREE.MeshStandardMaterial({
    color: col, emissive: col.clone().multiplyScalar(0.35), roughness: 0.45, metalness: 0.05,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  ink.add(mesh);
  s.tube = mesh;
  s.pts.visible = false;
  s.line.visible = false;
}

function endStroke() {
  if (S.cur) finalizeStroke(S.cur);
  S.drawing = false;
  if (S.cur && S.cur.count < 2) removeStroke(S.cur);   // نقطة واحدة مش خط
  S.cur = null;
  S.drawScore = 0;
}

function removeStroke(s) {
  ink.remove(s.pts); ink.remove(s.line);
  if (s.tube) { ink.remove(s.tube); s.tube.geometry.dispose(); s.tube.material.dispose(); s.tube = null; }
  s.pg.dispose(); s.lg.dispose();
  s.pts.material.dispose(); s.line.material.dispose();
  const i = S.strokes.indexOf(s);
  if (i >= 0) S.strokes.splice(i, 1);
}

function undo() {
  if (S.drawing) endStroke();
  const s = S.strokes[S.strokes.length - 1];
  if (s) removeStroke(s);
}

function clearAll() {
  if (S.drawing) endStroke();
  while (S.strokes.length) removeStroke(S.strokes[S.strokes.length - 1]);
}

/* نقطة من إحداثيات الشاشة (كاميرا فضاء) → إحداثيات مخزّنة */
function camToModel(pCam, out) {
  _q.copy(inkRoot.quaternion).invert();
  return out.copy(pCam).sub(PIVOT).applyQuaternion(_q);
}

/* =================================================================== */
/*  الكاميرا                                                            */
/* =================================================================== */
function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return Promise.resolve(false);
  }
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'user' }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    audio: false,
  }).then((stream) => {
    el.cam.srcObject = stream;
    el.cam.classList.add('on');
    const p = el.cam.play();
    if (p && p.catch) p.catch(() => {});
    S.camOn = true;
    return true;
  }).catch((err) => {
    console.warn('camera', err);
    S.camOn = false;
    return false;
  });
}

/* =================================================================== */
/*  تتبع الإيد (MediaPipe)                                              */
/* =================================================================== */
let landmarker = null;
let loadGen = 0;
let trackerCreated = 0;
let pumping = false;
let lastVideoTime = -1;
let detectErrors = 0;
let usingCPU = false;

async function preload(url, label, weight) {
  try {
    const res = await fetch(url, { cache: 'force-cache' });
    if (!res.ok) return;
    const total = Number(res.headers.get('content-length') || 0);
    if (!res.body || !total) { await res.arrayBuffer(); bump(weight); return; }
    const reader = res.body.getReader();
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      bump(weight * (got / total));
    }
    bump(weight);
  } catch (e) { /* هنجرب برضه */ }
}

let loadFrac = 0;
function bump(w) {
  loadFrac = Math.max(loadFrac, w);
  const pct = Math.round(loadFrac * 100);
  const msg = 'بحمّل تتبع الإيد… ' + pct + '% (أول مرة بس، بعد كده بيتخزن)';
  el.bootText.textContent = msg;
  el.progBar.style.width = pct + '%';
  el.progTxt.textContent = msg;
}
function showProg(on, txt) {
  el.prog.classList.toggle('on', !!on);
  if (on && txt) { el.progTxt.textContent = txt; }
  if (!on) { el.progBar.style.width = '0%'; }
}

async function loadLandmarker(forceCPU, gen) {
  try {
    await preload('./models/hand_landmarker.task', 'model', 0.35);
    await preload('./vendor/wasm/vision_wasm_internal.wasm', 'wasm', 0.95);
    if (gen !== undefined && gen !== loadGen) return null;   // اتلغى أثناء التحميل
    const vision = await import('./vendor/vision_bundle.mjs');
    const fileset = await vision.FilesetResolver.forVisionTasks('./vendor/wasm');
    const mk = (delegate) => ({
      baseOptions: { modelAssetPath: './models/hand_landmarker.task', delegate },
      runningMode: 'VIDEO',
      numHands: 1,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    if (!forceCPU) {
      try {
        const l = await vision.HandLandmarker.createFromOptions(fileset, mk('GPU'));
        trackerCreated++;
        return l;
      } catch (e1) { console.warn('GPU delegate failed, using CPU', e1); }
    }
    const l = await vision.HandLandmarker.createFromOptions(fileset, mk('CPU'));
    trackerCreated++;
    return l;
  } catch (err) {
    console.error('hand landmarker failed', err);
    return null;
  }
}

function pump() {
  if (!pumping) return;
  const v = el.cam;
  if (S.mode === 'hand' && landmarker && v.readyState >= 2 && v.currentTime !== lastVideoTime) {
    lastVideoTime = v.currentTime;
    let res = null;
    try {
      res = landmarker.detectForVideo(v, performance.now());
      detectErrors = 0;
    } catch (e) {
      detectErrors++;
      if (detectErrors === 8 && !usingCPU) {
        usingCPU = true;
        try { landmarker.close && landmarker.close(); } catch (_) {}
        landmarker = null;
        loadLandmarker(true).then((l) => { landmarker = l; });
      }
    }
    if (res) processHand(res);
  }
  requestAnimationFrame(pump);
}

/* خريطة الفيديو (cover + معكوس) → إحداثيات NDC */
const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

function videoGeom() {
  const vw = el.cam.videoWidth || 4, vh = el.cam.videoHeight || 3;
  const w = window.innerWidth, h = window.innerHeight;
  const scale = Math.max(w / vw, h / vh);
  const dw = vw * scale, dh = vh * scale;
  return { w, h, dw, dh, ox: (w - dw) / 2, oy: (h - dh) / 2, ar: vw / vh };
}

function lmToScreen(lm, g) {
  const px = g.ox + lm.x * g.dw;
  const py = g.oy + lm.y * g.dh;
  return { x: g.w - px, y: py };     // الشاشة معكوسة (سيلفي)
}

function lmToNDC(lm, g) {
  const p = lmToScreen(lm, g);
  return { x: (p.x / g.w) * 2 - 1, y: 1 - (p.y / g.h) * 2 };
}

function handSpan(lms, g) {
  const dx = (lms[9].x - lms[0].x) * g.ar;
  const dy = lms[9].y - lms[0].y;
  return Math.hypot(dx, dy);
}

function readGesture(lms, g) {
  const hs = handSpan(lms, g);
  const d = (a, b) => Math.hypot((lms[a].x - lms[b].x) * g.ar, lms[a].y - lms[b].y);
  const ext = (tip, pip) => d(tip, 0) > d(pip, 0) * 1.07;
  const idx = ext(8, 6), mid = ext(12, 10), ring = ext(16, 14), pnk = ext(20, 18);
  const pinch = d(4, 8) < hs * 0.45;
  const point = idx && !mid && !ring && !pnk;
  const palm = idx && mid && ring && pnk;
  const fist = !idx && !mid && !ring && !pnk;
  return { draw: point || pinch, stop: palm || fist, hs };
}

/* تنعيم: One Euro filter */
class OneEuro {
  constructor(minCutoff, beta, dCutoff) {
    this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff || 1.0;
    this.x = null; this.dx = 0; this.t = null;
  }
  static alpha(cutoff, dt) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); }
  filter(x, t) {
    if (this.t === null || this.x === null) { this.t = t; this.x = x; return x; }
    let dt = (t - this.t) / 1000;
    if (!(dt > 0)) dt = 1 / 60;
    if (dt > 0.5) dt = 0.5;
    this.t = t;
    const dx = (x - this.x) / dt;
    this.dx = this.dx + OneEuro.alpha(this.dCutoff, dt) * (dx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x = this.x + OneEuro.alpha(cutoff, dt) * (x - this.x);
    return this.x;
  }
  reset() { this.t = null; this.x = null; this.dx = 0; }
}
const fx = new OneEuro(1.2, 2.2, 1.0);
const fy = new OneEuro(1.2, 2.2, 1.0);
const fz = new OneEuro(0.7, 3.0, 1.0);
const smooth = { x: 0, y: 0, z: 1.2, ready: false };

function processHand(res) {
  const lms = res && res.landmarks && res.landmarks[0];
  const now = performance.now();
  const score = (res && res.handednesses && res.handednesses[0] && res.handednesses[0][0])
    ? res.handednesses[0][0].score : 1;
  if (!lms || score < 0.55) { onHandLost(score); return; }

  const g = videoGeom();
  const ges = readGesture(lms, g);

  S.handSeen = true;
  S.lostFrames = 0;
  S.lastScore = score;

  if (ges.draw) S.drawScore = Math.min(3, S.drawScore + 1);
  else if (ges.stop) S.drawScore = Math.max(-3, S.drawScore - 1);

  const tip = lmToNDC(lms[8], g);
  const rawDepth = Math.min(2.6, Math.max(0.3, (0.105 / Math.max(0.02, ges.hs)) * S.depthMult));

  if (!smooth.ready) {
    smooth.x = tip.x; smooth.y = tip.y; smooth.z = rawDepth; smooth.ready = true;
    fx.reset(); fy.reset(); fz.reset();
    fx.filter(tip.x, now); fy.filter(tip.y, now); fz.filter(rawDepth, now);
    S.depthHold = rawDepth;
  } else {
    smooth.x = fx.filter(tip.x, now);
    smooth.y = fy.filter(tip.y, now);
    const fdz = fz.filter(rawDepth, now);
    if (S.depthLock) {
      // مثبت: مايتحركش غير لو إيده اتحركت بجد
      if (Math.abs(fdz - S.depthHold) > 0.14) S.depthHold += (fdz - S.depthHold) * 0.12;
    } else {
      if (Math.abs(fdz - S.depthHold) > 0.05) S.depthHold += (fdz - S.depthHold) * 0.35;
    }
    smooth.z = S.depthHold;
  }

  if (S.mode === 'shapes') {
    // في وضع الأشكال اليد بتحرّك الشكل، مش بترسم
    raycaster.setFromCamera(new THREE.Vector2(smooth.x, smooth.y), camera);
    const hp = raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, smooth.z);
    S.lastHand = hp.clone();
    if (S.held) {
      S.held.mesh.position.copy(camToModel(hp, new THREE.Vector3()));
      if (S.held.edges) S.held.edges.position.copy(S.held.mesh.position);
      updateShapeInfo();
    }
    drawHandOverlay(lms, g, true);
    updateStatus();
    return;
  }

  if (S.drawScore >= 2 && !S.drawing) startStroke();
  if (S.drawScore <= -2 && S.drawing) endStroke();

  if (S.drawing && S.cur) {
    raycaster.setFromCamera(new THREE.Vector2(smooth.x, smooth.y), camera);
    const pCam = raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, smooth.z);
    const p = camToModel(pCam, new THREE.Vector3());
    // قفزة كبيرة = فقدان تتبع، مش حركة يد: اقفل الخط وما توصلوش
    if (S.cur.last && S.cur.last.distanceTo(p) > 0.12) {
      endStroke();
      startStroke();
    } else {
      pushPoint(S.cur, p);
    }
  }

  drawHandOverlay(lms, g, S.drawing);
  updateStatus();
}

function onHandLost(score) {
  if (score !== undefined) S.lastScore = score;
  if (S.handSeen) { S.handSeen = false; }
  S.lostFrames++;
  if (S.lostFrames > 4 && S.drawing) endStroke();
  if (S.lostFrames > 4) S.drawScore = 0;
  if (S.lostFrames % 6 === 0) { clearHandOverlay(); updateStatus(); }
}

/* رسم هيكل الإيد على الكانفس الشفاف */
const hctx = el.hand.getContext('2d');

function sizeHandCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  el.hand.width = Math.round(window.innerWidth * dpr);
  el.hand.height = Math.round(window.innerHeight * dpr);
  hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawHandOverlay(lms, g, drawing) {
  hctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  const col = drawing ? '#39e0a6' : 'rgba(255,255,255,.72)';
  hctx.strokeStyle = col;
  hctx.lineWidth = drawing ? 2.6 : 2;
  hctx.lineCap = 'round';
  hctx.beginPath();
  for (const [a, b] of HAND_CONNECTIONS) {
    const p1 = lmToScreen(lms[a], g), p2 = lmToScreen(lms[b], g);
    hctx.moveTo(p1.x, p1.y); hctx.lineTo(p2.x, p2.y);
  }
  hctx.stroke();
  hctx.fillStyle = col;
  for (let i = 0; i < lms.length; i++) {
    const p = lmToScreen(lms[i], g);
    const r = (i === 8) ? 5 : 2.4;
    hctx.beginPath(); hctx.arc(p.x, p.y, r, 0, Math.PI * 2); hctx.fill();
  }
  if (drawing) {
    const p = lmToScreen(lms[8], g);
    hctx.beginPath(); hctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
    hctx.strokeStyle = 'rgba(57,224,166,.65)'; hctx.lineWidth = 2; hctx.stroke();
  }
}

function clearHandOverlay() { hctx.clearRect(0, 0, window.innerWidth, window.innerHeight); }

/* =================================================================== */
/*  الحالة على الشاشة                                                    */
/* =================================================================== */
const HINT = {
  hand: 'ارسم بصباعك السبابة في الهوا — افتح كفك أو شيل إيدك عشان توقف. «العمق» يقفل مستوى الرسم.',
  touch: 'اسحب صباعك على الشاشة عشان ترسم، وبإصبعين عشان تلفّ الرسمة.',
  cad: 'اسحب عشان تلفّ حوالين الموديل، وبإصبعين عشان تقرّب وتبعّد.',
  shapes: 'حرّك إيدك والشكل بيتحرك معاها — «ثبّت» يسيب الشكل في مكانه.',
};

let lastPill = '';
function updateStatus() {
  let txt = '';
  let live = false;
  if (S.mode === 'hand') {
    if (S.drawing) { txt = 'بترسم… افتح كفك عشان توقف'; live = true; }
    else if (S.handSeen) { txt = 'تتبع الإيد شغّال — ارسم بصباعك'; live = true; }
    else if (landmarker) {
      txt = (S.lastScore && S.lastScore < 0.55)
        ? 'إيدك مش واضحة — نور أقوى أو قرّبها'
        : 'مش شايف إيدك — قرّبها للكاميرا';
    }
    else { txt = 'بحمّل تتبع الإيد…'; }
  } else if (S.mode === 'ar') {
    txt = ar.measuring ? 'قياس: دوس على نقطتين' : (ar.placed ? 'الموديل متحط — دوس تنقله' : 'دوس على سطح عشان تحط الموديل');
    live = !!ar.pose;
  } else if (S.mode === 'shapes') {
    if (S.held) { txt = S.handSeen ? 'الشكل في إيدك — حرّكه وبعدين ثبّته' : 'الشكل متحرر — استنى ما الإيد تبان'; live = S.handSeen; }
    else if (S.shapes.length) { txt = S.shapes.length + ' شكل ثابت — «حطّ الشكل» يضيف واحد جديد'; live = true; }
    else { txt = 'اختار شكل واضغط «حطّ الشكل»'; }
  } else if (S.mode === 'touch') {
    txt = S.camOn ? 'وضع اللمس — ارسم بصباعك على الشاشة' : 'وضع اللمس — بدون كاميرا';
  }
  if (txt !== lastPill) { el.pillText.textContent = txt; lastPill = txt; }
  el.dot.classList.toggle('live', live);
}

function setMode(m) {
  S.mode = m;
  document.body.dataset.mode = m;
  el.hint.textContent = HINT[m] || '';
  lastPill = '';
  updateStatus();
}

function toast(msg, ms = 5000) {
  el.toast.textContent = msg;
  el.toast.classList.add('on');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.toast.classList.remove('on'), ms);
}

/* =================================================================== */
/*  بدء التشغيل                                                         */
/* =================================================================== */
function beginHand(camPromise) {
  const gen = ++loadGen;
  el.boot.classList.add('on');
  el.bootText.textContent = 'بفتح الكاميرا…';
  showProg(true, 'بفتح الكاميرا…');
  camPromise.then(async (ok) => {
    if (gen !== loadGen) return;                       // اتلغى (خروج)
    if (!ok) {
      el.boot.classList.remove('on');
      showProg(false);
      toast('مش قادر أفتح الكاميرا — فتحتلك وضع الرسم باللمس.', 6000);
      enterTouch(false);
      return;
    }
    setMode('hand');
    el.boot.classList.remove('on');
    showProg(true, 'بحمّل تتبع الإيد…');

    if (landmarker) {                                   // متتبع موجود بالفعل: نعيد استخدامه
      pumping = true;
      requestAnimationFrame(pump);
      showProg(false);
      updateStatus();
      return;
    }

    const t0 = Date.now();
    const made = await loadLandmarker(undefined, gen);
    if (gen !== loadGen) {                              // خرج وهو بيحمّل: نتخلص من اللي اتعمل
      if (made) { try { made.close && made.close(); } catch (_) {} }
      showProg(false);
      return;
    }
    if (!made) { showProg(false); return; }
    if (landmarker) {                                    // متتبع قديم شغّال: نحتفظ بيه
      try { made.close && made.close(); } catch (_) {}
    } else {
      landmarker = made;
    }
    showProg(false);
    if (!landmarker) {
      toast('تتبع الإيد مشتغلش على المتصفح ده — حوّلتك لوضع اللمس.', 7000);
      enterTouch(true);
      return;
    }
    pumping = true;
    requestAnimationFrame(pump);
    updateStatus();
    if (Date.now() - t0 > 1200) toast('تمام، تتبع الإيد جاهز. ارفع صباعك السبابة وابدأ.', 3500);
  });
}

function enterTouch(withCamera) {
  if (!withCamera) { /* الكاميرا مش شغالة */ }
  setMode('touch');
  S.drawScore = 0;
  clearHandOverlay();
}

el.startBtn.addEventListener('click', () => {
  const p = startCamera();          // لازم يتنادى جوه الـgesture
  beginHand(p);
});

el.touchBtn.addEventListener('click', async () => {
  const p = startCamera();
  const ok = await p;
  enterTouch(ok);
});

/* =================================================================== */
/*  اللمس: لفّ / رسم                                                     */
/* =================================================================== */
const ptrs = new Map();
let pinchStart = 0;
let distStart = 0;
let lastMid = null;
function midOf(map) {
  const a = [...map.values()];
  return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2 };
}

function rayPoint(ndc, depth) {
  raycaster.setFromCamera(ndc, camera);
  return raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, depth);
}

function ndcFrom(e) {
  const r = el.canvas.getBoundingClientRect();
  return new THREE.Vector2(
    ((e.clientX - r.left) / r.width) * 2 - 1,
    -((e.clientY - r.top) / r.height) * 2 + 1,
  );
}

function pinchDist() {
  const a = [...ptrs.values()];
  return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
}

el.canvas.addEventListener('pointerdown', (e) => {
  if (S.mode === 'cad') { cadDown(e); return; }
  if (S.mode === 'intro') return;
  el.canvas.setPointerCapture?.(e.pointerId);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (ptrs.size === 2) {
    if (S.drawing) endStroke();
    pinchStart = pinchDist();
    distStart = S.view.dist;
    lastMid = midOf(ptrs);
    return;
  }
  if (S.mode === 'touch') {
    startStroke();
    camera.updateMatrixWorld(true);
    pushPoint(S.cur, camToModel(rayPoint(ndcFrom(e), S.touchDepth), new THREE.Vector3()));
  }
}, { passive: true });

el.canvas.addEventListener('pointermove', (e) => {
  if (S.mode === 'cad') { cadMove(e); return; }
  if (!ptrs.has(e.pointerId)) return;
  const prev = ptrs.get(e.pointerId);
  const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });

  // إصبعين = لفّ + تكبير (في الوضعين)
  if (ptrs.size >= 2) {
    const mid = midOf(ptrs);
    if (lastMid) {
      S.view.yaw -= (mid.x - lastMid.x) * 0.008;
      S.view.pitch = Math.min(1.35, Math.max(-1.35, S.view.pitch - (mid.y - lastMid.y) * 0.008));
    }
    lastMid = mid;
    const d = pinchDist();
    if (pinchStart > 10) {
      const k = pinchStart / Math.max(10, d);
      S.view.dist = Math.min(6, Math.max(-0.6, distStart + (k - 1) * 1.6));
    }
    return;
  }
  lastMid = null;

  if (S.mode === 'hand') {
    // إصبع واحد في وضع الإيد = لفّ بس، الرسم بالإيد
    S.view.yaw -= dx * 0.008;
    S.view.pitch = Math.min(1.35, Math.max(-1.35, S.view.pitch - dy * 0.008));
    return;
  }

  // وضع اللمس: إصبع واحد يرسم فقط، مافيش لفّ
  if (S.mode === 'touch' && S.drawing && S.cur) {
    camera.updateMatrixWorld(true);
    pushPoint(S.cur, camToModel(rayPoint(ndcFrom(e), S.touchDepth), new THREE.Vector3()));
  }
}, { passive: true });

function onUp(e) {
  if (S.mode === 'cad') { cadUp(e); return; }
  ptrs.delete(e.pointerId);
  if (ptrs.size < 2) { pinchStart = 0; lastMid = null; }
  if (ptrs.size === 0 && S.drawing) endStroke();
}
el.canvas.addEventListener('pointerup', onUp, { passive: true });
el.canvas.addEventListener('pointercancel', onUp, { passive: true });
el.canvas.addEventListener('pointerleave', onUp, { passive: true });

window.addEventListener('wheel', (e) => {
  if (S.mode === 'cad') { cadView.dist = Math.max(0.01, cadView.dist * (1 + Math.sign(e.deltaY) * 0.12)); updateCadCam(); return; }
  if (S.mode === 'intro') return;
  S.view.dist = Math.min(6, Math.max(-0.6, S.view.dist + Math.sign(e.deltaY) * 0.25));
}, { passive: true });

/* =================================================================== */
/*  الحلقة                                                              */
/* =================================================================== */
function applyView() {
  _e.set(S.view.pitch, S.view.yaw, 0, 'YXZ');
  inkRoot.quaternion.setFromEuler(_e);
  camera.position.set(0, 0, S.view.dist);
  camera.updateMatrixWorld(true);
}

renderer.setAnimationLoop((t, frame) => {
  if (ar.session) { arFrame(frame); renderer.render(arScene, camera); return; }
  if (S.mode === 'cad') { renderer.render(cadScene, cadCam); return; }
  applyView();
  renderer.render(scene, camera);
});

/* =================================================================== */
/*  الحفظ                                                               */
/* =================================================================== */
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function dl(url, name) {
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

function drawCoverMirrored(ctx, video, w, h) {
  const vw = video.videoWidth || w, vh = video.videoHeight || h;
  const scale = Math.max(w / vw, h / vh);
  const dw = vw * scale, dh = vh * scale;
  ctx.save();
  ctx.translate(w, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, (w - dw) / 2, (h - dh) / 2, dw, dh);
  ctx.restore();
}

function savePNG() {
  const w = el.canvas.width, h = el.canvas.height;
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  const ctx = out.getContext('2d');
  if (S.camOn && el.cam.readyState >= 2) drawCoverMirrored(ctx, el.cam, w, h);
  else { ctx.fillStyle = '#080c11'; ctx.fillRect(0, 0, w, h); }
  renderer.render(scene, camera);
  ctx.drawImage(el.canvas, 0, 0, w, h);
  out.toBlob((b) => { if (b) dl(URL.createObjectURL(b), 'airink-' + stamp() + '.png'); }, 'image/png');
}

function saveOBJ() {
  if (!S.strokes.length && !S.shapes.length) { toast('مفيش حاجة تتحفظ لسه.', 3000); return; }
  const L = ['# AirInk - hand-tracked 3D drawing', '# ' + new Date().toISOString(), '# units: metres'];
  let base = 1;
  let meshes = 0, lines = 0;
  for (const s of S.strokes) {
    if (s.tube) {
      // الخط المكتمل بيتصدّر كمجسم (vertices + faces) مش كخط
      const g = s.tube.geometry;
      const pos = g.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        L.push('v ' + pos.getX(i).toFixed(5) + ' ' + pos.getY(i).toFixed(5) + ' ' + pos.getZ(i).toFixed(5));
      }
      const idx = g.index;
      if (idx) {
        for (let i = 0; i + 2 < idx.count; i += 3) {
          L.push('f ' + (base + idx.getX(i)) + ' ' + (base + idx.getX(i + 1)) + ' ' + (base + idx.getX(i + 2)));
        }
      }
      base += pos.count;
      meshes++;
    } else if (s.count >= 2) {
      // خط لسه مفتوح (لسه ما اتقفلش): يطلع كـpolyline
      const start = base;
      for (let i = 0; i < s.count; i++) {
        L.push('v ' + s.arr[i * 3].toFixed(5) + ' ' + s.arr[i * 3 + 1].toFixed(5) + ' ' + s.arr[i * 3 + 2].toFixed(5));
        base++;
      }
      let line = 'l';
      for (let i = 0; i < s.count; i++) {
        line += ' ' + (start + i);
        if ((i + 1) % 300 === 0) { L.push(line); line = 'l'; }
      }
      if (line !== 'l') L.push(line);
      lines++;
    }
  }
  for (const it of S.shapes) {
    const g = it.mesh.geometry;
    const pos = g.attributes.position;
    const off = it.mesh.position;
    for (let i = 0; i < pos.count; i++) {
      L.push('v ' + (pos.getX(i) + off.x).toFixed(5) + ' ' + (pos.getY(i) + off.y).toFixed(5) + ' ' + (pos.getZ(i) + off.z).toFixed(5));
    }
    const idx = g.index;
    if (idx) {
      for (let i = 0; i + 2 < idx.count; i += 3) {
        L.push('f ' + (base + idx.getX(i)) + ' ' + (base + idx.getX(i + 1)) + ' ' + (base + idx.getX(i + 2)));
      }
    }
    base += pos.count;
    meshes++;
  }
  dl(URL.createObjectURL(new Blob([L.join('\n') + '\n'], { type: 'text/plain' })), 'airink-' + stamp() + '.obj');
  if (meshes) toast('اتحفظ: ' + meshes + ' مجسم' + (lines ? ' و' + lines + ' خط' : '') + ' في ملف OBJ.', 2500);
}

/* =================================================================== */
/*  أزرار                                                               */
/* =================================================================== */
COLORS.forEach((c, i) => {
  const b = document.createElement('button');
  b.className = 'sw';
  b.style.background = c;
  b.setAttribute('aria-label', 'لون ' + (i + 1));
  b.setAttribute('aria-pressed', i === 0 ? 'true' : 'false');
  b.addEventListener('click', () => {
    S.color = c;
    [...el.swatches.children].forEach((x) => x.setAttribute('aria-pressed', 'false'));
    b.setAttribute('aria-pressed', 'true');
  });
  el.swatches.appendChild(b);
});

el.sizeRange.addEventListener('input', () => { S.size = Number(el.sizeRange.value) / 1000; });
el.depthRange.addEventListener('input', () => { S.depthMult = Number(el.depthRange.value) / 100; });
el.touchDepth.addEventListener('input', () => { S.touchDepth = Number(el.touchDepth.value) / 100; });

el.undoBtn.addEventListener('click', undo);
el.clearBtn.addEventListener('click', () => {
  if (!S.strokes.length) return;
  clearAll();
  toast('اتمسحت.', 1600);
});
el.centerBtn.addEventListener('click', () => {
  S.view.yaw = 0; S.view.pitch = 0; S.view.dist = 0;
});
el.pngBtn.addEventListener('click', savePNG);
el.objBtn.addEventListener('click', saveOBJ);
el.lockBtn.addEventListener('click', () => {
  S.depthLock = !S.depthLock;
  if (S.depthLock) S.depthHold = smooth.ready ? smooth.z : S.depthHold;
  el.lockBtn.classList.toggle('on', S.depthLock);
  el.lockBtn.firstChild.textContent = S.depthLock ? '🔒' : '🔓';
  toast(S.depthLock ? 'العمق مقفول — الرسمة هتطلع على نفس المستوى.' : 'العمق اتحرر — قرّب وبعّد إيدك عشان ترسم في العمق.', 3000);
});
el.bExit.addEventListener('click', () => {
  loadGen++;                       // يلغي أي تحميل شغّال
  showProg(false);
  el.boot.classList.remove('on');
  if (S.drawing) endStroke();
  clearHandOverlay();
  setMode('intro');
  pumping = false;
  if (el.cam.srcObject) {
    el.cam.srcObject.getTracks().forEach((t) => t.stop());
    el.cam.srcObject = null;
  }
  S.camOn = false;
  el.cam.classList.remove('on');
});

/* =================================================================== */
/*  قدرات المتصفح                                                       */
/* =================================================================== */
function showCaps() {
  const caps = [];
  const hasCam = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  caps.push(hasCam ? { t: 'كاميرا: متاحة ✓', ok: true } : { t: 'كاميرا: مش متاحة', ok: false });
  const wasm = typeof WebAssembly !== 'undefined';
  caps.push(wasm ? { t: 'تتبع الإيد: WebAssembly ✓', ok: true } : { t: 'تتبع الإيد: غير مدعوم', ok: false });
  const secure = window.isSecureContext;
  caps.push(secure ? { t: 'اتصال آمن ✓', ok: true } : { t: 'محتاج HTTPS', ok: false });

  el.caps.innerHTML = '';
  caps.forEach((c) => {
    const d = document.createElement('span');
    d.className = 'cap ' + (c.ok ? 'ok' : 'no');
    d.textContent = c.t;
    el.caps.appendChild(d);
  });
  if (!hasCam) el.startBtn.disabled = true;
}

/* =================================================================== */
/*  المقاس                                                              */
/* =================================================================== */
function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  sizeHandCanvas();
}
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', () => setTimeout(onResize, 300));

sizeHandCanvas();
showCaps();
applyView();

/* خطاف تشخيص بسيط (مش مستخدم في الاستخدام العادي) */


/* =================================================================== */
/*  أشكال بمقاس حقيقي (مليمتر)                                          */
/* =================================================================== */
const shapesGroup = new THREE.Group();
ink.add(shapesGroup);

function shapeGeometry(kind, d) {
  const m = (v) => Math.max(0.005, v / 1000);          // mm -> metres, 1:1
  const x = m(d.x), y = m(d.y), z = m(d.z);
  if (kind === 'sphere') return new THREE.SphereGeometry(x / 2, 40, 28);
  if (kind === 'cylinder') return new THREE.CylinderGeometry(x / 2, x / 2, y, 40);
  if (kind === 'box') return new THREE.BoxGeometry(x, y, z);
  return new THREE.BoxGeometry(x, x, x);               // cube
}

function spawnShape() {
  const kind = S.shapeKind;
  const d = kind === 'cube' ? { x: S.dims.x, y: S.dims.x, z: S.dims.x } : { ...S.dims };
  const geo = shapeGeometry(kind, d);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x7fd4ff, emissive: 0x123a4d, metalness: 0.1, roughness: 0.5,
    transparent: true, opacity: 0.62, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(geo, 25),
    new THREE.LineBasicMaterial({ color: 0xdff3ff, transparent: true, opacity: 0.9 }),
  );
  mesh.frustumCulled = false; edges.frustumCulled = false;

  // المكان: نقطة الإيد لو متتبعة، وإلا قدام الكاميرا على متر
  let p;
  if (S.lastHand) p = camToModel(S.lastHand, new THREE.Vector3());
  else p = camToModel(rayPoint(new THREE.Vector2(0, -0.42), 1.0), new THREE.Vector3());
  mesh.position.copy(p);
  edges.position.copy(p);

  shapesGroup.add(mesh); shapesGroup.add(edges);
  const item = { kind, dims: d, mesh, edges };
  S.shapes.push(item);
  S.held = item;
  el.shapeInfo.classList.add('on');
  document.body.dataset.shapesloaded = '1';
  el.shapeStatus.textContent = 'الشكل اتحط — حرّكه بإيدك، و«ثبّت» يسّيبه في مكانه.';
  updateShapeInfo();
  updateStatus();
  return item;
}

function dropShape() {
  if (!S.held) { el.shapeStatus.textContent = 'مفيش شكل متحرر دلوقتي.'; return; }
  S.held = null;
  el.shapeStatus.textContent = 'اتثبّت. «حطّ الشكل» يضيف واحد جديد.';
  updateStatus();
}

function undoShape() {
  const it = S.shapes.pop();
  if (!it) { el.shapeStatus.textContent = 'مفيش أشكال.'; return; }
  shapesGroup.remove(it.mesh); shapesGroup.remove(it.edges);
  it.mesh.geometry.dispose(); it.mesh.material.dispose();
  it.edges.geometry.dispose(); it.edges.material.dispose();
  if (S.held === it) S.held = null;
  updateShapeInfo();
  updateStatus();
}

function clearShapes() {
  while (S.shapes.length) undoShape();
  el.shapeStatus.textContent = 'اتمسحوا كلهم.';
}

function updateShapeInfo() {
  if (!S.shapes.length) { el.shapeInfo.classList.remove('on'); return; }
  el.shapeInfo.classList.add('on');
  const it = S.held || S.shapes[S.shapes.length - 1];
  const d = it.dims;
  const name = { cube: 'مكعب', box: 'صندوق', sphere: 'كرة', cylinder: 'أسطوانة' }[it.kind] || it.kind;
  const sizeTxt = it.kind === 'sphere'
    ? ('قطر ' + d.x.toFixed(0) + ' مم')
    : (d.x.toFixed(0) + ' × ' + d.y.toFixed(0) + ' × ' + d.z.toFixed(0) + ' مم');
  el.shapeInfo.innerHTML = '<b>' + name + ' — ' + sizeTxt + '</b><br><span style="color:#8fb8a8;font-size:11.5px">'
    + S.shapes.length + ' شكل في المشهد · ' + (S.held ? 'الشكل الأخير في إيدك' : 'كله ثابت') + '</span>';
}

function syncDimLabels() {
  el.valX.textContent = S.dims.x; el.valY.textContent = S.dims.y; el.valZ.textContent = S.dims.z;
  const k = S.shapeKind;
  el.lblX.firstChild.textContent = (k === 'sphere' || k === 'cylinder') ? 'القطر ' : 'المقاس ';
  el.lblY.firstChild.textContent = 'الارتفاع ';
  el.lblX.style.display = 'flex';
  el.lblY.style.display = (k === 'cube' || k === 'sphere') ? 'none' : 'flex';
  el.lblZ.style.display = (k === 'box') ? 'flex' : 'none';
}

[...el.kindRow.children].forEach((b) => {
  b.addEventListener('click', () => {
    [...el.kindRow.children].forEach((x) => x.classList.remove('on'));
    b.classList.add('on');
    S.shapeKind = b.dataset.kind;
    syncDimLabels();
  });
});
el.dimX.addEventListener('input', () => { S.dims.x = Number(el.dimX.value); if (S.shapeKind === 'cube') { S.dims.y = S.dims.x; S.dims.z = S.dims.x; } syncDimLabels(); });
el.dimY.addEventListener('input', () => { S.dims.y = Number(el.dimY.value); syncDimLabels(); });
el.dimZ.addEventListener('input', () => { S.dims.z = Number(el.dimZ.value); syncDimLabels(); });

el.addShape.addEventListener('click', spawnShape);
el.dropShape.addEventListener('click', dropShape);
el.undoShape.addEventListener('click', undoShape);
el.clearShapes.addEventListener('click', clearShapes);
el.objShapes.addEventListener('click', saveOBJ);
el.shapesBtn.addEventListener('click', () => {
  setMode('shapes');
  if (!S.shapes.length) delete document.body.dataset.shapesloaded;
  syncDimLabels();
  updateShapeInfo();
  el.shapeStatus.textContent = 'اختار الشكل والمقاس، وبعدين «حطّ الشكل».';
});
el.shapesBack.addEventListener('click', () => setMode('intro'));
el.editDims.addEventListener('click', () => {
  const on = document.body.dataset.shapesedit === '1';
  document.body.dataset.shapesedit = on ? '0' : '1';
  el.editDims.textContent = on ? 'المقاسات والشكل' : 'إخفاء المقاسات';
});

syncDimLabels();



/* =================================================================== */
/*  AR: تحط الموديل على سطح حقيقي بمقاس 1:1 + أداة قياس                  */
/* =================================================================== */
const arScene = new THREE.Scene();
arScene.add(new THREE.HemisphereLight(0xffffff, 0x2b3a4a, 2.6));
const arSun = new THREE.DirectionalLight(0xffffff, 2.0);
arSun.position.set(0.6, 1, 0.8);
arScene.add(arSun);

const arRoot = new THREE.Group();          // الموديل بعد وضعه
arScene.add(arRoot);

const arReticle = new THREE.Mesh(
  new THREE.RingGeometry(0.04, 0.055, 32).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x39e0a6, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
);
arReticle.visible = false;
arScene.add(arReticle);

const arMarks = [];
let arLine = null;
const ar = { session: null, hit: null, viewer: null, space: null, pose: null, measuring: false, placed: false };

let arSupported = false;
async function checkAR() {
  try {
    arSupported = !!(navigator.xr && await navigator.xr.isSessionSupported('immersive-ar'));
  } catch (_) { arSupported = false; }
  if (arSupported) {
    el.cadArBtn.style.display = 'flex';
    el.arNote.style.display = 'none';
  } else {
    el.cadArBtn.style.display = 'none';
    el.cadQlBtn.style.display = 'flex';
    el.arNote.style.display = 'block';
    el.arNote.textContent = 'الـAR مش مدعوم على المتصفح ده. الآيفون (Safari) ماعندهوش WebXR، '
      + 'فاللي متاح هنا هو العرض بمقاسه بالمليمتر على الشاشة، مش وضعه في المكان الحقيقي. '
      + 'على أندرويد (Chrome) الـAR بيشتغل.';
  }
}

function arMsg(txt) { el.arMsg.textContent = txt; el.arMsg.classList.add('on'); }

function arFrame(frame) {
  if (!frame || !ar.hit) return;
  let hits = [];
  try { hits = frame.getHitTestResults(ar.hit); } catch (_) { hits = []; }
  if (hits.length) {
    const pose = hits[0].getPose(ar.space);
    if (pose) {
      ar.pose = pose;
      const m = new THREE.Matrix4().fromArray(pose.transform.matrix);
      m.decompose(arReticle.position, arReticle.quaternion, arReticle.scale);
      arReticle.visible = true;
      return;
    }
  }
  ar.pose = null;
  arReticle.visible = false;
}

function arPoint() {
  const t = ar.pose.transform;
  return {
    p: new THREE.Vector3(t.position.x, t.position.y, t.position.z),
    q: new THREE.Quaternion(t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w),
  };
}

function arAddMark(p) {
  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(0.007, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xffd166 }),
  );
  dot.position.copy(p);
  arScene.add(dot);
  arMarks.push(dot);
  if (arMarks.length === 2) {
    const a = arMarks[0].position, b = arMarks[1].position;
    if (arLine) { arScene.remove(arLine); arLine.geometry.dispose(); }
    arLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([a, b]),
      new THREE.LineBasicMaterial({ color: 0xffd166 }),
    );
    arScene.add(arLine);
    const d = a.distanceTo(b);
    arMsg('المسافة: ' + (d * 1000).toFixed(1) + ' مم  (' + d.toFixed(3) + ' م)');
  } else {
    arMsg('أول نقطة اتسجلت. دوس على النقطة التانية.');
  }
}

function arClearMarks() {
  while (arMarks.length) {
    const m = arMarks.pop();
    arScene.remove(m); m.geometry.dispose(); m.material.dispose();
  }
  if (arLine) { arScene.remove(arLine); arLine.geometry.dispose(); arLine = null; }
  arMsg(ar.measuring ? 'القياس اتمسح. دوس على أول نقطة.' : '');
}

function onARSelect() {
  if (!ar.pose) { arMsg('مش شايف سطح — حرّك الموبايل ببطء على الأرض أو الترابيزة.'); return; }
  const { p, q } = arPoint();
  if (ar.measuring) { arAddMark(p); return; }
  arRoot.position.copy(p);
  arRoot.quaternion.copy(q);
  if (cadModel) {
    // الموديل يقف على السطح: نرفعه بمقدار أدنى نقطة فيه
    const lift = new THREE.Vector3(0, -cadModel.box.min.y, 0).applyQuaternion(q);
    arRoot.position.add(lift);
  }
  arRoot.visible = true;
  ar.placed = true;
  const sz = cadModel ? cadModel.box.getSize(new THREE.Vector3()) : null;
  arMsg(sz
    ? ('الموديل اتحط بمقاس 1:1 — ' + (sz.x * 1000).toFixed(1) + ' × ' + (sz.y * 1000).toFixed(1) + ' × ' + (sz.z * 1000).toFixed(1) + ' مم')
    : 'الموديل اتحط.');
}

async function enterAR() {
  if (!arSupported) { arMsg('الـAR مش مدعوم على المتصفح ده.'); return; }
  if (!cadModel) { el.cadStatus.textContent = 'ارفع ملف STEP الأول، وبعدين حطّه في المكان.'; return; }
  try {
    const session = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['dom-overlay', 'local-floor', 'anchors'],
      domOverlay: { root: document.getElementById('overlay') },
    });
    renderer.xr.setReferenceSpaceType('local');
    await renderer.xr.setSession(session);
    ar.session = session;
    ar.space = renderer.xr.getReferenceSpace();
    ar.viewer = await session.requestReferenceSpace('viewer');
    ar.hit = await session.requestHitTestSource({ space: ar.viewer });

    cadScene.remove(cadGroup);
    arRoot.add(cadGroup);
    cadGroup.position.set(0, 0, 0);
    cadGroup.quaternion.identity();
    arRoot.visible = false;
    ar.placed = false;
    ar.measuring = false;
    el.arMeasure.classList.remove('on');

    session.addEventListener('select', onARSelect);
    session.addEventListener('end', onAREnd);
    setMode('ar');
    updateStatus();
    arMsg('وجّه الموبايل على سطح، وبعدين دوس عشان تحط الموديل.');
  } catch (e) {
    console.error('AR failed', e);
    arMsg('مش قادر أفتح AR: ' + (e && e.message ? e.message : 'خطأ'));
  }
}

function onAREnd() {
  ar.session = null;
  ar.hit = null;
  ar.space = null;
  ar.pose = null;
  arReticle.visible = false;
  arClearMarks();
  arRoot.remove(cadGroup);
  cadScene.add(cadGroup);
  arRoot.visible = true;
  el.arMsg.classList.remove('on');
  setMode('cad');
  updateCadCam();
}

el.cadArBtn.addEventListener('click', enterAR);
el.arExit.addEventListener('click', () => { if (ar.session) ar.session.end().catch(() => {}); });
el.arMeasure.addEventListener('click', () => {
  ar.measuring = !ar.measuring;
  el.arMeasure.classList.toggle('on', ar.measuring);
  if (!ar.measuring) arClearMarks();
  arMsg(ar.measuring ? 'دوس على أول نقطة تقيسها.' : 'رجعنا لوضع التحطيط.');
});
el.arClear.addEventListener('click', arClearMarks);

// نخفي زر الـAR لحد ما نتأكد إن المتصفح بيدعمه
el.cadArBtn.style.display = 'none';
if (navigator.xr) checkAR();
else {
  el.arNote.style.display = 'block';
  el.arNote.textContent = 'الـAR مش مدعوم على المتصفح ده. الآيفون (Safari) ماعندهوش WebXR، '
    + 'فاللي متاح هنا هو العرض بمقاسه بالمليمتر على الشاشة، مش وضعه في المكان الحقيقي. '
    + 'على أندرويد (Chrome) الـAR بيشتغل.';
}



/* =================================================================== */
/*  آيفون: تصدير USDZ وفتحه في AR Quick Look                            */
/* =================================================================== */
async function buildUSDZ() {
  if (!cadModel) throw new Error('no-model');
  const { USDZExporter } = await import('./vendor/USDZExporter.js');
  cadGroup.updateMatrixWorld(true);
  const root = new THREE.Group();
  cadGroup.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);       // نخبز التحويل: الناتج بالمتر، 1:1
    const mesh = new THREE.Mesh(g, o.material);
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
  });
  const exporter = new USDZExporter();
  const data = await exporter.parseAsync(root, { quickLookCompatible: true });
  return data;   // ArrayBuffer
}

let usdzUrl = null;
let usdzBusy = false;

/* نجهّز الـUSDZ في الخلفية أول ما الملف يتحمّل، عشان الضغط على الزرار
   يفتح Quick Look بشكل متزامن — iOS بيرفض فتح AR لو الضغطة اتأخرت. */
async function prepareUSDZ() {
  if (!cadModel || usdzBusy) return;
  usdzBusy = true;
  try {
    if (usdzUrl) { URL.revokeObjectURL(usdzUrl); usdzUrl = null; }
    const data = await buildUSDZ();
    usdzUrl = URL.createObjectURL(new Blob([data], { type: 'model/vnd.usdz+zip' }));
    el.cadQlBtn.disabled = false;
    el.cadQlBtn.textContent = 'افتح في AR (آيفون) — USDZ';
  } catch (e) {
    console.error('usdz', e);
    el.cadQlBtn.textContent = 'USDZ مش جاهز — دوس تاني';
  } finally {
    usdzBusy = false;
  }
}

function openQuickLook() {
  if (!cadModel) { el.cadStatus.textContent = 'ارفع ملف STEP الأول.'; return; }
  if (!usdzUrl) {
    el.cadStatus.textContent = 'لسه بيجهّز USDZ… استنى ثانية ودوس تاني.';
    prepareUSDZ();
    return;
  }
  const a = document.createElement('a');
  a.rel = 'ar';                                  // مطلوب لـ Quick Look
  a.href = usdzUrl;
  const img = document.createElement('img');
  img.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  a.appendChild(img);
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();                                     // متزامن مع الضغط
  setTimeout(() => a.remove(), 2000);
  el.cadStatus.textContent = 'لو Quick Look مافتحش، دوس تاني — أو جرّب Safari.';
}

el.cadQlBtn.addEventListener('click', openQuickLook);

window.__airink = {
  S,
  processLandmarks: (lms) => processHand({ landmarks: [lms] }),
  stopPump: () => { pumping = false; },
  trackerCount: () => trackerCreated,
  spawnShape: () => spawnShape(),
  shapesState: () => S.shapes.map((x) => ({ kind: x.kind, dims: x.dims, pos: [x.mesh.position.x, x.mesh.position.y, x.mesh.position.z], held: x === S.held })),
  setDims: (x, y, z) => { S.dims.x = x; S.dims.y = y; S.dims.z = z; syncDimLabels(); },
  hasTracker: () => !!landmarker,
  loadGen: () => loadGen,
  hasLandmarker: () => !!landmarker,
  endStroke, clearAll, savePNG, saveOBJ,
};

/* =================================================================== */
/*  وضع STEP / CAD                                                     */
/* =================================================================== */
const cadScene = new THREE.Scene();
cadScene.background = new THREE.Color('#0b1016');
const cadCam = new THREE.PerspectiveCamera(45, 1, 0.0005, 200);
const cadGroup = new THREE.Group();
cadScene.add(cadGroup);
cadScene.add(new THREE.HemisphereLight(0xffffff, 0x2b3a4a, 2.4));
const cadDirL = new THREE.DirectionalLight(0xffffff, 2.2);
cadDirL.position.set(0.7, 1.1, 0.9);
cadScene.add(cadDirL);
const cadGrid = new THREE.GridHelper(1, 20, 0x2f4356, 0x1a2431);
cadScene.add(cadGrid);
const cadView = { yaw: 0.7, pitch: 0.45, dist: 1, target: new THREE.Vector3() };
let cadModel = null;      // { box, unit }
let cadOcct = null;

function updateCadCam() {
  const { yaw, pitch, dist, target } = cadView;
  cadCam.position.set(
    target.x + dist * Math.cos(pitch) * Math.sin(yaw),
    target.y + dist * Math.sin(pitch),
    target.z + dist * Math.cos(pitch) * Math.cos(yaw),
  );
  cadCam.up.set(0, 1, 0);
  cadCam.lookAt(target);
  cadCam.updateMatrixWorld(true);
}

function resizeCadCam() {
  cadCam.aspect = window.innerWidth / window.innerHeight;
  cadCam.updateProjectionMatrix();
}

async function getOcct() {
  if (cadOcct) return cadOcct;
  if (typeof window.occtimportjs !== 'function') throw new Error('kernel-not-loaded');
  cadOcct = await window.occtimportjs({ locateFile: (f) => './vendor/occt/' + f });
  return cadOcct;
}

/* وحدة القياس من هيدر الـSTEP نفسه */
function detectUnit(text) {
  if (/CONVERSION_BASED_UNIT\s*\(\s*'INCH'/i.test(text)) return { mm: 25.4, name: 'بوصة' };
  if (/CONVERSION_BASED_UNIT\s*\(\s*'FOOT'/i.test(text)) return { mm: 304.8, name: 'قدم' };
  if (/SI_UNIT\s*\(\s*\.MILLI\.\s*,\s*\.METRE\./i.test(text)) return { mm: 1, name: 'مليمتر' };
  if (/SI_UNIT\s*\(\s*\.CENTI\.\s*,\s*\.METRE\./i.test(text)) return { mm: 10, name: 'سنتيمتر' };
  if (/SI_UNIT\s*\(\s*\$?\s*,\s*\.METRE\./i.test(text)) return { mm: 1000, name: 'متر' };
  return { mm: 1, name: 'مليمتر (افتراضي)' };
}

function clearCad() {
  for (const c of [...cadGroup.children]) {
    cadGroup.remove(c);
    if (c.geometry) c.geometry.dispose();
    if (c.material) c.material.dispose();
  }
}

async function loadStepBuffer(buf, label) {
  el.cadStatus.textContent = 'بقرا الملف…';
  el.dims.classList.remove('on');
  try {
    const text = new TextDecoder('utf-8').decode(buf.slice(0, Math.min(buf.byteLength, 400000)));
    const unit = detectUnit(text);
    const occt = await getOcct();
    const res = occt.ReadStepFile(new Uint8Array(buf), null);
    if (!res || !res.success || !res.meshes || !res.meshes.length) {
      el.cadStatus.textContent = 'مقدرتش أقرا الملف ده. اتأكد إنه STEP سليم.';
      return;
    }
    clearCad();
    let tris = 0;
    for (const m of res.meshes) {
      const g = new THREE.BufferGeometry();
      const pos = m.attributes && m.attributes.position && m.attributes.position.array;
      if (!pos || pos.length < 9) continue;
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      if (m.index && m.index.array && m.index.array.length) {
        g.setIndex(new THREE.Uint32BufferAttribute(m.index.array, 1));
      }
      g.computeVertexNormals();
      const raw = (m.color && m.color.length >= 3) ? m.color : null;
      const bright = raw ? Math.max(raw[0], raw[1], raw[2]) : 0;
      const col = (raw && bright > 0.06)
        ? new THREE.Color(raw[0], raw[1], raw[2])
        : new THREE.Color('#9ad7ff');
      const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({
        color: col, emissive: col.clone().multiplyScalar(0.22),
        metalness: 0.15, roughness: 0.55, side: THREE.DoubleSide,
      }));
      cadGroup.add(mesh);
      tris += (m.index && m.index.array ? m.index.array.length : pos.length / 3) / 3;
    }
    // اتأكدنا بالقياس (occt-import-js 0.0.23): المكاتب بترجّع إحداثيات الملف زي ما هي،
    // من غير ما تحوّل وحدة الملف. المثال: نفس المكعب 1000 وحدة في ملف مم وملف بوصة
    // وملف متر بيرجع 1000 في التلاتة، و{linearUnit:'inch'} بيرجع 1000/25.4 بس.
    // يعني التحويل لوحدة الملف لازم يتعمل هنا، وإلا ملف بوصة يطلع 25.4 مرة أصغر.
    cadGroup.scale.setScalar(1);
    cadGroup.updateMatrixWorld(true);
    const rawBox = new THREE.Box3().setFromObject(cadGroup);
    cadGroup.scale.setScalar(unit.mm / 1000);   // وحدة الملف -> متر (1:1)
    cadGroup.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(cadGroup);
    if (box.isEmpty()) { el.cadStatus.textContent = 'الملف مفيش فيه مجسم أقدر أعرضه.'; return; }
    const size = box.getSize(new THREE.Vector3());
    const mm = (v) => (v * 1000);
    cadModel = { box, rawBox, unit, size };
    el.dims.innerHTML =
      '<b>' + mm(size.x).toFixed(1) + ' × ' + mm(size.y).toFixed(1) + ' × ' + mm(size.z).toFixed(1) + ' مم</b>'
      + '<br><span class="u">وحدة الملف: ' + unit.name
      + (unit.mm === 1 ? ' — مفيش تحويل مطلوب' : ' (×' + unit.mm + ' للتحويل لمليمتر)')
      + ' · ' + Math.round(tris).toLocaleString('en-US') + ' مثلث</span>';
    el.dims.classList.add('on');
    document.body.dataset.cadloaded = '1';
    el.cadStatus.textContent = 'تم — ' + label;
    el.cadQlBtn.disabled = true;
    el.cadQlBtn.textContent = 'بجهّز USDZ…';
    prepareUSDZ();
    const c = box.getCenter(new THREE.Vector3());
    cadView.target.copy(c);
    const fit = (size.length() * 0.5) / Math.tan(THREE.MathUtils.degToRad(cadCam.fov / 2));
    cadView.dist = Math.max(0.005, fit / Math.max(0.35, Math.min(1, cadCam.aspect)) * 1.45);
    cadView.yaw = 0.7; cadView.pitch = 0.45;
    cadGrid.scale.setScalar(Math.max(0.05, Math.max(size.x, size.z) * 3));
    cadGrid.position.set(c.x, box.min.y - 0.0005, c.z);
    updateCadCam();
  } catch (e) {
    console.error(e);
    el.cadStatus.textContent = 'حصل خطأ وأنا بقرا الملف: ' + (e && e.message ? e.message : 'خطأ');
  }
}

el.stepFile.addEventListener('change', async () => {
  const f = el.stepFile.files && el.stepFile.files[0];
  if (!f) return;
  const buf = await f.arrayBuffer();
  loadStepBuffer(buf, f.name + ' · ' + (f.size / 1024).toFixed(0) + ' كيلوبايت');
});

el.sampleBtn.addEventListener('click', async () => {
  el.cadStatus.textContent = 'بجيب الملف التجريبي…';
  try {
    const r = await fetch('./models/samples/cube10.stp');
    const buf = await r.arrayBuffer();
    loadStepBuffer(buf, 'مكعب ١٠×١٠ مم تجريبي');
  } catch (e) {
    el.cadStatus.textContent = 'مش لاقي الملف التجريبي.';
  }
});

function openCad() {
  setMode('cad');
  resizeCadCam();
  updateCadCam();
  if (!cadModel) { delete document.body.dataset.cadloaded; el.cadStatus.textContent = 'اختار ملف STEP من جهازك، أو جرّب المكعب التجريبي.'; }
}

el.cadBtn.addEventListener('click', openCad);
el.cadBack.addEventListener('click', () => setMode('intro'));

/* لمس: لفّ حوالين الموديل */
let cadDrag = null;
const cadPtrs = new Map();

function cadDown(e) {
  el.canvas.setPointerCapture?.(e.pointerId);
  cadPtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (cadPtrs.size === 2) { cadDrag = { pinch: cadPinch() }; return; }
  cadDrag = { x: e.clientX, y: e.clientY };
}

function cadPinch() {
  const a = [...cadPtrs.values()];
  return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
}

function cadMove(e) {
  if (!cadPtrs.has(e.pointerId)) return;
  const prev = cadPtrs.get(e.pointerId);
  const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
  cadPtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (cadPtrs.size >= 2) {
    const d = cadPinch();
    if (cadDrag && cadDrag.pinch > 10) {
      cadView.dist = Math.max(0.005, Math.min(50, cadView.dist * (cadDrag.pinch / Math.max(10, d))));
      cadDrag.pinch = d;
      updateCadCam();
    }
    return;
  }
  if (!cadDrag) return;
  cadView.yaw -= dx * 0.008;
  cadView.pitch = Math.min(1.45, Math.max(-1.45, cadView.pitch + dy * 0.008));
  updateCadCam();
}

function cadUp(e) {
  cadPtrs.delete(e.pointerId);
  if (cadPtrs.size < 2) cadDrag = null;
  if (cadPtrs.size === 0) cadDrag = null;
}

window.addEventListener('resize', () => { if (S.mode === 'cad') resizeCadCam(); });

window.__cad = {
  cadScene, cadCam, cadGroup, cadView, loadStepBuffer,
  get cadModel() { return cadModel; },
  usdzReady: () => !!usdzUrl,
  usdzBase64: async () => {
    const buf = await buildUSDZ();
    let bin = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  },
  rawSize: () => {
    if (!cadModel) return null;
    const r = cadModel.rawBox.getSize(new THREE.Vector3());
    const m = cadModel.box.getSize(new THREE.Vector3());
    return { raw: [r.x, r.y, r.z], metres: [m.x, m.y, m.z], mm: [m.x * 1000, m.y * 1000, m.z * 1000], unit: cadModel.unit };
  },
};
