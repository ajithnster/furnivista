import { expect, it } from 'vitest';
import type { FurnitureItem, Project } from '$lib/models/types';
import { readProject } from '$lib/utils/projectValidation';
import { WORKSTATION_ID } from '$lib/workstation/workstationItem';

const project = (workstation: any): Project => ({
  id: 'p', name: 'Plan', createdAt: new Date(), updatedAt: new Date(), activeFloorId: 'f',
  floors: [{ id: 'f', name: 'Ground', level: 0, walls: [], rooms: [], doors: [], windows: [], stairs: [], columns: [], guides: [], measurements: [], annotations: [], textAnnotations: [],
    furniture: [{ id: 'w', catalogId: WORKSTATION_ID, position: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1, z: 1 }, workstation } as FurnitureItem] }],
} as any);

it('opens a plan whose workstation left out an option, filling it in', () => {
  // A product saved with "pedestals" (a typo) has no pedestal flag: the plan still opens.
  const read = readProject(project({ sides: 'double', seats: 6, privacy: 'glass', pedestals: true, wireTray: true, flipbox: true, namePlate: true }));
  expect(read.floors[0].furniture[0].workstation!.pedestal).toBe(true);
  // A laid-out build takes the flag from its parts.
  const parts = [{ id: 'a', kind: 'top', x: 0, y: 0, w: 120, d: 60, h: 2.5, rot: 0 }];
  const laid = readProject(project({ sides: 'single', seats: 1, privacy: 'glass', parts, wireTray: false, flipbox: false, namePlate: false }));
  expect(laid.floors[0].furniture[0].workstation!.pedestal).toBe(false);
  // A wrong value is still refused.
  expect(() => readProject(project({ sides: 'single', seats: 1, privacy: 'glass', pedestal: 'yes', wireTray: true, flipbox: true, namePlate: true }))).toThrow(/pedestal must be true or false/);
});
