/** Requirements for a project of B1 workstation clusters: finished products, parts and materials,
 *  as CSV files (open in Excel). Run:  node tools/workstation-bom/requirements.ts <project.json> [out folder]
 *  project.json: { name, pedestal?: { cushionTop }, clusters: [{ sides: "double"|"single", seats, qty,
 *  pedestal?, privacy?: "glass"|"fabric", wireTray?, flipbox?, namePlate? }] } (options default as in the editor). */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { DEFAULT_OPTIONS, MARGIN, PARTS, requirements, type ClusterOrder } from '../../openPlan3D/src/lib/workstation/workstationBom.ts';

const [input, outArg] = process.argv.slice(2);
if (!input) { console.error('Usage: node tools/workstation-bom/requirements.ts <project.json> [out folder]'); process.exit(1); }
const project = JSON.parse(readFileSync(input, 'utf8'));
const orders: ClusterOrder[] = project.clusters.map(({ qty, ...c }: any) => ({ config: { ...DEFAULT_OPTIONS, ...c }, qty }));
const req = requirements(orders, project.pedestal ?? { cushionTop: false });

const out = outArg ?? join(dirname(input), basename(input, '.json') + '-requirements');
mkdirSync(out, { recursive: true });
const cell = (v: unknown) => typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : `"${String(v ?? '').replace(/"/g, '""')}"`;
const csv = (file: string, head: string[], rows: unknown[][]) =>
  writeFileSync(join(out, file), '﻿' + [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n');

csv('products.csv', ['Product', 'Qty', 'Unit cost (₹)', `Unit price at ${MARGIN * 100}% margin (₹)`, 'Total cost (₹)', 'Total price (₹)', 'Counted, not priced in the sheet'],
  req.products.map(p => [p.name, p.qty, p.unitCost, p.unitPrice, p.unitCost * p.qty, p.unitPrice * p.qty, p.uncosted.map(id => PARTS[id].name).join('; ')]));
csv('parts.csv', ['Part', 'Size', 'Made / bought', 'Qty', 'Unit price (₹)', 'Total (₹)'],
  req.parts.map(l => [l.part.name, l.part.size ?? '', l.part.kind === 'uncosted' ? 'not priced in the sheet' : l.part.kind, l.qty,
    l.unitPrice ?? (l.total !== undefined ? 'double/single differ' : ''), l.total ?? '']));
csv('materials.csv', ['Material', 'Unit', 'Qty', 'Cost (₹)'],
  [...req.materials.map(m => [m.material.name, m.material.unit, m.qty, m.cost]), ['Labour (made parts)', '₹', '', req.labour]]);
console.log(`${project.name}\n→ ${out}/products.csv, parts.csv, materials.csv`);
for (const p of req.products) console.log(`  ${p.qty} × ${p.name}`);
