// The courtyard on the front page. It opens the same project file as Cota does, with Cota's own code for reading it.
import * as THREE from 'three';
import { OrbitControls } from './app/vendor/OrbitControls.js';
import { readProject } from './app/store.js';
import { importFile, loadObject } from './app/importers.js';

const $ = id => document.getElementById(id), box = $('scene'), still = matchMedia('(prefers-reduced-motion: reduce)').matches, small = Math.min(innerWidth, innerHeight) < 600;
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });   // throws without WebGL: the picture stays
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15;
box.append(renderer.domElement);
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(42, 1, .05, 200), look = new THREE.Vector3(4.6, 3.4, .7); cam.up.set(0, 0, 1);
const ctl = new OrbitControls(cam, renderer.domElement);
Object.assign(ctl, { enableZoom: false, enablePan: false, enableDamping: true, dampingFactor: .06, minPolarAngle: .35, maxPolarAngle: 1.52, autoRotateSpeed: .35 });
renderer.domElement.style.touchAction = 'pan-y';   // a finger still scrolls the page; sideways turns the courtyard

/* evening sky, dark ground */
scene.fog = new THREE.Fog(0x12262b, 16, 46);
scene.add(new THREE.Mesh(new THREE.SphereGeometry(90, 32, 24).rotateX(Math.PI / 2), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: 'varying vec3 p;void main(){vec3 d=normalize(p);float h=clamp(d.z,0.,1.),w=pow(max(0.,dot(normalize(vec2(d.x,d.y)),normalize(vec2(-.75,.66)))),3.);vec3 c=mix(vec3(.075,.165,.195),vec3(.02,.055,.08),smoothstep(0.,.7,h));c+=vec3(.50,.23,.07)*w*exp(-h*7.)*.75;if(d.z<0.)c=mix(c,vec3(.026,.062,.072),1.-smoothstep(-.3,.0,d.z));gl_FragColor=vec4(c,1.);}' })));
const floor = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), new THREE.ShaderMaterial({ transparent: true, depthWrite: false,
  vertexShader: 'varying vec3 w;void main(){w=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: 'varying vec3 w;float g(float s){vec2 q=w.xy/s,f=fwidth(q);vec2 l=abs(fract(q-.5)-.5)/f;return 1.-min(min(l.x,l.y),1.);}void main(){float a=max(g(1.)*.10,g(5.)*.2)*(1.-smoothstep(6.,26.,length(w.xy-vec2(4.5,3.4))));gl_FragColor=vec4(.55,.78,.78,a);}' }));
floor.position.z = -.16; scene.add(floor);
scene.add(new THREE.HemisphereLight(0x9cc4d6, 0x33291f, .95)); { const moon = new THREE.DirectionalLight(0xbfd8e8, .7); moon.position.set(-4, -6, 9); scene.add(moon); }

/* what the steps bring in, each from 0 to 1 */
const now = { ground: 0, scans: 0, objects: 0, light: 0 }, want = { ...now }, STEPS = {
  measure: { ground: 1, scans: 0, objects: 0, light: 0, from: [3.0, -8.2, 7.4], to: [3.7, 3.0, 0] },
  scan: { ground: .35, scans: 1, objects: 0, light: 0, from: [-3.4, -9.6, 6.2], to: [3.7, 3.4, .9] },
  place: { ground: 0, scans: 1, objects: 1, light: 1, from: [5.6, -10.2, 5.0], to: [3.7, 3.4, 1.1] } };
const lamps = [], clouds = new THREE.Group(), things = new THREE.Group(), survey = new THREE.Group(), shine = { uLamp: { value: Array.from({ length: 5 }, () => new THREE.Vector3(0, 0, -99)) }, uLight: { value: 0 }, uShow: { value: 0 }, uAlpha: { value: 1 }, uSize: { value: 10 } };
scene.add(clouds, things, survey);
const dots = new THREE.ShaderMaterial({ uniforms: shine, transparent: false, vertexColors: true,
  vertexShader: `uniform vec3 uLamp[5];uniform float uLight,uShow,uSize;varying vec3 c;varying float a;
    void main(){vec3 p=position;float d=length(p.xy),t=smoothstep(0.,1.,(uShow*18.-d)/3.);a=t;p.z+=(1.-t)*.5;
      vec3 k=pow(color,vec3(2.2));c=k*vec3(.44,.58,.64);for(int i=0;i<5;i++){vec3 v=p-uLamp[i];c+=k*vec3(1.,.60,.26)*uLight*2.5/(1.+dot(v,v)*.85);}
      c+=vec3(.95,.62,.2)*smoothstep(.0,.5,t)*(1.-t)*1.4;
      vec4 e=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*e;gl_PointSize=t<.02?0.:clamp(uSize/-e.z,1.,20.);}`,
  fragmentShader: `uniform float uAlpha;varying vec3 c;varying float a;void main(){if(length(gl_PointCoord-.5)>.5)discard;gl_FragColor=vec4(c,uAlpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    }` });

const ramp = t => { const s = [[.29, .12, .47], [.16, .38, .56], [.14, .62, .55], [.62, .82, .36], [.97, .88, .35]], q = Math.min(3.999, Math.max(0, t) * 4), i = q | 0; return s[i].map((v, k) => v + (s[i + 1][k] - v) * (q - i)); };
let mesh, wire, rays, spots;
function drawSurvey(P) {
  const pts = P.points.filter(p => p.g === 2).sort((a, b) => a.label - b.label).map(p => [p.x / 1000, p.y / 1000, p.z / 1000]), st = P.points.filter(p => p.g === 3).map(p => [p.x / 1000, p.y / 1000, p.z / 1000]);
  const lo = Math.min(...pts.map(p => p[2])), hi = Math.max(...pts.map(p => p[2])), idx = [], lines = [], beams = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) { const i = r * 6 + c; idx.push(i, i + 1, i + 7, i, i + 7, i + 6); }
  for (let i = 0; i < 30; i++) { if (i % 6 < 5) lines.push(pts[i], pts[i + 1]); if (i < 24) lines.push(pts[i], pts[i + 6]); if (i < 24 && i % 6 < 5) lines.push(pts[i], pts[i + 7]); }
  for (const s of st) for (const p of pts) beams.push(s, p);
  const up = p => [p[0], p[1], p[2] + .02], g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts.map(up).flat(), 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(pts.flatMap(p => ramp((p[2] - lo) / (hi - lo)).map(v => v ** 1.6)), 3)); g.setIndex(idx); g.computeVertexNormals();
  mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
  const lined = (list, color) => new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(list.map(up).flat(), 3)), new THREE.LineBasicMaterial({ color, transparent: true, depthWrite: false }));
  wire = lined(lines, 0xe8fbf6); rays = lined(beams, 0xf2a93b); rays.geometry.setDrawRange(0, 0);
  spots = new THREE.Group(); for (const [list, color, r] of [[pts, 0xffffff, .045], [st, 0xf2a93b, .1]]) for (const p of list) { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), new THREE.MeshBasicMaterial({ color, transparent: true })); m.position.set(...up(p)); spots.add(m); }
  survey.add(mesh, wire, rays, spots);
}
async function drawScans(P, files) {
  for (const m of P.scans) {
    const r = await importFile(files.get(m.id)), step = small ? 2 : 1, n = Math.floor(r.n / step), pos = new Float32Array(n * 3), s = [m.pose.x / 1000, m.pose.y / 1000, m.pose.z / 1000], col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { pos[3 * i + k] = r.pos[3 * i * step + k] + s[k]; col[3 * i + k] = r.col ? r.col[3 * i * step + k] : .7; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); const p = new THREE.Points(g, dots); p.frustumCulled = false; clouds.add(p);
  }
}
const glow = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,214,140,.95)'); g.addColorStop(.18, 'rgba(255,176,78,.42)'); g.addColorStop(.5, 'rgba(255,150,50,.1)'); g.addColorStop(1, 'rgba(255,140,40,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
function table(o) {   // the CAD file needs an 8 MB reader, so here the table is drawn from its size
  const g = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: 0x8a4a26, roughness: .7 }), add = (w, d, h, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), m); b.position.set(x, y, z); g.add(b); };
  const w = o.w / 1000, d = o.d / 1000, h = o.h / 1000; add(w, d, .05, 0, 0, h - .025); for (const i of [-1, 1]) for (const j of [-1, 1]) add(.08, .08, h - .05, i * (w / 2 - .08), j * (d / 2 - .08), (h - .05) / 2); return g;
}
async function drawObjects(P, files) {
  const models = new Map();
  for (const [i, o] of P.objects.entries()) {
    const g = new THREE.Group();
    if (/\.glb$/.test(o.source)) { if (!models.has(o.file)) models.set(o.file, await loadObject(files.get(o.file))); const m = models.get(o.file), inner = m.root.clone(), b = new THREE.Box3().setFromObject(inner), c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3()); inner.position.sub(new THREE.Vector3(c.x, b.min.y, c.z)); const turn = new THREE.Group(); turn.rotation.x = Math.PI / 2; turn.scale.set(o.w / 1000 / s.x, o.h / 1000 / s.y, o.d / 1000 / s.z); turn.add(inner); g.add(turn); } else g.add(table(o));
    g.position.set(o.x / 1000, o.y / 1000, o.z / 1000); g.rotation.z = o.yaw * Math.PI / 180; g.userData = { z: o.z / 1000, i }; things.add(g);
    if (/^Lantern/.test(o.name)) {
      const at = new THREE.Vector3(o.x / 1000, o.y / 1000, o.z / 1000 + 1.98), l = new THREE.PointLight(0xffa64d, 0, 9, 1.7), h = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, fog: false }));
      l.position.copy(at); h.position.copy(at); h.scale.setScalar(1.7); scene.add(l, h); shine.uLamp.value[lamps.length].copy(at); lamps.push({ l, h });
      g.traverse(m => { if (m.material?.emissive && m.material.emissive.r > .1) { m.material = m.material.clone(); m.material.emissiveIntensity = 0; (g.userData.glass ??= []).push(m.material); } });
    }
  }
}

