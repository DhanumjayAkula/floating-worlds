// V2: swap the painted depth-relief islands for real 3D models (Tripo H3.1 GLBs).
// The world (sky, clouds, camera flights, dive) comes from app.js; this file only
// waits for it, lights the scene for PBR meshes and drops a model into each island group.
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function world() {
  for (;;) {
    const w = window.__world;
    if (w && w.scene && w.ISLANDS && w.ISLANDS[0].group) return w;
    await sleep(50);
  }
}

const W = await world();
const scene = W.scene;
const URLS = window.__GLB || {};
const FIT = 0.97;            // how much of the old painted island's footprint the model fills
const EMIT = 0.5;            // keeps the painted look: half the colour is self-lit, half comes from the lights

// lights: cool sky from above, warm key from the camera side, hot rim from the low sun behind
const hemi = new THREE.HemisphereLight(0x9fb2d6, 0x2a1a10, 1.0);
const key = new THREE.DirectionalLight(0xffd6b0, 1.5);
key.position.set(-350, 520, 800);
const rim = new THREE.DirectionalLight(0xff9a50, 2.4);
rim.position.set(520, 70, -880);
scene.add(hemi, key, key.target, rim, rim.target);
scene.fog = new THREE.Fog(0x1b2232, 420, 2900);

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

// loading bar: app.js fills 0-30%, the models and frames fill the rest
const bar = document.getElementById('bar');
let need = 0, have = 0;
const jobs = [];
const tick1 = () => { have++; if (bar) bar.style.transform = `scaleX(${.3 + .7 * have / Math.max(1, need)})`; };
const track = p => { need++; const q = p.then(v => { tick1(); return v; }, e => { tick1(); throw e; }); jobs.push(q.catch(() => {})); return q; };
const mats = [], turners = [];
const TURN = window.__turn3d ?? 0.32;   // ~18° turn when an island is clicked

function prepare(root, isl) {
  const g = isl.grade || [0, 1, 1, 0];   // same colour grade app.js gives each painted island: [cool, saturation, brightness, contrast]
  root.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = false;
    const m = o.material;
    // app.js works in display space (no colour management), so textures must not be decoded
    for (const k of ['map', 'emissiveMap']) if (m[k]) { m[k].colorSpace = THREE.NoColorSpace; m[k].needsUpdate = true; }
    if (m.map) { m.emissiveMap = m.map; m.emissive = new THREE.Color(1, 1, 1); m.emissiveIntensity = EMIT; }
    m.envMapIntensity = 0;
    grade(m, isl);
  });
}

function grade(m, isl) {
    const g = isl.grade || [0, 1, 1, 0];
    m.onBeforeCompile = sh => {
      sh.uniforms.uGrade = {value: new THREE.Vector4(g[0] * 0.8, g[1], g[2], g[3])};
      sh.fragmentShader = sh.fragmentShader
        .replace('void main() {', 'uniform vec4 uGrade;\nvoid main() {')
        .replace('#include <fog_fragment>', `{
          vec3 c = clamp(gl_FragColor.rgb, 0., 1.); float l = dot(c, vec3(.299,.587,.114));
          float keep = smoothstep(.16,.42, c.r - max(c.g,c.b));
          c = mix(c, l*vec3(.72,.86,1.12), uGrade.x*(1.-keep));
          l = dot(c, vec3(.299,.587,.114)); c = mix(vec3(l), c, uGrade.y) * uGrade.z;
          c = clamp(c, 0., 1.); c = mix(c, c*c*(3.-2.*c), uGrade.w); gl_FragColor.rgb = c; }
        #include <fog_fragment>`);
    };
    m.customProgramCacheKey = () => 'v2grade' + isl.id + m.type;
    m.needsUpdate = true;
    mats.push(m);
}

function place(isl, gltf) {
  const root = gltf.scene;
  prepare(root, isl);
  const holder = new THREE.Group(), tilt = new THREE.Group();
  tilt.add(root); holder.add(tilt);
  tilt.rotation.x = (window.__GLB_TILT || {})[isl.id] || 0;   // tip the top toward the camera
  root.rotation.y = Math.PI * ((window.__GLB_YAW || {})[isl.id] ?? 1);   // model front faces the camera (+Z)
  holder.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(holder);
  const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
  root.position.sub(ctr);
  holder.scale.setScalar(Math.min(isl.W * FIT / size.x, isl.H * FIT / size.y));
  // hide the painted relief, its effects and the parked car; keep the invisible click target
  for (const c of isl.group.children) if (c.userData.i === undefined) c.visible = false;
  holder.name = 'model3d';
  isl.group.add(holder);
  turners.push([isl, tilt]);
  window.__glbOn = true;
}

