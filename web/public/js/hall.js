// A lecture room for one course: a desk for every seat. Taken desks carry a paper and a book,
// an oxblood paper marks attendance below the minimum, and free desks are bare.
import { h, reduced } from './ui.js';
import { stage3d, webgl } from './scene.js';

const MOST = 60; // Beyond this one desk stands for several seats.

function plan(seats) {
  return h('ol', { class: 'plan' }, seats.map((s, i) => h('li', { class: s ? s.flag ? 'low' : 'on' : '', title: s ? s.label : 'Free seat' }, i + 1)));
}

// taken: [{ label, flag, onclick }], in register order.
export function hall({ code, title, capacity, taken }) {
  const unit = Math.max(1, Math.ceil(capacity / MOST));
  const desks = Math.ceil(capacity / unit);
  const seats = Array.from({ length: desks }, (_, i) => taken[i * unit] || null);
  const readout = h('p', { class: 'readout', 'aria-live': 'polite' }, 'Point at a desk to see who sits there. Drag sideways to look around.');
  const holder = h('div', { class: 'scene hall', role: 'img', 'aria-label': `${code}: ${taken.length} of ${capacity} seats taken` });
  const wrap = h('figure', { class: 'room' }, holder, h('figcaption', null,
    h('p', { class: 'legend' }, h('i', { class: 'k-on' }), 'Taken', h('i', { class: 'k-low' }), 'Low attendance', h('i', { class: 'k-free' }), 'Free',
      unit > 1 ? h('span', null, ` One desk is ${unit} seats.`) : null), readout),
  h('ul', { class: 'sr' }, taken.map(t => h('li', null, t.onclick ? h('button', { type: 'button', onclick: t.onclick }, t.label) : t.label))));
  const flat = () => { holder.replaceWith(plan(seats)); readout.textContent = ''; };
  if (!webgl()) queueMicrotask(flat);
  else {
    // Fetch the models only once the room is close to the screen.
    const near = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      near.disconnect();
      build(holder, readout, seats, code, title).catch(flat);
    }, { rootMargin: '150px' });
    near.observe(holder);
  }
  return wrap;
}

function board(THREE, code, title) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 384;
  const x = c.getContext('2d');
  x.fillStyle = '#14231d';
  x.fillRect(0, 0, 1024, 384);
  // Wiped chalk dust.
  for (let i = 0; i < 2600; i++) { x.fillStyle = `rgba(230,235,225,${(i % 7) * 0.006})`; x.fillRect((i * 397) % 1024, (i * 211) % 384, 2 + (i % 60), 1); }
  x.fillStyle = '#eceadf';
  x.textAlign = 'center';
  x.font = '600 128px "EB Garamond", Georgia, serif';
  x.fillText(code, 512, 180);
  x.font = 'italic 54px "EB Garamond", Georgia, serif';
  x.fillText(title.length > 34 ? `${title.slice(0, 33)}...` : title, 512, 282);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map, roughness: 0.95 });
}

