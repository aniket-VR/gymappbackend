// CSV export (RFC 4180) for spreadsheets and accountants.
//
// Formula injection: spreadsheet apps run a cell that starts with = + - @ (or a tab / carriage
// return before one) as a formula, so a member named "=HYPERLINK(...)" could attack whoever opens
// the export. Every text cell starting with one of those characters gets a leading apostrophe,
// which makes Excel, LibreOffice and Google Sheets show it as plain text (OWASP's advice).
// Numbers are written by us, never from user input, and are not prefixed.

export type CsvCell = string | number | boolean | null | undefined;

export interface CsvColumn<T> {
  header: string;
  value: (row: T) => CsvCell;
  /** The value is paise; written as rupees with two decimals ("1234.50"). */
  money?: boolean;
}

const FORMULA_START = /^[=+\-@\t\r]/;
const BOM = '\uFEFF';

/** Paise as a rupee amount with exactly two decimals, without floating-point rounding. */
export function paiseToRupees(paise: number): string {
  if (!Number.isSafeInteger(paise)) throw new RangeError(`paise must be an integer, got ${paise}`);
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rest = String(abs % 100).padStart(2, '0');
  return `${paise < 0 ? '-' : ''}${rupees}.${rest}`;
}

/** One text cell: neutralised if it could be read as a formula, then always quoted. */
export function textCell(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

function cell(value: CsvCell, money: boolean): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    return money ? paiseToRupees(value) : String(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return textCell(value);
}

/**
 * Builds a CSV document: a UTF-8 byte-order mark (so Excel reads ₹ and non-Latin names
 * correctly), a header row, then one row per item, CRLF line endings.
 */
export function toCsv<T>(columns: readonly CsvColumn<T>[], rows: readonly T[]): string {
  const lines = [columns.map((c) => textCell(c.header)).join(',')];
  for (const row of rows) {
    lines.push(columns.map((c) => cell(c.value(row), c.money === true)).join(','));
  }
  return `${BOM}${lines.join('\r\n')}\r\n`;
}
