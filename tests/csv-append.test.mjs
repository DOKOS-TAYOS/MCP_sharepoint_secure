import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "csv-parse/sync";
import { appendCsv, CsvAppendError, inspectCsv } from "../dist/csv-append.js";

const limits = {
  columns: ["name", "note"],
  max_file_bytes: 256,
  max_rows_per_call: 2,
};

/** @param {string} source @returns {Buffer} */
function bytes(source) {
  return Buffer.from(source, "utf8");
}

test("append preserves BOM, quoting and original bytes with or without a terminal newline", () => {
  for (const newline of ["\r\n", "\n", "\r"]) {
    for (const trailing of ["", newline]) {
      const existing = bytes(
        `\uFEFF"name",note${newline}café,"two\nlines"${trailing}`,
      );
      const result = appendCsv(
        existing,
        [
          ["José", 'a,"b"\rc'],
          ["", ""],
        ],
        limits,
      );
      assert.deepEqual(result.subarray(0, existing.length), existing);
      assert.deepEqual(
        result.subarray(existing.length),
        bytes(
          `${trailing ? "" : newline}"José","a,""b""\rc"${newline}"",""${newline}`,
        ),
      );
      assert.deepEqual(
        parse(result, { bom: true, record_delimiter: ["\r\n", "\n", "\r"] }),
        [
          ["name", "note"],
          ["café", "two\nlines"],
          ["José", 'a,"b"\rc'],
          ["", ""],
        ],
      );
    }
  }
});

test("append enforces ordered schema, strict syntax, text types and UTF-8", () => {
  for (const invalid of [
    "",
    "note,name\r\n",
    "name,note\nmissing",
    'name,note\n"unclosed',
    'name,note\nx,"x"x',
    "name,note\nx,y,extra",
    "name,name",
    "name,note\nx,y\0",
  ]) {
    assert.throws(
      () => appendCsv(bytes(invalid), [["x", "y"]], limits),
      CsvAppendError,
    );
  }
  assert.throws(
    () => appendCsv(Buffer.from([0xff]), [["x", "y"]], limits),
    CsvAppendError,
  );
  for (const rows of [
    [["x"]],
    [["x", "y", "z"]],
    [["x", 1]],
    [[undefined, "y"]],
    [["x", "\ud800"]],
    [],
  ]) {
    assert.throws(
      () => appendCsv(bytes("name,note"), rows, limits),
      CsvAppendError,
    );
  }
  assert.throws(
    () =>
      appendCsv(bytes("name,name"), [["x", "y"]], {
        ...limits,
        columns: ["name", "name"],
      }),
    CsvAppendError,
  );
  assert.throws(
    () => appendCsv(bytes("sep=;"), [["x"]], { ...limits, columns: ["sep=;"] }),
    CsvAppendError,
  );
});

test("append rejects formula triggers in both new and existing cells", () => {
  for (const cell of [
    "=1+1",
    " +1",
    "-1",
    "@text",
    "\ttext",
    "\rtext",
    "\ntext",
    "\u00a0\u200b＝1+1",
    "＇ ＠text",
    "−1",
    " '+1",
  ]) {
    const existing = `name,note\nx,"${cell}"`;
    assert.throws(
      () => appendCsv(bytes(existing), [["x", "y"]], limits),
      /formula trigger/,
    );
    assert.throws(
      () => appendCsv(bytes("name,note"), [["x", cell]], limits),
      /formula trigger/,
    );
  }
  assert.throws(
    () =>
      appendCsv(bytes('"=a",note'), [["x", "y"]], {
        ...limits,
        columns: ["=a", "note"],
      }),
    /formula trigger/,
  );
});

test("append measures encoded bytes including escapes and rejects excess rows", () => {
  const source = bytes("name,note");
  const rows = [["é", '"']];
  const result = appendCsv(source, rows, limits);
  assert.deepEqual(
    appendCsv(source, rows, { ...limits, max_file_bytes: result.length }),
    result,
  );
  assert.throws(
    () =>
      appendCsv(source, rows, { ...limits, max_file_bytes: result.length - 1 }),
    /byte limit/,
  );
  assert.throws(
    () => appendCsv(source, [...rows, ...rows, ...rows], limits),
    /row limit/,
  );
  assert.throws(
    () => appendCsv(source, rows, { ...limits, max_rows_per_call: 1001 }),
    /Invalid CSV limits/,
  );
});

test("CSV inspection uses the same strict validation and counts data records", () => {
  const source = bytes('\uFEFFname,note\r\na,"two\nlines"\r\n');
  const result = inspectCsv(source, limits.columns, source.length);
  assert.equal(result.data_rows, 1);
  assert.equal(inspectCsv(bytes("name,note"), limits.columns, 9).data_rows, 0);
  assert.throws(
    () => inspectCsv(bytes("name,note\nx,=1"), limits.columns, 256),
    CsvAppendError,
  );
});

test("append quotes all fields and preserves Unicode and embedded delimiters", () => {
  const row = ['a""b, c', "emoji 🧪\tinside\r\nline"];
  for (const newline of ["\r\n", "\n", "\r"]) {
    const source = bytes(`name,note${newline}`);
    const result = appendCsv(source, [row], limits);
    assert.deepEqual(
      result,
      bytes(
        `name,note${newline}"a""""b, c","emoji 🧪\tinside\r\nline"${newline}`,
      ),
    );
    assert.deepEqual(
      parse(result, { record_delimiter: ["\r\n", "\n", "\r"] }),
      [["name", "note"], row],
    );
  }
});
