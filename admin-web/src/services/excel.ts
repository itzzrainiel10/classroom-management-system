import { strToU8, zipSync } from 'fflate';

/**
 * Report exports as a designed Excel workbook (.xlsx) instead of plain CSV:
 *  - title + "Cavite State University · … · Exported <date>" above the table
 *  - CvSU-green header row that stays on screen while scrolling, with a filter on every column
 *  - banded rows and thin borders; numbers and percentages stored as real numbers (they add up in Excel)
 *  - status words coloured (Passed / Present green, Failed / Absent / Missing red, Late / Pending amber)
 *  - prints landscape, one page wide, header repeated on every page, "Page x of y" in the footer
 * The file is built in the browser (no server, nothing uploaded). Same file in admin-web and instructor-web.
 */

export type Cell = string | number | null | undefined;

export type ExcelTable = {
  /** File name; ".xlsx" is added when missing. */
  filename: string;
  /** Big heading on the sheet, also the sheet's tab name. */
  title: string;
  /** Optional line under the title, e.g. the class or the date range. */
  subtitle?: string;
  columns: string[];
  rows: Cell[][];
};

const GREEN = 'FF14593A';
const DARK = 'FF0B3D26';
const BAND = 'FFF1F7F3';
const LINE = 'FFD5E3DA';

// Cell kinds for the body (style index = BODY + band * KINDS + kind).
const K = { text: 0, int: 1, dec: 2, pct: 3, pctDec: 4, good: 5, bad: 6, warn: 7 } as const;
const KINDS = 8;
const BODY = 4; // 0 default, 1 title, 2 subtitle, 3 header

const GOOD = new Set(['passed', 'present', 'reviewed', 'approved', 'completed', 'success', 'active', 'submitted']);
const BAD = new Set(['failed', 'absent', 'missing', 'rejected', 'denied', 'error', 'suspended', 'failure']);
const WARN = new Set(['late', 'pending', 'needs grading', 'not yet', 'excused']);

const esc = (s: string) =>
  s
    // characters XML 1.0 does not allow
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function colName(i: number) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** What a value is, and the number to store when it is numeric. */
function classify(v: Cell): { kind: number; num?: number; text: string } {
  if (v == null || v === '') return { kind: K.text, text: '' };
  if (typeof v === 'number' && Number.isFinite(v)) return { kind: Number.isInteger(v) ? K.int : K.dec, num: v, text: String(v) };
  const text = String(v);
  const pct = /^\s*(-?\d+(?:\.\d+)?)\s*%\s*$/.exec(text);
  if (pct) {
    const n = Number(pct[1]);
    return { kind: Number.isInteger(n) ? K.pct : K.pctDec, num: n / 100, text };
  }
  const word = text.trim().toLowerCase();
  if (GOOD.has(word)) return { kind: K.good, text };
  if (BAD.has(word)) return { kind: K.bad, text };
  if (WARN.has(word)) return { kind: K.warn, text };
  return { kind: K.text, text };
}

