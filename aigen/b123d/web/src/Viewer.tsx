import { useEffect, useRef } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

/** Orbitable 3D view of a GLB (metres, Y-up). Reloads when `url` changes. */
export function Viewer({ url }: { url: string | null }) {
  const host = useRef<HTMLDivElement>(null);
  const ctx = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    model: THREE.Object3D | null;
    grid: THREE.GridHelper;
  } | null>(null);

  // One-time renderer setup.
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#eef0f3");
    scene.add(new THREE.HemisphereLight("#ffffff", "#8a8f99", 1.6));
    const sun = new THREE.DirectionalLight("#ffffff", 1.8);
    sun.position.set(2, 4, 3);
    scene.add(sun);
    const fill = new THREE.DirectionalLight("#ffffff", 0.5);
    fill.position.set(-3, 2, -2);
    scene.add(fill);
    const grid = new THREE.GridHelper(6, 30, "#b9bec7", "#d6d9de");
    scene.add(grid);

    const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
    camera.position.set(2.6, 1.8, 3.2);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.target.set(0, 0.8, 0);

    ctx.current = { scene, camera, controls, model: null, grid };

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = el;
      renderer.setSize(w, h);
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    let frame = 0;
    const tick = () => {
      controls.update();
      renderer.render(scene, camera);
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
      ctx.current = null;
    };
  }, []);

  // Load the model whenever the URL changes, and frame it.
  useEffect(() => {
    const c = ctx.current;
    if (!c || !url) return;
    let cancelled = false;
    new GLTFLoader().load(url, (gltf) => {
      if (cancelled) return;
      if (c.model) c.scene.remove(c.model);
      const model = gltf.scene;
      model.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          const m = (mesh.material as THREE.MeshStandardMaterial).clone();
          m.roughness = 0.55;
          m.metalness = 0.15;
          // Part names come from the CAD labels; render glass see-through.
          let p: THREE.Object3D | null = mesh;
          while (p && !p.name.startsWith("glass_screen")) p = p.parent;
          if (p) {
            m.transparent = true;
            const finish = p.name.replace("glass_screen_", "");
            m.opacity = finish.startsWith("frosted") ? 0.6 : finish.startsWith("tinted") ? 0.35 : 0.3;
            m.roughness = 0.1;
            m.depthWrite = false;
          }
          mesh.material = m;
        }
      });
      c.scene.add(model);
      c.model = model;

      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const r = size.length() / 2;
      const dist = (r / Math.sin(THREE.MathUtils.degToRad(c.camera.fov / 2))) * 1.15;
      const dir = new THREE.Vector3(0.75, 0.45, 1).normalize(); // front-right, slightly above
      c.camera.position.copy(center).addScaledVector(dir, dist);
      c.controls.target.copy(center);
      c.grid.position.y = box.min.y;
    });
    return () => {
      cancelled = true;
    };
  }, [url]);

  return (
    <div className="viewer" ref={host}>
      {!url && (
        <div className="viewer-empty">
          The 3D model appears here once the specification is complete.
        </div>
      )}
    </div>
  );
}
