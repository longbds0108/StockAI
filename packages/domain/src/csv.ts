/**
 * Small RFC 4180 CSV reader/writer for imports and exports. Pure and deterministic.
 * Accepts UTF-8 text (BOM stripped), comma or semicolon delimiter (Excel in vi-VN often uses ";"),
 * quoted fields with "" escapes, CRLF/LF line ends. Blank lines are skipped.
 */
export type CsvParseResult =
  | { ok: true; header: string[]; rows: { line: number; cells: string[] }[]; delimiter: "," | ";" }
  | { ok: false; error: "EMPTY" | "NOT_UTF8" | "UNTERMINATED_QUOTE" | "TOO_MANY_ROWS" | "HEADER_DUPLICATE"; line?: number };

export function parseCsv(input: string, opts: { maxRows: number }): CsvParseResult {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  // a decoder replaced bytes that were not UTF-8: refuse rather than store mojibake
  if (text.includes("\uFFFD")) return { ok: false, error: "NOT_UTF8" };
  if (!text.trim()) return { ok: false, error: "EMPTY" };
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const delimiter = count(firstLine, ";") > count(firstLine, ",") ? ";" : ",";

  const records: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let startLine = 1;
  let fieldStarted = false;

  const endRecord = () => {
    cells.push(cell);
    if (!(cells.length === 1 && cells[0]!.trim() === "")) records.push({ line: startLine, cells });
    cells = [];
    cell = "";
    fieldStarted = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && !fieldStarted) {
      quoted = true;
      fieldStarted = true;
    } else if (ch === delimiter) {
      cells.push(cell);
      cell = "";
      fieldStarted = false;
    } else if (ch === "\r" && text[i + 1] === "\n") {
      continue;
    } else if (ch === "\n" || ch === "\r") {
      endRecord();
      line++;
      startLine = line;
      if (records.length > opts.maxRows + 1) return { ok: false, error: "TOO_MANY_ROWS" };
    } else {
      cell += ch;
      if (ch !== " " && ch !== "\t") fieldStarted = true;
    }
  }
  if (quoted) return { ok: false, error: "UNTERMINATED_QUOTE", line: startLine };
  if (cell !== "" || cells.length > 0) endRecord();
  if (records.length === 0) return { ok: false, error: "EMPTY" };
  if (records.length - 1 > opts.maxRows) return { ok: false, error: "TOO_MANY_ROWS" };

  const header = records[0]!.cells.map((h) => normalizeHeader(h));
  const seen = new Set<string>();
  for (const h of header) {
    if (h && seen.has(h)) return { ok: false, error: "HEADER_DUPLICATE", line: 1 };
    seen.add(h);
  }
  return { ok: true, header, rows: records.slice(1), delimiter };
}

function count(s: string, ch: string) {
  let n = 0;
  for (const c of s) if (c === ch) n++;
  return n;
}

/** "Opening Qty " → "opening_qty"; strips Vietnamese diacritics so "Tồn đầu" → "ton_dau". */
export function normalizeHeader(h: string): string {
  return h
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Escapes one cell for a CSV file a person may open in a spreadsheet. Cells that a spreadsheet
 * would run as a formula (=, +, -, @, tab, CR) get a leading apostrophe (OWASP CSV injection).
 */
export function csvCell(value: string | number | bigint | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let s = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",;\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: (string | number | bigint | boolean | null | undefined)[][]): string {
  // BOM so Excel opens Vietnamese text as UTF-8
  return "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Whole non-negative integer; accepts "1.000" / "1,000" / "1 000" thousand separators. */
export function parseIntLoose(raw: string): number | null {
  const s = raw.trim().replace(/[\s.,]/g, "");
  if (!/^\d{1,15}$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

/** Decimal with "." or "," as the decimal point (one of them), up to 3 decimals, as a canonical string. */
export function parseDecimalLoose(raw: string): string | null {
  const s = raw.trim().replace(",", ".");
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(s)) return null;
  return s.replace(/^0+(?=\d)/, "");
}

/** YYYY-MM-DD or DD/MM/YYYY (MM/DD/YYYY with `monthFirst`) → YYYY-MM-DD, calendar-checked. */
export function parseDateLoose(raw: string, monthFirst = false): string | null {
  const s = raw.trim();
  let y: number, m: number, d: number;
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (r) [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) [d, m, y] = monthFirst ? [Number(r[2]), Number(r[1]), Number(r[3])] : [Number(r[1]), Number(r[2]), Number(r[3])];
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || y < 2000) return null;
  return dt.toISOString().slice(0, 10);
}

const TRUE = new Set(["1", "true", "yes", "y", "co", "x"]);
const FALSE = new Set(["", "0", "false", "no", "n", "khong"]);
/** 1/0, true/false, yes/no, có/không; blank = false. */
export function parseBoolLoose(raw: string): boolean | null {
  const s = normalizeHeader(raw);
  if (TRUE.has(s)) return true;
  if (FALSE.has(s)) return false;
  return null;
}
