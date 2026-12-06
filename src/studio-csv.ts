import { parse } from "csv-parse/sync";

const MAX_ROWS = 500;
const MAX_COLUMNS = 32;

/** Parse bounded local input without casting IDs or evaluating cell contents. */
export function parseStudioCsv(text: string, delimiter: "," | ";") {
  let records = 0;
  const rows: string[][] = parse(text, {
    bom: true,
    delimiter,
    record_delimiter: ["\r\n", "\n", "\r"],
    max_record_size: 256 * 1024,
    on_record: (record: string[]) => {
      records++;
      if (records > MAX_ROWS + 1 || record.length > MAX_COLUMNS) {
        throw new Error("CSV exceeds row or column limits.");
      }
      return record;
    },
  });
  const headers = rows.shift();
  if (
    !headers ||
    !rows.length ||
    headers.some((header) => !header.trim()) ||
    new Set(headers).size !== headers.length
  ) {
    throw new Error("CSV requires unique, nonempty headers and data rows.");
  }
  return { headers, rows };
}
