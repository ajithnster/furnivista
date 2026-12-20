/**
 * Exports of a kept bill of materials (Phase 7), all from the BOM as it was generated (nothing recalculated):
 *
 * - CSV: one flat row per line (counted components, then visual-only objects and processes, marked as such), for
 *   further processing.
 * - Excel (.xlsx): Summary, BOM (with its hierarchy, filters and a frozen header), Validation and Cost sheets. Written
 *   directly as Office Open XML with jszip (already a dependency); no spreadsheet library.
 * - PDF: a product specification (jspdf): name, configuration id and revision, a 3D preview where one is given,
 *   overall dimensions, finishes, the component list and the manufacturing validation summary. No prices.
 */
import { bomTotals, groupPath, type Bom, type BomLine } from './manufacturingBom';

type Say = (key: string, vars?: Record<string, string | number>) => string;

const roleText = (l: BomLine, say: Say) => say(`bom.role.${l.role}`);
const dateText = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

/** The columns every export shares (one row per line). */
function rows(b: Bom, say: Say): (string | number | null)[][] {
  return [...b.lines, ...b.excluded].map(l => [
    l.no, l.id, groupPath(b, l.group), l.component ?? '', l.sku ?? '', l.name, l.category, l.role === 'component' ? l.qty : 0, l.uom,
    l.size?.l || null, l.size?.d || null, l.size?.h || null, l.sizeText, l.material ?? '', l.finish ?? '', l.version ?? '',
    l.instances.join(' '), l.unitCost, roleText(l, say), l.notes.join(' '),
  ]);
}
const HEAD = ['no', 'lineId', 'assembly', 'componentId', 'sku', 'name', 'category', 'qty', 'uom', 'length', 'depth', 'height', 'size',
  'material', 'finish', 'version', 'instances', 'unitCost', 'counted', 'notes'];

