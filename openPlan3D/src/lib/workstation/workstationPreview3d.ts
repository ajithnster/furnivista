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

export const BACKDROP = '#f3f1ec';

export function createWorkstationPreview(host: HTMLElement) {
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

  function dispose3d(object: THREE.Object3D) {
    object.traverse(o => {
      if (o instanceof THREE.Mesh) { o.geometry.dispose(); (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose()); }
    });
  }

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

  function update(build: WorkstationConfig, colors: WorkstationColors) {
    if (model) { scene.remove(model); dispose3d(model); }
    model = createWorkstationModel(build, colors);
    scene.add(model);
    // Reframe only when the size changes, so a colour change keeps the view the person chose.
    const key = `${build.sides}-${build.seats}`;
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
    dispose() {
      disposed = true; cancelAnimationFrame(frame); observer.disconnect(); controls.dispose();
      if (model) dispose3d(model);
      floor.geometry.dispose(); (floor.material as THREE.Material).dispose();
      renderer.dispose(); renderer.domElement.remove();
    },
  };
}
