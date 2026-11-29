/** Full program names (and loose spellings) that mean the same course, keyed by their short code. */
const PROGRAMS: Record<string, string[]> = {
  BSIT: ['bsit', 'bs it', 'bs-it', 'bachelor of science in information technology', 'information technology'],
  BSCS: ['bscs', 'bs cs', 'bs-cs', 'bachelor of science in computer science', 'computer science'],
};

const squash = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');

/** One name per course: "Bachelor of Science in Information Technology", "bsit " → "BSIT". '' when empty. */
export function programCode(value: string | null | undefined): string {
  const raw = (value ?? '').trim();
  if (!raw) return '';
  const key = squash(raw);
  for (const [code, names] of Object.entries(PROGRAMS)) if (names.some((n) => squash(n) === key)) return code;
  return raw.toUpperCase();
}