async function build(holder, readout, seats, code, title) {
  const s = await stage3d(holder, { background: 0xded6bd, exposure: 0.9, fov: 34 });
  const { THREE, scene, camera } = s;
  await document.fonts.load('600 40px "EB Garamond"').catch(() => {});
  const [desk, chair, books, floorMat, woodMat] = await Promise.all([
    s.model('SchoolDesk_01'), s.model('SchoolChair_01'), s.model('book_encyclopedia_set_01'),
    s.material('herringbone_parquet', 6), s.material('dark_wood', 2),
  ]);
  const n = seats.length;
  const cols = Math.min(10, Math.max(3, Math.ceil(Math.sqrt(n * 1.8))));
  const rows = Math.ceil(n / cols);
  const dx = 1.02, dz = 1.45, rise = 0.16;
  const width = cols * dx + 1.4, depth = rows * dz + 1.6;
  const front = -depth / 2;
  const at = i => {
    const r = Math.floor(i / cols), inRow = Math.min(cols, n - r * cols);
    return new THREE.Vector3((i % cols - (inRow - 1) / 2) * dx, r * rise, front + 1.7 + r * dz);
  };

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(width + 9, depth + 9), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  for (let r = 1; r < rows; r++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(width, r * rise, dz), woodMat);
    step.position.set(0, r * rise / 2, front + 1.7 + r * dz + 0.2);
    step.receiveShadow = step.castShadow = true;
    scene.add(step);
  }
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(width + 3, 4), new THREE.MeshStandardMaterial({ color: 0x1a5240, roughness: 0.9 }));
  wall.position.set(0, 2, front - 0.05);
  wall.receiveShadow = true;
  const bw = Math.min(width - 0.8, 3.1), bh = bw * 0.375;
  const frame = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.14, bh + 0.14, 0.06), woodMat);
  frame.position.set(0, 0.75 + bh / 2, front);
  const slate = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), board(THREE, code, title));
  slate.position.set(0, frame.position.y, front + 0.036);
  const ledge = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.14, 0.05, 0.12), woodMat);
  ledge.position.set(0, 0.72, front + 0.06);
  const dado = new THREE.Mesh(new THREE.BoxGeometry(width + 3, 0.6, 0.08), woodMat);
  dado.position.set(0, 0.3, front);
  scene.add(wall, frame, slate, ledge, dado);

  // One instanced mesh per model, so sixty desks cost two draw calls.
  const instance = (model, count) => {
    let source;
    model.updateMatrixWorld(true);
    model.traverse(o => { if (o.isMesh) source ||= o; });
    const geometry = source.geometry.clone().applyMatrix4(source.matrixWorld);
    const mesh = new THREE.InstancedMesh(geometry, source.material, count);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  const desks = instance(desk, n), chairs = instance(chair, n);
  const m = new THREE.Matrix4(), turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI), one = new THREE.Vector3(1, 1, 1);
  desk.updateMatrixWorld(true);
  // The writing surface sits below the rim, so measure it where the paper will lie.
  const deskTop = new THREE.Raycaster(new THREE.Vector3(0.05, 3, 0.02), new THREE.Vector3(0, -1, 0)).intersectObject(desk, true)[0]?.point.y ?? 0.75;
  seats.forEach((_, i) => {
    const p = at(i);
    desks.setMatrixAt(i, m.compose(p, turn, one));
    chairs.setMatrixAt(i, m.compose(new THREE.Vector3(p.x, p.y, p.z + 0.5), turn, one));
  });

  const book = books.children[0].clone();
  book.position.set(0, 0, 0);
  book.rotation.set(0, 0, Math.PI / 2);
  const lying = new THREE.Group();
  lying.add(book);
  const box = new THREE.Box3().setFromObject(lying), mid = box.getCenter(new THREE.Vector3());
  book.position.set(-mid.x, -box.min.y, -mid.z);
  const paper = new THREE.BoxGeometry(0.36, 0.006, 0.27);
  const white = new THREE.MeshStandardMaterial({ color: 0xf3efe2, roughness: 0.9 });
  const ox = new THREE.MeshStandardMaterial({ color: 0x9c2f27, roughness: 0.7 });
  const green = new THREE.MeshStandardMaterial({ color: 0x1c6b50, roughness: 0.7 });
  const brown = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 0.65 });
  const cover = new THREE.BoxGeometry(0.17, 0.03, 0.22);
  const papers = [];
  seats.forEach((seat, i) => {
    if (!seat) return;
    const p = at(i), skew = ((i * 37) % 11 - 5) / 40;
    const sheet = new THREE.Mesh(paper, seat.flag ? ox : white);
    sheet.position.set(p.x - 0.09, p.y + deskTop + 0.004, p.z + 0.02);
    sheet.rotation.y = skew;
    const volume = i % 3 ? new THREE.Mesh(cover, i % 2 ? green : brown) : lying.clone();
    volume.position.set(p.x + 0.18, p.y + deskTop + (i % 3 ? 0.016 : 0.001), p.z);
    volume.rotation.y = -skew * 2;
    sheet.castShadow = volume.castShadow = sheet.receiveShadow = true;
    sheet.userData.seat = i;
    papers.push(sheet);
    scene.add(sheet, volume);
  });
  const glow = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.018, 8, 40), new THREE.MeshBasicMaterial({ color: 0xb98a2e }));
  glow.rotation.x = -Math.PI / 2;
  glow.visible = false;
  scene.add(glow);

  const sun = new THREE.DirectionalLight(0xfff0d4, 2.2);
  sun.position.set(-width * 0.6, 7, depth * 0.35);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const reach = Math.max(width, depth) * 0.75;
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, far: 40 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);

  let angle = 0, want = 0, drag = null, fit = 8;
  const born = performance.now();
  s.onsize = c => {
    const half = Math.tan(c.fov * Math.PI / 360);
    fit = Math.max((width - 0.2) / 2 / (half * c.aspect) + depth * 0.26, depth * 1.16, 6.6);
  };
  s.animate(now => {
    const k = reduced.matches ? 1 : Math.min(1, (now - born) / 1800), ease = 1 - (1 - k) ** 3;
    angle += (want - angle) * (reduced.matches ? 1 : 0.1);
    const swing = angle + (1 - ease) * 0.45;
    const dist = fit * (1.2 - 0.2 * ease);
    camera.position.set(Math.sin(swing) * dist * 0.82, dist * 0.56 + 0.5, Math.cos(swing) * dist * 0.82);
    camera.lookAt(0, 0.72, -depth * 0.08);
    return k < 1 || Math.abs(want - angle) > 0.002;
  });

  const ray = new THREE.Raycaster(), ground = new THREE.Vector2();
  const pick = e => {
    const r = holder.getBoundingClientRect();
    ray.setFromCamera(ground.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
    const hit = ray.intersectObjects([desks, chairs, ...papers], false)[0];
    return hit ? hit.object.userData.seat ?? hit.instanceId : -1;
  };
  holder.addEventListener('pointerdown', e => { drag = { x: e.clientX, from: want, moved: 0 }; });
  holder.addEventListener('pointermove', e => {
    if (drag) {
      drag.moved = Math.max(drag.moved, Math.abs(e.clientX - drag.x));
      want = Math.max(-0.7, Math.min(0.7, drag.from - (e.clientX - drag.x) * 0.005));
    } else {
      const i = pick(e);
      glow.visible = i >= 0;
      if (i >= 0) {
        glow.position.copy(at(i)).add(new THREE.Vector3(0, 0.03, 0.25));
        readout.textContent = `Desk ${i + 1}: ${seats[i]?.label ?? 'free'}`;
      }
      holder.style.cursor = i >= 0 && seats[i]?.onclick ? 'pointer' : 'grab';
    }
    s.draw();
  });
  holder.addEventListener('pointerup', e => {
    if (drag && drag.moved < 6) { const i = pick(e); if (i >= 0) seats[i]?.onclick?.(); }
    drag = null;
  });
  holder.addEventListener('pointerleave', () => { drag = null; glow.visible = false; s.draw(); });
  s.start();
}
