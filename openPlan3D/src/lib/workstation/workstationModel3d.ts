/**
 * 3D model of a B1 workstation, built part by part from where its parts are (cm, origin at the floor under
 * the centre, x along the run, z = the plan's y with the front row at +z): tops, end panels, aluminium B1
 * end legs, mid legs, modesty panels, privacy screens (glass or fabric), wire trays, flip boxes, name
 * plates and mobile pedestals. Each part is built in its own frame (front +z) and turned as on the plan.
 */
import * as THREE from 'three';
import type { WorkstationConfig } from './workstationBom';
import type { WorkstationColors } from './workstationItem';
import { TOP_H, TOP_T, freePartsOf, partLevel } from './workstationGeometry';
import { screenColor } from './workstationPlan';

/** A pedestal's castors (cm): the body starts this high; the wheels touch the floor. */
const CASTOR_H = 5, WHEEL_R = 1.8;

function material(color: string, roughness = 0.6, metalness = 0.05, opacity = 1) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, transparent: opacity < 1, opacity });
}

export function createWorkstationModel(c: WorkstationConfig, colors: WorkstationColors): THREE.Group {
  const group = new THREE.Group();
  group.name = 'workstation_b1';
  const top = material(colors.top, 0.55), panel = material(colors.panel, 0.7), metal = material(colors.frame, 0.35, 0.7);
  const pedestalBody = material(colors.pedestal, 0.6), dark = material('#3f4650', 0.6, 0.2);
  const glass = material(screenColor('glass', c, colors), 0.05, 0.1, 0.4), fabric = material(screenColor('fabric', c, colors), 0.95);
  const parts = freePartsOf(c);

  for (const p of parts) {
    const node = new THREE.Group();
    node.position.set(p.x, 0, p.y);
    node.rotation.y = -p.rot * Math.PI / 180;   // the plan turns clockwise seen from above
    group.add(node);
    const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.2, w), Math.max(0.2, h), Math.max(0.2, d)), m);
      mesh.position.set(x, y, z); mesh.castShadow = true; mesh.receiveShadow = true;
      node.add(mesh); return mesh;
    };
    const { z, h } = partLevel(p, parts), legH = TOP_H - TOP_T;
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
