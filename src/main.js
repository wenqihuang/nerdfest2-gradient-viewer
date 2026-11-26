// Interactive viewer of the gradient coil assembly. Everything (code, meshes, wires, field) is inside the one HTML file.
//
// URL hash options, e.g. viewer.html#view=plates&ui=min&bg=none
//   view    a view name from VIEWS below (default intro)
//   ui      full | min | 0       full: all controls, min: only the view buttons, 0: model only
//   bg      none                 transparent page background (for an iframe on a coloured slide)
//   theme   dark | light         background (default dark)
//   look    pla | colour         as built (white PLA, white nylon-served Litz) or one colour per coil
//   tour    1 | 0                show the views one after another when left alone (default: on when opened on its
//                                own, off inside an iframe)
//   spin    1                    turn slowly while nothing else happens
//   labels  0                    no labels or dimension callouts
//   show    x,y,z,rings,wires    parts shown at the start
//   ao      0                    no ambient occlusion (for slow graphics)
//   keys    views | slides       what the arrow keys do: step through the views (default when opened on its own) or
//                                go to the deck that holds the iframe (default inside an iframe)
// Messages from the page that holds the iframe:  iframe.contentWindow.postMessage({type: 'viewer', view: 'plates'}, '*')
//   also {type: 'viewer', explode: 0..1}, {type: 'viewer', spin: true|false}
// Keys the viewer does not use (arrows, space, page up/down, home, end, escape, f) are sent to the parent page as
//   {type: 'viewer-key', key, code, shiftKey, ctrlKey, altKey, metaKey}, so slide navigation keeps working.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const params = new URLSearchParams(location.hash.slice(1));
const root = document.documentElement;
root.dataset.ui = params.get('ui') ?? 'full';
if (params.get('bg') === 'none') root.dataset.bg = 'none';
if (params.get('labels') === '0') root.dataset.labels = '0';

// ---- constants ------------------------------------------------------------------------------------------------------
const L = 514;                                            // former length, mm
const R_OUT = { x: 95, y: 101, z: 107 };                  // outer radii of the formers, mm
const COLOR = { x: '#E6D0AA', y: '#B3D2BA', z: '#AEC3E6', back: '#EFB777', front: '#EFB777' };
const PLA = '#E9E6E0';                                    // white PLA, kept below pure white so the form reads
const NYLON = '#F4F2ED';                                  // white nylon serving of the Litz wire
const WIRE_COLOR = { x: '#D01C2A', y: '#1F9A3C', z: '#1565C0' };
const ACCENT = '#ff8f3f';                                 // the one accent: what the current view is about
const WIRE_RADIUS = 0.75, WIRE_LIFT = 0.3;                // drawn a little proud of the groove so the wire reads
const ROW = 290, GAP = 46;                                // print-pieces layout: tube spacing, gap between pieces (mm)
const TEXT = {
  x: ['X former', 'Saddle coil · bore 182 mm, outside 190 mm, 514 mm long · printed in 3 pieces (180 + 180 + 154 mm), 10 dowels'],
  y: ['Y former', 'Saddle coil turned by 90° · bore 194 mm, outside 202 mm · printed in 3 pieces, 10 dowels'],
  z: ['Z former', 'Ring windings · bore 206 mm, outside 214 mm · printed in 3 pieces, joints tilted 3°, 10 dowels'],
  back: ['Back ring', 'Ø 240 × 15 mm · four lugs lock all three formers against turning · window for the leads'],
  front: ['Front ring', 'Ø 240 × 15 mm · four lugs lock the formers · two ribs keep them concentric'],
};

// Views, grouped in the order of the talk. A view sets the camera (direction from the target, target, half width and
// half height of what must be in the picture, mm; the distance follows from the canvas) and the state of the scene.
const CHAPTERS = [
  ['Start', ['intro']],
  ['Dimensions', ['system']],
  // CoilGen: the parameter study first, then the design it led to, its field and how linear that is
  ['Coil simulation', ['p_levels', 'p_tik', 'p_mesh', 'p_smooth', 'unroll', 'field', 'linearity']],
  ['Design', ['returns', 'groove', 'leads', 'ringlock']],             // the return paths on the bore side are why the groove is a double circle
  ['Build', ['pieces', 'plates', 'dowels', 'wound', 'assembly']],
  ['Measurement', ['measure']],
  ['End', ['outro']],
];
const VIEW_NAMES = {
  intro: 'Title', outro: 'Thank you', system: 'Dimensions', coils: 'Coils', unroll: 'Final design', field: 'Field', p_levels: 'Levels', p_tik: 'Tikhonov λ', p_mesh: 'Mesh', p_smooth: 'Smoothing', linearity: 'Linearity',
  groove: 'Groove', returns: 'Return path', ringlock: 'Ring lock', leads: 'Lead-out',
  pieces: 'Print split', plates: 'Printing', dowels: 'Joining', wound: 'Winding', assembly: 'Assembly', measure: 'Measurement',
};
const VIEWS = {
  intro: { dir: [560, 300, 820], tgt: [0, -10, 0], half: [535, 300], halfNarrow: [600, 300], hero: 1, spin: true, shiftX: 0.24 },
  // the closing page: the team photo where the model turns on the title page (the model is put away: solo on nothing)
  outro: { dir: [640, 240, 760], tgt: [0, -10, 0], half: [535, 300], halfNarrow: [600, 300], hero: 2, shiftX: 0.24, solo: 'none' },
  system: { dir: [0.62, 0.55, 1], tgt: [240, -20, 0], half: [600, 290], system: 1, dsv: 1, shiftX: 0.12 },
  coils: { dir: [700, 470, 1350], tgt: [0, -10, 0], half: [770, 250], explode: 1 },
  unroll: { dir: [0, 1, 1.1], tgt: [0, FLOOR_Y, 420], half: [860, 480], unroll: 1 },   // lower, so the patterns sit high and the numbers fit under them
  field: { tgt: [0, 0, 0], half: [190, 110], field: 'x', fieldMode: 'facing', fieldQty: 'bz' },
  p_levels: { dir: [560, 338, 820], tgt: [0, -8, 0], half: [330, 200], opt: 1, optParam: 'levels' },
  p_tik: { dir: [560, 338, 820], tgt: [0, -8, 0], half: [330, 200], opt: 1, optParam: 'tik' },
  p_mesh: { dir: [560, 338, 820], tgt: [0, -8, 0], half: [330, 200], opt: 1, optParam: 'mesh' },
  p_smooth: { dir: [560, 338, 820], tgt: [0, -8, 0], half: [330, 200], opt: 1, optParam: 'smooth' },
  linearity: { tgt: [0, 0, 0], half: [150, 95], field: 'x', fieldMode: 'facing', fieldQty: 'dev' },
  exploded: { dir: [700, 470, 1350], tgt: [0, -10, 0], half: [770, 250], explode: 1 },
  // one wall (X) cut across the wire where it dives from its outer groove to the bore side; the cut sweeps along the
  // wire (frame()), with the groove profile drawn round it. Plane, target and direction set after loading.
  groove: { dir: [1, 0.05, 0.08], tgt: [150, 93, 0], half: [7, 4.2], section: 'long', trueWire: 1, grooveFig: 1, solo: 'x', sweep: 1 },
  pieces: { dir: [260, 640, 780], tgt: [0, -20, 0], half: [470, 400], split: 1, rows: 1 },
  plates: { dir: [380, 760, 900], tgt: [-130, -20, 0], half: [1260, 760], halfNarrow: [1560, 760], plates: 1, shiftX: 0.03, stats: 'print' },   // between the zeros and the clip
  dowels: { dir: [0.35, 0.3, 1], tgt: [-87, 92, -26], half: [110, 66], split: 0.45, section: 'long', cutN: [0, 0.259, 0.966], shiftX: -0.12 },
  joint: { dir: [430, 235, 380], tgt: [275, -5, 0], half: [175, 160], pull: 80 },
  // the back ring slides off and on again (frame()); its four keys lit, the slots they sit in at the formers' end
  ringlock: { dir: [-0.2, 0.45, 1], tgt: [282, 5, 40], half: [150, 95], ringAnim: 1 },   // from the side, a little from the formers: the keys face them
  // wound formers slide over each other, then the rings go on (frame())
  assembly: { dir: [520, 330, 900], tgt: [330, -20, 0], half: [760, 330], assemble: 1, shiftX: -0.12 },   // the photo on the right
  // the finished coil turning, the status of the measurement beside it (and the photos of it, once there are any)
  measure: { dir: [560, 300, 820], tgt: [0, -10, 0], half: [620, 320], spin: true, shiftX: 0.1, measure: 1 },
  layers: { dir: [120, 70, 230], tgt: [205, 95, 0], half: [90, 70], section: 'long' },
  cross: { dir: [520, 170, 300], tgt: [60, 0, 0], half: [175, 160], section: 'cross', cut: 60 },
  wound: { dir: [260, 300, 700], tgt: [10, 0, 0], half: [820, 460], shiftX: -0.1 },   // between the team clip (left) and the winding card (right)
  leads: { dir: [420, 330, 170], tgt: [275, 70, 0], half: [130, 100], pull: 0, leads: 1 },
  returns: { dir: [0.3, 0.35, 1], tgt: [120, -20, -40], half: [120, 70], section: 'long', returns: 1 },   // target set after loading
};
const FLOOR_Y = -126;
const UNROLL_X = { x: -540, y: 0, z: 540 };              // where each coil's flat pattern lies
// The scanner around the gradient (only what was measured is drawn to size): magnet bore 219 mm (measured), RF shield
// outside 180 mm (measured); magnet: 14 rings of 20 mm over 514 mm (from the event slide), its outside and the RF
// coil are schematic.
const MAGNET = { rIn: 219 / 2, rOut: 165, rings: 14, ringT: 20, length: 514 };
const SHIELD = { rOut: 180 / 2, t: 0.6, length: 470 };
const RFCOIL = { r: 72, length: 220, turns: 9 };
// The arrow keys walk every view in the order of the bar. #order=talk walks only the short list of the 4-minute talk
// (4 min + 1 min questions).
const TALK = ['intro', 'system', 'p_levels', 'p_tik', 'unroll', 'field', 'linearity', 'returns', 'groove', 'ringlock', 'plates', 'dowels', 'wound', 'assembly', 'measure', 'outro'];
const ALL_VIEWS = CHAPTERS.flatMap(([, v]) => v);
const ORDER = params.get('order') === 'talk' ? TALK : ALL_VIEWS;
// Photos and clips from the build, one per view at most, shown as a card beside the model
const MEDIA = {
  assembly: { file: 'assembly_photo.jpg', text: 'Sliding the formers into each other', side: 'right', shape: 'tall small' },
  outro: { file: 'team_group.jpg', text: '', side: 'right', shape: 'group' },
  // the team at work on the dimensions: two photos that take turns
  system: { files: ['team_discussion.jpg', 'team_whiteboard.jpg', 'magnet.jpg'], text: 'Working out and measuring the dimensions', side: 'left', pos: 'bottom', shape: 'photo small' },
  plates: { file: 'printing.mp4', text: 'Printing a former piece', shape: 'tall small' },
  dowels: { file: 'assembling.mp4', text: 'Joining the printed pieces', shape: 'tall' },
  wound: { files: ['wiring.mp4', 'team_winding.jpg'], text: 'Winding the Litz wire', shape: 'wide', every: 5000 },
};
const R_IN = { x: 91, y: 97, z: 103 };                     // bores of the formers, mm
const DEFAULTS = { shiftX: 0, trueWire: 0, grooveFig: 0, solo: null, sweep: 0, ringAnim: 0, assemble: 0, measure: 0, stats: null, hero: 0, spin: false, opt: 0, system: 0, unroll: 0, explode: 0, pull: 0, section: 'off', cut: 60, cutN: [0, 0, 1], split: 0, rows: 0, plates: 0, dims: 0, dsv: 0,
  returns: 0, leads: 0, field: null, fieldMode: 'facing', fieldQty: 'bz', look: null };

// ---- renderer, scene, lights ----------------------------------------------------------------------------------------
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.localClippingEnabled = true;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.VSMShadowMap;

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
// Studio light for the reflections: long soft boxes along the bore (long even highlights on the tubes), strips behind
// for rim light, dark walls for contrast.
function studio(dark) {
  const env = new THREE.Scene();
  const box = new THREE.Mesh(new THREE.BoxGeometry(40, 20, 40), new THREE.MeshBasicMaterial({ color: dark ? 0x17181b : 0x8e9197, side: THREE.BackSide }));
  box.position.y = 6;
  env.add(box);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshBasicMaterial({ color: dark ? 0x0b0b0c : 0x4a4c51 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -3.9;
  env.add(floor);
  const panel = (w, h, pos, k) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(k, k, k), side: THREE.DoubleSide }));
    m.position.set(...pos);
    m.lookAt(0, 0, 0);
    env.add(m);
  };
  panel(26, 6, [0, 15, 2], 7.0);          // overhead soft box
  panel(26, 2.2, [0, 6, 14], 5.0);        // long strip in front, above the camera
  panel(26, 2.2, [0, 4, -14], 3.2);       // rim strip behind
  panel(4, 10, [19, 5, 4], 6.0);          // side box on the lead-out end
  panel(4, 10, [-19, 5, -4], 3.0);        // weaker side box on the other end
  return env;
}

const camera = new THREE.PerspectiveCamera(22, 1, 10, 12000);   // long lens: little perspective distortion
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.09;
controls.minDistance = 12;                                 // close enough for the groove section
controls.maxDistance = 9000;                               // wide views on narrow (4:3) screens
controls.maxPolarAngle = Math.PI * 0.56;
controls.autoRotateSpeed = 0.7;

// ---- the stage: fixed 16:9 on phones, upright screens and narrow windows ---------------------------------------------
// There the page is laid out at 1024 x 576 and scaled to fit the window, letterboxed, so every view keeps its 16:9
// layout. Drags arrive in screen pixels, so the orbit speeds are scaled back up; the canvas renders at the pixel size it
// has on screen. On an upright phone a button under the stage asks to turn it.
const stage = document.getElementById('stage');
const rotateBtn = document.getElementById('rotate');
const STAGE_W = 1024, STAGE_H = 576;
let stageScale = 1, stageReady = false;
function fitStage() {
  const W = window.innerWidth, H = window.innerHeight;
  const fit = W / H < 1.2 || W < 900;
  root.dataset.fit = fit ? '1' : '0';
  if (fit) {
    const s = Math.min(W / STAGE_W, H / STAGE_H);
    const x = (W - STAGE_W * s) / 2, y = (H - STAGE_H * s) / 2;
    Object.assign(stage.style, { width: `${STAGE_W}px`, height: `${STAGE_H}px`, transform: `translate(${x}px, ${y}px) scale(${s})` });
    stageScale = s;
    rotateBtn.hidden = !(H > W && matchMedia('(pointer: coarse)').matches) || root.dataset.ui === '0';   // phones and tablets only
    rotateBtn.style.top = `${Math.round(y + STAGE_H * s + 20)}px`;
  } else {
    stage.style.cssText = '';
    stageScale = 1;
    rotateBtn.hidden = true;
  }
  controls.rotateSpeed = controls.panSpeed = 1 / stageScale;
  if (!stageReady || quality < 2) renderer.setPixelRatio(Math.max(1, Math.min(window.devicePixelRatio * stageScale, 2)));
  if (stageReady) resize();
}
window.addEventListener('resize', fitStage);
rotateBtn.addEventListener('click', async () => {
  const el = document.documentElement;
  try {                                                   // Android: full screen, then lock to landscape
    if (el.requestFullscreen && screen.orientation && screen.orientation.lock) {
      if (!document.fullscreenElement) await el.requestFullscreen();
      await screen.orientation.lock('landscape');
      return;
    }
  } catch (e) { /* not allowed here: ask instead */ }
  rotateBtn.classList.add('nudge');                       // iPhone and the rest: no lock, so ask
  rotateBtn.querySelector('span').innerHTML = 'Turn your phone sideways<small>the view turns with it</small>';
});
fitStage();