function stylesXml() {
  const border = (c: string) => `<border><left style="thin"><color rgb="${c}"/></left><right style="thin"><color rgb="${c}"/></right><top style="thin"><color rgb="${c}"/></top><bottom style="thin"><color rgb="${c}"/></bottom><diagonal/></border>`;
  // fonts: 0 normal, 1 header (bold white), 2 title, 3 subtitle, 4 good, 5 bad, 6 warn
  const fonts = [
    '<font><sz val="11"/><color rgb="FF1F2A24"/><name val="Calibri"/><family val="2"/></font>',
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>',
    `<font><b/><sz val="16"/><color rgb="${DARK}"/><name val="Calibri"/><family val="2"/></font>`,
    '<font><i/><sz val="10"/><color rgb="FF5B6B62"/><name val="Calibri"/><family val="2"/></font>',
    '<font><b/><sz val="11"/><color rgb="FF15803D"/><name val="Calibri"/><family val="2"/></font>',
    '<font><b/><sz val="11"/><color rgb="FFB91C1C"/><name val="Calibri"/><family val="2"/></font>',
    '<font><b/><sz val="11"/><color rgb="FFB45309"/><name val="Calibri"/><family val="2"/></font>',
  ];
  // fills: 0 none, 1 gray125 (both required by Excel), 2 header green, 3 band
  const fills = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    `<fill><patternFill patternType="solid"><fgColor rgb="${GREEN}"/><bgColor indexed="64"/></patternFill></fill>`,
    `<fill><patternFill patternType="solid"><fgColor rgb="${BAND}"/><bgColor indexed="64"/></patternFill></fill>`,
  ];
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>', border(LINE), border(DARK)];
  const xf = (font: number, fill: number, borderId: number, numFmt: number, align: string) =>
    `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="${borderId}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment ${align}/></xf>`;
  const xfs = [
    xf(0, 0, 0, 0, 'vertical="center"'),
    xf(2, 0, 0, 0, 'vertical="center"'),
    xf(3, 0, 0, 0, 'vertical="center"'),
    xf(1, 2, 2, 0, 'horizontal="center" vertical="center" wrapText="1"'),
  ];
  for (const band of [0, 1]) {
    const fill = band ? 3 : 0;
    xfs.push(
      xf(0, fill, 1, 49, 'vertical="center"'), // text (numFmt 49 = "@": keeps IDs like 2021-0012 as typed)
      xf(0, fill, 1, 3, 'horizontal="right" vertical="center"'), // #,##0
      xf(0, fill, 1, 164, 'horizontal="right" vertical="center"'), // #,##0.0#
      xf(0, fill, 1, 9, 'horizontal="right" vertical="center"'), // 0%
      xf(0, fill, 1, 165, 'horizontal="right" vertical="center"'), // 0.0%
      xf(4, fill, 1, 49, 'horizontal="center" vertical="center"'),
      xf(5, fill, 1, 49, 'horizontal="center" vertical="center"'),
      xf(6, fill, 1, 49, 'horizontal="center" vertical="center"'),
    );
  }
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.0#"/><numFmt numFmtId="165" formatCode="0.0%"/></numFmts>' +
    `<fonts count="${fonts.length}">${fonts.join('')}</fonts>` +
    `<fills count="${fills.length}">${fills.join('')}</fills>` +
    `<borders count="${borders.length}">${borders.join('')}</borders>` +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>` +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>'
  );
}

const HEADER_ROW = 4; // 1 title, 2 subtitle, 3 export line, 4 header

function sheetXml(t: ExcelTable, exportedAt: string) {
  const n = Math.max(t.columns.length, 1);
  const last = colName(n - 1);
  const lastRow = HEADER_ROW + t.rows.length;

  // + room for the filter button beside each heading
  const widths = t.columns.map((c) => Math.min(Math.max(c.length + 4, 8), 44));
  const body = t.rows.map((r, i) => {
    const cells = Array.from({ length: n }, (_, c) => {
      const v = classify(r[c]);
      const shown = v.kind === K.pct || v.kind === K.pctDec ? v.text.trim() : v.num != null ? v.num.toLocaleString('en-PH') : v.text;
      widths[c] = Math.min(Math.max(widths[c] ?? 6, shown.length), 60);
      const ref = `${colName(c)}${HEADER_ROW + 1 + i}`;
      const s = BODY + (i % 2) * KINDS + v.kind;
      if (v.num != null) return `<c r="${ref}" s="${s}"><v>${v.num}</v></c>`;
      if (!v.text) return `<c r="${ref}" s="${s}"/>`;
      return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(v.text)}</t></is></c>`;
    });
    return `<row r="${HEADER_ROW + 1 + i}" ht="18" customHeight="1">${cells.join('')}</row>`;
  });

  const str = (ref: string, s: number, text: string) => `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
  const top = [
    `<row r="1" ht="26" customHeight="1">${str('A1', 1, t.title)}</row>`,
    t.subtitle ? `<row r="2" ht="17" customHeight="1">${str('A2', 2, t.subtitle)}</row>` : '',
    `<row r="3" ht="17" customHeight="1">${str('A3', 2, `Cavite State University · Classroom Management System · Exported ${exportedAt}`)}</row>`,
    `<row r="${HEADER_ROW}" ht="24" customHeight="1">${t.columns.map((c, i) => str(`${colName(i)}${HEADER_ROW}`, 3, c)).join('')}</row>`,
  ];
  const cols = Array.from({ length: n }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${(widths[i] ?? 10) + 3}" customWidth="1"/>`).join('');

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
    `<dimension ref="A1:${last}${lastRow}"/>` +
    `<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${HEADER_ROW}" topLeftCell="A${HEADER_ROW + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${HEADER_ROW + 1}" sqref="A${HEADER_ROW + 1}"/></sheetView></sheetViews>` +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    `<cols>${cols}</cols>` +
    `<sheetData>${top.join('')}${body.join('')}</sheetData>` +
    `<autoFilter ref="A${HEADER_ROW}:${last}${lastRow}"/>` +
    '<printOptions horizontalCentered="1"/>' +
    '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/>' +
    '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>' +
    `<headerFooter><oddFooter>&amp;L&amp;8${esc(t.title)}&amp;R&amp;8Page &amp;P of &amp;N</oddFooter></headerFooter>` +
    '</worksheet>'
  );
}

/** Builds the .xlsx file. */
export function buildExcel(t: ExcelTable, now = new Date()): Uint8Array {
  const exportedAt = now.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
  const sheetName = (t.title.replace(/[[\]:*?/\\']/g, ' ').trim() || 'Report').slice(0, 31);
  const n = Math.max(t.columns.length, 1);
  const ref = `'${sheetName}'!$A$${HEADER_ROW}:$${colName(n - 1)}$${HEADER_ROW + t.rows.length}`;
  const files: Record<string, string> = {
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>',
    'docProps/core.xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${esc(t.title)}</dc:title><dc:creator>CvSU Classroom Management System</dc:creator>` +
      `<dcterms:created xsi:type="dcterms:W3CDTF">${now.toISOString().replace(/\.\d+Z$/, 'Z')}</dcterms:created></cp:coreProperties>`,
    'xl/workbook.xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      `<sheets><sheet name="${esc(sheetName)}" sheetId="1" r:id="rId1"/></sheets>` +
      `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">${esc(ref)}</definedName>` +
      `<definedName name="_xlnm.Print_Titles" localSheetId="0">${esc(`'${sheetName}'!$${HEADER_ROW}:$${HEADER_ROW}`)}</definedName></definedNames></workbook>`,
    'xl/_rels/workbook.xml.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    'xl/styles.xml': stylesXml(),
    'xl/worksheets/sheet1.xml': sheetXml(t, exportedAt),
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), { level: 6 });
}

/** Builds the workbook and downloads it. */
export function downloadExcel(t: ExcelTable) {
  const name = /\.xlsx$/i.test(t.filename) ? t.filename : `${t.filename.replace(/\.csv$/i, '')}.xlsx`;
  const blob = new Blob([buildExcel(t) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
