/**
 * The workstation designer's 3D view: the workstation alone on a plain backdrop with a soft floor
 * shadow, orbited with the mouse. Loaded only when the designer opens (three.js stays out of the page
 * until then).
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { WorkstationConfig } from './workstationBom';
import { createWorkstationModel } from './workstationModel3d';
import type { WorkstationColors } from './workstationItem';
import type { PartModelStatus } from './componentModels3d';
import { disposeModel } from '$lib/utils/furnitureModelResources';

export const BACKDROP = '#f3f1ec';

/** onstatus: how each part is drawn once its component models are in (Phase 5); onpick: a part clicked in 3D. */
export function createWorkstationPreview(host: HTMLElement, opts: { onstatus?: (status: Record<string, PartModelStatus>) => void; onpick?: (id: string | null) => void } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  host.append(renderer.domElement);
  renderer.domElement.style.display = 'block';

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKDROP);
  const camera = new THREE.PerspectiveCamera(32, 1, 5, 20000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.enablePan = false;

  scene.add(new THREE.HemisphereLight(0xffffff, 0xd8d2c6, 1.6));
  const sun = new THREE.DirectionalLight(0xfff8ee, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 6;
  sun.shadow.bias = -0.0005;
  scene.add(sun, sun.target);
  // Floor that only catches the shadow, so the backdrop stays plain.
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.16 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
  scene.add(floor);

  let model: THREE.Group | null = null;
  let framedFor = '';
  let frame = 0, disposed = false;

  // The chosen part, tinted blue (its visible drawing: the component's model where it has one). Each of its
  // meshes gets a tinted copy of its material for as long as it is chosen, so a component model's material,
  // shared with its other copies, is never changed.
  let selectedId: string | null = null;
  const tinted = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  const TINT = new THREE.Color('#3b7bf0');
  function tint(m: THREE.Material): THREE.Material {
    const c = m.clone() as THREE.Material & { color?: THREE.Color; emissive?: THREE.Color; emissiveIntensity?: number };
    c.color?.lerp(TINT, 0.45);
    if (c.emissive) { c.emissive.copy(TINT); c.emissiveIntensity = 0.22; }
    return c;
  }
  function clearTint() {
    for (const [mesh, original] of tinted) {
      for (const m of [mesh.material].flat()) m.dispose();
      mesh.material = original;
    }
    tinted.clear();
  }
  function placeOutline() {
    clearTint();
    const node = selectedId && model ? model.getObjectByName(`part_${selectedId}`) : null;
    if (!node) return;
    node.traverseVisible(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || tinted.has(mesh)) return;
      tinted.set(mesh, mesh.material);
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(tint) : tint(mesh.material);
    });
  }
  // A click (not a drag of the view) on a part picks it.
  const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
  let downAt: { x: number; y: number } | null = null;
  const visible = (o: THREE.Object3D | null): boolean => !o || (o.visible && visible(o.parent));
  renderer.domElement.addEventListener('pointerdown', e => { downAt = { x: e.clientX, y: e.clientY }; });
  renderer.domElement.addEventListener('pointerup', e => {
    if (!downAt || !opts.onpick || !model || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4) return;
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObject(model, true).find(h => visible(h.object));
    let o: THREE.Object3D | null = hit?.object ?? null;
    while (o && !o.userData.workstationPart) o = o.parent;
    opts.onpick((o?.userData.workstationPart as { id: string } | undefined)?.id ?? null);
  });

  function frameModel() {
    if (!model) return;
    const box = new THREE.Box3().setFromObject(model), size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(size.x, size.z, size.y) * 0.62 + 40;
    const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.max(1, 1.1 / Math.min(1.6, camera.aspect));
    controls.target.set(center.x, size.y * 0.42, center.z);
    camera.position.set(center.x + dist * 0.55, dist * 0.5, center.z + dist * 0.72);
    controls.minDistance = radius * 0.8; controls.maxDistance = dist * 2.5;
    const span = Math.max(size.x, size.z) * 1.2 + 200;
    Object.assign(sun.shadow.camera, { left: -span / 2, right: span / 2, top: span / 2, bottom: -span / 2, near: 10, far: span * 4 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.position.set(center.x - span * 0.3, span * 1.2, center.z + span * 0.5);
    sun.target.position.copy(center);
    floor.scale.set(span * 3, span * 3, 1);
    controls.update();
  }

  function update(build: WorkstationConfig, colors: WorkstationColors, chosen: Partial<WorkstationColors> = {}) {
    clearTint();
    if (model) { scene.remove(model); disposeModel(model); }
    const built = model = createWorkstationModel(build, colors, chosen);
    scene.add(model);
    placeOutline();
    // Then each component's own model, where it has one (loaded once, shared); a newer build replaces this one.
    import('./componentModels3d').then(m => m.attachComponentModels(built)).then(status => {
      if (built !== model) return;
      placeOutline(); opts.onstatus?.(status);
    }).catch(() => {});
    // Reframe only when the size changes, so a colour change keeps the view the person chose.
    const key = `${build.sides}-${build.seats}-${JSON.stringify(build.dims ?? {})}`;
    if (key !== framedFor) { framedFor = key; frameModel(); }
  }

  function resize() {
    const { width, height } = host.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = `${width}px`; renderer.domElement.style.height = `${height}px`;
    camera.aspect = width / height; camera.updateProjectionMatrix();
  }
  const observer = new ResizeObserver(() => { resize(); if (framedFor) frameModel(); });
  observer.observe(host);
  resize();

  const loop = () => {
    if (disposed) return;
    controls.update();
    renderer.render(scene, camera);
    frame = requestAnimationFrame(loop);
  };
  loop();

  return {
    update,
    /** Back to the starting view. */
    reset: () => frameModel(),
    /** Show a part as chosen (null: none). */
    select(id: string | null) { selectedId = id; placeOutline(); },
    dispose() {
      disposed = true; cancelAnimationFrame(frame); observer.disconnect(); controls.dispose();
      selectedId = null; clearTint();
      if (model) disposeModel(model);
      floor.geometry.dispose(); (floor.material as THREE.Material).dispose();
      renderer.dispose(); renderer.domElement.remove();
    },
  };
}
