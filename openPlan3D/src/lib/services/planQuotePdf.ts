/** A confirmed plan quote as an A4 PDF (jspdf, loaded on demand): the priced lines with their subtotal, then the
 *  lines awaiting a price and those unavailable, never in the subtotal. Only what the quote kept is printed. */
import { formatMoney } from '$lib/catalog/catalogueQuery';
import { download } from '$lib/workstation/bomExport';
import { quoteSections, type PlanQuote, type QuoteLine } from './planQuote';

type Say = (key: string, vars?: Record<string, string | number>) => string;

/** The PDF's Helvetica has Latin-1 letters (é, ç, ã, ·) but no ₹ and no dashes beyond the hyphen: Rs. and -, accents
 *  outside Latin-1 dropped, anything else a space. */
const plain = (s: string) => s.replace(/₹/g, 'Rs. ').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
  .replace(/[^\x20-\x7e\xa0-\xff\n]/g, c => c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e\xa0-\xff]/g, ' '));

export async function planQuotePdf(q: PlanQuote, say: Say, locale = 'en'): Promise<ArrayBuffer> {
  const { default: jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, M = 14, BOTTOM = 280;
  const money = (n: number, c: string | null) => plain(formatMoney(n, c ?? 'INR', locale));
  const ink = (v: number) => doc.setTextColor(v, v, v);
  let y = M;
  const room = (h: number) => { if (y + h > BOTTOM) { doc.addPage(); y = M; } };

  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); ink(110); doc.text(plain(say('planQuote.pdf.kicker')).toUpperCase(), M, y + 3);
  doc.setFontSize(18); ink(25); doc.text(plain(say('planQuote.numbered', { number: q.number })), M, y + 11);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); ink(80);
  doc.text(plain(say('planQuote.keptOn', { date: q.createdAt.slice(0, 10), until: q.validUntil })), M, y + 17);
  y += 24;
  doc.setFont('helvetica', 'bold'); ink(40); doc.text(plain(say('planQuote.pdf.for')), M, y);
  doc.setFont('helvetica', 'normal');
  for (const s of [q.contact.name, q.contact.company, q.contact.email, q.contact.phone].filter(Boolean)) { y += 5; doc.text(plain(s), M, y); }
  if (q.project?.name) { y += 5; ink(80); doc.text(plain(`${say('planQuote.colPlan')}: ${q.project.name}`), M, y); }
  y += 10;

  const cols = { item: M, qty: W - M - 62, unit: W - M - 30, total: W - M };
  const header = (title: string) => {
    room(16);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); ink(25); doc.text(plain(title), M, y); y += 5;
    doc.setFontSize(8.5); ink(110);
    doc.text(plain(say('planQuote.colItem')), cols.item, y); doc.text(plain(say('planQuote.colQty')), cols.qty, y, { align: 'right' });
    doc.text(plain(say('planQuote.colUnit')), cols.unit, y, { align: 'right' }); doc.text(plain(say('planQuote.colTotal')), cols.total, y, { align: 'right' });
    y += 2; doc.setDrawColor(200); doc.line(M, y, W - M, y); y += 4;
  };
  const row = (l: QuoteLine) => {
    const name = doc.splitTextToSize(plain(l.name), cols.qty - M - 14) as string[];
    const ids = [l.sku ? `${say(l.ref.kind === 'workstation' ? 'planQuote.config' : 'planQuote.sku')} ${l.sku}` : '',
      l.ref.kind === 'workstation' && l.ref.revision ? say('planQuote.revision', { n: l.ref.revision }) : '', l.configuration?.variant ?? ''].filter(Boolean).join(' · ');
    const desc = l.description ? doc.splitTextToSize(plain(l.description), cols.qty - M - 14) as string[] : [];
    const extra = l.status === 'priced' ? `${say(`planQuote.source.${l.priceSource}`)}${l.priceAsOf ? ' · ' + say('planQuote.asOf', { date: l.priceAsOf }) : ''}`
      : say(`planQuote.reason.${l.reason ?? 'no_price'}`);
    const h = name.length * 4.5 + (ids ? 4 : 0) + desc.length * 3.8 + 4 + 2;
    room(h);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); ink(25); doc.text(name, cols.item, y);
    doc.setFont('helvetica', 'normal');
    doc.text(String(l.qty), cols.qty, y, { align: 'right' });
    if (l.status === 'priced' && l.unitPrice !== null && l.lineTotal !== null) {
      doc.text(money(l.unitPrice, l.currency), cols.unit, y, { align: 'right' });
      doc.setFont('helvetica', 'bold'); doc.text(money(l.lineTotal, l.currency), cols.total, y, { align: 'right' }); doc.setFont('helvetica', 'normal');
    } else {
      doc.text(plain(say(l.status === 'price_on_request' ? 'planQuote.priceOnRequest' : 'planQuote.unavailable')), cols.total, y, { align: 'right' });
    }
    let yy = y + name.length * 4.5;
    doc.setFontSize(8); ink(110);
    if (ids) { doc.text(plain(ids), cols.item, yy - 0.5); yy += 4; }
    if (desc.length) { ink(80); doc.text(desc, cols.item, yy - 0.5); yy += desc.length * 3.8; }
    ink(l.status === 'priced' ? 120 : 140); doc.text(plain(extra), cols.item, yy - 0.5);
    y += h; doc.setDrawColor(235); doc.line(M, y - 3, W - M, y - 3);
  };

  const sections = quoteSections(q.lines);
  if (sections.priced.length) {
    header(say('planQuote.sectionPriced'));
    sections.priced.forEach(row);
    room(14);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); ink(25);
    doc.text(plain(say('planQuote.subtotal')), cols.unit, y + 2, { align: 'right' });
    doc.text(Object.entries(q.subtotals).map(([c, n]) => money(n, c)).join(' + '), cols.total, y + 2, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); ink(110);
    doc.text(plain(say('planQuote.subtotalNote', { priced: q.counts.priced })), cols.total, y + 7, { align: 'right' });
    y += 14;
  }
  if (sections.price_on_request.length) {
    header(say('planQuote.sectionRequest'));
    doc.setFontSize(8.5); ink(110); doc.text(plain(say('planQuote.requestNote')), M, y); y += 5;
    sections.price_on_request.forEach(row); y += 4;
  }
  if (sections.unavailable.length) { header(say('planQuote.sectionUnavailable')); sections.unavailable.forEach(row); y += 4; }

  room(24);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); ink(100);
  const fine = [say('planQuote.terms') + (q.legacyPriceNote ? ' ' + say('planQuote.legacyNote', { note: q.legacyPriceNote }) : ''),
    say('planQuote.snapshotNote'), q.contact.notes ? `${say('planQuote.notes')}: ${q.contact.notes}` : ''].filter(Boolean).join('\n');
  doc.text(doc.splitTextToSize(plain(fine), W - 2 * M) as string[], M, y);
  return doc.output('arraybuffer');
}

export async function downloadPlanQuotePdf(q: PlanQuote, say: Say, locale = 'en') {
  download(await planQuotePdf(q, say, locale), `quote-${q.number}.pdf`, 'application/pdf');
}