// V3: an island listed in window.__SPRITE is drawn from turntable video frames.
// The card always faces the camera; idle sway and the click turn pick the frame instead.
const SPR = window.__SPRITE || {}, sprites = [];
const texLoader = new THREE.TextureLoader();
async function makeSprite(isl, cfg) {
  for (const c of isl.group.children) if (c.userData.i === undefined) c.visible = false;
  const name = i => cfg.dir + String(i).padStart(3, '0') + '.webp';
  const texs = await Promise.all([...Array(cfg.n)].map((_, i) => track(texLoader.loadAsync(name(i)))));
  for (const t of texs) { t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4; }
  const mat = new THREE.MeshBasicMaterial({map: texs[0], alphaTest: 0.5, alphaToCoverage: true});
  grade(mat, isl);
  const size = Math.min(isl.W * FIT / cfg.fillW, isl.H * FIT / cfg.fill);   // fill = island share of the frame
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
  mesh.position.y = (cfg.dy || 0) * size;
  const holder = new THREE.Group();
  holder.add(mesh); holder.name = 'sprite';
  isl.group.add(holder);
  sprites.push({isl, cfg, mat, holder, texs});
  window.__glbOn = true;
}
const spriteJobs = W.ISLANDS.filter(isl => SPR[isl.id]).map(isl => makeSprite(isl, SPR[isl.id]).catch(e => console.warn('[V3] sprite failed', isl.id, e)));

const placeJobs = [];
for (const isl of W.ISLANDS) {
  if (SPR[isl.id]) continue;
  const url = URLS[isl.id];
  if (!url) continue;
  // old 2D plane art is only a tiny placeholder now: hide it until the model arrives
  for (const c of isl.group.children) if (c.userData.i === undefined) c.visible = false;
  placeJobs.push(track(loader.loadAsync(url)).then(g => place(isl, g), e => console.warn('[V2] model failed', isl.id, e)));
}
// everything placed -> let the loader fade out
Promise.all([...spriteJobs, ...placeJobs]).then(() => window.__assetsDone && window.__assetsDone());

// follow the Look panel so brightness and sun sliders still work
(function tick() {
  const L = W.LOOK || {};
  hemi.intensity = 1.0 * (L.fill ?? 1);
  key.intensity = 1.5 * (L.sun ?? 1);
  rim.intensity = 2.4 * (L.sun ?? 1) * (L.rim ?? 1);
  const S = W.S;
  for (const sp of sprites) {
    const {isl, cfg, mat, holder, texs} = sp;
    const sway = isl.group.rotation.y - (isl.rotY || 0);
    holder.rotation.y = -sway;                       // keep the card square to the camera
    const i = W.ISLANDS.indexOf(isl);
    const k = window.__turnPreview === isl.id ? 1 : (S.diving && S.diveI === i) ? Math.min(1, (S.diveT || 0) / 0.9) : 0;
    const e = k * k * (3 - 2 * k);
    sp.turn = (sp.turn ?? 0) + ((k ? e : 0) - (sp.turn ?? 0)) * (k ? 1 : 0.03);
    const deg = cfg.rest - sway * 180 / Math.PI * (cfg.swayGain ?? 1) + cfg.turnDeg * sp.turn;
    const f = Math.max(0, Math.min(cfg.n - 1, Math.round(deg / cfg.deg * (cfg.n - 1))));
    if (mat.map !== texs[f]) { mat.map = texs[f]; }
  }
  for (const [isl, t] of turners) {
    const i = W.ISLANDS.indexOf(isl);
    const on = S.diving && S.diveI === i;
    const k = window.__turnPreview === isl.id ? 1 : on ? Math.min(1, (S.diveT || 0) / 0.9) : 0;
    const target = ((window.__TURN3D || {})[isl.id] ?? TURN) * k * k * (3 - 2 * k);
    t.rotation.y += ((k ? target : 0) - t.rotation.y) * (k ? 1 : 0.03);
  }
  requestAnimationFrame(tick);
})();
