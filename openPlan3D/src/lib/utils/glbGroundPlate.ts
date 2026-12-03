/** Image-to-3D generators (TRELLIS among them) often rebuild the studio floor
 * from the photo as a thin slab under the object. That slab inflates the
 * footprint and the file size. This removes it when it is unmistakable:
 * flat, at the very bottom, much wider than everything else, with most of
 * the model left over. Anything unusual about the file leaves it untouched. */
import { readGLB, viewBytes, writeGLB, type GLBContainer } from './glbContainer';

const componentBytes: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const typeComponents: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

type Box = { min: number[]; max: number[] };
const emptyBox = (): Box => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
function grow(box: Box, x: number, y: number, z: number) {
  const v = [x, y, z];
  for (let k = 0; k < 3; k++) { box.min[k] = Math.min(box.min[k], v[k]); box.max[k] = Math.max(box.max[k], v[k]); }
}
const extent = (box: Box, axis: number) => box.max[axis] - box.min[axis];

/** Read accessor elements as numbers, honouring view stride. */
function readAccessor(container: GLBContainer, id: number) {
  const accessor = container.json.accessors[id], view = container.json.bufferViews[accessor.bufferView];
  const size = componentBytes[accessor.componentType], components = typeComponents[accessor.type];
  const elementSize = size * components, stride = view.byteStride ?? elementSize;
  const bytes = viewBytes(container, accessor.bufferView), data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const base = accessor.byteOffset ?? 0;
  const at = (index: number, component: number) => {
    const offset = base + index * stride + component * size;
    switch (accessor.componentType) {
      case 5126: return data.getFloat32(offset, true);
      case 5125: return data.getUint32(offset, true);
      case 5123: return data.getUint16(offset, true);
      case 5121: return data.getUint8(offset);
      case 5122: return data.getInt16(offset, true);
      default: return data.getInt8(offset);
    }
  };
  return { accessor, bytes, base, stride, elementSize, components, at };
}

/** Plain layout only: static nodes, indexed triangles, one dedicated view per accessor. */
function supported(json: Record<string, any>) {
  if ((json.nodes ?? []).some((node: any) => node.matrix || node.translation || node.rotation || node.scale || node.skin !== undefined)) return false;
  const owners = new Map<number, number>();
  const own = (view: unknown) => { if (typeof view !== 'number') return false; owners.set(view, (owners.get(view) ?? 0) + 1); return true; };
  for (const image of json.images ?? []) if (image.bufferView !== undefined) own(image.bufferView);
  for (const accessor of json.accessors ?? []) {
    if (accessor.sparse || !own(accessor.bufferView) || !componentBytes[accessor.componentType] || !typeComponents[accessor.type]) return false;
  }
  if ([...owners.values()].some(count => count > 1)) return false;
  for (const mesh of json.meshes ?? []) for (const primitive of mesh.primitives ?? []) {
    if ((primitive.mode ?? 4) !== 4 || primitive.indices === undefined || primitive.targets?.length) return false;
    const position = json.accessors[primitive.attributes?.POSITION];
    if (!position || position.type !== 'VEC3' || position.componentType !== 5126) return false;
    for (const id of Object.values(primitive.attributes) as number[]) {
      const accessor = json.accessors[id];
      if ((componentBytes[accessor.componentType] * typeComponents[accessor.type]) % 4) return false;
    }
  }
  return true;
}

