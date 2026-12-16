/**
 * The plan canvas in the site's brand look (Workplace plan: Rockworth tokens in app.css). The canvas
 * code paints with fixed colours; on a branded site its 2D context maps them as they are set, so the
 * drawing code stays as it is: warm ivory ground and grid, charcoal walls, olive selection and
 * highlights, readable dimensions, and the brand font. Exports (PNG, PDF) use their own contexts and
 * keep the neutral colours.
 */

const OLIVE = '#657c3e';

/** Fixed canvas colours → Rockworth tokens (lower-case #rgb / #rrggbb; an alpha suffix is kept). */
const ROCKWORTH: Record<string, string> = {
  // Selection, hover and snapping highlights: olive
  '#3b82f6': OLIVE, '#2563eb': '#52662f', '#60a5fa': '#8a9a62', '#93c5fd': '#aab886', '#bfdbfe': '#cbd4ae',
  '#dbeafe': '#e3e8d2', '#eff6ff': '#eef0e4', '#6366f1': OLIVE,
  // Distance-to-wall badges of the selected piece
  '#f97316': OLIVE, '#ea580c': '#52662f',
  // Ground and grid: warm ivory
  '#f8f9fa': '#f5f1e9', '#fafafa': '#f5f1e9', '#f1f3f5': '#efeadf', '#f0f1f3': '#efeadf',
  '#e8eaed': '#ebe5d8', '#e5e7eb': '#e2dccf', '#d1d5db': '#d9d1c0', '#cbd5e1': '#d6cfbf',
  // Walls and linework: charcoal
  '#444': '#252925', '#444444': '#252925', '#404040': '#252925', '#333333': '#232220', '#333': '#232220',
  '#555': '#3a3835', '#666': '#4a4741', '#999': '#8a8478',
  // Labels and dimensions: high-contrast charcoal and warm grey
  '#1e293b': '#252925', '#374151': '#3a3835', '#64748b': '#6e6a60', '#6b7280': '#6e6a60', '#b0b8c4': '#7d776b',
};
const BLUE_RGB = /rgba?\(\s*59\s*,\s*130\s*,\s*246\s*(,\s*[\d.]+\s*)?\)/g;
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/;

export function brandColor(value: string): string {
  const v = value.trim().toLowerCase();
  const hex = HEX.exec(v);
  if (hex) {
    const mapped = ROCKWORTH[`#${hex[1]}`];
    return mapped ? mapped + (hex[2] ?? '') : value;
  }
  return value.replace(BLUE_RGB, (_m, alpha?: string) => `rgba(101, 124, 62${alpha ?? ', 1'})`);
}

/** Canvas text in the brand font instead of the generic sans-serif. */
export function brandFont(value: string): string {
  return value.replace(/(^|\s)(sans-serif|system-ui)\b/, '$1"DM Sans Variable", sans-serif');
}

/** A plan sets the same few colours and fonts thousands of times a redraw: map each once. */
function remembered(map: (v: string) => string): (v: string) => string {
  const seen = new Map<string, string>();
  return v => {
    let out = seen.get(v);
    if (out === undefined) {
      out = map(v);
      if (seen.size > 2000) seen.clear();
      seen.set(v, out);
    }
    return out;
  };
}

/** Maps the colours and font this context is given to the brand's. Call once on the editor's canvas. */
export function brandContext(ctx: CanvasRenderingContext2D): void {
  const proto = Object.getPrototypeOf(ctx) as CanvasRenderingContext2D;
  const wrap = (prop: 'fillStyle' | 'strokeStyle' | 'shadowColor' | 'font', map: (v: string) => string) => {
    const desc = Object.getOwnPropertyDescriptor(proto, prop);
    if (!desc?.get || !desc.set) return;
    Object.defineProperty(ctx, prop, {
      configurable: true,
      get() { return desc.get!.call(this); },
      set(v: unknown) { desc.set!.call(this, typeof v === 'string' ? map(v) : v); },
    });
  };
  wrap('fillStyle', remembered(brandColor));
  wrap('strokeStyle', remembered(brandColor));
  wrap('shadowColor', remembered(brandColor));
  wrap('font', remembered(brandFont));
}