// ---- CSV ----

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (typeof v === 'string' && /^[=+@\t\r]/.test(s)) s = `'${s}`;     // not read as a formula by a spreadsheet
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** A flat component list: a header row, then one row per line. */
export function bomCsv(b: Bom, say: Say): string {
  const head = HEAD.map(h => say(`bom.col.${h}`));
  return '\uFEFF' + [head, ...rows(b, say)].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// ---- Excel ----

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  // characters XML 1.0 does not allow
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
type Cell = string | number | null | undefined | { v: string | number; s: number };
/** One worksheet: rows of cells (strings inline, numbers as numbers); style 1 bold, 2 bold heading, 3 money. */
function sheetXml(data: Cell[][], o: { widths?: number[]; freeze?: boolean; filter?: boolean; headerRow?: number } = {}): string {
  const out: string[] = [];
  data.forEach((row, r) => {
    const cells = row.map((c, i) => {
      if (c === null || c === undefined || c === '') return '';
      const ref = `${colName(i)}${r + 1}`;
      const style = typeof c === 'object' ? c.s : (o.headerRow !== undefined && r === o.headerRow ? 1 : 0);
      const v = typeof c === 'object' ? c.v : c;
      const s = style ? ` s="${style}"` : '';
      return typeof v === 'number' && Number.isFinite(v)
        ? `<c r="${ref}"${s}><v>${v}</v></c>`
        : `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${xml(String(v))}</t></is></c>`;
    }).join('');
    out.push(`<row r="${r + 1}">${cells}</row>`);
  });
  const cols = o.widths ? `<cols>${o.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  const view = o.freeze && o.headerRow !== undefined
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${o.headerRow + 1}" topLeftCell="A${o.headerRow + 2}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const width = Math.max(1, ...data.map(r => r.length));
  const filter = o.filter && o.headerRow !== undefined && data.length > o.headerRow + 1
    ? `<autoFilter ref="A${o.headerRow + 1}:${colName(width - 1)}${data.length}"/>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${view}${cols}<sheetData>${out.join('')}</sheetData>${filter}</worksheet>`;
}
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEFEDE6"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/** The sheets' contents (kept apart from the file format, so they can be checked). */
export function bomSheets(b: Bom, say: Say): { name: string; data: Cell[][]; widths: number[]; headerRow?: number }[] {
  const s = b.summary, t = bomTotals(b);
  const bold = (v: string | number) => ({ v, s: 1 }), money = (v: number | null) => v === null ? null : { v, s: 3 };
  const summary: Cell[][] = [
    [{ v: say('bom.title'), s: 2 }],
    [],
    [bold(say('bom.f.name')), s.name],
    [bold(say('bom.f.configId')), s.configId],
    [bold(say('bom.f.revision')), s.revision],
    [bold(say('bom.f.status')), say(`config.status.${s.status}`)],
    [bold(say('bom.f.family')), s.familyName ?? s.family ?? ''],
    [bold(say('bom.f.use')), say(`bom.use.${s.use}`) + (s.customer ? ` · ${s.customer}` : '') + (s.project ? ` · ${s.project}` : '')],
    [bold(say('bom.f.basedOn')), s.basedOn ?? ''],
    [bold(say('bom.f.build')), say('bom.build', { seats: s.seats, sides: say(`bom.sides.${s.sides}`) })],
    [bold(say('bom.f.overall')), `${s.overall.w} × ${s.overall.d} × ${s.overall.h} mm`],
    ...(s.tabletop ? [[bold(say('bom.f.tabletop')), `${s.tabletop.w} × ${s.tabletop.d} mm`]] : []),
    ...(s.workHeight ? [[bold(say('bom.f.workHeight')), `${s.workHeight} mm`]] : []),
    ...(s.screenHeight ? [[bold(say('bom.f.screenHeight')), `${s.screenHeight} mm`]] : []),
    ...(s.pedestalSide ? [[bold(say('bom.f.pedestalSide')), say(`config.${s.pedestalSide}`)]] : []),
    ...s.finishes.map(f => [bold(f.part), f.finish]),
    [],
    [bold(say('bom.f.bomRevision')), b.revision ?? ''],
    [bold(say('bom.f.generated')), dateText(b.generatedAt)],
    [bold(say('bom.f.lines')), t.lines],
    [bold(say('bom.f.pieces')), t.pieces],
    [bold(say('bom.f.errors')), b.validation.errors.length],
    [bold(say('bom.f.warnings')), b.validation.warnings.length],
  ];
  const bomHead = HEAD.map(h => say(`bom.col.${h}`));
  const bom: Cell[][] = [bomHead, ...rows(b, say).map(r => r.map((v, i) => HEAD[i] === 'unitCost' ? money(v as number | null) : v))];
  const validation: Cell[][] = [[say('bom.col.level'), say('bom.col.message'), say('bom.col.lineId'), say('bom.col.componentId')],
    ...[...b.validation.errors, ...b.validation.warnings, ...b.validation.notes].map(i => [say(`bom.level.${i.level}`), i.message, i.line ?? '', i.component ?? ''])];
  if (validation.length === 1) validation.push([say('bom.level.ok'), say('bom.ready')]);
  const c = b.cost;
  const cost: Cell[][] = [
    [{ v: say('bom.costTitle'), s: 2 }], [say('bom.costHelp')], [],
    [bold(say('bom.col.name')), bold(say('bom.col.qty')), bold(say('bom.col.unitCost')), bold(say('bom.col.amount'))],
    ...b.lines.filter(l => l.unitCost !== null).map(l => [l.name + (l.sizeText ? ` (${l.sizeText})` : ''), l.qty, money(l.unitCost), money(Math.round(l.qty * l.unitCost! * 100) / 100)]),
    [],
    [bold(say('bom.cost.components')), null, null, money(c.components)],
    [bold(say('bom.cost.packing')), null, null, money(c.estimate.packing)],
    [bold(say('bom.cost.overhead')), null, null, money(c.estimate.overhead)],
    [bold(say('bom.cost.pedestals')), null, null, money(c.pedestals)],
    [bold(say('bom.cost.total')), null, null, money(c.estimate.total)],
    ...(c.uncosted.length ? [[], [bold(say('bom.cost.uncosted')), c.uncosted.join(', ')]] : []),
  ];
  return [
    { name: say('bom.sheet.summary'), data: summary, widths: [28, 60] },
    { name: say('bom.sheet.bom'), data: bom, widths: [6, 34, 30, 22, 18, 44, 18, 8, 7, 9, 9, 9, 18, 24, 16, 9, 30, 12, 12, 40], headerRow: 0 },
    { name: say('bom.sheet.validation'), data: validation, widths: [12, 90, 34, 22], headerRow: 0 },
    { name: say('bom.sheet.cost'), data: cost, widths: [52, 8, 14, 14] },
  ];
}

/** The BOM as an Excel workbook (.xlsx bytes). */
export async function bomXlsx(b: Bom, say: Say): Promise<Uint8Array> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const sheets = bomSheets(b, say);
  const safe = (n: string, i: number) => xml(n.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || `Sheet${i + 1}`);
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
  zip.file('docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(`${b.summary.name} · ${say('bom.title')}`)}</dc:title><dc:creator>OfficeIn</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date(b.generatedAt).toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`);
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${safe(s.name, i)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${sheets.some(s => s.headerRow !== undefined) ? `<definedNames>${sheets.map((s, i) => s.headerRow !== undefined && s.data.length > 1 ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${safe(s.name, i)}'!$A$1:$${colName(Math.max(...s.data.map(r => r.length)) - 1)}$${s.data.length}</definedName>` : '').join('')}</definedNames>` : ''}</workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml', STYLES);
  sheets.forEach((s, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.data, { widths: s.widths, headerRow: s.headerRow, freeze: s.headerRow !== undefined, filter: s.headerRow !== undefined })));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

// ---- PDF specification ----

/** A product specification (A4): no prices. `image`: a PNG data URL of the workstation (its 3D preview). */
export async function bomPdf(b: Bom, say: Say, image?: string | null): Promise<ArrayBuffer> {
  const { default: jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, M = 14, s = b.summary;
  let y = M;
  const ink = (r: number, g = r, bl = r) => doc.setTextColor(r, g, bl);
  // Header
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); ink(110);
  doc.text(say('bom.pdf.kicker').toUpperCase(), M, y + 3);
  doc.setFontSize(18); ink(25);
  const title = doc.splitTextToSize(s.name, image ? 110 : W - 2 * M) as string[];
  doc.text(title, M, y + 11); y += 11 + (title.length - 1) * 7;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); ink(80);
  doc.text(`${say('bom.f.configId')}: ${s.configId}   ·   ${say('bom.f.revision')} ${s.revision} (${say(`config.status.${s.status}`)})   ·   ${say('bom.f.bomRevision')} ${b.revision ?? '—'}`, M, y + 6);
  doc.text(`${say('bom.f.generated')}: ${dateText(b.generatedAt)}`, M, y + 11);
  y += 16;
  // Preview and key facts side by side
  const facts: [string, string][] = [
    [say('bom.f.family'), s.familyName ?? s.family ?? '—'],
    [say('bom.f.use'), say(`bom.use.${s.use}`) + (s.customer ? ` · ${s.customer}` : '')],
    ...(s.project ? [[say('bom.f.project'), s.project] as [string, string]] : []),
    [say('bom.f.build'), say('bom.build', { seats: s.seats, sides: say(`bom.sides.${s.sides}`) })],
    [say('bom.f.overall'), `${s.overall.w} × ${s.overall.d} × ${s.overall.h} mm`],
    ...(s.tabletop ? [[say('bom.f.tabletop'), `${s.tabletop.w} × ${s.tabletop.d} mm`] as [string, string]] : []),
    ...(s.workHeight ? [[say('bom.f.workHeight'), `${s.workHeight} mm`] as [string, string]] : []),
    ...(s.screenHeight ? [[say('bom.f.screenHeight'), `${s.screenHeight} mm`] as [string, string]] : []),
    ...(s.pedestalSide ? [[say('bom.f.pedestalSide'), say(`config.${s.pedestalSide}`)] as [string, string]] : []),
  ];
  const top = y;
  if (image) {
    try { doc.addImage(image, 'PNG', W - M - 78, top, 78, 58); } catch { /* no preview */ }
  }
  doc.setFontSize(9.5);
  for (const [k, v] of facts) {
    doc.setFont('helvetica', 'bold'); ink(60); doc.text(k, M, y + 4);
    doc.setFont('helvetica', 'normal'); ink(25);
    const lines = doc.splitTextToSize(v, image ? 60 : 120) as string[];
    doc.text(lines, M + 40, y + 4); y += 5.5 * lines.length;
  }
  y = Math.max(y, image ? top + 60 : y) + 4;
  // Finishes
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11); ink(25); doc.text(say('bom.pdf.finishes'), M, y + 4); y += 8;
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal'); ink(40);
  doc.text(s.finishes.map(f => `${f.part}: ${f.finish}`).join('   ·   '), M, y + 2, { maxWidth: W - 2 * M }); y += 9;
  // Components
  const cols: [string, number, (l: BomLine) => string][] = [
    ['#', 8, l => String(l.no)],
    [say('bom.col.name'), 58, l => l.name],
    [say('bom.col.sku'), 28, l => l.sku ?? '—'],
    [say('bom.col.qty'), 14, l => l.role === 'component' ? `${l.qty} ${l.uom}` : say(`bom.role.${l.role}`)],
    [say('bom.col.size'), 30, l => l.sizeText || '—'],
    [say('bom.col.material'), 26, l => l.material ?? '—'],
    [say('bom.col.finish'), 18, l => l.finish ?? '—'],
  ];
  const header = () => {
    doc.setFillColor(239, 237, 230); doc.rect(M, y, W - 2 * M, 7, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); ink(50);
    let x = M + 1.5; for (const [h, w] of cols) { doc.text(h, x, y + 4.8); x += w; }
    y += 8;
  };
  const page = () => { doc.addPage(); y = M; };
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11); ink(25); doc.text(say('bom.pdf.components'), M, y + 4); y += 7;
  header();
  let group = '';
  for (const l of [...b.lines, ...b.excluded]) {
    const cells = cols.map(([, w, f]) => doc.splitTextToSize(f(l), w - 2.5) as string[]);
    const h = Math.max(...cells.map(c => c.length)) * 3.9 + 2;
    const g = groupPath(b, l.group);
    if (y + h + (g !== group ? 6 : 0) > 285) { page(); header(); group = ''; }
    if (g !== group) {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); ink(90); doc.text(g, M + 1.5, y + 3.5); y += 5.5; group = g;
    }
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); ink(l.role === 'component' ? 25 : 120);
    let x = M + 1.5; cells.forEach((c, i) => { doc.text(c, x, y + 3.2); x += cols[i][1]; });
    y += h; doc.setDrawColor(225); doc.line(M, y - 0.8, W - M, y - 0.8);
  }
  // Validation summary
  const v = b.validation;
  if (y > 250) page();
  y += 5;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11); ink(25); doc.text(say('bom.pdf.validation'), M, y + 4); y += 8;
  doc.setFontSize(9.5); doc.setFont('helvetica', 'normal');
  ink(v.errors.length ? 170 : 40, v.errors.length ? 40 : 110, 40);
  doc.text(v.errors.length ? say('bom.pdf.blocked', { errors: v.errors.length, warnings: v.warnings.length }) : say('bom.pdf.ready', { warnings: v.warnings.length }), M, y + 2); y += 7;
  ink(50); doc.setFontSize(8.5);
  for (const i of [...v.errors, ...v.warnings].slice(0, 30)) {
    const lines = doc.splitTextToSize(`${say(`bom.level.${i.level}`)}: ${i.message}`, W - 2 * M) as string[];
    if (y + lines.length * 4 > 285) page();
    doc.text(lines, M, y + 2); y += lines.length * 4 + 1;
  }
  if (v.errors.length + v.warnings.length > 30) doc.text(say('bom.pdf.more', { count: v.errors.length + v.warnings.length - 30 }), M, y + 2);
  // Footer on every page
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p); doc.setFontSize(8); ink(130); doc.setFont('helvetica', 'normal');
    doc.text(`${s.name} · ${s.configId} · ${say('bom.f.revision')} ${s.revision}`, M, 292);
    doc.text(say('bom.pdf.page', { page: p, pages }), W - M, 292, { align: 'right' });
  }
  return doc.output('arraybuffer');
}

/** Hand a file to the browser to save. */
export function download(data: BlobPart, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
/** A file name for an export: "<name> - BOM r3.xlsx". */
export const exportName = (b: Bom, ext: string) =>
  `${(b.summary.name || 'workstation').replace(/[^\w\- .]+/g, '').trim() || 'workstation'} - BOM r${b.revision ?? 0}.${ext}`;
