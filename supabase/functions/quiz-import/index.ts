// quiz-import — reads questions from pasted text and/or an uploaded PDF, DOCX, XLSX or CSV file.
// Called by the Instructor website with { text?, file?: { path, name }, existing? }.
// The file is uploaded first to the private "quiz-imports" bucket under the instructor's own folder;
// this function runs with the caller's login, so storage rules stop anyone reading another's files.
// Nothing is saved here: the questions come back for the instructor to review before publishing.
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
import { Buffer } from 'node:buffer';

import { htmlToQuizText, pdfItemsToLines, type PdfItem } from './extract.ts';
import { dedupe, LIMITS, parseRows, parseText, type ParsedQuestion } from './parse.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const KINDS = ['pdf', 'docx', 'xlsx', 'csv'] as const;
type Kind = (typeof KINDS)[number];

/** Checks the real file contents, not just the name (a renamed file is refused). */
function sniff(bytes: Uint8Array, ext: string): Kind | null {
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b; // .docx and .xlsx are zip files
  const pdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
  if (ext === 'pdf') return pdf ? 'pdf' : null;
  if (ext === 'docx') return zip ? 'docx' : null;
  if (ext === 'xlsx') return zip ? 'xlsx' : null;
  if (ext === 'csv') return zip || pdf || bytes.slice(0, 4096).includes(0) ? null : 'csv';
  return null;
}

async function readPdf(bytes: Uint8Array): Promise<string> {
  const { getDocumentProxy } = await import('npm:unpdf@0.12.1');
  const doc = await getDocumentProxy(bytes);
  const lines: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    lines.push(...pdfItemsToLines(content.items as PdfItem[]), '');
  }
  return lines.join('\n');
}

async function readDocx(bytes: Uint8Array) {
  const mammoth = (await import('npm:mammoth@1.8.0')).default;
  const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) });
  return htmlToQuizText(value);
}

async function readSheets(bytes: Uint8Array, kind: 'xlsx' | 'csv'): Promise<{ name: string; rows: string[][] }[]> {
  // SheetJS from its own CDN (the npm copy is outdated).
  const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
  const wb = kind === 'csv' ? XLSX.read(new TextDecoder().decode(bytes), { type: 'string', raw: true }) : XLSX.read(bytes, { type: 'array' });
  return wb.SheetNames.slice(0, 10).map((name: string) => ({
    name,
    rows: (XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '' }) as unknown[][]).slice(0, 2000).map((r) => r.map((c) => String(c ?? ''))),
  }));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
  const auth = req.headers.get('Authorization');
  if (!auth) return json({ error: 'Sign in first' }, 401);

  let body: { text?: unknown; file?: { path?: unknown; name?: unknown } | null; existing?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Send { text } and/or { file: { path, name } }' }, 400);
  }
  const text = typeof body.text === 'string' ? body.text : '';
  const filePath = typeof body.file?.path === 'string' ? body.file.path : '';
  const fileName = typeof body.file?.name === 'string' ? body.file.name.slice(0, 120) : 'Uploaded file';
  const existing = Array.isArray(body.existing) ? body.existing.filter((x): x is string => typeof x === 'string').slice(0, 500) : [];
  if (!text.trim() && !filePath) return json({ error: 'Paste your questions or choose a file first.' }, 400);
  if (text.length > LIMITS.maxTextChars) return json({ error: `The pasted text is too long (over ${LIMITS.maxTextChars.toLocaleString()} characters). Split it into smaller parts.` }, 400);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: who } = await db.auth.getUser();
  const uid = who.user?.id;
  if (!uid) return json({ error: 'Your sign-in has expired. Sign in again.' }, 401);
  const ok = await db.rpc('is_approved_instructor', { _user_id: uid });
  if (ok.error || ok.data !== true) return json({ error: 'Only approved instructors can import questions.' }, 403);

  const all: ParsedQuestion[] = [];
  const warnings: string[] = [];
  const sources: { name: string; questions: number }[] = [];

  if (text.trim()) {
    const res = parseText(text, 'Pasted text');
    all.push(...res.questions);
    warnings.push(...res.warnings);
    sources.push({ name: 'Pasted text', questions: res.questions.length });
  }

  if (filePath) {
    // Only files in the caller's own folder (storage rules check this too).
    if (!filePath.startsWith(`${uid}/`) || filePath.includes('..')) return json({ error: 'That file is not yours.' }, 403);
    const ext = (filePath.split('.').pop() ?? '').toLowerCase();
    if (!(KINDS as readonly string[]).includes(ext)) {
      return json({ error: `“${fileName}” is not supported. Upload a PDF, Word (.docx), Excel (.xlsx) or CSV file.${ext === 'doc' || ext === 'xls' ? ' Save it in the newer .docx / .xlsx format first.' : ''}` }, 400);
    }
    const file = await db.storage.from('quiz-imports').download(filePath);
    if (file.error || !file.data) return json({ error: 'The uploaded file could not be read. Upload it again.' }, 400);
    const bytes = new Uint8Array(await file.data.arrayBuffer());
    if (bytes.byteLength > MAX_FILE_BYTES) return json({ error: `“${fileName}” is larger than 10 MB.` }, 400);
    const kind = sniff(bytes, ext);
    if (!kind) return json({ error: `“${fileName}” doesn’t look like a real .${ext} file. It may be damaged or renamed.` }, 400);

    let found: ParsedQuestion[] = [];
    try {
      if (kind === 'pdf') {
        const t = await readPdf(bytes);
        if (t.replace(/\s/g, '').length < 10) {
          return json({ error: `“${fileName}” has no selectable text (it may be a scanned picture). Use a PDF made from Word/Docs, or paste the questions instead.` }, 400);
        }
        const res = parseText(t, fileName);
        found = res.questions;
        warnings.push(...res.warnings);
      } else if (kind === 'docx') {
        const { text: t, tables } = await readDocx(bytes);
        const res = parseText(t, fileName);
        found = res.questions;
        for (const [i, rows] of tables.entries()) {
          const tr = parseRows(rows, `${fileName} table ${i + 1}`);
          found.push(...tr.questions);
        }
        if (found.length) warnings.push(...res.warnings.filter((w) => !w.startsWith('No questions were found')));
        else warnings.push(...res.warnings);
      } else {
        const sheets = await readSheets(bytes, kind);
        for (const s of sheets) {
          if (!s.rows.some((r) => r.some((c) => c.trim()))) continue;
          const res = parseRows(s.rows, sheets.length > 1 ? `${fileName} (${s.name})` : fileName);
          found.push(...res.questions);
          warnings.push(...res.warnings);
        }
      }
    } catch (e) {
      console.error('quiz-import read failed', e);
      return json({ error: `“${fileName}” could not be opened. Check that it isn’t password-protected or damaged, or paste the questions instead.` }, 400);
    }
    all.push(...found);
    sources.push({ name: fileName, questions: found.length });
  }

  const { questions, duplicates } = dedupe(all, existing);
  if (!questions.length && !duplicates.length) {
    return json({ error: warnings[0] ?? 'No questions were found.', warnings, sources }, 422);
  }
  return json({ questions: questions.slice(0, LIMITS.maxQuestions), warnings: [...new Set(warnings)], duplicates, sources });
});