/* ---------- moving ---------- */
let step = null, flight = null, touched = false, seen = true, last = 0, beam = 0;
const wide = () => box.clientWidth > 900;
function go(name, jump = false) {
  step = name; const s = STEPS[name]; for (const k in want) want[k] = s[k];
  document.querySelectorAll('[data-step]').forEach(b => b.setAttribute('aria-pressed', b.dataset.step === name)); $('caption').textContent = document.querySelector(`[data-step="${name}"]`).dataset.text; $('fade').hidden = name === 'measure';
  const far = wide() ? 1 : Math.min(2.3, Math.max(1.2, 1.15 / cam.aspect)), to = new THREE.Vector3(...s.to), from = new THREE.Vector3(...s.from).sub(to).multiplyScalar(far).add(to);
  if (jump || still) { cam.position.copy(from); look.copy(to); ctl.target.copy(to); if (still) { Object.assign(now, want); beam = 1; } } else flight = { a: cam.position.clone(), b: from, c: ctl.target.clone(), d: to, t: 0 };
}
function size() { const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); cam.aspect = w / h; if (wide()) cam.setViewOffset(w, h, -w * .17, 0, w, h); else cam.setViewOffset(w, h, 0, -h * .13, w, h); cam.updateProjectionMatrix(); shine.uSize.value = h * renderer.getPixelRatio() * (small ? .058 : .052); }
function frame(t) {
  requestAnimationFrame(frame); if (!seen || document.hidden) { last = t; return; } const dt = Math.min(.05, (t - last) / 1000); last = t;
  for (const [k, v] of [['ground', 1.6], ['scans', .5], ['objects', .75], ['light', .7]]) now[k] += Math.sign(want[k] - now[k]) * Math.min(Math.abs(want[k] - now[k]), v * dt);
  if (step === 'measure') beam = Math.min(1, beam + dt * .28); else beam = 1;
  if (flight) { flight.t = Math.min(1, flight.t + dt / 2.6); const e = 1 - Math.pow(1 - flight.t, 3); cam.position.lerpVectors(flight.a, flight.b, e); ctl.target.lerpVectors(flight.c, flight.d, e); if (flight.t === 1) flight = null; }
  ctl.autoRotate = !still && !flight && !touched; ctl.update(dt); draw();
}
function draw() {
  const shot = Math.floor(beam * 60), g = now.ground;
  survey.visible = g > .01; if (mesh) { mesh.material.opacity = .82 * g * Math.max(0, beam * 2 - 1); wire.material.opacity = .5 * g * Math.max(0, beam * 2 - 1); rays.geometry.setDrawRange(0, shot * 2); rays.material.opacity = .5 * g * (1 - .75 * Math.max(0, beam * 2 - 1)); spots.children.forEach((m, i) => { m.visible = i >= 30 || i < shot; m.material.opacity = Math.min(1, g * 2); }); }
  clouds.visible = now.scans > .001; shine.uShow.value = now.scans; shine.uLight.value = now.light;
  things.visible = now.objects > 0; things.children.forEach(o => { const k = Math.min(1, Math.max(0, now.objects * 2.4 - o.userData.i * .14)), e = 1 - Math.pow(1 - k, 3); o.visible = k > 0; o.position.z = o.userData.z + (1 - e) * 1.6; o.scale.setScalar(.6 + .4 * e); o.userData.glass?.forEach(m => m.emissiveIntensity = now.light * 3); });
  for (const { l, h } of lamps) { l.intensity = now.light * 7; h.material.opacity = now.light * .85; }
  renderer.render(scene, cam);
}
document.querySelectorAll('[data-step]').forEach(b => b.onclick = () => { tour.forEach(clearTimeout); touched = false; if (b.dataset.step === 'measure') beam = 0; go(b.dataset.step); });
$('alpha').oninput = () => { const v = +$('alpha').value / 100; shine.uAlpha.value = v; dots.transparent = v < 1; dots.depthWrite = v > .6; };
ctl.addEventListener('start', () => { touched = true; flight = null; tour.forEach(clearTimeout); });
new ResizeObserver(size).observe(box); new IntersectionObserver(e => { seen = e.at(-1).isIntersecting; }).observe(box);

let tour = [];
const answer = await fetch('./app/examples/courtyard.cota'); if (!answer.ok) throw Error('courtyard.cota: ' + answer.status);
const { project, scans } = await readProject(await answer.blob());
drawSurvey(project); await drawScans(project, scans); await drawObjects(project, scans);
size(); go(still ? 'place' : 'measure', true); $('hero').classList.add('live'); requestAnimationFrame(frame);
if (!still) tour = [setTimeout(() => go('scan'), 5200), setTimeout(() => go('place'), 10800)];
// For taking pictures: values as in STEPS, plus how far the laser has come.
window.courtyard = { pose(values, from, to) { tour.forEach(clearTimeout); step = null; flight = null; touched = true; seen = false; Object.assign(now, values); beam = values.beam ?? 1; cam.clearViewOffset(); cam.position.set(...from); cam.lookAt(...to); draw(); } };
