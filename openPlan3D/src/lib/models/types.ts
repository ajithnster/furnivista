export interface Point { x: number; y: number; }

/** Shared item metadata. Null explicitly clears a retained native value. */
export interface ItemDetails {
  note?: string | null;
  price?: number | null;
  photos?: string[];
  material?: string | null;
  roomType?: string | null;
  ceilingHeight?: number | null; // centimetres; metadata, not a wall-height edit
}
export type DetailKind = 'walls' | 'doors' | 'windows' | 'furniture' | 'rooms';
export type DetailTarget = { floorId: string; kind: DetailKind; id: string };
export type PackageMapping = { id: string; kind: string; webId: string; floorId?: string }[];
export interface ProjectPackageState {
  version: 1;
  furnitureCategoriesVersion?: 1;
  native: Record<string, any>;
  mapping: PackageMapping;
  assets: Record<string, string>; // assets/<filename> → base64 bytes, one copy per file
}

export interface Wall {
  details?: ItemDetails;
  id: string;
  start: Point;
  end: Point;
  thickness: number;
  height: number;
  /** Endpoint heights in centimetres. Missing values use the legacy height. */
  startHeight?: number;
  endHeight?: number;
  color: string;
  /** Optional quadratic bezier control point for curved walls */
  curvePoint?: Point;
  texture?: string;
  /** Interior-specific overrides (if different from exterior) */
  interiorColor?: string;
  interiorTexture?: string;
  /** Exterior-specific overrides */
  exteriorColor?: string;
  exteriorTexture?: string;
}

