// A 3D view of counts as towers of blocks: filled blocks are used seats, outlines are free ones.
// Falls back to a plain bar list without WebGL.
import { h, reduced } from './ui.js';

const webgl = () => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } };

function fallback(items) {
  const top = Math.max(1, ...items.map(i => i.max ?? i.value));
  return h('ul', { class: 'bars' }, items.map(i => h('li', null,
    h('button', { class: 'bar', type: 'button', onclick: i.onclick },
      h('b', null, i.label), h('i', null, h('u', { style: { width: `${i.value / top * 100}%` } })), h('span', null, i.note)))));
}

export function towers(items, { label, spin = true } = {}) {
  if (!items.length) return h('p', { class: 'empty' }, 'Nothing to show yet.');
  const readout = h('p', { class: 'readout', 'aria-live': 'polite' }, 'Drag to turn. Point at a tower for details.');
  const list = h('ul', { class: 'sr' }, items.map(i => h('li', null, i.onclick
    ? h('button', { type: 'button', onclick: i.onclick }, `${i.label}: ${i.note}`) : `${i.label}: ${i.note}`)));
  if (!webgl()) return fallback(items);
  const stage = h('div', { class: 'stage', role: 'img', 'aria-label': label });
  const wrap = h('div', { class: 'towers' }, stage, readout, list);
  build(stage, readout, items, spin).catch(() => wrap.replaceChildren(fallback(items)));
  return wrap;
}

async function build(stage, readout, items, spin) {
  const THREE = await import('../vendor/three.module.min.js');
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  stage.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 500);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8792a8, 2.1));
  const sun = new THREE.DirectionalLight(0xffffff, 1.7);
  sun.position.set(8, 18, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20 });
  scene.add(sun);

  const columns = Math.ceil(Math.sqrt(items.length * 2));
  const rows = Math.ceil(items.length / columns);
  const world = new THREE.Group();
  scene.add(world);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(columns * 2.3 + 1, 0.2, rows * 2.3 + 1), new THREE.MeshStandardMaterial({ color: 0xdfe3ea, roughness: 0.95 }));
  floor.position.y = -0.11;
  floor.receiveShadow = true;
  world.add(floor);

  // Each block stands for `unit` seats so very large courses stay readable.
  const top = Math.max(1, ...items.map(i => i.max ?? i.value));
  const unit = Math.ceil(top / 16);
  const box = new THREE.BoxGeometry(1.3, 0.34, 1.3);
  const edges = new THREE.EdgesGeometry(box);
  const solid = new THREE.MeshStandardMaterial({ color: 0xff5a2c, roughness: 0.55 });
  const full = new THREE.MeshStandardMaterial({ color: 0x17213a, roughness: 0.5 });
  const line = new THREE.LineBasicMaterial({ color: 0x8a93a8 });
  const groups = items.map((item, n) => {
    const g = new THREE.Group();
    g.position.set((n % columns - (columns - 1) / 2) * 2.3, 0, (Math.floor(n / columns) - (rows - 1) / 2) * 2.3);
    const used = Math.ceil(item.value / unit), total = Math.ceil((item.max ?? item.value) / unit);
    const blocks = [];
    for (let k = 0; k < Math.max(total, used); k++) {
      const block = k < used ? new THREE.Mesh(box, item.max && item.value >= item.max ? full : solid) : new THREE.LineSegments(edges, line);
      block.position.y = 0.2 + k * 0.42;
      block.castShadow = k < used;
      block.userData.n = n;
      g.add(block);
      blocks.push(block);
    }
    const tag = sprite(THREE, item.label);
    tag.position.set(0, 0.45 + Math.max(total, used) * 0.42, 0);
    g.add(tag);
    g.userData = { blocks, delay: n * 70 };
    world.add(g);
    return g;
  });

  const span = Math.max(columns * 2.3, 9), height = Math.ceil(top / unit) * 0.42 + 1;
  let angle = -0.55, tilt = 0.55, dragging = null, hover = -1, visible = true, frame = 0, born = 0, moved = 0;
  const place = () => {
    const dist = Math.max(span / (2 * Math.tan(0.262) * Math.min(1.5, camera.aspect)), height * 1.95) + span * 0.12;
    camera.position.set(Math.sin(angle) * Math.cos(tilt) * dist, Math.sin(tilt) * dist + height / 3, Math.cos(angle) * Math.cos(tilt) * dist);
    camera.lookAt(0, height / 3.2, 0);
  };
  const size = () => {
    const { clientWidth: w, clientHeight: hh } = stage;
    if (!w || !hh) return;
    renderer.setSize(w, hh);
    camera.aspect = w / hh;
    camera.updateProjectionMatrix();
    draw();
  };
  const draw = () => { place(); renderer.render(scene, camera); };
  const tick = now => {
    frame = 0;
    if (!stage.isConnected) { renderer.dispose(); resize.disconnect(); seen.disconnect(); return; }
    born ||= now;
    let settling = false;
    for (const g of groups) g.userData.blocks.forEach((b, k) => {
      const t = reduced.matches ? 1 : Math.max(0, Math.min(1, (now - born - g.userData.delay - k * 35) / 420));
      if (t < 1) settling = true;
      b.position.y = 0.2 + k * 0.42 + (1 - (1 - (1 - t) ** 3)) * 4;
      b.visible = t > 0;
    });
    for (const [n, g] of groups.entries()) g.position.y += ((n === hover ? 0.45 : 0) - g.position.y) * (reduced.matches ? 1 : 0.18);
    if (spin && !dragging && hover < 0 && !reduced.matches) angle += 0.0012;
    draw();
    if (visible && (!reduced.matches || settling)) run();
  };
  const run = () => { frame ||= requestAnimationFrame(tick); };

  const ray = new THREE.Raycaster();
  const pick = e => {
    const r = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
    const hit = ray.intersectObjects(groups.flatMap(g => g.userData.blocks.filter(b => b.isMesh)))[0];
    return hit ? hit.object.userData.n : -1;
  };
  const el = renderer.domElement;
  el.addEventListener('pointerdown', e => { dragging = { x: e.clientX, y: e.clientY }; moved = 0; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', e => {
    if (dragging) {
      moved += Math.abs(e.clientX - dragging.x) + Math.abs(e.clientY - dragging.y);
      angle -= (e.clientX - dragging.x) * 0.008;
      tilt = Math.max(0.2, Math.min(1.2, tilt + (e.clientY - dragging.y) * 0.005));
      dragging = { x: e.clientX, y: e.clientY };
    } else {
      const n = pick(e);
      if (n !== hover) {
        hover = n;
        el.style.cursor = n >= 0 && items[n].onclick ? 'pointer' : 'grab';
        if (n >= 0) readout.textContent = `${items[n].label}: ${items[n].note}${unit > 1 ? ` (one block is ${unit})` : ''}`;
      }
    }
    run();
  });
  el.addEventListener('pointerup', e => { dragging = null; if (moved < 6) { const n = pick(e); if (n >= 0) items[n].onclick?.(); } });
  el.addEventListener('pointerleave', () => { hover = -1; run(); });
  const resize = new ResizeObserver(size);
  resize.observe(stage);
  const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) run(); });
  seen.observe(stage);
  run();
}

function sprite(THREE, label) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 72;
  const x = c.getContext('2d');
  x.font = '700 40px Bahnschrift, "Arial Narrow", sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillStyle = '#111a2e';
  x.fillText(label.slice(0, 10), 128, 38);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  s.scale.set(2.1, 0.6, 1);
  return s;
}
