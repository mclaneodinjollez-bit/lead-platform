// Quote a value for CSV and stop spreadsheet apps from treating lead-controlled
// text (names, notes, locations) as a formula when the file is opened.
export function escapeCsvCell(value: any): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[\s]*[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export default escapeCsvCell;
