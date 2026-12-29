// The front page scene: a registrar's desk with the bound volumes behind it.
import { h, reduced } from './ui.js';
import { stage3d, webgl } from './scene.js';

export function desk() {
  const holder = h('div', { class: 'scene desk', role: 'img', 'aria-label': 'A registrar\'s writing desk with a lamp, ledgers, a clock and a shelf of bound volumes' });
  if (!webgl()) holder.classList.add('plain');
  else build(holder).catch(() => holder.classList.add('plain'));
  return holder;
}

async function build(holder) {
  const s = await stage3d(holder, { hdri: 'reading_room', background: 0x0f3d2e, exposure: 0.95, fov: 30 });
  const { THREE, scene, camera } = s;
  const [table, books, lamp, glass, clock, binder, shelf, floorMat] = await Promise.all([
    s.model('wooden_table_02'), s.model('book_encyclopedia_set_01'), s.model('desk_lamp_arm_01'), s.model('magnifying_glass_01'),
    s.model('mantel_clock_01'), s.model('binder_notebook'), s.model('wooden_bookshelf_worn'),
    s.material('herringbone_parquet', 3),
  ]);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(14, 8), new THREE.MeshStandardMaterial({ color: 0x1a5240, roughness: 0.92 }));
  wall.position.set(0, 4, -1.05);
  wall.receiveShadow = true;
  scene.add(floor, wall, table);

  const volumes = [...books.children];
  const volume = i => volumes[i % volumes.length].clone();
  // A row of ledgers standing at the back of the table.
  const place = (obj, x, y, z, ry = 0) => { obj.position.set(x, y, z); obj.rotation.y = ry; scene.add(obj); return obj; };
  let x = -0.14;
  for (let i = 0; i < 7; i++) {
    const b = volume(i);
    const w = new THREE.Box3().setFromObject(b).getSize(new THREE.Vector3()).x;
    place(b, x + w / 2, 0.8, -0.17);
    x += w + 0.002;
  }
  // Three lying flat, a little askew.
  let top = 0.8;
  for (const [i, turn] of [[12, 0.16], [13, -0.08], [16, 0.22]]) {
    const b = volume(i), w = new THREE.Box3().setFromObject(b).getSize(new THREE.Vector3()).x;
    b.position.set(0, 0, 0);
    b.rotation.set(0, 0, Math.PI / 2);
    const lie = new THREE.Group();
    lie.add(b);
    const box = new THREE.Box3().setFromObject(lie), c = box.getCenter(new THREE.Vector3());
    b.position.set(-c.x, -box.min.y, -c.z);
    place(lie, 0.33, top, 0.06, turn);
    top += w;
  }
  place(binder, -0.08, 0.803, 0.13, 0.1);
  place(lamp, -0.47, 0.8, -0.2, 0.75);
  place(clock, 0.31, top, 0.05, -0.2);
  glass.rotation.set(-Math.PI / 2, 0, 0.7);
  glass.position.set(0.13, 0.816, 0.24);
  scene.add(glass);

  // Shelves of volumes on either side of the desk.
  const fill = new THREE.Group();
  fill.add(shelf);
  for (const [row, y] of [0.12, 0.6, 1.08, 1.56].entries()) {
    let at = -0.6, i = row * 5;
    while (at < 0.56) {
      const b = volume(i++);
      const w = new THREE.Box3().setFromObject(b).getSize(new THREE.Vector3()).x;
      if (i % 9 === 0) { at += 0.12; continue; }
      b.position.set(at + w / 2, y, 0.1);
      b.scale.set(1, 1.15 + ((i * 7) % 5) * 0.04, 1.2);
      fill.add(b);
      at += w + 0.003;
    }
  }
  fill.position.set(0.98, 0, -0.74);
  scene.add(fill);
  const left = fill.clone();
  left.position.set(-1.06, 0, -0.74);
  scene.add(left);

  const sun = new THREE.DirectionalLight(0xfff1d6, 1.7);
  sun.position.set(2.2, 3.2, 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -2.2, right: 2.2, top: 2.6, bottom: -1.2 });
  sun.shadow.bias = -0.0004;
  sun.shadow.radius = 5;
  const bulb = new THREE.PointLight(0xffb866, 0.7, 2.2, 2);
  bulb.position.set(-0.2, 1.3, 0.02);
  scene.add(sun, bulb);

  let px = 0, py = 0, x0 = 0, y0 = 0;
  const born = performance.now();
  const target = new THREE.Vector3(-0.03, 1.04, -0.05);
  let wide = 2.6;
  const aim = now => {
    const k = reduced.matches ? 1 : Math.min(1, (now - born) / 2600);
    const ease = 1 - (1 - k) ** 3;
    x0 += (px - x0) * 0.06;
    y0 += (py - y0) * 0.06;
    const angle = 0.3 - 0.18 * ease + x0 * 0.12;
    const dist = wide * (1.18 - 0.18 * ease);
    camera.position.set(Math.sin(angle) * dist, 1.04 + dist * 0.29 - y0 * 0.12, Math.cos(angle) * dist);
    camera.lookAt(target);
    return k < 1 || Math.abs(px - x0) + Math.abs(py - y0) > 0.002;
  };
  s.onsize = c => { wide = Math.max(2.45, 0.78 / (Math.tan(c.fov * Math.PI / 360) * c.aspect)); };
  s.animate(aim);
  holder.addEventListener('pointermove', e => {
    const r = holder.getBoundingClientRect();
    px = (e.clientX - r.left) / r.width - 0.5;
    py = (e.clientY - r.top) / r.height - 0.5;
    s.draw();
  });
  s.start();
}
