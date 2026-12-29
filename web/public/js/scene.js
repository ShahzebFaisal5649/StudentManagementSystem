// Shared three.js setup: filmic tone mapping, room lighting from a photographed HDRI, glTF models,
// drawing only when something changes, and freeing the graphics context when the canvas leaves the page.
// All models, textures and light probes are CC0 from Poly Haven (see the credits on the front page).
import { reduced } from './ui.js';

export const webgl = () => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } };

let libs;
const load = () => libs ||= Promise.all([
  import('../vendor/three.module.min.js'), import('../vendor/GLTFLoader.js'), import('../vendor/HDRLoader.js'),
]).then(([THREE, g, h]) => ({ THREE, GLTFLoader: g.GLTFLoader, HDRLoader: h.HDRLoader }));

export async function stage3d(holder, { hdri = 'reading_room', background, exposure = 1, fov = 32 } = {}) {
  const { THREE, GLTFLoader, HDRLoader } = await load();
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // Nothing in these scenes moves except the camera, so the shadow map is drawn once.
  renderer.shadowMap.autoUpdate = false;
  const scene = new THREE.Scene();
  if (background !== undefined) scene.background = new THREE.Color(background);
  const camera = new THREE.PerspectiveCamera(fov, 1, 0.05, 100);

  const gltf = new GLTFLoader(), textures = new THREE.TextureLoader();
  const model = async name => {
    const root = (await gltf.loadAsync(`/assets/models/${name}/${name}_1k.gltf`)).scene;
    root.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = true;
      if (o.material.map) o.material.map.anisotropy = 8;
    });
    return root;
  };
  const material = async (name, repeat = 1, extra = {}) => {
    const [map, normalMap, roughnessMap] = await Promise.all(['diff', 'nor', 'rough'].map(k => textures.loadAsync(`/assets/textures/${name}_${k}.jpg`)));
    for (const t of [map, normalMap, roughnessMap]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); t.anisotropy = 8; }
    map.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map, normalMap, roughnessMap, ...extra });
  };
  const pmrem = new THREE.PMREMGenerator(renderer);
  const probe = await new HDRLoader().loadAsync(`/assets/hdri/${hdri}.hdr`);
  probe.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = pmrem.fromEquirectangular(probe).texture;
  probe.dispose();
  pmrem.dispose();

  holder.append(renderer.domElement);
  let visible = false, frame = 0, update = () => false, dead = false, shown = false, waited = 0;
  // True once the canvas was on the page and has since been removed.
  const gone = () => { shown ||= holder.isConnected; return shown && !holder.isConnected; };
  const tick = now => {
    frame = 0;
    if (gone()) return free();
    if (!visible) return;
    const again = update(now);
    renderer.render(scene, camera);
    if (again && !reduced.matches) draw();
  };
  const draw = () => { if (!dead) frame ||= requestAnimationFrame(tick); };
  const size = () => {
    if (gone()) return free();
    const { clientWidth: w, clientHeight: h } = holder;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    api.onsize?.(camera);
    draw();
  };
  const resize = new ResizeObserver(size);
  const seen = new IntersectionObserver(([e]) => { visible = e.isIntersecting; draw(); }, { rootMargin: '80px' });
  function free() {
    if (dead) return;
    dead = true;
    cancelAnimationFrame(frame);
    resize.disconnect();
    seen.disconnect();
    scene.traverse(o => {
      o.geometry?.dispose();
      for (const m of [o.material].flat().filter(Boolean)) {
        for (const v of Object.values(m)) v?.isTexture && v.dispose();
        m.dispose();
      }
    });
    renderer.dispose();
    renderer.forceContextLoss();
  }
  const api = {
    THREE, scene, camera, renderer, model, material, draw,
    animate(fn) { update = fn; },
    async start() {
      // Build the shaders in the background where the browser allows it, so the page stays responsive.
      await renderer.compileAsync(scene, camera).catch(() => {});
      if (dead) return;
      renderer.shadowMap.needsUpdate = true;
      resize.observe(holder);
      seen.observe(holder);
      visible = true;
      size();
      holder.classList.add('ready');
    },
  };
  // Screens are replaced wholesale, so look now and then for canvases that are gone.
  const watch = setInterval(() => { if (gone() || (!shown && ++waited > 20)) { free(); clearInterval(watch); } }, 1500);
  return api;
}