export function removeGroundPlate(bytes: Uint8Array): { bytes: Uint8Array; removedVertices: number } {
  const container = readGLB(bytes), { json } = container;
  if (!container.binary || !supported(json)) return { bytes, removedVertices: 0 };
  type Component = { primitive: Record<string, any>; root: number; count: number; box: Box };
  const components: Component[] = [], roots = new Map<Record<string, any>, Int32Array>();
  const overall = emptyBox();
  let total = 0;
  for (const mesh of json.meshes ?? []) for (const primitive of mesh.primitives) {
    const positions = readAccessor(container, primitive.attributes.POSITION), indices = readAccessor(container, primitive.indices);
    const count = positions.accessor.count, parent = new Int32Array(count).map((_, i) => i);
    const find = (x: number) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
    for (let t = 0; t + 2 < indices.accessor.count; t += 3) {
      const a = find(indices.at(t, 0)), b = find(indices.at(t + 1, 0)), c = find(indices.at(t + 2, 0));
      parent[b] = a; parent[find(c)] = a;
    }
    const byRoot = new Map<number, Component>();
    for (let i = 0; i < count; i++) {
      const root = find(i);
      let component = byRoot.get(root);
      if (!component) { component = { primitive, root, count: 0, box: emptyBox() }; byRoot.set(root, component); components.push(component); }
      const x = positions.at(i, 0), y = positions.at(i, 1), z = positions.at(i, 2);
      component.count++; grow(component.box, x, y, z); grow(overall, x, y, z);
    }
    for (let i = 0; i < count; i++) parent[i] = find(i);
    roots.set(primitive, parent); total += count;
  }
  const height = extent(overall, 1);
  if (!(height > 0)) return { bytes, removedVertices: 0 };
  const low = (c: Component) => extent(c.box, 1) <= height * 0.03 && c.box.min[1] - overall.min[1] <= height * 0.02;
  const rest = emptyBox();
  let restCount = 0;
  for (const c of components) if (!low(c)) { restCount += c.count; for (const k of [0, 1, 2]) { rest.min[k] = Math.min(rest.min[k], c.box.min[k]); rest.max[k] = Math.max(rest.max[k], c.box.max[k]); } }
  if (restCount < total * 0.2) return { bytes, removedVertices: 0 };
  const wide = components.filter(c => low(c) && (extent(c.box, 0) > extent(rest, 0) * 1.3 || extent(c.box, 2) > extent(rest, 2) * 1.3));
  if (!wide.length) return { bytes, removedVertices: 0 };
  // Generated slabs come in many unwelded fragments: the wide pieces fix the
  // slab's height band, and every flat piece inside that band goes with them.
  const tolerance = height * 0.01;
  const bandLow = Math.min(...wide.map(c => c.box.min[1])) - tolerance, bandHigh = Math.max(...wide.map(c => c.box.max[1])) + tolerance;
  const plate = components.filter(c => low(c) && c.box.min[1] >= bandLow && c.box.max[1] <= bandHigh);

  const replace = new Map<number, Uint8Array>();
  let removedVertices = 0;
  for (const [primitive, parent] of roots) {
    const drop = new Set(plate.filter(c => c.primitive === primitive).map(c => c.root));
    if (!drop.size) continue;
    const positions = readAccessor(container, primitive.attributes.POSITION);
    const remap = new Int32Array(positions.accessor.count).fill(-1);
    let kept = 0;
    for (let i = 0; i < remap.length; i++) if (!drop.has(parent[i])) remap[i] = kept++;
    // A primitive made only of slab would be left empty and invalid; keep the file as it was.
    if (!kept) return { bytes, removedVertices: 0 };
    removedVertices += remap.length - kept;
    for (const id of Object.values(primitive.attributes) as number[]) {
      const source = readAccessor(container, id), out = new Uint8Array(kept * source.elementSize);
      for (let i = 0; i < remap.length; i++) if (remap[i] >= 0) {
        const from = source.base + i * source.stride;
        out.set(source.bytes.subarray(from, from + source.elementSize), remap[i] * source.elementSize);
      }
      const accessor = json.accessors[id];
      accessor.count = kept; delete accessor.byteOffset;
      json.bufferViews[accessor.bufferView].byteStride = undefined;
      replace.set(accessor.bufferView, out);
      if (id === primitive.attributes.POSITION) {
        const box = emptyBox(), floats = new Float32Array(out.buffer);
        for (let i = 0; i < floats.length; i += 3) grow(box, floats[i], floats[i + 1], floats[i + 2]);
        accessor.min = box.min; accessor.max = box.max;
      }
    }
    const indices = readAccessor(container, primitive.indices), triangles: number[] = [];
    for (let t = 0; t + 2 < indices.accessor.count; t += 3) {
      const a = remap[indices.at(t, 0)], b = remap[indices.at(t + 1, 0)], c = remap[indices.at(t + 2, 0)];
      if (a >= 0 && b >= 0 && c >= 0) triangles.push(a, b, c);
    }
    const accessor = json.accessors[primitive.indices];
    Object.assign(accessor, { componentType: 5125, count: triangles.length });
    delete accessor.byteOffset; delete accessor.min; delete accessor.max;
    replace.set(accessor.bufferView, new Uint8Array(new Uint32Array(triangles).buffer));
  }
  for (const view of json.bufferViews) if (view.byteStride === undefined) delete view.byteStride;
  return { bytes: writeGLB(container, replace), removedVertices };
}