const key = new THREE.DirectionalLight(0xfff6ea, 2.2);   // from above, a little behind the left end
key.position.set(-300, 1000, 600);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -1100, right: 1100, top: 1100, bottom: -1100, near: 200, far: 3600 });
key.shadow.bias = -0.0004;
key.shadow.radius = 14;
key.shadow.blurSamples = 20;
scene.add(key);
const fill = new THREE.DirectionalLight(0xe8efff, 0.55);  // low from the front right
fill.position.set(800, 150, 450);
scene.add(fill);
const rim = new THREE.DirectionalLight(0xdfe8ff, 0);      // from behind: outlines white parts on a dark ground
rim.position.set(-250, 520, -950);
scene.add(rim);
const rim2 = new THREE.DirectionalLight(0xfff1e0, 0);
rim2.position.set(900, 260, -600);
scene.add(rim2);
const FLOOR = -126;
const ground = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000), new THREE.ShadowMaterial({ opacity: 0.16 }));
ground.rotation.x = -Math.PI / 2;
ground.position.y = FLOOR - 0.5;
ground.receiveShadow = true;
scene.add(ground);
// a soft pool of light on the floor under the model (dark theme): the stage
const pool = new THREE.Mesh(new THREE.CircleGeometry(1400, 64), new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  uniforms: { uColor: { value: new THREE.Color('#3a3c44') }, uStrength: { value: 0 } },
  vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform vec3 uColor; uniform float uStrength; varying vec2 vP; void main(){ float r = length(vP / vec2(1400.0, 900.0)); float a = uStrength * pow(clamp(1.0 - r, 0.0, 1.0), 2.2); gl_FragColor = vec4(uColor, a); }',
}));
pool.rotation.x = -Math.PI / 2;
pool.position.y = FLOOR - 1.0;
pool.renderOrder = -1;
scene.add(pool);

let theme = 'dark';                                         // the talk uses the dark stage only
function applyTheme(t) {
  theme = t;
  root.dataset.theme = t;
  const dark = t === 'dark';
  if (scene.environment) scene.environment.dispose();
  scene.environment = pmrem.fromScene(studio(dark), 0.035).texture;
  scene.environmentIntensity = dark ? 0.7 : 0.65;
  key.intensity = dark ? 2.6 : 2.2;
  fill.intensity = dark ? 0.32 : 0.55;
  rim.intensity = dark ? 2.4 : 0;
  rim2.intensity = dark ? 1.2 : 0;
  ground.material.opacity = dark ? 0.6 : 0.16;
  pool.material.uniforms.uStrength.value = dark ? 0.55 : 0;
  finish.uniforms.uVignette.value = dark ? 0.42 : 0.16;
  for (const b of document.querySelectorAll('#theme button')) b.setAttribute('aria-pressed', String(b.dataset.v === t));
  request();
}

