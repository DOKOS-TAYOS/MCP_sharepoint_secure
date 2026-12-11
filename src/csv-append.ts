import { parse } from "csv-parse/sync";
import { MAX_FILE_BYTES, MAX_ROWS_PER_CALL } from "./policy.js";

interface AppendLimits {
  readonly columns: readonly string[];
  readonly max_file_bytes: number;
  readonly max_rows_per_call: number;
}

export class CsvAppendError extends Error {}

function reject(reason: string): never {
  throw new CsvAppendError(reason);
}

function validLimit(value: number, maximum: number): boolean {
  return Number.isSafeInteger(value) && value >= 1 && value <= maximum;
}

function validateCell(cell: unknown): asserts cell is string {
  if (
    typeof cell !== "string" ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Allow tab and line breaks inside a text field.
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Surrogate}]/u.test(
      cell,
    )
  )
    reject("CSV cells must be valid text.");
  const start = cell.normalize("NFKC").replace(/^[\p{Z}\p{Cf}']+/u, "");
  if (
    start.startsWith("=") ||
    start.startsWith("+") ||
    start.startsWith("-") ||
    start.startsWith("@") ||
    start.startsWith("−") ||
    start.startsWith("\t") ||
    start.startsWith("\r") ||
    start.startsWith("\n")
  )
    reject("CSV cells may not start with a spreadsheet formula trigger.");
}

/** Validate a complete CSV with the same checks used before append. */
export function inspectCsv(
  existing: Uint8Array,
  columns: readonly string[],
  maxBytes: number,
): { source: string; data_rows: number } {
  if (
    !validLimit(maxBytes, MAX_FILE_BYTES) ||
    existing.byteLength === 0 ||
    existing.byteLength > maxBytes
  )
    reject("CSV size is outside validation limits.");
  if (
    !Array.isArray(columns) ||
    columns.length === 0 ||
    columns.length > existing.byteLength ||
    new Set(columns).size !== columns.length
  )
    reject("Invalid CSV column schema.");
  for (const column of columns) {
    validateCell(column);
    if (
      !column.trim() ||
      column.length > 128 ||
      /[\t\r\n]/.test(column) ||
      /^sep\s*=/iu.test(column.normalize("NFKC").trim())
    )
      reject("Invalid CSV column schema.");
  }

  let source: string;
  let headerSeen = false;
  let records = 0;
  try {
    source = new TextDecoder("utf-8", { fatal: true }).decode(existing);
    parse(source, {
      record_delimiter: ["\r\n", "\n", "\r"],
      max_record_size: maxBytes,
      on_record: (record: unknown[]): null => {
        if (record.length !== columns.length)
          reject("CSV record does not match the column schema.");
        for (const [index, cell] of record.entries()) {
          validateCell(cell);
          if (!headerSeen && cell !== columns[index])
            reject("CSV header does not match the column schema.");
        }
        headerSeen = true;
        records++;
        return null;
      },
    });
  } catch (error) {
    if (error instanceof CsvAppendError) throw error;
    reject("Existing CSV is malformed or is not valid UTF-8.");
  }
  if (!headerSeen) reject("CSV header is required.");

  return { source, data_rows: records - 1 };
}

/** Build complete replacement bytes in memory. The supplied bytes are kept verbatim. */
export function appendCsv(
  existing: Uint8Array,
  rows: readonly (readonly string[])[],
  limits: AppendLimits,
): Buffer {
  const {
    columns,
    max_file_bytes: maxBytes,
    max_rows_per_call: maxRows,
  } = limits;
  if (
    !validLimit(maxBytes, MAX_FILE_BYTES) ||
    !validLimit(maxRows, MAX_ROWS_PER_CALL)
  )
    reject("Invalid CSV limits.");
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > maxRows)
    reject("CSV append row limit exceeded.");
  if (existing.byteLength === 0 || existing.byteLength >= maxBytes)
    reject("Existing CSV size is outside append limits.");
  const { source } = inspectCsv(existing, columns, maxBytes);

  // Headers cannot contain line breaks, so the first break is a record delimiter.
  const newline = /\r\n|\n|\r/.exec(source)?.[0] ?? "\r\n";
  const separator = /[\r\n]$/.test(source) ? "" : newline;
  let length = existing.byteLength + Buffer.byteLength(separator);
  const suffix = [Buffer.from(separator)];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== columns.length)
      reject("CSV record does not match the column schema.");
    let inputBytes = 0;
    for (const cell of row) {
      if (
        typeof cell !== "string" ||
        cell.length > maxBytes - length - inputBytes
      )
        reject("CSV cell type or append byte limit is invalid.");
      inputBytes += Buffer.byteLength(cell);
      if (inputBytes > maxBytes - length)
        reject("CSV append byte limit exceeded.");
      validateCell(cell);
    }
    // Every cell has already passed strict text and formula validation.
    // Always quote fields, including empty ones, and double embedded quotes.
    const encoded = Buffer.from(
      row.map((cell: string) => `"${cell.replaceAll('"', '""')}"`).join(",") +
        newline,
    );
    length += encoded.byteLength;
    if (length > maxBytes) reject("CSV append byte limit exceeded.");
    suffix.push(encoded);
  }
  return Buffer.concat([existing, ...suffix], length);
}

