/**
 * 3D model of a B1 workstation, built part by part from where its parts are (cm, origin at the floor under
 * the centre, x along the run, z = the plan's y with the front row at +z): tops, end panels, aluminium B1
 * end legs, mid legs, modesty panels, privacy screens (glass or fabric), wire trays, flip boxes, name
 * plates and mobile pedestals. Each part is built in its own frame (front +z) and turned as on the plan.
 * This is the generic drawing; componentModels3d.ts puts in each component's own 3D model where it has one.
 */
import * as THREE from 'three';
import type { WorkstationConfig } from './workstationBom';
import { finishGroup, type WorkstationColors, type WorkstationPart } from './workstationItem';
import { TOP_T, freePartsOf, partLevel, surfaceHeight } from './workstationGeometry';
import { screenColor } from './workstationPlan';

/** A pedestal's castors (cm): the body starts this high; the wheels touch the floor. */
const CASTOR_H = 5, WHEEL_R = 1.8;

function material(color: string, roughness = 0.6, metalness = 0.05, opacity = 1) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, transparent: opacity < 1, opacity });
}

/** A canvas of the given size, or null outside a browser (tests). */
function canvas2d(w: number, h: number) {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  return ctx ? { cv, ctx } : null;
}

/** Wood grain, light on white, tinted by the finish's colour: long wavy streaks along u. Made once. */
let grain: THREE.Texture | null | undefined;
function woodGrain(): THREE.Texture | null {
  if (grain !== undefined) return grain;
  const c = canvas2d(512, 256);
  if (!c) return (grain = null);
  const { cv, ctx } = c;
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 512, 256);
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 90; i++) {
    const y0 = rnd() * 256, amp = 1 + rnd() * 5, freq = 1 + Math.floor(rnd() * 3), shade = 0.05 + rnd() * 0.13;
    ctx.strokeStyle = `rgba(70, 45, 20, ${shade})`; ctx.lineWidth = 0.6 + rnd() * 1.8;
    ctx.beginPath();
    for (let x = 0; x <= 512; x += 8) { const y = y0 + Math.sin((x / 512) * Math.PI * 2 * freq + i) * amp; if (x) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  return (grain = tex);
}

/** A soft studio surround for metal to reflect (the plan's 3D view has no environment of its own):
 *  bright above, a pale horizon, darker below. Made once. */
let studio: THREE.Texture | null | undefined;
function studioReflection(): THREE.Texture | null {
  if (studio !== undefined) return studio;
  const c = canvas2d(256, 128);
  if (!c) return (studio = null);
  const g = c.ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.44, '#f3f5f6'); g.addColorStop(0.5, '#b4bac0'); g.addColorStop(0.58, '#8c9298'); g.addColorStop(1, '#6d7278');
  c.ctx.fillStyle = g; c.ctx.fillRect(0, 0, 256, 128);
  for (const x of [40, 150]) { c.ctx.fillStyle = 'rgba(255,255,255,0.9)'; c.ctx.fillRect(x, 18, 46, 22); }    // two softboxes
  const tex = new THREE.CanvasTexture(c.cv);
  tex.mapping = THREE.EquirectangularReflectionMapping; tex.colorSpace = THREE.SRGBColorSpace;
  return (studio = tex);
}

/** The material of a part in its finish: grained wood, plain laminate, powder-coated metal or chrome. */
function finishMaterial(part: WorkstationPart, color: string, roughness: number): THREE.MeshStandardMaterial {
  const kind = finishGroup(part, color);
  if (kind === 'wood') {
    const m = material(color, 0.5, 0);
    const map = woodGrain();
    if (map) { m.map = map; m.userData.wood = true; }
    return m;
  }
  if (kind === 'metal' || kind === 'chrome') {
    const m = kind === 'chrome' ? material('#f4f6f8', 0.1, 1) : material(color, 0.42, part === 'pedestal' ? 0.45 : 0.6);
    const env = studioReflection();
    if (env) { m.envMap = env; m.envMapIntensity = kind === 'chrome' ? 1.6 : 0.6; }
    return m;
  }
  return material(color, roughness);
}

/** Box texture coordinates in real size (a tile every 80 cm), so wood grain keeps its scale on every part. */
function realSizeUv(geometry: THREE.BoxGeometry, w: number, h: number, d: number) {
  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute, T = 80;
  // BoxGeometry faces, 4 vertices each: +x, -x (u along depth, v up), +y, -y (u along width, v along depth), +z, -z (u along width, v up).
  const size: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k; uv.setXY(i, uv.getX(i) * size[f][0] / T, uv.getY(i) * size[f][1] / T);
  }
  uv.needsUpdate = true;
}

