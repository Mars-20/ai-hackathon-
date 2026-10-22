/**
 * A cell that starts with one of these characters is executed as a formula by
 * Excel, LibreOffice and Google Sheets. The control characters (tab, carriage
 * return) are triggers as well.
 */
const FORMULA_PREFIX = /^\s*[=+\-@]|^[\t\r]/;

/**
 * Escapes a value for a CSV cell.
 *
 * A value that a spreadsheet would read as a formula is prefixed with a single
 * quote, which turns it into plain text instead of an instruction.
 */
export function csvEscape(value: string | number): string {
  const text = String(value);
  const safe =
    typeof value === "string" && FORMULA_PREFIX.test(text) ? `'${text}` : text;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function toCsvLine(cells: (string | number)[]): string {
  return cells.map(csvEscape).join(",");
}
