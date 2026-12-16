import { expect, it } from 'vitest';
import { translate, type TranslationKey } from '$lib/i18n';
import { PART_PALETTES, finishGroup, finishOrders, finishShort, finishSummary } from '$lib/workstation/workstationItem';
import { createWorkstationModel } from '$lib/workstation/workstationModel3d';
import { DEFAULT_WORKSTATION, workstationColors } from '$lib/workstation/workstationItem';

const say = (key: TranslationKey) => translate('en', key);

it('offers wood, plain and metallic finishes, each colour once per part', () => {
  for (const [part, list] of Object.entries(PART_PALETTES)) expect(new Set(list.map(([v]) => v)).size, part).toBe(list.length);
  expect(PART_PALETTES.top.filter(([, , g]) => g === 'wood').map(([, k]) => say(k))).toEqual(['Natural oak', 'Light maple', 'Teak', 'Walnut', 'Wenge', 'Ash grey']);
  expect(PART_PALETTES.frame.map(([, k, g]) => `${say(k)} ${g}`)).toEqual(['Silver grey metal', 'Graphite metal', 'Black metal', 'Frosty white metal', 'Chrome chrome']);
  expect(finishGroup('top', '#7A5236')).toBe('wood');
  expect(finishGroup('panel', '#2f3236')).toBe('solid');       // a black panel is laminate…
  expect(finishGroup('frame', '#2f3236')).toBe('metal');       // …a black frame powder-coated steel
  expect(finishGroup('frame', '#123456')).toBe('metal');
});

it('says which finishes a workstation is in', () => {
  const c = { privacy: 'glass' as const, pedestal: true };
  expect(finishSummary(c, { top: '#7a5236', frame: '#d6dade', pedestal: '#55595e' }, say))
    .toBe('Top: Walnut · Privacy screen: Clear · End and modesty panels: Frosty white · Legs and rails: Chrome · Pedestals: Graphite');
  expect(finishShort(c, { top: '#4b3527', frame: '#b8bcc2' }, say)).toBe('Wenge top, silver grey frame');
});

it('lists the plan’s workstations by finish for ordering', () => {
  const ws = (top: string) => ({ id: top + Math.random(), catalogId: 'workstation_b1', workstation: { ...DEFAULT_WORKSTATION, name: 'Team desk' }, partColors: { top }, position: { x: 0, y: 0 }, rotation: 0, scale: { x: 1, y: 1, z: 1 } });
  const project = { floors: [{ furniture: [ws('#7a5236'), ws('#7a5236'), ws('#a0703f')] }] } as never;
  const rows = finishOrders(project);
  expect(rows.map(r => [r.name, r.qty, r.finishes.split(' · ')[0]])).toEqual([['Team desk', 2, 'Top: Walnut'], ['Team desk', 1, 'Top: Teak']]);
});

it('builds metal and wood parts with their own materials', () => {
  const model = createWorkstationModel(DEFAULT_WORKSTATION, workstationColors(DEFAULT_WORKSTATION, { frame: '#d6dade' }));
  const metals = new Set<number>();
  model.traverse(o => { const m = (o as { material?: { metalness?: number } }).material; if (m?.metalness !== undefined) metals.add(m.metalness); });
  expect(metals.has(1)).toBe(true);                             // chrome
});