export function createWorkstationModel(c: WorkstationConfig, colors: WorkstationColors, chosen: Partial<WorkstationColors> = {}): THREE.Group {
  const group = new THREE.Group();
  group.name = 'workstation_b1';
  // The finishes chosen (chosenFinishes), for a component's own model to take where its materials may (componentModels3d).
  group.userData.finishes = chosen;
  const top = finishMaterial('top', colors.top, 0.55), panel = finishMaterial('panel', colors.panel, 0.7), metal = finishMaterial('frame', colors.frame, 0.35);
  const pedestalBody = finishMaterial('pedestal', colors.pedestal, 0.6), dark = material('#3f4650', 0.6, 0.2);
  const glass = material(screenColor('glass', c, colors), 0.05, 0.1, 0.4), fabric = material(screenColor('fabric', c, colors), 0.95);
  const parts = freePartsOf(c), surface = surfaceHeight(parts);

  for (const p of parts) {
    const node = new THREE.Group();
    node.name = `part_${p.id}`;
    node.position.set(p.x, 0, p.y);
    node.rotation.y = -p.rot * Math.PI / 180;   // the plan turns clockwise seen from above
    group.add(node);
    const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => {
      const geometry = new THREE.BoxGeometry(Math.max(0.2, w), Math.max(0.2, h), Math.max(0.2, d));
      if (m.userData.wood) realSizeUv(geometry, w, h, d);
      const mesh = new THREE.Mesh(geometry, m);
      mesh.position.set(x, y, z); mesh.castShadow = true; mesh.receiveShadow = true;
      node.add(mesh); return mesh;
    };
    // A leg reaches the underside of the top: its own height (a parametric build's legs follow its height).
    const { z, h } = partLevel(p, parts, surface), legH = p.kind === 'b1Leg' || p.kind === 'midLeg' ? p.h : surface - TOP_T;
    // For componentModels3d: the part, and the height its foot is at (its component's model stands there).
    node.userData.workstationPart = p; node.userData.level = z;
    switch (p.kind) {
      case 'top': box(p.w - 0.4, h, p.d - 0.4, top, 0, z + h / 2, 0); break;
      case 'endPanel': box(p.w, h, p.d, panel, 0, h / 2, 0); break;
      case 'b1Leg':
        // Two aluminium posts with a foot and a top rail between them.
        for (const y of [-p.d / 2 + 3, p.d / 2 - 3]) box(6, legH, 6, metal, 0, legH / 2, y);
        box(6, 3, p.d, metal, 0, 1.5, 0); box(6, 3, p.d, metal, 0, legH - 1.5, 0);
        break;
      case 'midLeg':
        box(6, legH, 6, metal, 0, legH / 2, p.d >= 80 ? 0 : -p.d / 2 + 3);
        box(5, 3, p.d, metal, 0, 1.5, 0);
        break;
      case 'modesty': box(p.w, h, p.d, panel, 0, z + h / 2, 0); break;
      case 'wireTray':
        if (p.d >= 18) for (const y of [-p.d / 2 + 5, p.d / 2 - 5]) box(p.w - 4, h, 10, dark, 0, z + h / 2, y);
        else box(p.w - 4, h, p.d - 2, dark, 0, z + h / 2, 0);
        break;
      case 'glass': case 'fabric':
        box(p.w, h, p.d, p.kind === 'glass' ? glass : fabric, 0, z + h / 2, 0);
        box(p.w, 1.5, 3, metal, 0, z + 0.75, 0);
        break;
      case 'flipbox': box(p.w, h, p.d, dark, 0, z + h / 2, 0); break;
      case 'namePlate': box(p.w, h, 0.6, metal, 0, z + h / 2, 0); break;
      case 'pedestal':
        // A mobile pedestal: the body on four castors (a swivel plate and a wheel on the floor at each corner);
        // drawers face its front (+z), towards the seat.
        box(p.w, p.h - CASTOR_H, p.d, pedestalBody, 0, CASTOR_H + (p.h - CASTOR_H) / 2, 0);
        for (const cx of [-p.w / 2 + 4, p.w / 2 - 4]) for (const cz of [-p.d / 2 + 4, p.d / 2 - 4]) {
          box(3.4, 0.6, 3.4, dark, cx, CASTOR_H - 0.3, cz);                          // swivel plate
          box(1.2, 1.6, 2.2, dark, cx, CASTOR_H - 1.4, cz);                          // fork
          const wheel = new THREE.Mesh(new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 1.6, 16), dark);
          wheel.rotation.z = Math.PI / 2; wheel.position.set(cx, WHEEL_R, cz); wheel.castShadow = true;
          node.add(wheel);
        }
        for (const y of [p.h - 12, p.h - 32]) box(p.w - 6, 0.6, 0.6, metal, 0, y, p.d / 2 + 0.3);
        break;
    }
  }
  return group;
}
