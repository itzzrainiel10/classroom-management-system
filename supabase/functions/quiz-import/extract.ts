// Document → plain lines the quiz parser understands. Pure TypeScript (testable with Node).

/* ---------- Word (.docx via mammoth's HTML) ---------- */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

type Block = { text: string; bold: boolean };

/**
 * Word's automatic numbering is not part of the document text, so lists are rebuilt here:
 * top-level numbered items become "1.", "2." … (one running count for the whole document),
 * nested items become "A.", "B." … under their question. A list right after a question line
 * is treated as that question's choices. A choice whose whole text is bold is marked correct (*).
 * Tables are returned separately as rows (a table with a "Question" header is read column by column).
 */
export function htmlToQuizText(html: string): { text: string; tables: string[][][] } {
  const out: string[] = [];
  const tables: string[][][] = [];
  const lists: { ordered: boolean; n: number; letters: boolean }[] = [];
  let questionNo = 0;
  let lastWasQuestion = false;
  let buf: { all: string; bold: string } = { all: '', bold: '' };
  let boldDepth = 0;
  let table: string[][] | null = null;
  let row: string[] | null = null;
  let cell: string | null = null;
  let liPending: string | null = null;

  const isQuestionLine = (t: string) => /^\(?\d{1,3}\s*[.):]\s+\S/.test(t) || /\?\s*$/.test(t);
  const isChoiceLine = (t: string) => /^\*?\(?[a-h]\s*[.):]\s+\S/i.test(t);

  const flush = (): Block | null => {
    const text = squash(decode(buf.all));
    const bold = text !== '' && squash(decode(buf.bold)) === text;
    buf = { all: '', bold: '' };
    return text ? { text, bold } : null;
  };
  const emit = (b: Block | null, prefix = '', choice = false) => {
    if (!b) return;
    let line = prefix + b.text;
    // An answer key written as a numbered list starts again at 1.
    if (!prefix && /^(?:answer\s*keys?|key\s*to\s*corrections?|correct\s*answers|susi\s*sa\s*pagwawasto|mga\s*sagot|answers?\s*:?\s*$)/i.test(b.text)) questionNo = 0;
    if (choice || isChoiceLine(line)) {
      if (b.bold) line = `*${line}`;
      lastWasQuestion = false;
    } else {
      lastWasQuestion = isQuestionLine(line) || (prefix !== '' && /^\d/.test(prefix));
    }
    out.push(line);
  };
  /** Ends the text of the current list item (its nested lists come after it). */
  const endItemText = () => {
    if (liPending == null) return;
    const b = flush();
    const top = lists[lists.length - 1];
    const prefix = liPending;
    liPending = null;
    if (!b) return;
    const choice = !!top && (lists.length > 1 || top.letters);
    emit(b, prefix, choice);
  };

  for (const m of html.matchAll(/<(\/?)([a-z0-9]+)[^>]*>|([^<]+)/gi)) {
    if (m[3] != null) {
      if (cell != null) cell += m[3];
      else {
        buf.all += m[3];
        if (boldDepth > 0) buf.bold += m[3];
      }
      continue;
    }
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (table) {
      if (tag === 'tr') {
        if (!closing) row = [];
        else if (row) {
          table.push(row);
          row = null;
        }
      } else if (tag === 'td' || tag === 'th') {
        if (!closing) cell = '';
        else if (row && cell != null) {
          row.push(squash(decode(cell)));
          cell = null;
        }
      } else if (tag === 'table' && closing) {
        tables.push(table);
        table = null;
      } else if ((tag === 'p' || tag === 'br') && cell != null) cell += ' ';
      continue;
    }
    switch (tag) {
      case 'strong':
      case 'b':
        boldDepth += closing ? -1 : 1;
        break;
      case 'br':
        buf.all += ' ';
        break;
      case 'table':
        if (!closing) {
          endItemText();
          emit(flush());
          table = [];
        }
        break;
      case 'ol':
      case 'ul':
        if (!closing) {
          endItemText();
          emit(flush());
          const topLevel = lists.length === 0;
          // A top-level list straight after a question holds that question's choices.
          lists.push({ ordered: tag === 'ol', n: 0, letters: topLevel && lastWasQuestion });
        } else {
          endItemText();
          lists.pop();
        }
        break;
      case 'li':
        if (!closing) {
          endItemText();
          const top = lists[lists.length - 1];
          if (!top) break;
          top.n += 1;
          if (lists.length === 1 && !top.letters) {
            if (top.ordered) {
              questionNo += 1;
              liPending = `${questionNo}. `;
            } else liPending = '';
          } else liPending = `${String.fromCharCode(64 + Math.min(top.n, 26))}. `;
        } else endItemText();
        break;
      case 'p':
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6':
        if (closing && liPending == null) emit(flush());
        else if (closing) buf.all += ' ';
        break;
    }
  }
  endItemText();
  emit(flush());
  return { text: out.join('\n'), tables };
}

/* ---------- PDF (pdf.js text items) ---------- */

export type PdfItem = { str: string; hasEOL?: boolean; transform?: number[] };

/** Rebuilds lines from pdf.js text items (line breaks, or a change in the y position). */
export function pdfItemsToLines(items: PdfItem[]): string[] {
  const lines: string[] = [];
  let line = '';
  let lastY: number | null = null;
  for (const it of items) {
    const y = it.transform?.[5] ?? null;
    if (lastY != null && y != null && Math.abs(y - lastY) > 2 && line.trim()) {
      lines.push(line);
      line = '';
    }
    line += it.str;
    if (y != null) lastY = y;
    if (it.hasEOL) {
      lines.push(line);
      line = '';
    }
  }
  if (line.trim()) lines.push(line);
  return lines.map((l) => l.replace(/\s+/g, ' ').trim());
}
