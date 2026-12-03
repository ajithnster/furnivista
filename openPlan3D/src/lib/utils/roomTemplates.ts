import type { Point } from '$lib/models/types';
import type { RoomPreset } from './roomPresets';
import { placePreset } from './roomPresets';
import { addFurniture, rotateFurniture, beginUndoGroup, endUndoGroup } from '$lib/stores/project';

export interface FurniturePlacement {
  catalogId: string;
  /** Offset from room center, in cm */
  x: number;
  y: number;
  rotation: number;
}

export interface RoomTemplate {
  name: string;
  presetId: string; // which RoomPreset shape to use
  furniture: FurniturePlacement[];
}

/**
 * Room templates keyed by room-type name.
 * Positions are relative to the room bounding-box center.
 * Default room size is 400×300 so extents are ±200 x ±150.
 */
export const roomTemplates: RoomTemplate[] = [
  {
    name: 'Living Room',
    presetId: 'rectangle',
    furniture: [
      { catalogId: 'verona_raleigh_sofa', x: 0, y: -95, rotation: 0 },
    ],
  },
  {
    name: 'Bedroom',
    presetId: 'rectangle',
    furniture: [
      { catalogId: 'verona_kava_bed', x: 0, y: -30, rotation: 0 },
    ],
  },
  {
    name: 'Kitchen',
    presetId: 'rectangle',
    furniture: [
      { catalogId: 'counter', x: -125, y: -100, rotation: 0 },
      { catalogId: 'fridge', x: 150, y: -100, rotation: 0 },
      { catalogId: 'stove', x: -25, y: -100, rotation: 0 },
      { catalogId: 'sink_k', x: 55, y: -100, rotation: 0 },
    ],
  },
  {
    name: 'Bathroom',
    presetId: 'rectangle',
    furniture: [
      { catalogId: 'bathtub', x: -60, y: -60, rotation: 0 },
      { catalogId: 'toilet', x: 100, y: -60, rotation: 0 },
      { catalogId: 'sink_b', x: 100, y: 60, rotation: 180 },
    ],
  },
  {
    name: 'Office',
    presetId: 'rectangle',
    furniture: [
      { catalogId: 'desk', x: 0, y: -50, rotation: 0 },
      { catalogId: 'office_chair', x: 0, y: 20, rotation: 180 },
    ],
  },
  {
    name: 'Dining Room',
    presetId: 'rectangle',
    furniture: [
      { catalogId: 'verona_asterisk_dining_table', x: 0, y: 0, rotation: 0 },
      { catalogId: 'verona_linea_dining_chair', x: -45, y: -85, rotation: 0 },
      { catalogId: 'verona_linea_dining_chair', x: 45, y: -85, rotation: 0 },
      { catalogId: 'verona_linea_dining_chair', x: -45, y: 85, rotation: 180 },
      { catalogId: 'verona_linea_dining_chair', x: 45, y: 85, rotation: 180 },
    ],
  },
];

/**
 * Place a room preset with optional furniture template.
 * Furniture positions are offset from the given origin (room center).
 */
export function placeRoomTemplate(
  preset: RoomPreset,
  origin: Point,
  template: RoomTemplate | null,
  w = 400,
  h = 300,
): void {
  beginUndoGroup();
  try {
    placePreset(preset, origin, w, h);
    for (const item of template?.furniture ?? []) {
      const id = addFurniture(item.catalogId, {
        x: origin.x + item.x, y: origin.y + item.y,
      });
      if (item.rotation !== 0) rotateFurniture(id, item.rotation);
    }
  } finally {
    endUndoGroup('Placed room template');
  }
}