// ---- post-processing ------------------------------------------------------------------------------------------------
// ambient occlusion (grooves, gaps), tone mapping, then a light vignette and a fine static film grain
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, stencilBuffer: true }));
composer.addPass(new RenderPass(scene, camera));
const gtao = new GTAOPass(scene, camera, 1, 1);
gtao.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.0, thickness: 1.2, scale: 1.0, samples: 16, distanceFallOff: 1, screenSpaceRadius: false });
gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, rings: 2, samples: 16 });
gtao.blendIntensity = 0.6;
let aoWanted = params.get('ao') !== '0';
gtao.enabled = aoWanted;
composer.addPass(gtao);
composer.addPass(new OutputPass());
const finish = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uVignette: { value: 0.4 }, uGrain: { value: 0.012 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uVignette, uGrain; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 q = vUv - 0.5;
      float v = 1.0 - uVignette * smoothstep(0.25, 0.85, length(q * vec2(1.0, 0.8)) * 1.25);
      float g = (h(gl_FragCoord.xy) - 0.5) * uGrain;
      gl_FragColor = vec4(c.rgb * v + g * c.a, c.a);
    }`,
});
composer.addPass(finish);
// Changes of view: the last frame of the old view is kept and dissolves into the new one during the first half of the
// move, which hides the switches that cannot be animated (sections, field planes, finishes, parts shown or hidden).
let prevTex = null;
const dissolve = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, tPrev: { value: null }, uMix: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform sampler2D tDiffuse, tPrev; uniform float uMix; varying vec2 vUv; void main(){ gl_FragColor = mix(texture2D(tDiffuse, vUv), texture2D(tPrev, vUv), uMix); }',
});
dissolve.enabled = false;
composer.addPass(dissolve);
function snapshot() {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  if (!prevTex || prevTex.image.width !== size.x || prevTex.image.height !== size.y) {
    if (prevTex) prevTex.dispose();
    prevTex = new THREE.FramebufferTexture(size.x, size.y);
  }
  dissolve.enabled = false;
  applyShift();
  composer.render();                                      // the old view, drawn now so that the canvas holds it
  renderer.copyFramebufferToTexture(prevTex);
  dissolve.uniforms.tPrev.value = prevTex;
}

// ---- clipping ---------------------------------------------------------------------------------------------------------
// Two planes shared by every material, with clipIntersection: a fragment is cut away only where it lies behind both.
// One real plane and one that cuts everything gives a half section; two real planes cut away a quadrant; a first plane
// far away cuts nothing. The number of planes never changes, so sections never recompile shaders.
const clip0 = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e6), clip1 = new THREE.Plane(new THREE.Vector3(0, 0, 1), -1e6);
const planes = [clip0, clip1];
gtao.normalMaterial.clippingPlanes = planes;
gtao.normalMaterial.clipIntersection = true;
function clipNone() { clip0.set(new THREE.Vector3(0, 0, -1), 1e6); clip1.set(new THREE.Vector3(0, 0, 1), -1e6); }
function clipHalf(nCam, c = 0) { clip0.normal.copy(nCam).negate(); clip0.constant = c; clip1.set(new THREE.Vector3(0, 0, 1), -1e6); }
function clipQuadrant(nA, nB) { clip0.normal.copy(nA).negate(); clip0.constant = 0; clip1.normal.copy(nB).negate(); clip1.constant = 0; }
function clipped(p) { return clip0.distanceToPoint(p) < 0 && clip1.distanceToPoint(p) < 0; }

// ---- data -------------------------------------------------------------------------------------------------------------
const loadFill = document.getElementById('loadFill');
const loadText = document.getElementById('loadText');
function progress(f, text) { loadFill.style.width = `${Math.round(f * 100)}%`; if (text) loadText.textContent = text; }
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

async function payload() {
  const b64 = document.getElementById('payload').textContent.trim();
  let bytes;
  try {
    bytes = new Uint8Array(await (await fetch(`data:application/octet-stream;base64,${b64}`)).arrayBuffer());
  } catch (e) {
    const s = atob(b64);
    bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  const hlen = new DataView(buf.buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + hlen)));
  const base = 4 + hlen;
  const block = (e) => buf.subarray(base + e[0], base + e[0] + e[1]);
  return { header, block };
}
const copyOut = (b, T) => new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

function partGeometry(p, block) {
  const pos = new Uint8Array(p.vertices * 8);
  const nrm = new Uint8Array(p.vertices * 4);
  const idx = new Uint8Array(p.triangles * 12);
  MeshoptDecoder.decodeVertexBuffer(pos, p.vertices, 8, block(p.pos));
  MeshoptDecoder.decodeVertexBuffer(nrm, p.vertices, 4, block(p.nrm));
  MeshoptDecoder.decodeIndexBuffer(idx, p.triangles * 3, 4, block(p.idx));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(new Uint16Array(pos.buffer), 4), 3, 0, false));
  g.setAttribute('normal', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(new Int8Array(nrm.buffer), 4), 3, 0, true));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx.buffer), 1));
  g.computeBoundingSphere();
  return g;
}

// Tube along a polyline (several pieces), frames carried along by parallel transport. `flag(i)` (optional) marks
// points; it becomes the vertex attribute aFlag (used to light up the return paths).
// a single tube closed at both ends (a solid, for the stencil sections of the groove page)
function closedTube(pts, radius, radial) {
  const g = tubeGeometry(pts, [0], radius, radial);
  const P = g.attributes.position.array, nv = P.length / 3, n = pts.length / 3;
  const pos = new Float32Array(P.length + 6);
  pos.set(P);
  pos.set(pts.subarray(0, 3), P.length);
  pos.set(pts.subarray((n - 1) * 3, n * 3), P.length + 3);
  const c0 = nv, c1 = nv + 1, last = nv - radial;
  const idx = Array.from(g.index.array);
  for (let k = 0; k < radial; k++) {
    const k2 = (k + 1) % radial;
    idx.push(c0, k2, k, c1, last + k, last + k2);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setIndex(idx);
  return out;
}
function tubeGeometry(pts, starts, radius, radial, flag) {
  const n = pts.length / 3;
  const bounds = [...starts, n];
  let nv = 0, ni = 0;
  for (let s = 0; s < starts.length; s++) { const m = bounds[s + 1] - bounds[s]; if (m > 1) { nv += m * radial; ni += (m - 1) * radial * 6; } }
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), UV = new Float32Array(nv * 2), F = new Float32Array(nv), I = new Uint32Array(ni);
  const cs = [], sn = [];
  for (let k = 0; k < radial; k++) { cs.push(Math.cos((k / radial) * Math.PI * 2)); sn.push(Math.sin((k / radial) * Math.PI * 2)); }
  const t = new THREE.Vector3(), nrm = new THREE.Vector3(), bin = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  let v = 0, ii = 0;
  for (let s = 0; s < starts.length; s++) {
    const i0 = bounds[s], i1 = bounds[s + 1];
    if (i1 - i0 < 2) continue;
    const v0 = v;
    let run = 0;
    for (let i = i0; i < i1; i++) {
      if (i > i0) run += Math.hypot(pts[i * 3] - pts[i * 3 - 3], pts[i * 3 + 1] - pts[i * 3 - 2], pts[i * 3 + 2] - pts[i * 3 - 1]);
      const ip = Math.max(i - 1, i0), iq = Math.min(i + 1, i1 - 1);
      a.fromArray(pts, ip * 3); b.fromArray(pts, iq * 3);
      t.subVectors(b, a).normalize();
      if (i === i0) { nrm.set(0, 0, 1); if (Math.abs(t.z) > 0.9) nrm.set(1, 0, 0); }
      nrm.addScaledVector(t, -nrm.dot(t)).normalize();
      bin.crossVectors(t, nrm);
      const px = pts[i * 3], py = pts[i * 3 + 1], pz = pts[i * 3 + 2];
      const fl = flag ? flag(i) : 0;
      for (let k = 0; k < radial; k++) {
        const nx = cs[k] * nrm.x + sn[k] * bin.x, ny = cs[k] * nrm.y + sn[k] * bin.y, nz = cs[k] * nrm.z + sn[k] * bin.z;
        N[v * 3] = nx; N[v * 3 + 1] = ny; N[v * 3 + 2] = nz;
        P[v * 3] = px + radius * nx; P[v * 3 + 1] = py + radius * ny; P[v * 3 + 2] = pz + radius * nz;
        UV[v * 2] = run; UV[v * 2 + 1] = k / radial;
        F[v] = fl;
        v++;
      }
    }
    for (let i = 0; i < i1 - i0 - 1; i++) {
      for (let k = 0; k < radial; k++) {
        const k2 = (k + 1) % radial;
        const p00 = v0 + i * radial + k, p01 = v0 + i * radial + k2, p10 = p00 + radial, p11 = p01 + radial;
        I[ii++] = p00; I[ii++] = p10; I[ii++] = p01;
        I[ii++] = p01; I[ii++] = p10; I[ii++] = p11;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(UV, 2));
  g.setAttribute('aFlag', new THREE.BufferAttribute(F, 1));
  g.setIndex(new THREE.BufferAttribute(I, 1));
  g.computeBoundingSphere();
  return g;
}

// Bump map of the nylon serving: fine threads wound round the wire at a steep angle; one tile is one turn around the
// wire (v) and PITCH mm along it (u); threads run along u - v = const, so the tile repeats seamlessly.
const PITCH = 3.0, THREADS = 14;
function servingTexture() {
  const n = 128, d = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const q = 255 * Math.pow(Math.abs(Math.sin(Math.PI * THREADS * (i / n - j / n))), 0.6);
      d.set([q, q, q, 255], (j * n + i) * 4);
    }
  }
  const t = new THREE.DataTexture(d, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / PITCH, 1);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// ---- materials ----------------------------------------------------------------------------------------------------
// White plastic that reads as a product rather than a CAD body:
//   below pure white, satin roughness, grey specular (no lacquer)
//   light that leaks through thin walls and edges ("fast translucency", the usual real-time stand-in for subsurface
//   scattering), strongest against the rim lights
//   a soft glow at grazing angles (milky edges)
//   a fine matte grain (like a moulded texture) and the 0.16 mm print layers, faded in only when the camera is close
//   enough to resolve them, so nothing shimmers at a distance
const NOISE_GLSL = `
  float hash3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float vnoise(vec3 x) {
    vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }`;
function plastic(hex, opts = {}, surf = {}) {
  const m = new THREE.MeshPhysicalMaterial({ color: hex, roughness: 0.46, metalness: 0, specularIntensity: 0.6, clearcoat: 0.3,
    clearcoatRoughness: 0.12, sheen: 0.25,
    sheenRoughness: 0.5, sheenColor: new THREE.Color('#ffffff'), clippingPlanes: planes, clipIntersection: true, clipShadows: true, ...opts });
  const u = {
    uMmPerUnit: { value: surf.mmPerUnit ?? 1 }, uGrain: { value: surf.grain ?? 0.2 }, uGrainMm: { value: surf.grainMm ?? 0.35 },
    uLayers: { value: surf.layers ?? 0.5 }, uSssScale: { value: surf.sss ?? 0.35 }, uSssColor: { value: new THREE.Color(surf.sssColor ?? '#fff1e2') },
    uEdge: { value: surf.edge ?? 0.18 },
  };
  m.userData.u = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uMmPerUnit; varying vec3 vObjMm; varying vec3 vAx0; varying vec3 vAx1; varying vec3 vAx2;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vObjMm = position * uMmPerUnit;
        vAx0 = normalize(mat3(modelViewMatrix) * vec3(1, 0, 0)); vAx1 = normalize(mat3(modelViewMatrix) * vec3(0, 1, 0));
        vAx2 = normalize(mat3(modelViewMatrix) * vec3(0, 0, 1));`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uGrain, uGrainMm, uLayers, uSssScale, uEdge; uniform vec3 uSssColor;
        varying vec3 vObjMm; varying vec3 vAx0; varying vec3 vAx1; varying vec3 vAx2;
        ${NOISE_GLSL}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 fw = fwidth(vObjMm);
          float fp = max(max(fw.x, fw.y), fw.z);                          // mm per pixel
          float gA = (1.0 - smoothstep(0.05, 0.22, fp / uGrainMm * 0.35)) * uGrain;
          float lA = (1.0 - smoothstep(0.025, 0.07, fp)) * uLayers;
          if (gA + lA > 0.001) {
            vec3 q = vObjMm / uGrainMm;
            vec3 gg = vec3(vnoise(q + vec3(0.5, 0, 0)) - vnoise(q - vec3(0.5, 0, 0)), vnoise(q + vec3(0, 0.5, 0)) - vnoise(q - vec3(0, 0.5, 0)),
                           vnoise(q + vec3(0, 0, 0.5)) - vnoise(q - vec3(0, 0, 0.5)));
            vec3 grad = gg * gA + vec3(0.6 * cos(6.2831853 * vObjMm.x / 0.16), 0.0, 0.0) * lA;
            vec3 gv = grad.x * vAx0 + grad.y * vAx1 + grad.z * vAx2;
            normal = normalize(normal - (gv - dot(gv, normal) * normal));
          }
        }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
        {
          vec3 sss = vec3(0.0);
          for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
            vec3 H = normalize(directionalLights[i].direction + normal * 0.45);
            sss += pow(clamp(dot(geometryViewDir, -H), 0.0, 1.0), 3.0) * directionalLights[i].color;
          }
          reflectedLight.directDiffuse += sss * uSssScale * uSssColor * diffuseColor.rgb;
        }
        #endif
        reflectedLight.indirectDiffuse += pow(1.0 - clamp(dot(normal, geometryViewDir), 0.0, 1.0), 3.0) * uEdge * diffuseColor.rgb;`);
  };
  return m;
}
// the wire: nylon serving texture, and an accent on flagged stretches (return paths) when uHi is up
function wireMaterial(hex) {
  const m = new THREE.MeshPhysicalMaterial({ color: hex, roughness: 0.62, sheen: 1.0, sheenColor: new THREE.Color('#ffffff'),
    sheenRoughness: 0.35, bumpMap: serving, bumpScale: 0.08, side: THREE.DoubleSide, clippingPlanes: planes, clipIntersection: true,
    clipShadows: true });
  const u = { uHi: { value: 0 }, uAccent: { value: new THREE.Color(ACCENT) } };
  m.userData.u = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aFlag; varying float vFlag;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlag = aFlag;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uHi; uniform vec3 uAccent; varying float vFlag;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, uAccent, vFlag * uHi);')
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directDiffuse += uAccent * 0.9 * vFlag * uHi;\nreflectedLight.indirectDiffuse += uAccent * 0.5 * vFlag * uHi;');
  };
  return m;
}
const serving = servingTexture();
const dowelMaterial = plastic(ACCENT, { roughness: 0.4 }, { sss: 0.2, edge: 0.1, grain: 0.15 });
const dowelCap = new THREE.MeshBasicMaterial({ color: new THREE.Color(ACCENT).multiplyScalar(0.8), side: THREE.BackSide, clippingPlanes: planes, clipIntersection: true });
const plateMaterial = plastic('#2a2b30', { roughness: 0.78, sheen: 0, specularIntensity: 0.4, clippingPlanes: [] },
  { grain: 0.9, grainMm: 0.6, layers: 0, sss: 0, edge: 0.05 });

// ---- scene content --------------------------------------------------------------------------------------------------
const groups = {};          // former / ring groups, moved by explode and the print-pieces layout
const subs = {};            // print pieces and dowel sets inside a former group
const solids = {};          // solid meshes of each part (picking, highlight)
const caps = [];            // back faces shown flat where a section opens a solid
const wires = [];
const leadMeshes = [];
const pickable = [];
const partMaterials = {}, capMaterials = {}, wireMaterials = {};
const sheets = [];
const sheetMaterial = new THREE.MeshStandardMaterial({ color: '#26272c', roughness: 0.85, transparent: true, opacity: 0 });
const ringPlatePose = {};
let ringsOnPlates = false;
const plateGroup = new THREE.Group();
plateGroup.visible = false;
scene.add(plateGroup);
let plateDowels = null;
const platePose = {};       // sub key -> {pos, quat}: where that piece stood on its print plate
let meta = null, toFormer = null;                       // viewer frame <-> former frame
const FIELD = { coils: {}, vols: {} };
let fieldInfo = null;
const returnAnchor = new THREE.Vector3();
const WIRE_LEN = {};
const trueWires = [];
// wires drawn where sections cut them: front faces only, so that the flat cap (their back faces) is not fought over by
// the lit inside of the tube (the double-sided wire material z-fights with it and stripes the cut)
const wireFront = new THREE.MeshPhysicalMaterial({ color: NYLON, roughness: 0.62, sheen: 1.0, sheenColor: new THREE.Color('#ffffff'),
  sheenRoughness: 0.35, bumpMap: serving, bumpScale: 0.08, side: THREE.FrontSide, clippingPlanes: planes, clipIntersection: true });
const wireCap = new THREE.MeshBasicMaterial({ color: new THREE.Color(NYLON).multiplyScalar(0.9), side: THREE.BackSide, clippingPlanes: planes,
  clipIntersection: true });
let GROOVE = null, GROOVE_WIRE = null, GROOVE_CORE = null, GROOVE_SHELL = null;
// Groove page: true section faces. The back-face caps used elsewhere show whatever surface lies first behind the cut, and
// inside the X wall that is often another wire's slot, which then shows through the section as grey slivers. Here the
// stencil buffer counts, for every pixel, the surfaces of the solid behind the cut (back faces up, front faces down);
// where the count is not zero the pixel lies inside the solid, and a flat plane drawn on the cut fills exactly those.
const sectionCaps = [];                                      // { planeMesh, stencilMeshes }
function stencilMaterials() {
  const common = { depthWrite: false, depthTest: false, colorWrite: false, stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc,
    clippingPlanes: planes, clipIntersection: true };
  const back = new THREE.MeshBasicMaterial({ ...common, side: THREE.BackSide, stencilFail: THREE.IncrementWrapStencilOp,
    stencilZFail: THREE.IncrementWrapStencilOp, stencilZPass: THREE.IncrementWrapStencilOp });
  const front = new THREE.MeshBasicMaterial({ ...common, side: THREE.FrontSide, stencilFail: THREE.DecrementWrapStencilOp,
    stencilZFail: THREE.DecrementWrapStencilOp, stencilZPass: THREE.DecrementWrapStencilOp });
  return [back, front];
}
function addSectionCap(meshes, color, order, parity = false) {
  const [back, front] = parity ? [new THREE.MeshBasicMaterial({ depthWrite: false, depthTest: false, colorWrite: false, stencilWrite: true,
    stencilFunc: THREE.AlwaysStencilFunc, side: THREE.DoubleSide, clippingPlanes: planes, clipIntersection: true,
    stencilFail: THREE.InvertStencilOp, stencilZFail: THREE.InvertStencilOp, stencilZPass: THREE.InvertStencilOp })] : stencilMaterials();
  const stencilMeshes = [];
  for (const m of meshes) for (const mat of (front ? [back, front] : [back])) {
    const s = new THREE.Mesh(m.geometry, mat);
    s.position.copy(m.position); s.scale.copy(m.scale); s.quaternion.copy(m.quaternion);
    s.renderOrder = order; s.visible = false; s.frustumCulled = false; s.userData.own = true;
    m.parent.add(s);
    stencilMeshes.push(s);
  }
  const planeMesh = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide,
    stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc, stencilFail: THREE.ReplaceStencilOp,
    stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp }));   // draws, and sets the count back to 0
  planeMesh.renderOrder = order + 0.5; planeMesh.visible = false; planeMesh.frustumCulled = false;
  scene.add(planeMesh);
  sectionCaps.push({ planeMesh, stencilMeshes });
}
// Ring lock page: the four keys of each end ring (8 deg wide, 90 deg apart, across all three walls, 3-5 mm proud of the
// ring's face towards the formers) drawn over in the accent colour: the ring's own mesh again, kept only where it lies
// beyond the face (|x| < 254.9 mm in the assembly frame).
const keyOverlays = [];
function showKeys(on) {
  if (on && !keyOverlays.length) {
    for (const k of ['back', 'front']) {
      const ring = groups[k]?.children.find((c) => c.isMesh && c.material === partMaterials[k]);
      if (!ring) continue;
      const mat = new THREE.MeshStandardMaterial({ color: ACCENT, roughness: 0.5, emissive: new THREE.Color(ACCENT), emissiveIntensity: 0.25,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, clippingPlanes: planes, clipIntersection: true });
      const uLocal = { value: new THREE.Matrix4().compose(ring.position, ring.quaternion, ring.scale) };
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uLocal = uLocal;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uLocal; varying float vKeyX;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvKeyX = (uLocal * vec4(position, 1.0)).x;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vKeyX;')
          .replace('void main() {', 'void main() {\n  if (abs(vKeyX) > 254.9) discard;');
      };
      const o = new THREE.Mesh(ring.geometry, mat);
      o.position.copy(ring.position); o.scale.copy(ring.scale); o.quaternion.copy(ring.quaternion);
      o.userData.own = true; o.visible = false;
      groups[k].add(o);
      keyOverlays.push(o);
    }
  }
  for (const o of keyOverlays) o.visible = on;
}
function showSectionCaps(on) {
  if (on && !sectionCaps.length && GROOVE_SHELL) {
    addSectionCap(solids.x, new THREE.Color(PLA).multiplyScalar(0.86), 20);
    addSectionCap([GROOVE_SHELL], new THREE.Color(NYLON), 22, true);
    addSectionCap([GROOVE_CORE], new THREE.Color('#C47A4C'), 24, true);
  }
  for (const c of sectionCaps) { c.planeMesh.visible = on; for (const m of c.stencilMeshes) m.visible = on; }
  if (on) placeSectionCaps();
}
function placeSectionCaps() {                                // the planes lie on the cut, facing the camera side
  if (!GROOVE || !sectionCaps.length) return;
  const p = GROOVE.nW.clone().multiplyScalar(state.cutC);
  for (const c of sectionCaps) { c.planeMesh.position.copy(p); c.planeMesh.lookAt(p.clone().add(GROOVE.nW)); }
}                                 // the sweep of the groove page (set when the X wire is built)
        // Litz wire per coil (centre line, without leads), m

function formerToViewer(x, y, z, out = new THREE.Vector3()) {
  const R = THREE.MathUtils.degToRad(meta.roll_deg);
  const xp = x * Math.cos(R) - y * Math.sin(R), yp = x * Math.sin(R) + y * Math.cos(R);
  return out.set(z, yp, -xp);
}

async function build() {
  progress(0.05, 'Loading 3D model…');
  await MeshoptDecoder.ready;
  const { header, block } = await payload();
  meta = header.meta;
  progress(0.25);
  await nextFrame();
  const keys = Object.keys(header.parts);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const geo = partGeometry(header.parts[k], block);
    const [coil, sub] = k.includes('_') ? k.split('_') : [k, null];
    if (!groups[coil]) {
      const g = new THREE.Group();
      g.name = coil;
      scene.add(g);
      groups[coil] = g;
      solids[coil] = [];
      partMaterials[coil] = plastic(PLA, {}, { mmPerUnit: meta.scale });
      capMaterials[coil] = new THREE.MeshBasicMaterial({ color: new THREE.Color(PLA).multiplyScalar(0.84), side: THREE.BackSide,
        clippingPlanes: planes, clipIntersection: true });
    }
    let parent = groups[coil];
    if (sub) {
      parent = new THREE.Group();
      groups[coil].add(parent);
      subs[k] = parent;
    }
    const dowel = !!sub && sub.startsWith('dowels');
    const mesh = new THREE.Mesh(geo, dowel ? dowelMaterial : partMaterials[coil]);
    mesh.scale.setScalar(meta.scale);
    mesh.position.fromArray(meta.box_min);
    mesh.castShadow = true;
    mesh.userData.part = coil;
    parent.add(mesh);
    const cap = new THREE.Mesh(geo, dowel ? dowelCap : capMaterials[coil]);
    cap.scale.copy(mesh.scale);
    cap.position.copy(mesh.position);
    cap.visible = false;
    parent.add(cap);
    caps.push(cap);
    if (!dowel) solids[coil].push(mesh);
    pickable.push(mesh);
    progress(0.25 + 0.45 * (i + 1) / keys.length, `Building parts… ${i + 1}/${keys.length}`);
    if (i % 3 === 2) await nextFrame();
  }
  // wires; stretches on the bore side (return paths) are flagged
  for (const a of Object.keys(header.wires)) {
    const w = header.wires[a];
    const q = new Uint8Array(w.points * 8);
    MeshoptDecoder.decodeVertexBuffer(q, w.points, 8, block(w.pts));
    const u = new Uint16Array(q.buffer);
    const pts = new Float32Array(w.points * 3), rad = new Float32Array(w.points);
    for (let i = 0; i < w.points; i++) {
      for (let c = 0; c < 3; c++) pts[i * 3 + c] = u[i * 4 + c] * meta.scale + meta.box_min[c];
      rad[i] = Math.hypot(pts[i * 3 + 1], pts[i * 3 + 2]);
    }
    const med = [...rad].sort((p, q2) => p - q2)[rad.length >> 1];
    const inner = (i) => (rad[i] < med - 1.2 ? 1 : 0);
    for (let i = 0; i < w.points; i++) {                  // lift towards the open side: out of outer grooves, into the bore from bore slots
      const f = (rad[i] + (inner(i) ? -WIRE_LIFT : WIRE_LIFT)) / rad[i];
      pts[i * 3 + 1] *= f; pts[i * 3 + 2] *= f;
    }
    if (a === 'x') {                                     // anchor for the return-path callout: middle of the longest run
      let best = [0, 0], s0 = -1;
      for (let i = 0; i <= w.points; i++) {
        const on = i < w.points && inner(i);
        if (on && s0 < 0) s0 = i;
        if (!on && s0 >= 0) { if (i - s0 > best[1] - best[0]) best = [s0, i]; s0 = -1; }
      }
      const mid = (best[0] + best[1]) >> 1;
      returnAnchor.set(pts[mid * 3], pts[mid * 3 + 1], pts[mid * 3 + 2]);
      VIEWS.returns.tgt = returnAnchor.toArray();
      // look at it from inside the bore: from the axis side, a little from the front
      const out = new THREE.Vector3(0, returnAnchor.y, returnAnchor.z).normalize();
      VIEWS.returns.dir = out.clone().negate().add(new THREE.Vector3(0.25, 0.35, 0.6)).toArray();
    }
    let starts = Array.from(copyOut(block(w.brk), Uint32Array));
    // unrolled pattern: angle round the bore -> distance across a flat sheet on the floor; the path is broken where it
    // crosses the seam (straight down) so that both shapes share one tube topology (a morph target)
    const flat = new Float32Array(w.points * 3);
    const seam = -Math.PI / 2;
    let prev = null;
    const extra = [];
    for (let i = 0; i < w.points; i++) {
      let th = Math.atan2(pts[i * 3 + 2], pts[i * 3 + 1]) - seam;
      th = ((th % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
      if (prev !== null && Math.abs(th - prev) > Math.PI) extra.push(i);
      prev = th;
      flat[i * 3] = pts[i * 3] + UNROLL_X[a];
      flat[i * 3 + 1] = FLOOR_Y + 4 + (rad[i] - med) * 0.6;
      flat[i * 3 + 2] = th * med;
    }
    starts = [...new Set([...starts, ...extra])].sort((p, q) => p - q);
    wireMaterials[a] = wireMaterial(NYLON);
    // the wire where it really sits: in an outer groove its bottom on the groove floor (outside - 1.45 mm) and its top
    // flush with the surface; in a bore slot 1 mm out from the bore; through the wall in between
    const rIn = [...rad].filter((r, i) => inner(i)).sort((p, q) => p - q);
    const rInL = rIn.length ? rIn[Math.floor(rIn.length * 0.1)] : med - 3;
    const truePts = new Float32Array(w.points * 3);
    for (let i = 0; i < w.points; i++) {
      const t = THREE.MathUtils.clamp((rad[i] - rInL) / (med - rInL), 0, 1);
      const rt = (R_IN[a] + 1.0) + t * ((R_OUT[a] - 0.74) - (R_IN[a] + 1.0));
      const yy = u[i * 4 + 1] * meta.scale + meta.box_min[1], zz = u[i * 4 + 2] * meta.scale + meta.box_min[2];
      truePts[i * 3] = pts[i * 3]; truePts[i * 3 + 1] = yy * rt / rad[i]; truePts[i * 3 + 2] = zz * rt / rad[i];
    }
    const tgeo = tubeGeometry(truePts, starts, 0.71, 14);
    const tw = new THREE.Mesh(tgeo, wireFront);
    tw.add(new THREE.Mesh(tgeo, wireCap));                // where a section cuts the wire it shows as a solid disc
    tw.visible = false;
    tw.userData.part = a;
    groups[a].add(tw);
    trueWires.push(tw);
    if (a === 'x') {                                      // a place where the wire dives through the wall to the bore side
      let k = -1;
      let up = -2;                                       // of the dives, the one nearest the top: the wall lies level, outside up
      for (let i = 4; i < w.points - 4; i++) if (inner(i) && !inner(i - 1) && rad[i - 1] > med - 0.5) {
        const yUp = (u[i * 4 + 1] * meta.scale + meta.box_min[1]) / rad[i];
        if (yUp > up) { up = yUp; k = i; }
      }
      if (k > 0) {
        const P = (i) => new THREE.Vector3(truePts[i * 3], truePts[i * 3 + 1], truePts[i * 3 + 2]);
        const rr = (i) => Math.hypot(truePts[i * 3 + 1], truePts[i * 3 + 2]);
        const rOut = R_OUT.x - 0.74, rInn = R_IN.x + 1.0;
        let k0 = k, k1 = k;                               // last point fully in the groove, first fully in the bore slot
        while (k0 > 0 && rr(k0) < rOut - 0.02) k0--;
        while (k1 < w.points - 1 && rr(k1) > rInn + 0.02) k1++;
        const p0 = P(k0), p1 = P(k1);
        let km = k0;                                      // half way down: the cut stands square to the wire there
        while (km < k1 && rr(km) > (rOut + rInn) / 2) km++;
        const n = P(Math.min(km + 4, w.points - 1)).sub(P(Math.max(km - 4, 0))).normalize();
        const mid = P(km);
        const radial = new THREE.Vector3(0, mid.y, mid.z).normalize();
        const tgt = radial.clone().multiplyScalar((R_IN.x + R_OUT.x) / 2).setX(mid.x);
        // the page turns the former about its axis so that this place is at the very top: the wall lies level
        const roll = Math.atan2(-mid.z, mid.y), X = new THREE.Vector3(1, 0, 0);
        const nW = n.clone().applyAxisAngle(X, roll), radW = radial.clone().applyAxisAngle(X, roll);
        const side = new THREE.Vector3().crossVectors(nW, radW).normalize();
        // the camera follows the cut without rising or sinking: it moves level, as far as keeps it at the same distance
        const lvl = nW.clone().addScaledVector(radW, -nW.dot(radW)).normalize();
        const follow = lvl.divideScalar(nW.dot(lvl));
        const j0 = Math.max(0, k0 - 60), j1 = Math.min(w.points - 1, k1 + 60);
        const sgeo = tubeGeometry(truePts.slice(j0 * 3, (j1 + 1) * 3), [0], 0.71, 24);
        const shortWire = new THREE.Mesh(sgeo, wireFront);
        shortWire.add(new THREE.Mesh(sgeo, wireCap));
        shortWire.visible = false;
        shortWire.userData.own = true;
        groups[a].add(shortWire);
        GROOVE_WIRE = shortWire;
        // the copper bundle inside the serving: only its section is drawn (a copper disc inside the white ring)
        const core = new THREE.Mesh(closedTube(truePts.slice(j0 * 3, (j1 + 1) * 3), 0.56, 24));
        const shell = new THREE.Mesh(closedTube(truePts.slice(j0 * 3, (j1 + 1) * 3), 0.71, 24));
        shell.visible = false;
        shell.userData.own = true;
        groups[a].add(shell);
        GROOVE_SHELL = shell;
        core.visible = false;
        core.userData.own = true;                         // helpers keep their own visibility (applyState leaves them alone)
        groups[a].add(core);
        GROOVE_CORE = core;
        GROOVE = { n, nW, roll, follow, c0: n.dot(mid), s0: n.dot(p0) - 2.5, s1: n.dot(p1) + 2.5, pts: truePts, i0: Math.max(0, k0 - 60), i1: Math.min(w.points - 1, k1 + 60) };
        Object.assign(VIEWS.groove, { tgt: tgt.applyAxisAngle(X, roll).toArray(), cutN: nW.toArray(), cutC: n.dot(mid), roll,
          dir: nW.clone().addScaledVector(radW, 0.14).addScaledVector(side, 0.1).toArray() });
      }
    }
    const geo = tubeGeometry(pts, starts, WIRE_RADIUS, 10, inner);
    const fgeo = tubeGeometry(flat, starts, WIRE_RADIUS * 2.6, 10, inner);
    geo.morphAttributes.position = [fgeo.attributes.position];
    geo.morphAttributes.normal = [fgeo.attributes.normal];
    const mesh = new THREE.Mesh(geo, wireMaterials[a]);
    mesh.morphTargetInfluences = [0];
    // the flat sheet the pattern lies on
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(460, 2 * Math.PI * med + 20), sheetMaterial);
    sheet.rotation.x = -Math.PI / 2;
    sheet.position.set(UNROLL_X[a], FLOOR_Y + 1, 0);
    sheet.receiveShadow = true;
    sheet.visible = false;
    scene.add(sheet);
    sheets.push(sheet);
    mesh.castShadow = true;
    mesh.userData.part = a;
    groups[a].add(mesh);
    wires.push(mesh);
    pickable.push(mesh);
    TEXT[a][1] += ` · ${w.length_m.toFixed(1)} m of nylon-served Litz wire`;
    WIRE_LEN[a] = w.length_m;
  }
  buildLeads();
  buildScanner();
  buildPlates();
  if (header.fields && header.volume) buildField(header.fields, header.volume, block);
  if (header.sweep) initSweep(header.sweep, block);
  progress(1, '');
}

// Leads (schematic): a twisted pair from where the lead-out groove starts, along the groove to the end of the former
// and out through the window of the back ring.
const leadMaterial = wireMaterial(NYLON);
leadMaterial.userData.u.uHi.value = 0;
function buildLeads() {
  for (const a of Object.keys(meta.leads ?? {})) {
    const ld = meta.leads[a];
    const ph0 = THREE.MathUtils.degToRad(ld.angle_deg);
    const pts = [], starts = [];
    for (const side of [-1, 1]) {
      starts.push(pts.length / 3);
      const n = 120;
      for (let i = 0; i <= n; i++) {
        const s = i / n;
        const z = ld.z_start_mm + s * (L / 2 + 70 - ld.z_start_mm);
        const twist = Math.sin((z - ld.z_start_mm) / 6) * 0.8;    // the pair twists round itself
        const r = ld.r_mm + WIRE_LIFT + (z > L / 2 + 25 ? Math.pow((z - L / 2 - 25) / 45, 2) * 28 : 0);
        const ph = ph0 + (side * 0.8 + twist * side) / r;
        const v = formerToViewer(r * Math.cos(ph), r * Math.sin(ph), z);
        pts.push(v.x, v.y, v.z);
      }
    }
    const mesh = new THREE.Mesh(tubeGeometry(new Float32Array(pts), starts, WIRE_RADIUS, 8, () => 1), leadMaterial);
    mesh.castShadow = true;
    mesh.userData.part = a;
    groups[a].add(mesh);
    leadMeshes.push(mesh);
  }
}

// Print plates: the pieces as they stood when printed, one row of plates per former
function buildPlates() {
  const P = meta.plates;
  if (!P) return;
  const shape = new THREE.Shape();
  const s = P.size_mm / 2, rc = 10;
  shape.moveTo(-s + rc, -s);
  shape.lineTo(s - rc, -s); shape.quadraticCurveTo(s, -s, s, -s + rc);
  shape.lineTo(s, s - rc); shape.quadraticCurveTo(s, s, s - rc, s);
  shape.lineTo(-s + rc, s); shape.quadraticCurveTo(-s, s, -s, s - rc);
  shape.lineTo(-s, -s + rc); shape.quadraticCurveTo(-s, -s, -s + rc, -s);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 4, bevelEnabled: true, bevelSize: 1, bevelThickness: 1, bevelSegments: 2 });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -5, 0);
  const dpos = [];
  for (const a of Object.keys(P.coils)) {
    const c = P.coils[a];
    for (const p of c.plates) {
      const m = new THREE.Mesh(geo, plateMaterial);
      m.position.set((p - 2) * P.step_mm, P.floor_mm, c.row_z);
      m.receiveShadow = true;
      plateGroup.add(m);
    }
    for (const k of Object.keys(c.pieces)) {
      const M = new THREE.Matrix4().fromArray(c.pieces[k].matrix);
      const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), sc = new THREE.Vector3();
      M.decompose(pos, quat, sc);
      platePose[`${a}_${k}`] = { pos, quat };
    }
    dpos.push(...c.dowels);
  }
  // the two end rings had a plate each: a column of two to the left of the formers' plates
  for (const [k, z] of [['back', 170], ['front', -170]]) {
    const m = new THREE.Mesh(geo, plateMaterial);
    m.position.set(-2 * P.step_mm, P.floor_mm, z);
    m.receiveShadow = true;
    plateGroup.add(m);
    // turned a quarter round z so the outer face (|x| = 267 mm) lies on the plate and the keys point up
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), k === 'back' ? -Math.PI / 2 : Math.PI / 2);
    ringPlatePose[k] = { pos: new THREE.Vector3(-2 * P.step_mm, P.floor_mm + 267, z), quat };
  }
  plateDowels = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 6, 16), dowelMaterial, dpos.length);
  const m4 = new THREE.Matrix4();
  dpos.forEach((p, i) => plateDowels.setMatrixAt(i, m4.makeTranslation(p[0], p[1], p[2])));
  plateDowels.castShadow = true;
  plateDowels.visible = false;
  scene.add(plateDowels);
}

// ---- the scanner around the gradient ---------------------------------------------------------------------------------
const scanner = { magnet: new THREE.Group(), inner: new THREE.Group() };
// Context parts (magnet, RF shield, RF coil) are drawn as ghosts: pale, desaturated, see-through, with brighter
// outlines where the surface turns away (x-ray look), so that the gradient stays the solid subject of the picture.
function ghost(hex, alpha, rim, opts = {}) {
  const m = new THREE.MeshPhysicalMaterial({ color: hex, roughness: 0.55, metalness: 0, transparent: true, depthWrite: false,
    side: THREE.DoubleSide, clippingPlanes: planes, clipIntersection: true, ...opts });
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `#include <opaque_fragment>
      gl_FragColor.a = clamp(${alpha.toFixed(3)} + pow(1.0 - abs(dot(normal, geometryViewDir)), 2.5) * ${rim.toFixed(3)}, 0.0, 1.0);`);
  };
  return m;
}
function buildScanner() {
  const metal = ghost('#c9d3e3', 0.07, 0.4);                // printed holder rings (white PLA)
  const copper = ghost('#d29a76', 0.2, 0.5);               // copper, toned down
  const lathe = (r0, r1, half, seg = 128) => {             // a ring of rectangular section round the bore axis
    const g = new THREE.LatheGeometry([new THREE.Vector2(r0, -half), new THREE.Vector2(r1, -half), new THREE.Vector2(r1, half),
      new THREE.Vector2(r0, half), new THREE.Vector2(r0, -half)], seg);
    g.rotateZ(-Math.PI / 2);                              // lathe axis y -> bore axis x
    return g;
  };
  // magnet: one plain tube (its bore is measured; its outside is not)
  scanner.magnet.add(new THREE.Mesh(lathe(MAGNET.rIn, MAGNET.rOut, MAGNET.length / 2, 160), metal));
  // RF shield (copper foil on the outside of a thin tube) and the RF coil inside it
  const shield = new THREE.Mesh(lathe(SHIELD.rOut - SHIELD.t, SHIELD.rOut, SHIELD.length / 2, 160), copper);
  scanner.inner.add(shield);
  const coilFormer = new THREE.Mesh(lathe(RFCOIL.r - 3, RFCOIL.r - 1, RFCOIL.length / 2 + 15, 96), ghost('#e6e7ea', 0.1, 0.4));
  scanner.inner.add(coilFormer);
  for (const g of Object.values(scanner)) { g.visible = false; g.traverse((o) => { o.renderOrder = 3; }); scene.add(g); }
}

// ---- field: Bz of one coil from a 3D grid inside the bore, on planes of any orientation ------------------------------
const FIELD_NEG = new THREE.Color('#3b78d0'), FIELD_MID = new THREE.Color('#f4f3f0'), FIELD_POS = new THREE.Color('#e0603a');
const fieldVert = 'out vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }';
const fieldFrag = `
  precision highp sampler3D;
  uniform sampler3D uVol; uniform mat4 uToTex; uniform float uRange, uStep, uDsv, uMode, uG, uB0, uRmax, uXmax;
  uniform vec3 uGdir, cNeg, cMid, cPos;
  in vec3 vW;
  out highp vec4 outColor;
  void main() {
    if (length(vW.yz) > uRmax || abs(vW.x) > uXmax) discard;
    vec3 tc = (uToTex * vec4(vW, 1.0)).xyz;
    float res = texture(uVol, tc).r;                                      // the volume holds Bz minus the linear field
    float q = uMode > 0.5 ? res / (abs(uG) * uDsv) * 100.0 : res + uG * dot(vW, uGdir) + uB0;
    float x = clamp(q / uRange, -1.0, 1.0);
    vec3 c = x < 0.0 ? mix(cMid, cNeg, -x) : mix(cMid, cPos, x);
    float f = q / uStep, w = max(fwidth(f), 1e-4);
    float line = 1.0 - smoothstep(0.0, 1.2 * w, abs(fract(f + 0.5) - 0.5));
    c = mix(c, c * 0.6, line * 0.7);                                      // contours in equal steps
    float zero = 1.0 - smoothstep(0.0, 1.6 * w, abs(f));
    c = mix(c, vec3(0.15, 0.16, 0.19), zero * 0.5);                       // zero line
    float d = length(vW), wd = max(fwidth(d), 1e-4);
    float ring = 1.0 - smoothstep(0.6 * wd, 1.8 * wd, abs(d - uDsv));
    c = mix(c, vec3(0.06, 0.07, 0.09), ring);                             // edge of the imaging sphere
    float inside = 1.0 - smoothstep(uDsv - 1.0, uDsv + 1.0, d);
    vec3 grey = vec3(dot(c, vec3(0.299, 0.587, 0.114)));
    c = mix(mix(c, grey, 0.7), c, inside);                                // muted outside the imaging region
    outColor = vec4(c, mix(0.9, 0.98, inside));
  }`;
let fieldMat = null;
const fieldPlanes = { facing: null, axial: null, longA: null, longB: null };
let dsvSphere = null;

function buildField(fm, vm, block) {
  fieldInfo = fm;
  const [nx, ny, nz] = [vm.x_mm[2], vm.y_mm[2], vm.z_mm[2]];
  const step = (vm.x_mm[1] - vm.x_mm[0]) / (nx - 1);
  for (const a of Object.keys(vm.coils)) {
    const t = new THREE.Data3DTexture(copyOut(block(vm.coils[a].data), Uint16Array), nx, ny, nz);
    t.format = THREE.RedFormat;
    t.type = THREE.HalfFloatType;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    FIELD.vols[a] = t;
  }
  // viewer -> former (the transpose of the former -> viewer turn), then former mm -> texture coordinates
  const R = THREE.MathUtils.degToRad(meta.roll_deg);
  const A = new THREE.Matrix4().set(0, 0, 1, 0, Math.sin(R), Math.cos(R), 0, 0, -Math.cos(R), Math.sin(R), 0, 0, 0, 0, 0, 1);
  toFormer = A.clone().transpose();
  const S = new THREE.Matrix4().set(
    1 / (nx * step), 0, 0, (-vm.x_mm[0] + step / 2) / (nx * step),
    0, 1 / (ny * step), 0, (-vm.y_mm[0] + step / 2) / (ny * step),
    0, 0, 1 / (nz * step), (-vm.z_mm[0] + step / 2) / (nz * step),
    0, 0, 0, 1);
  fieldMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: fieldVert, fragmentShader: fieldFrag, side: THREE.DoubleSide, transparent: true,
    uniforms: { uVol: { value: null }, uToTex: { value: S.multiply(toFormer) }, uRange: { value: 1 }, uStep: { value: 1 },
      uDsv: { value: fm.dsv_mm / 2 }, uMode: { value: 0 }, uG: { value: 1 }, uB0: { value: 0 }, uRmax: { value: vm.r_max_mm - 2 },
      uXmax: { value: -vm.z_mm[0] - 2 }, uGdir: { value: new THREE.Vector3(1, 0, 0) }, cNeg: { value: FIELD_NEG },
      cMid: { value: FIELD_MID }, cPos: { value: FIELD_POS } },
  });
  for (const a of Object.keys(fm.coils)) {
    const c = fm.coils[a];
    const gv = new THREE.Vector3(...c.gradient_direction).applyMatrix4(A);
    FIELD.coils[a] = { info: c, gdir: gv };
  }
  const xm = -vm.z_mm[0], rm = vm.r_max_mm;
  fieldPlanes.facing = new THREE.Mesh(new THREE.PlaneGeometry(2 * xm, 2 * rm), fieldMat);
  fieldPlanes.longA = new THREE.Mesh(new THREE.PlaneGeometry(2 * xm, 2 * rm), fieldMat);
  fieldPlanes.longB = new THREE.Mesh(new THREE.PlaneGeometry(2 * xm, 2 * rm), fieldMat);
  fieldPlanes.axial = new THREE.Mesh(new THREE.PlaneGeometry(2 * rm, 2 * rm), fieldMat);
  for (const m of Object.values(fieldPlanes)) { m.matrixAutoUpdate = false; m.visible = false; m.renderOrder = 2; scene.add(m); }
  fieldPlanes.axial.matrix.makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0));
  dsvSphere = new THREE.Mesh(new THREE.SphereGeometry(fm.dsv_mm / 2, 48, 32), new THREE.MeshBasicMaterial({
    color: ACCENT, transparent: true, opacity: 0.22, depthWrite: false, depthTest: false }));
  dsvSphere.renderOrder = 5;                              // seen through the tubes
  dsvSphere.visible = false;
  scene.add(dsvSphere);
}

// The two directions across the bore for a coil: u along its gradient (vertical for Z), w square to it; each turned
// to face the camera side (up / front).
function fieldAxes(a) {
  const c = FIELD.coils[a];
  const u = a === 'z' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, c.gdir.y, c.gdir.z).normalize();
  const x = new THREE.Vector3(1, 0, 0);
  const nA = new THREE.Vector3().crossVectors(x, u).normalize();
  const nB = new THREE.Vector3().crossVectors(x, nA).normalize();
  if (nA.y + nA.z < 0) nA.negate();
  if (nB.y + nB.z < 0) nB.negate();
  return { nA, nB };
}
function setPlaneBasis(mesh, n) {                       // a plane through the bore axis with normal n
  const x = new THREE.Vector3(1, 0, 0);
  mesh.matrix.makeBasis(x, new THREE.Vector3().crossVectors(n, x).normalize(), n);
}
const facingN = new THREE.Vector3(0, 0, 1);
function updateField() {
  const a = state.field;
  for (const m of Object.values(fieldPlanes)) if (m) m.visible = false;
  if (!a || !fieldMat || !FIELD.coils[a]) return;
  const c = FIELD.coils[a];
  const U = fieldMat.uniforms;
  U.uVol.value = FIELD.vols[a];
  const edge = c.info.edge_field_uT_per_A;
  const dev = state.fieldQty === 'dev';
  U.uMode.value = dev ? 1 : 0;
  U.uRange.value = dev ? 1.0 : edge;
  U.uStep.value = dev ? 0.1 : edge / 5;
  U.uG.value = c.info.efficiency_mT_per_m_per_A;           // mT/m/A = uT/mm/A
  U.uB0.value = c.info.b0_offset_uT_per_A;
  U.uGdir.value.copy(c.gdir);
  if (state.fieldMode === 'three') {
    const { nA, nB } = fieldAxes(a);
    setPlaneBasis(fieldPlanes.longA, nA);
    setPlaneBasis(fieldPlanes.longB, nB);
    fieldPlanes.longA.visible = fieldPlanes.longB.visible = fieldPlanes.axial.visible = true;
    clipQuadrant(nA, nB);
  } else {
    const d = new THREE.Vector3(0, camera.position.y, camera.position.z);
    if (d.length() > 1) facingN.copy(d.normalize());
    setPlaneBasis(fieldPlanes.facing, facingN);
    fieldPlanes.facing.visible = true;
    clipHalf(facingN);
  }
}

// ---- state ----------------------------------------------------------------------------------------------------------
const state = { ...DEFAULTS, cutN: [...DEFAULTS.cutN] };
const shown = { x: true, y: true, z: true, rings: true, wires: true };
const userLook = 'pla';                                     // the finish is always white PLA as printed
const explodeInput = document.getElementById('explode');
const cutInput = document.getElementById('cut');
const ID = new THREE.Quaternion();

function applyState() {
  const e = state.explode, p = state.pull + 260 * state.rows, r = state.rows, sp = state.split, pl = state.plates;
  const off = { front: -(320 * e + p), z: -170 * e, y: 0, x: 170 * e, back: 320 * e + p };
  const depth = { x: ROW, y: 0, z: -ROW };
  for (const k in groups) {
    groups[k].position.x = off[k] * (1 - pl);
    groups[k].position.z = (depth[k] ?? 0) * r * (1 - pl);
    if ('xyz'.includes(k)) groups[k].visible = shown[k] && (!state.solo || k === state.solo);
  }
  for (const ring of ['back', 'front']) if (groups[ring]) groups[ring].visible = shown.rings && r < 0.6 && !state.solo;
  // the end rings go onto their own plates with the pieces
  if (pl > 0 && ringPlatePose.back) {
    const ease2 = pl * pl * (3 - 2 * pl);
    for (const ring of ['back', 'front']) {
      const g = groups[ring], pose = ringPlatePose[ring];
      if (!g) continue;
      g.position.set(off[ring] * (1 - pl), 0, 0).lerp(pose.pos, ease2);
      g.quaternion.slerpQuaternions(ID, pose.quat, ease2);
    }
    ringsOnPlates = true;
  } else if (ringsOnPlates) {
    for (const ring of ['back', 'front']) if (groups[ring]) { groups[ring].quaternion.identity(); groups[ring].position.y = 0; groups[ring].position.z = 0; }
    ringsOnPlates = false;
  }
  const un = state.unroll, unE = un * un * (3 - 2 * un);
  // unrolled patterns alone: formers, dowels and rings out of the way (set here, before the rules below refine it)
  for (const k in groups) for (const ch of groups[k].children) if (!wires.includes(ch) && !leadMeshes.includes(ch) && !ch.userData.own) ch.visible = un < 0.02;
  const shift = { p1: -GAP, p2: 0, p3: GAP, dowels1: -GAP / 2, dowels2: GAP / 2 };
  const ease = pl * pl * (3 - 2 * pl);
  for (const k in subs) {
    const kind = k.split('_')[1];
    const base = new THREE.Vector3(shift[kind] * sp, 0, 0);
    const pose = platePose[k];
    if (pose && pl > 0) {
      subs[k].position.lerpVectors(base, pose.pos, ease);
      subs[k].quaternion.slerpQuaternions(ID, pose.quat, ease);
    } else {
      subs[k].position.copy(base);
      subs[k].quaternion.identity();
    }
    if (kind.startsWith('dowels')) subs[k].visible = pl < 0.05 && un < 0.02;
  }
  plateGroup.visible = pl > 0.001;
  plateGroup.position.y = -60 * (1 - Math.min(1, pl * 1.6));
  if (plateDowels) plateDowels.visible = pl > 0.85;
  for (const sh of sheets) sh.visible = un > 0.5;
  sheetMaterial.opacity = Math.max(0, (un - 0.5) * 2) * 0.9;
  const tw = state.trueWire > 0.5;
  // the groove page shows only the one wire it follows: the others, cut at a slant, would only clutter the section
  for (const t of trueWires) t.visible = shown.wires && tw && !state.sweep;
  if (GROOVE_WIRE) GROOVE_WIRE.visible = shown.wires && !!state.sweep;
  showKeys(!!state.ringAnim);
  showSectionCaps(!!state.sweep && !!GROOVE);
  // ambient occlusion is set for the whole assembly; at the groove page's scale (a few mm) it only smudges the section
  gtao.enabled = aoWanted && !state.sweep;
  for (const w of wires) {
    w.visible = shown.wires && sp < 0.02 && pl < 0.02 && !tw;
    w.morphTargetInfluences[0] = unE;
    w.frustumCulled = un < 0.01;
  }

  for (const m of leadMeshes) m.visible = shown.wires && sp < 0.02 && pl < 0.02 && r < 0.02 && un < 0.02;
  for (const a in wireMaterials) wireMaterials[a].userData.u.uHi.value = state.returns;
  leadMaterial.userData.u.uHi.value = state.leads;
  if (dsvSphere) dsvSphere.visible = state.dsv > 0.05 && !state.field;
  if (dsvSphere) dsvSphere.material.opacity = 0.22 * state.dsv;

  const sy = state.system, syE = sy * sy * (3 - 2 * sy);
  scanner.magnet.visible = scanner.inner.visible = sy > 0.01;
  scanner.magnet.position.x = 700 * (1 - syE);           // the magnet slides over the gradient, the shield into it
  scanner.inner.position.x = -700 * (1 - syE);
  // sections
  // the section in effect: a field map or the scanner overrides the chosen one only while it is on show
  // (worked out here each time, never written back, so the chosen section returns when they go)
  let sec = state.section;
  if (state.field && fieldMat) sec = 'field';
  else if (sy > 0.01) sec = 'system';
  if (sec === 'long') clipHalf(new THREE.Vector3(...state.cutN).normalize(), state.cutC ?? 0);
  else if (sec === 'cross') { clip0.set(new THREE.Vector3(-1, 0, 0), state.cut); clip1.set(new THREE.Vector3(0, 0, 1), -1e6); }
  else if (sec === 'system') clipQuadrant(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1));
  else if (sec !== 'field') clipNone();
  updateField();
  for (const c of caps) c.visible = sec !== 'off';

  explodeInput.value = e;
  document.getElementById('explodeVal').textContent = `${Math.round(e * 100)}%`;
  cutInput.value = state.cut;
  document.getElementById('cutVal').textContent = `${Math.round(state.cut)} mm`;
  document.getElementById('cutrow').hidden = sec !== 'cross';
  for (const b of document.querySelectorAll('#section button')) b.setAttribute('aria-pressed', String(b.dataset.v === sec));
  for (const b of document.querySelectorAll('#field button')) b.setAttribute('aria-pressed', String(b.dataset.v === (state.field ?? 'off')));
  for (const b of document.querySelectorAll('#fmode button')) b.setAttribute('aria-pressed', String(b.dataset.v === state.fieldMode));
  for (const b of document.querySelectorAll('#fqty button')) b.setAttribute('aria-pressed', String(b.dataset.v === state.fieldQty));
  document.getElementById('fieldopts').hidden = !state.field;
  document.getElementById('gfig').hidden = state.grooveFig < 0.5;
  showFieldLegend();
  const optEl = document.getElementById('opt'), optOn = state.opt > 0.5 && !!sweep;
  if (optEl.hidden === optOn) { optEl.hidden = !optOn; if (optOn) requestAnimationFrame(drawOpt); }
  request();
}

// ---- finishes -------------------------------------------------------------------------------------------------------
let look = 'pla';
function setLook(mode) {
  look = mode;
  for (const k in partMaterials) {
    const c = new THREE.Color(mode === 'pla' ? PLA : COLOR[k]);
    partMaterials[k].color.copy(c);
    capMaterials[k].color.copy(c).multiplyScalar(0.84);
  }
  for (const a in wireMaterials) wireMaterials[a].color.set(mode === 'colour' ? WIRE_COLOR[a] : NYLON);
  for (const b of document.querySelectorAll('#look button')) b.setAttribute('aria-pressed', String(b.dataset.v === mode));
  for (const c of document.querySelectorAll('.chip')) c.style.setProperty('--c', mode === 'pla' ? '#ECEAE4' : c.dataset.c);
  if (selected) select(selected);
  request();
}

// ---- views (animated) -----------------------------------------------------------------------------------------------
let anim = null, currentView = null;
const easeIO = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const NUM = ['shiftX', 'trueWire', 'grooveFig', 'opt', 'system', 'unroll', 'explode', 'pull', 'cut', 'split', 'rows', 'plates', 'dims', 'dsv', 'returns', 'leads'];

function viewDir(v) {
  if (v.dir) return new THREE.Vector3(...v.dir).normalize();
  const { nA, nB } = fieldAxes(v.field);
  if (v.fieldMode === 'three') return nA.clone().add(nB).add(new THREE.Vector3(0.5, 0.15, 0)).normalize();   // into the open quadrant
  // a single plane: face the plane that holds the gradient. Seen from above (X) the camera leans to the front and
  // stays square to the bore, so that the tube lies level on the screen; seen from the front (Y, Z) it moves up a bit.
  if (Math.abs(nA.y) > 0.7) return nA.clone().add(new THREE.Vector3(0, 0, 0.6)).normalize();
  return nA.clone().add(new THREE.Vector3(0.12, 0.3, 0)).normalize();
}
function viewCamera(v) {
  const vf = THREE.MathUtils.degToRad(camera.fov) / 2;
  const hf = Math.atan(Math.tan(vf) * camera.aspect);
  const half = camera.aspect < 1.6 && v.halfNarrow ? v.halfNarrow : v.half;   // 4:3 and 16:10 screens: a little more room
  const dist = Math.max(half[0] / Math.tan(hf), half[1] / Math.tan(vf));
  return viewDir(v).multiplyScalar(dist).add(new THREE.Vector3(...v.tgt));
}
function goTo(name, instant = false, dur = 1100, keepCoil = false) {
  const v0 = VIEWS[name];
  if (!v0) return;
  const v = { ...DEFAULTS, ...v0 };
  if (keepCoil && v.field && state.field) v.field = state.field;     // from the buttons: stay with the coil on show
  currentView = name;
  root.dataset.view = name;
  if (ORDER.includes(name)) lastIndex = ORDER.indexOf(name);
  for (const g of document.querySelectorAll('#bar .chapter')) g.classList.toggle('open', g.dataset.views.split(',').includes(name));
  for (const b of document.querySelectorAll('#bar button.v')) {
    b.setAttribute('aria-pressed', String(b.dataset.view === name));
    if (b.dataset.view === name) {                       // centre it in the bar, scrolling the bar only (never the page)
      const bb = b.getBoundingClientRect(), rb = bar.getBoundingClientRect();
      bar.scrollLeft += (bb.left + bb.width / 2 - (rb.left + rb.width / 2)) / stageScale;   // screen px to layout px
    }
  }
  fitHint();
  if (window.scrollX || window.scrollY) window.scrollTo(0, 0);   // in case anything ever scrolled the page
  for (const el of [document.documentElement, document.body]) if (el.scrollLeft || el.scrollTop) { el.scrollLeft = 0; el.scrollTop = 0; }
  if (name === 'measure' && !MEDIA.measure) {             // the coil in the room right of the table, on any screen
    const m = document.getElementById('measure');
    m.hidden = false;
    const cw = canvas.clientWidth, right = (m.offsetLeft + m.offsetWidth) / cw;   // the table's right edge, 0..1
    const free = Math.max(0.3, 1 - right - 0.04);                                  // width left for the coil
    v.shiftX = right + 0.02 + free / 2 - 0.5;
    v.half = [Math.max(v.half[0], 0.5 * 620 / free * 0.94), v.half[1]];             // the coil spans ~47 % at half 620
  }
  const to = { cam: viewCamera(v), tgt: new THREE.Vector3(...v.tgt) };
  for (const k of NUM) to[k] = v[k];
  if (!instant && meta) snapshot();
  state.section = v.section;
  state.cutN = v.cutN;
  state.cutC = v.cutC ?? 0;
  state.solo = v.solo;
  state.sweep = v.sweep;
  state.ringAnim = v.ringAnim;
  state.assemble = v.assemble;
  loopT = 0; loopRound = 0;
  assemblyCam = v.assemble ? { c0: viewCamera(v), t0: new THREE.Vector3(...v.tgt),
    c1: viewCamera({ ...v, tgt: [0, -10, 0], half: [560, 300] }), t1: new THREE.Vector3(0, -10, 0) } : null;
  if (GROOVE) {                                           // the sweep starts where the view stands: half way down the dive
    const u0 = THREE.MathUtils.clamp((GROOVE.c0 - GROOVE.s0) / (GROOVE.s1 - GROOVE.s0), 0, 1);
    grooveT = Math.acos(1 - 2 * u0) * 3 / Math.PI;
  }
  showHero(v.hero);
  document.getElementById('measure').hidden = !v.measure;
  document.getElementById('stats').hidden = v.stats !== 'print';
  document.getElementById('rfig').hidden = name !== 'returns';
  document.getElementById('cgbadge').hidden = !CHAPTERS.find(([t]) => t === 'Coil simulation')?.[1].includes(name);
  showMedia(name);
  if (!v.spin) { heroRoll = v.roll ?? 0; setRoll(heroRoll); }   // square again for the other views (under the dissolve)
  if (v.optParam) { opt.param = v.optParam; opt.coil = 'x'; opt.idx = -1; opt.playing = true; opt.dir = 1; }
  viewSpin = !!v.spin;
  state.field = v.field;
  state.fieldMode = v.fieldMode;
  state.fieldQty = v.fieldQty;
  setLook(userLook);
  if (instant) {
    camera.position.copy(to.cam); controls.target.copy(to.tgt);
    for (const k of NUM) state[k] = to[k];
    applyState();
    controls.update();
    return;
  }
  const from = { cam: camera.position.clone(), tgt: controls.target.clone() };
  for (const k of NUM) from[k] = state[k];
  anim = { t0: performance.now(), dur, from, to, o0: from.cam.clone().sub(from.tgt), o1: to.cam.clone().sub(to.tgt) };
  dissolve.uniforms.uMix.value = 1;
  dissolve.enabled = true;
  applyState();
}
// camera offset from the target: direction turned along the great circle, distance changed by ratio (never through the model)
function orbitLerp(o0, o1, k, out) {
  const r0 = o0.length(), r1 = o1.length();
  const d0 = o0.clone().divideScalar(r0), d1 = o1.clone().divideScalar(r1);
  const ang = Math.acos(THREE.MathUtils.clamp(d0.dot(d1), -1, 1));
  if (ang < 1e-3) out.lerpVectors(d0, d1, k);
  else out.copy(d0).multiplyScalar(Math.sin((1 - k) * ang) / Math.sin(ang)).addScaledVector(d1, Math.sin(k * ang) / Math.sin(ang));
  return out.normalize().multiplyScalar(r0 * Math.pow(r1 / r0, k));
}
function stepAnim(now) {
  const f = Math.min(1, (now - anim.t0) / anim.dur), k = easeIO(f);
  const { from, to } = anim;
  controls.target.lerpVectors(from.tgt, to.tgt, k);
  camera.position.copy(controls.target).add(orbitLerp(anim.o0, anim.o1, k, new THREE.Vector3()));
  const fade = 1 - THREE.MathUtils.smoothstep(f, 0.0, 0.5);
  dissolve.uniforms.uMix.value = fade;
  dissolve.enabled = fade > 0.001;
  for (const key2 of NUM) state[key2] = from[key2] + (to[key2] - from[key2]) * k;
  applyState();
  if (f >= 1) { anim = null; dissolve.enabled = false; }
}

// ---- optimization: the CoilGen parameter study -----------------------------------------------------------------------
// One parameter at a time around the colleague's settings (levels, Tikhonov factor, mesh, smoothing), for X and Z:
// the unrolled wire pattern of the chosen run and how the numbers move with the parameter.
let sweep = null, sweepBlock = null;
const opt = { coil: 'x', param: 'levels', idx: -1, playing: true, dir: 1, timer: null };
// per parameter: a one-line takeaway and the three numbers that show it
const OPT = {
  levels: { name: 'Levels', say: 'More levels: more turns, a stronger gradient, a longer wire, turns closer together',
    show: ['efficiency', 'length', 'pitch'] },
  tik: { name: 'Tikhonov λ', say: 'Higher λ: a stronger gradient, but less linear',
    show: ['efficiency', 'linearity', 'length'] },
  mesh: { name: 'Mesh', say: 'Finer mesh: a more accurate optimisation, more linear and a little less efficient',
    show: ['efficiency', 'linearity', 'length'] },
  smooth: { name: 'Smoothing', say: 'More smoothing: rounder paths, less linear when overdone',
    show: ['linearity', 'length', 'pitch'] },
};
const METRIC = {
  efficiency: ['Efficiency', 'mT/m/A', (r) => r.efficiency, 3],
  length: ['Litz wire', 'm', (r) => r.length_m, 1],
  linearity: ['Max deviation, Ø 90 mm', '%', (r) => r.max_dev_pct, 2],
  pitch: ['Closest turns', 'mm', (r) => r.pitch_p1_mm, 2],
};
const patternCache = {};
function initSweep(sw, block) {
  sweep = sw; sweepBlock = block;
  const nums = document.getElementById('optNums');
  for (let i = 0; i < 3; i++) nums.insertAdjacentHTML('beforeend', `<div class="num"><span class="nt"></span><b></b><em></em></div>`);
  document.getElementById('optRuler').addEventListener('pointerdown', (e) => {   // pick a value by hand: stop playing
    const r = e.currentTarget.getBoundingClientRect();
    const ser = sweep.series[`${opt.coil}_${opt.param}`] ?? [];
    const k = Math.round(((e.clientX - r.left) / r.width) * (ser.length - 1));
    opt.idx = THREE.MathUtils.clamp(k, 0, ser.length - 1);
    opt.playing = false;
    drawOpt();
  });
  setInterval(() => {                                     // play: sweep the values back and forth
    if (!opt.playing || document.getElementById('opt').hidden) return;
    const n = (sweep.series[`${opt.coil}_${opt.param}`] ?? []).length;
    if (n < 2) return;
    if (opt.idx + opt.dir >= n || opt.idx + opt.dir < 0) opt.dir = -opt.dir;
    opt.idx += opt.dir;
    drawOpt();
  }, 1100);
}
function pattern(name) {
  if (patternCache[name]) return patternCache[name];
  const p = sweep.patterns[name];
  if (!p) return null;
  const u = copyOut(sweepBlock(p.data), Uint16Array);
  const pieces = [];
  let cur = [];
  for (let i = 0; i < u.length; i += 2) {
    if (u[i] === 65535) { if (cur.length) pieces.push(cur); cur = []; continue; }
    cur.push([u[i] * sweep.step_mm - sweep.offset_mm, u[i + 1] * sweep.step_mm - sweep.offset_mm]);
  }
  if (cur.length) pieces.push(cur);
  return (patternCache[name] = { pieces, R: p.radius_mm });
}
function drawOpt() {
  if (!sweep) return;
  const cfg = OPT[opt.param];
  const ser = (sweep.series[`${opt.coil}_${opt.param}`] ?? []).filter(([, n]) => sweep.runs[n] && !sweep.runs[n].error);
  const baseRun = sweep.runs[sweep.baseline[opt.coil]];
  const base = baseRun.settings[opt.param];
  if (opt.idx < 0) opt.idx = Math.max(0, ser.findIndex(([v]) => v === base));
  opt.idx = THREE.MathUtils.clamp(opt.idx, 0, ser.length - 1);
  const [val, name] = ser[opt.idx] ?? [null, null];
  const run = sweep.runs[name];
  document.getElementById('optTitle').textContent = cfg.name;
  document.getElementById('optSay').textContent = cfg.say;
  // pattern
  const cv = document.getElementById('optPattern');
  const W = cv.clientWidth, H = cv.clientHeight, dpr = Math.min(window.devicePixelRatio, 2);
  if (!W || !H) return;
  cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const pt = name && pattern(name);
  if (pt) {
    const sc = Math.min((W - 20) / 420, (H - 20) / (2 * Math.PI * pt.R));
    const ox = W / 2, oy = H / 2;
    g.strokeStyle = 'rgba(255,255,255,0.10)'; g.lineWidth = 1;
    g.strokeRect(ox - 205 * sc, oy - Math.PI * pt.R * sc, 410 * sc, 2 * Math.PI * pt.R * sc);
    g.strokeStyle = '#f1ede6'; g.lineWidth = 1.15;
    for (const pc of pt.pieces) {
      g.beginPath();
      pc.forEach(([s2, z], i) => { const X = ox + z * sc, Y = oy - s2 * sc; if (i) g.lineTo(X, Y); else g.moveTo(X, Y); });
      g.stroke();
    }
  }
  // the three numbers
  const nums = document.querySelectorAll('#optNums .num');
  cfg.show.forEach((m, i) => {
    const [title, unit, f, dig] = METRIC[m];
    nums[i].querySelector('.nt').textContent = title;
    nums[i].querySelector('b').textContent = run ? `${f(run).toFixed(dig)} ${unit}` : '–';
    nums[i].querySelector('em').textContent = `as built ${f(baseRun).toFixed(dig)}`;
  });
  // the ruler: every value, the one on show, the one built
  const ru = document.getElementById('optRuler');
  const rw = ru.clientWidth || 300;
  ru.setAttribute('viewBox', `0 0 ${rw} 44`);
  const X = (i) => 12 + (i / Math.max(1, ser.length - 1)) * (rw - 24);
  const bi = ser.findIndex(([v]) => v === base);
  ru.innerHTML = `<line class="ax" x1="12" y1="26" x2="${rw - 12}" y2="26"/>`
    + ser.map(([v], i) => `<line class="tk" x1="${X(i)}" y1="22" x2="${X(i)}" y2="30"/><text class="tl" x="${X(i)}" y="42" text-anchor="middle">${v}</text>`).join('')
    + (bi >= 0 ? `<text class="bt" x="${X(bi)}" y="12" text-anchor="middle">as built</text>` : '')
    + `<circle class="cur" cx="${X(opt.idx)}" cy="26" r="6"/>`;
}
new ResizeObserver(() => drawOpt()).observe(document.getElementById('optPattern'));

// ---- media cards -------------------------------------------------------------------------------------------------------
const mediaURL = {};
function mediaSrc(file) {
  if (mediaURL[file]) return mediaURL[file];
  const tag = document.getElementById(`media_${file.replace(/\W/g, '_')}`);
  if (!tag) return null;
  const s2 = atob(tag.textContent.trim());
  const b = new Uint8Array(s2.length);
  for (let i = 0; i < s2.length; i++) b[i] = s2.charCodeAt(i);
  return (mediaURL[file] = URL.createObjectURL(new Blob([b], { type: tag.dataset.mime })));
}
// a second card on a view: MEDIA2, shown by the same code in #media2
const MEDIA2 = {
  wound: { files: ['team_winding_clip.mp4', 'taping_wire.jpg'], text: 'Winding and taping, all hands', side: 'left', pos: 'bottom', shape: 'tall small', every: 4000 },
};
{
  const measurePhotos = [...document.querySelectorAll('script[id^="media_measure_"]')].map((t) => t.dataset.file).filter(Boolean);
  if (measurePhotos.length) {
    MEDIA.measure = { files: measurePhotos, text: 'Field-mapping scanner · THM1176, 64 points in a 60 mm cube', side: 'right', shape: 'wide', every: 3500 };
    Object.assign(VIEWS.measure, { shiftX: -0.022, half: [1480, 640] });   // the coil in the gap between the table and the photos   // the coil between the status (left) and the photos (right)
  }
}
function showMedia(view) {
  showCard(document.getElementById('media'), MEDIA[view]);
  showCard(document.getElementById('media2'), MEDIA2[view]);
}
function showCard(box, spec) {
  const files = spec ? spec.files ?? [spec.file] : [];
  const key = spec ? files.join('+') : null;
  if (key === box.shownKey) return;
  box.shownKey = key;
  box.classList.remove('on');
  clearInterval(box.turn);
  const old = box.querySelector('video');
  if (old) old.pause();
  if (!spec) return;
  const srcs = files.map(mediaSrc);
  if (srcs.some((x) => !x)) return;
  const src = srcs[0];
  setTimeout(() => {                                     // after the old card has faded out
    if (box.shownKey !== key) return;
    const fig = box.querySelector('.mfig');
    fig.innerHTML = '';
    let el;
    if (files[0].endsWith('.mp4')) {
      el = document.createElement('video');
      Object.assign(el, { src, muted: true, loop: true, playsInline: true, autoplay: true });
      el.setAttribute('muted', '');
      el.play().catch(() => {});
    } else {
      el = document.createElement('img');
      el.src = src;
      el.alt = spec.text;
    }
    fig.appendChild(el);
    if (srcs.length > 1) {                                 // a set: stacked, taking turns (every 3.5 s unless set)
      el.className = 'shown';
      srcs.slice(1).forEach((s2, j) => {
        let e2;
        if (files[j + 1].endsWith('.mp4')) {
          e2 = document.createElement('video');
          Object.assign(e2, { src: s2, muted: true, loop: true, playsInline: true, autoplay: true });
          e2.setAttribute('muted', '');
        } else { e2 = document.createElement('img'); e2.src = s2; e2.alt = spec.text; }
        fig.appendChild(e2);
      });
      let i = 0;
      box.turn = setInterval(() => {
        const items = fig.children;
        items[i].classList.remove('shown');
        i = (i + 1) % items.length;
        items[i].classList.add('shown');
        if (items[i].tagName === 'VIDEO') { items[i].currentTime = 0; items[i].play().catch(() => {}); }
      }, spec.every ?? 3500);
    }
    fig.classList.toggle('stack', srcs.length > 1);
    box.querySelector('.mcap').textContent = spec.text;
    box.dataset.side = spec.side ?? 'right';
    box.dataset.shape = spec.shape ?? 'wide';
    box.dataset.pos = spec.pos ?? 'middle';
    requestAnimationFrame(() => box.classList.add('on'));
  }, box.classList.contains('was') ? 260 : 0);
  box.classList.add('was');
}

// ---- opening and closing pages ----------------------------------------------------------------------------------------
let viewSpin = false, heroRoll = 0, grooveT = 0, loopT = 0;
function setRoll(a) { for (const k of ['x', 'y', 'z', 'back', 'front']) if (groups[k]) groups[k].rotation.x = a; }
function showHero(which) {
  const el = document.getElementById('hero');
  el.dataset.page = which === 2 ? 'outro' : which === 1 ? 'intro' : '';
  el.hidden = !which;
  root.dataset.hero = which ? '1' : '0';
}
function fillHero() {
  const team = params.get('team');
  const t = document.getElementById('heroTeam');
  t.textContent = team ? team.split(',').map((x) => x.trim()).join(' · ') : '';
  t.hidden = !team;
}

// ---- labels and dimension callouts (an SVG layer over the canvas) ---------------------------------------------------
const labelLayer = document.getElementById('labels');
const svg = document.getElementById('annot');
const labels = {};
for (const k of ['x', 'y', 'z', 'back', 'front', 'dsv']) {
  const d = document.createElement('div');
  d.className = 'label';
  d.textContent = k === 'dsv' ? 'Ø 90 mm imaging region' : TEXT[k][0];
  labelLayer.appendChild(d);
  labels[k] = d;
}
// callouts: a point on the model, a label offset on screen (px), and the condition under which it shows
const CALLOUTS = [
  { when: 'returns', p: () => [returnAnchor.x + (groups.x?.position.x ?? 0), returnAnchor.y, returnAnchor.z], dx: -40, dy: -90,
    text: 'Return path, on the bore side' },
  { when: 'leads', p: () => formerToViewer(...polar(meta.leads.y.r_mm + 4, meta.leads.y.angle_deg), L / 2 + 8).toArray(), dx: -60, dy: -80,
    text: 'Leads out through the cap window (schematic)' },
  { when: 'ringlock', p: () => [252 + (groups.back?.position.x ?? 0), 99 * Math.cos(THREE.MathUtils.degToRad(75)), 99 * Math.sin(THREE.MathUtils.degToRad(75))],
    dx: 70, dy: 60, text: '4 keys per ring align all three formers · no rotation, no axial shift' },
  { when: 'dowels', p: () => [-77 - GAP / 2 * state.split, 93 * 0.966, -93 * 0.259], dx: -30, dy: -70, text: 'Dowels Ø 2 × 6 mm' },
];
function polar(r, deg) { const t = THREE.MathUtils.degToRad(deg); return [r * Math.cos(t), r * Math.sin(t)]; }
// Dimension lines. Diameters as a row of upright lines beyond the end of the assembly (the smallest nearest the part),
// each across the full diameter and tied to both edges by thin extension lines; numbers only.
function radialDims(when, x0, list) {
  return [...list].sort((p, q) => p[0] - q[0]).map(([r, text, ex], i) => ({ when, a: [x0 + 58 * i, -r, 0], b: [x0 + 58 * i, r, 0], text,
    ext: [ex, r, 0], ext2: [ex, -r, 0], radial: true }));
}
const DIMS = [
  ...radialDims('system', 300, [[45, 'Ø90', 0], [90, 'Ø180', 235], [91, 'Ø182', L / 2], [107, 'Ø214', L / 2], [109.5, 'Ø219', L / 2],
    [120, 'Ø240', L / 2 + 10]]),
  { when: 'system', a: [-L / 2, FLOOR + 6, 150], b: [L / 2, FLOOR + 6, 150], text: '514' },
];
const svgEls = [];
function svgEl(tag, attrs) { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); svg.appendChild(e); return e; }
for (const c of CALLOUTS) {
  c.line = svgEl('polyline', { class: 'lead' });
  c.dot = svgEl('circle', { r: 3, class: 'dot' });
  c.div = document.createElement('div');
  c.div.className = 'callout';
  c.div.textContent = c.text;
  labelLayer.appendChild(c.div);
}
for (const d of DIMS) {
  if (d.ext) d.extLine = svgEl('line', { class: 'ext' });
  if (d.ext2) d.extLine2 = svgEl('line', { class: 'ext' });
  d.line = svgEl('line', { class: 'dim' });
  d.t0 = svgEl('line', { class: 'dim' });
  d.t1 = svgEl('line', { class: 'dim' });
  d.div = document.createElement('div');
  d.div.className = 'dimtext';
  d.div.textContent = d.text;
  labelLayer.appendChild(d.div);
}
// Groove page: where the wire crosses the cut, the profile it was swept with: two circles of the groove radius 1.07 mm
// apart, joined by their tangents (the double circle of the groove figure). In the outer groove the wire is pressed into
// the inner circle and the outer one opens to the surface; on the bore side it is pressed into the outer circle and the
// inner one opens to the bore. In between the wire moves across the profile.
const grooveOutline = svgEl('path', { class: 'gline' });
function drawGrooveOutline(w, h) {
  const on = state.sweep && GROOVE && groups.x?.visible;
  grooveOutline.style.opacity = on ? 1 : 0;
  if (!on) return;
  const { n, pts, i0, i1 } = GROOVE, c = state.cutC;
  let p = null;
  for (let i = i0; i < i1; i++) {
    const a = n.x * pts[i * 3] + n.y * pts[i * 3 + 1] + n.z * pts[i * 3 + 2] - c;
    const b = n.x * pts[i * 3 + 3] + n.y * pts[i * 3 + 4] + n.z * pts[i * 3 + 5] - c;
    if (a <= 0 && b > 0 || a > 0 && b <= 0) {
      const t = a / (a - b);
      p = new THREE.Vector3(pts[i * 3] + t * (pts[i * 3 + 3] - pts[i * 3]), pts[i * 3 + 1] + t * (pts[i * 3 + 4] - pts[i * 3 + 1]),
        pts[i * 3 + 2] + t * (pts[i * 3 + 5] - pts[i * 3 + 2]));
      break;
    }
  }
  if (!p) { grooveOutline.style.opacity = 0; return; }
  const out = new THREE.Vector3(0, p.y, p.z).normalize();
  const e1 = out.addScaledVector(n, -out.dot(n)).normalize();      // outwards, in the cut
  const e2 = new THREE.Vector3().crossVectors(n, e1);
  const rOut = R_OUT.x - 0.74, rInn = R_IN.x + 1.0;
  const t = THREE.MathUtils.clamp((rOut - Math.hypot(p.y, p.z)) / (rOut - rInn), 0, 1);
  const R = 0.733, S = 1.07, q = [], X = new THREE.Vector3(1, 0, 0);
  const at = (cx, ang) => {
    const v = p.clone().addScaledVector(e1, cx + R * Math.cos(ang)).addScaledVector(e2, R * Math.sin(ang)).applyAxisAngle(X, GROOVE.roll);
    return toScreen(v.toArray(), w, h);
  };
  for (let j = 0; j <= 16; j++) q.push(at(S * (1 - t), -Math.PI / 2 + Math.PI * j / 16));   // outer half circle
  for (let j = 0; j <= 16; j++) q.push(at(-S * t, Math.PI / 2 + Math.PI * j / 16));         // inner half circle
  grooveOutline.setAttribute('d', 'M' + q.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L') + 'Z');
}
const specsBox = document.getElementById('specs');
const tmp = new THREE.Vector3();
function toScreen(p, w, h) { tmp.set(...p).project(camera); return [(tmp.x * 0.5 + 0.5) * w, (-tmp.y * 0.5 + 0.5) * h, tmp.z < 1]; }
function placeLabels() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const weight = { system: state.system, dims: state.dims, returns: state.returns, leads: state.leads, plates: state.plates,
    dowels: currentView === 'dowels' && !anim ? 1 : 0, ringlock: currentView === 'ringlock' && !anim ? 1 : 0 };
  const active = [];
  for (const c of CALLOUTS) {
    const a = Math.max(0, (weight[c.when] - 0.6) / 0.4);
    c.div.style.opacity = c.line.style.opacity = c.dot.style.opacity = a;
    if (a <= 0) continue;
    const [x, y] = toScreen(c.p(), w, h);
    c.sx = x; c.sy = y; c.lx = x + c.dx; c.ly = y + c.dy;
    active.push(c);
  }
  for (const side of [1, -1]) {                          // several on one side: one column, evenly apart, no overlap
    const col = active.filter((c) => Math.sign(c.dx || 1) === side).sort((p, q) => p.sy + p.dy * 0.3 - (q.sy + q.dy * 0.3));
    if (col.length < 2) continue;
    const cx = side > 0 ? Math.min(Math.max(...col.map((c) => c.sx)) + 70, w - 290) : Math.max(Math.min(...col.map((c) => c.sx)) - 70, 300);
    const hs = col.map((c) => c.div.offsetHeight || 24);
    const total = hs.reduce((m, v) => m + v + 10, -10);
    let y = Math.min(Math.max(30, col.reduce((m, c) => m + c.sy, 0) / col.length - total / 2), h - 80 - total);
    col.forEach((c, i) => { c.lx = cx; c.ly = y + hs[i] / 2; y += hs[i] + 10; });
  }
  for (const c of active) {                              // keep every label on screen
    const tw = c.div.offsetWidth || 200;
    c.lx = c.dx >= 0 ? Math.min(c.lx, w - tw - 34) : Math.max(c.lx, tw + 34);
    // on a narrow screen the clamp above can still leave the box past an edge: hold its left edge inside, 8 px clear,
    // and bring the end of the leader line along
    let left = c.dx >= 0 ? c.lx + 18 : c.lx - 18 - tw;
    left = Math.max(8, Math.min(left, w - tw - 8));
    c.lx = c.dx >= 0 ? left - 18 : left + tw + 18;
    const x = c.sx, y = c.sy, lx = c.lx, ly = c.ly;
    c.line.setAttribute('points', `${x},${y} ${lx},${ly} ${lx + (c.dx >= 0 ? 14 : -14)},${ly}`);
    c.dot.setAttribute('cx', x); c.dot.setAttribute('cy', y);
    c.div.style.left = `${left}px`;
    c.div.style.top = `${ly}px`;
    c.div.style.transform = 'translate(0, -50%)';
  }
  for (const d of DIMS) {
    const a = Math.max(0, ((d.when === 'system' ? state.system : state.dims) - 0.6) / 0.4);
    for (const e of [d.line, d.t0, d.t1, d.div, d.extLine, d.extLine2]) if (e) e.style.opacity = a;
    if (a <= 0) continue;
    const [x0, y0] = toScreen(d.a, w, h), [x1, y1] = toScreen(d.b, w, h);
    d.line.setAttribute('x1', x0); d.line.setAttribute('y1', y0); d.line.setAttribute('x2', x1); d.line.setAttribute('y2', y1);
    const nx = -(y1 - y0), ny = x1 - x0, nl = Math.hypot(nx, ny) || 1;
    for (const [t, x, y] of [[d.t0, x0, y0], [d.t1, x1, y1]]) {
      t.setAttribute('x1', x - nx / nl * 5); t.setAttribute('y1', y - ny / nl * 5); t.setAttribute('x2', x + nx / nl * 5); t.setAttribute('y2', y + ny / nl * 5);
    }
    if (d.extLine) {
      const [ex, ey] = toScreen(d.ext, w, h);
      d.extLine.setAttribute('x1', ex); d.extLine.setAttribute('y1', ey); d.extLine.setAttribute('x2', x1); d.extLine.setAttribute('y2', y1);
    }
    if (d.extLine2) {
      const [ex, ey] = toScreen(d.ext2, w, h);
      d.extLine2.setAttribute('x1', ex); d.extLine2.setAttribute('y1', ey); d.extLine2.setAttribute('x2', x0); d.extLine2.setAttribute('y2', y0);
    }
    if (d.radial) { d.div.style.left = `${x1}px`; d.div.style.top = `${y1 - 30}px`; }
    else { d.div.style.left = `${(x0 + x1) / 2}px`; d.div.style.top = `${(y0 + y1) / 2 + 10}px`; }
  }
  drawGrooveOutline(w, h);
  // Final design: each coil's card under the front edge of its pattern
  const specsOn = currentView === 'unroll' && !anim && state.unroll > 0.99;
  specsBox.hidden = !specsOn;
  if (specsOn) {                                          // one row, under the lowest front edge
    const els = [...specsBox.children];
    const at = els.map((el) => toScreen([UNROLL_X[el.dataset.coil], FLOOR_Y + 4, Math.PI * R_OUT[el.dataset.coil] + 12], w, h));
    const top = Math.min(Math.max(...at.map((p) => p[1])) + 16, h - 72 - Math.max(...els.map((el) => el.offsetHeight)));
    els.forEach((el, i) => { el.style.left = `${at[i][0]}px`; el.style.top = `${top}px`; });
  }
  // part names
  const e = state.explode;
  labels.dsv.style.opacity = state.field ? 1 : 0;
  if (state.field) {
    const n = state.fieldMode === 'three' ? fieldAxes(state.field).nA : facingN;
    const up = new THREE.Vector3().crossVectors(n, new THREE.Vector3(1, 0, 0)).normalize();
    if (up.y < 0) up.negate();
    const [x, y] = toScreen(up.multiplyScalar(46).toArray(), w, h);
    labels.dsv.style.left = `${x}px`; labels.dsv.style.top = `${y - 14}px`;
  }
  const set = (k, p, a) => {
    labels[k].style.opacity = a;
    if (a <= 0) return;
    const [x, y] = toScreen(p, w, h);
    labels[k].style.left = `${x}px`; labels[k].style.top = `${y - 14}px`;
  };
  if (root.dataset.hero === '1') {                        // title and closing pages: the model alone
    for (const k of ['x', 'y', 'z', 'back', 'front']) set(k, [0, 0, 0], 0);
    return;
  }
  if (state.unroll > 0.35) {
    const A = Math.min(1, (state.unroll - 0.35) / 0.3);
    for (const k of ['x', 'y', 'z']) set(k, [UNROLL_X[k], FLOOR_Y + 4, -330], A);
    set('back', [0, 0, 0], 0); set('front', [0, 0, 0], 0);
    return;
  }
  if (state.plates > 0.35) {
    const A = Math.min(1, (state.plates - 0.35) / 0.3);
    for (const k of ['x', 'y', 'z']) set(k, [300 + 175, FLOOR + 6, { x: ROW, y: 0, z: -ROW }[k]], A * (groups[k]?.visible ? 1 : 0));
    for (const k of ['back', 'front']) if (ringPlatePose[k]) set(k, ringPlatePose[k].pos.clone().setY(FLOOR + 30).toArray(), A); else set(k, [0, 0, 0], 0);
    return;
  }
  if (state.rows > 0.35) {
    const A = Math.min(1, (state.rows - 0.35) / 0.3);
    for (const k of ['x', 'y', 'z']) set(k, [-L / 2 - GAP * state.split + 40, R_OUT[k] + 18, groups[k].position.z], A * (groups[k].visible ? 1 : 0));
    set('back', [0, 0, 0], 0); set('front', [0, 0, 0], 0);
    return;
  }
  const o = { z: groups.z?.position.x ?? 0, y: groups.y?.position.x ?? 0, x: groups.x?.position.x ?? 0 };
  const A = e > 0.35 ? Math.min(1, (e - 0.35) / 0.3) : 0;
  for (const k of ['x', 'y', 'z']) {                      // the coil views name the Litz wire each coil takes
    const t = currentView === 'coils' && WIRE_LEN[k] ? `${k.toUpperCase()} · ≈ ${Math.round(WIRE_LEN[k])} m Litz` : TEXT[k][0];
    if (labels[k].textContent !== t) labels[k].textContent = t;
  }
  set('z', [o.z - L / 2 + 70, 107 + 22, 0], A * (groups.z?.visible ? 1 : 0));
  set('y', [(o.z + L / 2 + o.y + L / 2) / 2, 101 + 22, 0], A * (groups.y?.visible ? 1 : 0));
  set('x', [(o.y + L / 2 + o.x + L / 2) / 2, 95 + 22, 0], A * (groups.x?.visible ? 1 : 0));
  set('back', [L / 2 + 5 + (groups.back?.position.x ?? 0), 142, 0], A * (groups.back?.visible ? 1 : 0));
  set('front', [-L / 2 - 5 + (groups.front?.position.x ?? 0), 142, 0], A * (groups.front?.visible ? 1 : 0));
}

function showFieldLegend() {
  const row = document.getElementById('legend');
  const a = state.field;
  row.hidden = !a || !FIELD.coils[a];
  if (row.hidden) return;
  const c = FIELD.coils[a].info;
  const dev = state.fieldQty === 'dev';
  const e = c.edge_field_uT_per_A;
  document.getElementById('legMin').textContent = dev ? '−1 %' : `−${e.toFixed(0)} µT`;
  document.getElementById('legMid').textContent = dev ? '0' : '0';
  document.getElementById('legMax').textContent = dev ? '+1 %' : `+${e.toFixed(0)} µT`;
  document.getElementById('legWhat').textContent = dev ? 'Deviation from the ideal linear gradient, in % of the field at the edge of the region; lines every 0.1 %'
    : 'Bz per ampere; the scale ends at the edge of the imaging region';
  document.getElementById('legEff').textContent = `${a.toUpperCase()} coil: ${Math.abs(c.efficiency_mT_per_m_per_A).toFixed(2)} mT/m/A`;
  document.getElementById('legLin').textContent = `${c.max_dev_pct.toFixed(2)} % max. deviation over Ø ${fieldInfo.dsv_mm} mm`;
  const I = +document.getElementById('amps').value, G = Math.abs(c.efficiency_mT_per_m_per_A) * I;      // mT/m = uT/mm
  document.getElementById('ampsVal').textContent = `${I.toFixed(1)} A`;
  document.getElementById('legAmps').textContent = `At ${I.toFixed(1)} A: ${G.toFixed(2)} mT/m · ${(42.58 * G).toFixed(0)} Hz/mm · `
    + `${(42.58 * G * fieldInfo.dsv_mm / 1000).toFixed(1)} kHz across Ø ${fieldInfo.dsv_mm} mm`;
}

// ---- picking --------------------------------------------------------------------------------------------------------
const info = document.getElementById('info');
const ray = new THREE.Raycaster();
let selected = null;
function select(k) {
  if (selected) partMaterials[selected].emissive.setHex(0x000000);
  selected = k;
  if (k) {
    partMaterials[k].emissive.copy(new THREE.Color(look === 'pla' ? ACCENT : COLOR[k])).multiplyScalar(look === 'pla' ? 0.12 : 0.22);
    info.querySelector('i').style.setProperty('--c', look === 'pla' ? ACCENT : COLOR[k]);
    info.querySelector('span').textContent = TEXT[k][0];
    info.querySelector('p').textContent = TEXT[k][1];
  }
  info.hidden = !k;
  request();
}
let down = null;
canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; anim = null; dissolve.enabled = false; });
canvas.addEventListener('pointerup', (e) => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const vis = (m) => { for (let o = m; o; o = o.parent) if (!o.visible) return false; return true; };
  const hits = ray.intersectObjects(pickable.filter(vis), false).filter((h) => !clipped(h.point));
  const k = hits.length ? hits[0].object.userData.part : null;
  select(k === selected ? null : k);
});

// ---- controls -------------------------------------------------------------------------------------------------------
const bar = document.getElementById('bar');
const SHORT = { 'Coil simulation': 'Simulation', Optimization: 'Optimize' };   // narrow screens
for (const [title, views] of CHAPTERS) {
  const g = document.createElement('div');
  g.className = 'chapter';
  g.dataset.views = views.join(',');
  const one = views.length === 1;                            // Title, Thank you: the view itself stands for the chapter
  if (!one) g.innerHTML = `<button class="ch" data-view="${views[0]}"><span class="full">${title}</span><span class="short">${SHORT[title] ?? title}</span></button>`;
  const box = document.createElement('div');
  box.className = one ? '' : 'views';
  box.style.display = one ? 'flex' : '';
  for (const v of views) {
    const b = document.createElement('button');
    b.className = 'v';
    b.dataset.view = v;
    b.textContent = VIEW_NAMES[v];
    box.appendChild(b);
  }
  g.appendChild(box);
  bar.appendChild(g);
}
bar.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  goTo(b.dataset.view, false, 1100, true);
  b.blur();
});
explodeInput.addEventListener('input', () => { anim = null; state.explode = +explodeInput.value; clearPreset(); applyState(); });
cutInput.addEventListener('input', () => { anim = null; state.cut = +cutInput.value; clearPreset(); applyState(); });
for (const el of [explodeInput, cutInput]) el.addEventListener('change', () => el.blur());
function seg(id, fn) {
  document.getElementById(id).addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { fn(b.dataset.v); b.blur(); } });
}
seg('section', (v) => { state.field = null; state.section = v; state.cutN = [0, 0, 1]; state.cutC = 0; clearPreset(); applyState(); });
seg('field', (v) => {
  if (v === 'off') { state.field = null; state.section = 'off'; clearPreset(); applyState(); return; }
  state.field = v; clearPreset(); applyState();
});
document.getElementById('amps').addEventListener('input', showFieldLegend);
document.getElementById('amps').addEventListener('change', (e) => e.target.blur());
seg('fmode', (v) => { state.fieldMode = v; clearPreset(); applyState(); });
seg('fqty', (v) => { state.fieldQty = v; clearPreset(); applyState(); });
function setShown(k, on) {
  shown[k] = on;
  document.querySelector(`.chip[data-k="${k}"]`).setAttribute('aria-pressed', String(on));
  applyState();
}
document.getElementById('chips').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  setShown(b.dataset.k, b.getAttribute('aria-pressed') !== 'true');
  b.blur();
});
function clearPreset() { showMedia(null); currentView = null; for (const b of document.querySelectorAll('#bar button.v')) b.setAttribute('aria-pressed', 'false'); }

// Arrow keys step through the views in the order of the talk, or go to the deck when the viewer sits in a slide.
const ownKeys = params.has('keys') ? params.get('keys') === 'views' : window.parent === window;
let lastIndex = 0;
function stepView(d) {
  let i = currentView ? ORDER.indexOf(currentView) : lastIndex;
  if (i < 0 && currentView) {                             // a view off the talk list: continue from its place in the bar
    const at = ALL_VIEWS.indexOf(currentView);
    const later = ORDER.map((v, k) => [ALL_VIEWS.indexOf(v), k]).filter(([a]) => (d > 0 ? a > at : a < at));
    i = later.length ? (d > 0 ? later[0][1] : later.at(-1)[1]) - d : lastIndex;
  }
  lastIndex = (Math.max(-1, i) + d + ORDER.length) % ORDER.length;
  goTo(ORDER[lastIndex], false, 1000, true);
}
const FORWARD = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', ' ', 'Home', 'End', 'Escape', 'f', 'F']);
// full screen: the button, or F
const fsBtn = document.getElementById('fs');
function toggleFullscreen() {
  if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  else { const el = document.documentElement; (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el)?.catch?.(() => {}); }
}
fsBtn.addEventListener('click', () => { toggleFullscreen(); fsBtn.blur(); });
for (const ev of ['fullscreenchange', 'webkitfullscreenchange'])
  document.addEventListener(ev, () => root.classList.toggle('is-fs', !!(document.fullscreenElement || document.webkitFullscreenElement)));
window.addEventListener('keydown', (e) => {
  if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
  if ((e.key === 'f' || e.key === 'F') && !e.metaKey && !e.ctrlKey && !e.altKey) { toggleFullscreen(); e.preventDefault(); return; }
  if (ownKeys) {
    const d = { ArrowRight: 1, PageDown: 1, ' ': 1, ArrowLeft: -1, PageUp: -1 }[e.key];
    if (d) { stepView(d); e.preventDefault(); }
    return;
  }
  if (window.parent === window || !FORWARD.has(e.key)) return;
  if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
  window.parent.postMessage({ type: 'viewer-key', key: e.key, code: e.code, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey,
    altKey: e.altKey, metaKey: e.metaKey }, '*');
  e.preventDefault();
});
window.addEventListener('message', (e) => {
  const d = e.data;
  if (!d || d.type !== 'viewer') return;
  if (d.view) goTo(d.view, !!d.instant);
  if (typeof d.explode === 'number') { anim = null; state.explode = d.explode; applyState(); }
  if (typeof d.spin === 'boolean') { spin = d.spin; request(); }
});

// ---- tour: left alone, the page shows the views in the order of the talk; any input hands control back -------------
const TOUR = ORDER;
const TOUR_HOLD = 5500, IDLE_BEFORE_TOUR = 25000;
const tourWanted = params.has('tour') ? params.get('tour') === '1' : window.parent === window;
let touring = false, tourStep = 0, tourTimer = null, idleTimer = null;
function tourNext() {
  if (!touring) return;
  goTo(TOUR[tourStep++ % TOUR.length], false, 1800);
  tourTimer = setTimeout(tourNext, TOUR_HOLD);
}
function startTour() { if (touring || !tourWanted) return; touring = true; tourNext(); }
function userActive() {
  if (touring) { touring = false; clearTimeout(tourTimer); }
  clearTimeout(idleTimer);
  if (tourWanted) idleTimer = setTimeout(startTour, IDLE_BEFORE_TOUR);
}
for (const ev of ['pointerdown', 'wheel', 'keydown']) window.addEventListener(ev, userActive, { capture: true, passive: true });

// ---- render loop: draw only when something changes ------------------------------------------------------------------
let needs = true, spin = params.get('spin') === '1', onScreen = true;
function request() { needs = true; }
controls.addEventListener('change', request);
controls.addEventListener('start', () => { anim = null; dissolve.enabled = false; viewSpin = false; });
new IntersectionObserver((es) => { onScreen = es[0].isIntersecting; request(); }).observe(canvas);
document.addEventListener('visibilitychange', request);
let slowFrames = 0, lastT = 0, quality = 0;
function watchSpeed(now, busy) {          // slow graphics: drop the ambient occlusion first, then the pixel ratio
  const dt = now - lastT;
  lastT = now;
  if (!busy || dt > 500) { slowFrames = 0; return; }
  slowFrames = dt > 42 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
  if (slowFrames > 45 && quality < 2) {
    quality++;
    slowFrames = 0;
    if (quality === 1) { aoWanted = false; gtao.enabled = false; }
    if (quality === 2) { renderer.setPixelRatio(1); resize(); }
    console.info('viewer: lowered quality to step', quality);
  }
}
function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(w, h);
  const changed = Math.abs(camera.aspect - w / h) > 1e-3;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  fitHint();
  // a new shape (full screen, another projector): frame the view on show again for it
  if (changed && currentView && !anim) { clearTimeout(resize.t); resize.t = setTimeout(() => { if (currentView && !anim) goTo(currentView, true); }, 120); }
  request();
}
new ResizeObserver(resize).observe(canvas);
stageReady = true;                                        // resize() and the quality steps exist from here on

function applyShift() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (Math.abs(state.shiftX) < 1e-4) { if (camera.view && camera.view.enabled) camera.clearViewOffset(); return; }
  camera.setViewOffset(w, h, -state.shiftX * w, 0, w, h);
}
// The key hint in the bottom left corner gives way when the bar (wider with a chapter open) would run into it
function fitHint() {
  const hint = document.querySelector('.hint');
  if (!hint) return;
  hint.style.visibility = '';
  const hb = hint.getBoundingClientRect(), bb = bar.getBoundingClientRect();
  if (hb.width && bb.width && hb.right > bb.left - 12) hint.style.visibility = 'hidden';
}
// Ring lock and Assembly pages: little loops on the groups' positions along the bore (applyState puts them back)
const smooth01 = (a, b, t) => THREE.MathUtils.smootherstep(t, a, b);
function stepLoops() {
  if (state.ringAnim && groups.back) {                    // 7 s: on, off 70 mm, on
    const t = (loopT % 7) / 7;
    const out = smooth01(0.15, 0.4, t) - smooth01(0.6, 0.85, t);
    groups.back.position.x = 70 * out;
  }
  if (state.assemble) {                                   // 6 s: X alone, Y over it, Z over both, the rings on, a pause
    const T = 6, t = (loopT % T) / T;
    const round = Math.floor(loopT / T);
    if (round !== loopRound) {                            // a new round: dissolve back to the start
      loopRound = round;
      snapshot(); dissolve.uniforms.uMix.value = 1; dissolve.enabled = true; loopFade = 1;
    }
    const y = 1 - smooth01(0.06, 0.3, t), z = 1 - smooth01(0.3, 0.54, t), r = 1 - smooth01(0.58, 0.74, t);
    if (groups.x) groups.x.position.x = 0;
    if (groups.y) groups.y.position.x = 620 * y;
    if (groups.z) groups.z.position.x = 1240 * z;
    if (groups.back) { groups.back.position.x = 260 * r + 1240 * z; groups.back.visible = shown.rings; }
    if (groups.front) { groups.front.position.x = -260 * r; groups.front.visible = shown.rings; }
    if (assemblyCam) {                                    // the camera closes in on the finished coil
      const k = smooth01(0.42, 0.82, t);
      controls.target.lerpVectors(assemblyCam.t0, assemblyCam.t1, k);
      camera.position.lerpVectors(assemblyCam.c0, assemblyCam.c1, k);
    }
  }
  if (loopFade > 0) {
    loopFade = Math.max(0, loopFade - 1 / 30);
    dissolve.uniforms.uMix.value = loopFade;
    dissolve.enabled = loopFade > 0.001;
  }
}
let loopFade = 0, loopRound = 0, assemblyCam = null;
function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden || !onScreen) return;
  if (anim) stepAnim(now);
  controls.autoRotate = spin && !anim;
  const dtS = Math.min(0.1, (now - (frame.last ?? now)) / 1000);
  frame.last = now;
  if (viewSpin && !anim) { heroRoll += dtS * 0.32; setRoll(heroRoll); request(); }
  if ((state.ringAnim || state.assemble) && !anim) { loopT += dtS; stepLoops(); request(); }
  if (state.sweep && GROOVE && !anim) {                   // groove page: the cut travels along the wire, outer groove to bore and back
    grooveT += dtS;
    const u = 0.5 - 0.5 * Math.cos(grooveT * Math.PI / 3);  // 6 s there and back, resting at both ends
    const c = GROOVE.s0 + (GROOVE.s1 - GROOVE.s0) * u;
    const step = GROOVE.follow.clone().multiplyScalar(c - state.cutC);   // the camera travels with the cut: the section keeps its size
    camera.position.add(step); controls.target.add(step);
    state.cutC = c;
    clipHalf(GROOVE.nW, state.cutC);
    placeSectionCaps();
    request();
  }
  const moved = controls.update();
  const camDist = camera.position.distanceTo(controls.target);
  const near = THREE.MathUtils.clamp(camDist * 0.25, 1.5, 10);           // close-ups need a near plane close in
  if (Math.abs(near - camera.near) > 0.05) { camera.near = near; camera.updateProjectionMatrix(); }
  watchSpeed(now, !!(moved || anim || controls.autoRotate));
  if (needs || moved || anim || controls.autoRotate) {
    if (state.field && state.fieldMode === 'facing') updateField();        // the profile turns with the view
    applyShift();
    composer.render();
    placeLabels();
    needs = false;
  }
}

// ---- start ----------------------------------------------------------------------------------------------------------
build().then(async () => {
  const hidden = [];
  scene.traverse((o) => { if (o.isMesh && !o.visible) { hidden.push(o); o.visible = true; } });
  try { await renderer.compileAsync(scene, camera); } catch (e) { /* compile on first use */ }
  for (const o of hidden) o.visible = false;
  document.getElementById('loading').hidden = true;
  const show = params.get('show');
  if (show) {
    const want = new Set(show.split(','));
    for (const k of ['x', 'y', 'z', 'rings', 'wires']) { shown[k] = want.has(k); document.querySelector(`.chip[data-k="${k}"]`).setAttribute('aria-pressed', String(shown[k])); }
  }
  applyTheme(theme);
  fillHero();
  resize();
  goTo(VIEWS[params.get('view')] ? params.get('view') : 'intro', true);
  requestAnimationFrame(frame);
  setTimeout(() => { resize(); request(); }, 300);
  if (tourWanted) idleTimer = setTimeout(startTour, params.get('tour') === '1' ? 2500 : IDLE_BEFORE_TOUR);
  window.viewer = { goTo, state, applyState, camera, controls, VIEWS, request, renderer, scene, gtao, partMaterials, wireMaterials,
    FIELD, fieldPlanes, applyTheme, key, fill, rim, rim2, finish, startTour };
}).catch((err) => {
  console.error(err);
  loadText.textContent = `Could not load the model: ${err.message}`;
  loadText.className = 'error';
});