export function validWallHeight(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function getWallStartHeight(wall: Wall): number {
  return validWallHeight(wall.startHeight) ? wall.startHeight : validWallHeight(wall.height) ? wall.height : 280;
}

export function getWallEndHeight(wall: Wall): number {
  return validWallHeight(wall.endHeight) ? wall.endHeight : validWallHeight(wall.height) ? wall.height : 280;
}

export function getWallHeightAt(wall: Wall, t: number): number {
  const s = getWallStartHeight(wall);
  const e = getWallEndHeight(wall);
  const clampedT = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  return s + (e - s) * clampedT;
}


export type RoomCategory = 'indoor' | 'outdoor' | 'garage' | 'utility';

export interface Room {
  /** Enclosed opening through this floor's slab; excluded from usable floor area. */
  floorOpening?: boolean;
  details?: ItemDetails;
  id: string;
  name: string;
  walls: string[];
  floorTexture: string;
  area: number;
  color?: string;
  roomType?: RoomCategory;
  /** Custom label position offset from centroid (in world units) */
  labelOffset?: Point;
}

export interface Door {
  details?: ItemDetails;
  id: string;
  wallId: string;
  position: number; // 0-1 along wall
  width: number;
  height: number;
  type: 'single' | 'double' | 'sliding' | 'french' | 'pocket' | 'bifold' | 'opening' | 'garage';
  swingDirection: 'left' | 'right';
  flipSide: boolean; // flip which side of wall the door opens to (vertical flip)
  /** Hex colour for the door frame and, on glazed doors, the leaf frames. Defaults per type. */
  frameColor?: string;
  /** Leaf design for single and double doors. Defaults to 'slab'. */
  leafStyle?: 'slab' | 'shaker' | 'glazedShaker' | 'victorian' | 'glazedVictorian' | 'glazed';
}

export interface Window {
  details?: ItemDetails;
  id: string;
  wallId: string;
  position: number; // 0-1 along wall
  width: number;
  height: number;
  sillHeight: number;
  type: 'standard' | 'fixed' | 'casement' | 'sliding' | 'bay';
}

export interface FurnitureItem {
  /** Project-owned model; catalogId remains a portable procedural fallback. */
  customModelId?: string;
  details?: ItemDetails;
  id: string;
  catalogId: string;
  /** Original unsupported import category, used only by the imported_object preview. */
  sourceCategory?: string;
  position: Point;
  rotation: number;
  scale: { x: number; y: number; z: number };
  // Per-item overrides (optional — falls back to catalog defaults)
  color?: string;
  width?: number;   // cm
  depth?: number;   // cm
  height?: number;  // cm
  /** Height of the item's bottom above its floor in cm (wall-mounted TV, plant on a table).
   *  Omitted means the catalog default: 0, except wall/ceiling decor and lights (furnitureElevation.ts). */
  elevation?: number;
  material?: string; // material name/id
  /** Colours of the model's parts (furnitureParts.ts): `m:<material name>` or `r:<texture region>`
   *  → #rrggbb. They replace the original colour of that part; `color` tints the rest. */
  partColors?: Record<string, string>;
  /** A finished product's real finish (Workplace plan): the value of its Colour option in the site's
   *  products.json (e.g. "Black"), quoted as that variant. Omitted: the finish it was photographed in. */
  finish?: string;
  /** A B1 linear workstation's build (catalogue 'workstation_b1', Workplace plan): sides, seats and
   *  options. Its width, depth and height follow from it (workstationItem.ts). */
  workstation?: WorkstationBuild;
  /** Furniture taken from an imported drawing as it is drawn (catalogue 'drawn_furniture'): its footprint,
   *  cm from its centre, unturned (drawnFurniture.ts). */
  outline?: Point[];
  locked?: boolean;
}

/** Mirrors WorkstationConfig (workstation/workstationBom.ts), which stays free of imports. */
export interface WorkstationBuild {
  /** The finished product's name, once the design is saved as one ("B1 8-seat glass"). */
  name?: string;
  sides: 'double' | 'single'; seats: number;
  pedestal: boolean; privacy: 'glass' | 'fabric'; wireTray: boolean; flipbox: boolean; namePlate: boolean;
  /** Assembled part by part in the designer: these parts in these slots (workstationBom.ts AssemblyPart). */
  assembly?: { kind: 'top' | 'endPanel' | 'b1Leg' | 'midLeg' | 'glass' | 'fabric' | 'modesty' | 'wireTray' | 'pedestal' | 'flipbox' | 'namePlate'; slot: string }[];
  /** Laid out freely in the designer: each part's centre, size (cm) and quarter turn (workstationBom.ts
   *  FreePart). Then `sides` follows from the tops and `seats` counts them. */
  parts?: { id: string; kind: NonNullable<WorkstationBuild['assembly']>[number]['kind']; x: number; y: number; w: number; d: number; h: number; rot: 0 | 90 | 180 | 270; partId?: string; partVersion?: number }[];
  /** Phase 6 parameters, component choices and configuration identity (workstationBom.ts WorkstationConfig). */
  dims?: { seatW?: number; seatD?: number; height?: number; screenH?: number; pedestal?: 'right' | 'left' };
  components?: Partial<Record<NonNullable<WorkstationBuild['assembly']>[number]['kind'], string>>;
  config?: { id: string; family?: string; familyVersion?: number; preset?: string; basedOn?: string; use?: 'standard' | 'customer'; customer?: string; project?: string;
    snapshot?: { of: string; parts: NonNullable<WorkstationBuild['parts']> }; priced?: { price: number; at: number } };
}

export interface ElementGroup {
  id: string;
  elementIds: string[];
}

export type StairType = 'straight' | 'l-shaped' | 'u-shaped' | 'spiral';

export interface Stair {
  id: string;
  position: Point;
  rotation: number;
  width: number;   // default 100cm
  depth: number;   // default 300cm
  riserCount: number; // default 14
  direction: 'up' | 'down';
  stairType: StairType; // default 'straight'
}

export interface Column {
  id: string;
  position: Point;
  rotation: number;
  shape: 'round' | 'square';
  diameter: number;  // cm (for round) or side length (for square)
  height: number;    // cm
  color: string;
}

export interface Measurement {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Annotation {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label?: string;
  offset: number; // perpendicular offset for dimension line (default 40)
}

export interface TextAnnotation {
  id: string;
  x: number;
  y: number;
  text: string;
  fontSize: number;
  color: string;
  rotation: number;
}

export interface GuideLine {
  id: string;
  orientation: 'horizontal' | 'vertical';
  position: number; // world coordinate (x for vertical, y for horizontal)
}

export interface BackgroundImage {
  dataUrl: string;
  position: Point;
  scale: number;
  opacity: number;
  rotation: number;
  locked: boolean;
}

/** A placed 2D entourage symbol (person, car, tree, …) for presentation plans */
export interface EntourageItem {
  id: string;
  defId: string; // id of a built-in EntourageDef or a project CustomEntourageDef
  position: Point; // center, world cm
  width: number; // real-world width in cm
  rotation: number; // degrees
  opacity?: number; // 0–1, default 1
  locked?: boolean;
}

/** User-uploaded PNG entourage symbol, stored on the project */
export interface CustomEntourageDef {
  id: string;
  name: string;
  dataUrl: string; // PNG as data URL
  aspect: number; // height / width
}

export interface Floor {
  id: string;
  name: string;
  level: number;
  /** Floor surface above ground in cm; omitted in legacy projects (level × 300). */
  elevation?: number;
  /** Room slab depth below the floor surface in cm; defaults to 5. */
  slabThickness?: number;
  walls: Wall[];
  rooms: Room[];
  doors: Door[];
  windows: Window[];
  furniture: FurnitureItem[];
  stairs: Stair[];
  columns: Column[];
  backgroundImage?: BackgroundImage;
  guides: GuideLine[];
  measurements: Measurement[];
  annotations: Annotation[];
  textAnnotations: TextAnnotation[];
  groups: ElementGroup[];
  entourage?: EntourageItem[];
}

export interface CustomModelDef {
  id: string;
  name: string;
  assetName: string; // filename within projectPackage.assets, without assets/
  sourceFilename: string;
  sha256: string; // digest of original GLB bytes, checked again before loading
  byteLength: number;
  width: number; // cm
  depth: number; // cm
  height: number; // cm
  attribution?: string;
  license?: string;
  sourceUrl?: string;
  /** Catalog furniture type (e.g. 'sofa') used for the plan symbol and as the
   * procedural fallback of placed copies. Absent means a generic object. */
  catalogId?: string;
  /** The furniture catalogue product (and variant) this model was placed from (Furniture Library,
   *  server/officein_catalog.py /items). Every piece placed with this model is that product: what a
   *  bill of materials maps it by. Absent for models imported into the plan directly. */
  catalogProduct?: CatalogProductRef;
}

/** A placed model's catalogue product: its id never changes; sku and name are as they were when placed. */
export interface CatalogProductRef {
  id: string;
  sku: string;
  name?: string;
  variantId?: string;
}

/** Sibling planner blocks retained through import and export. Apple capture keys never qualify. */
export const INTERCHANGE_BLOCK_KEYS = ['openkitchen3d', 'openlandscape3d', 'opencatio3d'] as const;
export type InterchangeBlockKey = typeof INTERCHANGE_BLOCK_KEYS[number];

/** Prepared-RoomPlan data the web model cannot hold; utils/interchange.ts re-emits it verbatim. */
export interface InterchangeState {
  version: 1;
  /** Top-level sibling blocks exactly as imported, keyed by INTERCHANGE_BLOCK_KEYS. */
  blocks: Record<string, unknown>;
  /** Object identifier → that object's `attributes` (openkitchen3dRole, sku, plantId, opencatio3dKind, …). */
  attributes?: Record<string, Record<string, unknown>>;
  /** The file's top-level `defaults` object. */
  defaults?: Record<string, unknown>;
  /** The file's top-level `planNotes`. */
  planNotes?: string;
}

export interface Project {
  customModels?: CustomModelDef[];
  attachmentNames?: Record<string, string>;
  projectPackage?: ProjectPackageState;
  interchange?: InterchangeState;
  id: string;
  name: string;
  description?: string;
  floors: Floor[];
  activeFloorId: string;
  createdAt: Date;
  updatedAt: Date;
  customEntourage?: CustomEntourageDef[];
}
