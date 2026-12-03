/** "Share 3D view": the plan's 3D scene as one self-contained HTML file for a client. It holds the
 * scene as an embedded GLB and a small three.js viewer (orbit, zoom, pan) and nothing else, so the
 * client can look around but not change the plan. three.js is loaded from a CDN, so opening the file
 * needs an internet connection.
 *
 * The 3D viewer registers its scene root (registerShareScene); exporting skips helpers and text sprites. */
import * as THREE from 'three';

let source: (() => THREE.Object3D | null | undefined) | null = null;

export function registerShareScene(fn: () => THREE.Object3D | null | undefined): () => void {
  source = fn;
  return () => { if (source === fn) source = null; };
}

async function sceneRoot(timeoutMs = 15000): Promise<THREE.Object3D> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const root = source?.();
    if (root && root.children.length) return root;
    if (Date.now() > end) throw new Error('The 3D view is not ready yet. Open the 3D view and try again.');
    await new Promise(r => setTimeout(r, 200));
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf); let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The view-only page for an embedded GLB (base64). */
export function viewOnlyHTML(name: string, glbBase64: string, threeVersion = THREE.REVISION): string {
  const v = `0.${threeVersion.replace(/\D.*$/, '')}.0`, title = esc(name || 'Plan');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · 3D view</title>
<style>
  html, body { margin: 0; height: 100%; background: #eef1f4; font: 14px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #1f2937; }
  canvas { display: block; width: 100vw; height: 100vh; touch-action: none; }
  .card { position: fixed; left: 16px; top: 16px; background: rgba(255,255,255,.94); padding: 10px 14px; border-radius: 10px; box-shadow: 0 4px 16px rgba(0,0,0,.12); max-width: calc(100vw - 64px); }
  .card b { display: block; font-size: 15px; } .card small { color: #6b7280; }
  .msg { position: fixed; inset: 0; display: grid; place-items: center; color: #6b7280; pointer-events: none; }
</style></head>
<body>
<div class="card"><b>${title}</b><small>3D view · drag to turn · scroll or pinch to zoom · right-drag to move</small></div>
<div class="msg" id="msg">Loading the 3D view…</div>
<script type="importmap">{ "imports": {
  "three": "https://cdn.jsdelivr.net/npm/three@${v}/build/three.module.js",
  "three/addons/": "https://cdn.jsdelivr.net/npm/three@${v}/examples/jsm/" } }</script>
<script type="module">
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
const GLB = "data:model/gltf-binary;base64,${glbBase64}";
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.85;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene(); scene.background = new THREE.Color("#eef1f4");
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.add(new THREE.HemisphereLight("#ffffff", "#c9c2b8", 0.8));
const sun = new THREE.DirectionalLight("#fff6ea", 1.2); scene.add(sun);
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 1, 1e6);
const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true;
new GLTFLoader().load(GLB, (gltf) => {
  const model = gltf.scene; scene.add(model);
  const box = new THREE.Box3().setFromObject(model), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const r = Math.max(size.x, size.z, size.y) || 1;
  camera.near = r / 500; camera.far = r * 50; camera.updateProjectionMatrix();
  camera.position.set(c.x + r * 0.55, c.y + r * 0.85, c.z + r * 0.95); controls.target.copy(c);
  controls.maxDistance = r * 6; controls.minDistance = r / 50; controls.update();
  sun.position.set(c.x - r, c.y + r * 2, c.z + r);
  document.getElementById("msg").remove();
}, undefined, () => { document.getElementById("msg").textContent = "Couldn't load the 3D view."; });
addEventListener("resize", () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
</script>
</body></html>
`;
}

/** Export the current 3D scene and download it as a view-only HTML file. */
export async function shareViewOnly3D(name: string): Promise<void> {
  const root = await sceneRoot();
  // Leave out what only the editor needs: helpers, text labels (sprites), ceilings, invisible objects.
  const hidden: THREE.Object3D[] = [];
  root.traverse(o => {
    // renderExclude: ceilings (drawn back-side only, seen from below; a GLB would show them as a lid).
    if (o.visible && ((o as THREE.Sprite).isSprite || o.type.endsWith('Helper') || o.userData?.renderExclude || o.userData?.noShare)) { o.visible = false; hidden.push(o); }
  });
  try {
    const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
    const glb = await new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: true, maxTextureSize: 2048 }) as ArrayBuffer;
    const html = viewOnlyHTML(name, toBase64(glb));
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    try {
      const a = document.createElement('a');
      a.href = url; a.download = `${(name || 'plan').replace(/[\\/:*?"<>|]+/g, '').trim() || 'plan'} - 3D view.html`; a.click();
    } finally { setTimeout(() => URL.revokeObjectURL(url), 2000); }
  } finally {
    for (const o of hidden) o.visible = true;
  }
}
