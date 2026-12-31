const { test } = require("node:test");
const assert = require("node:assert/strict");
const { printOptions, parsePageRanges } = require("../print-options.cjs");
const defaults = {
  copies: 2,
  pages: "1-3, 5",
  duplexMode: "longEdge",
  pageSize: "A4",
  pagesPerSheet: 2,
  scaleFactor: 100,
  deviceName: "Test printer",
  landscape: true,
  color: false,
  collate: true,
};
test("maps copies, ranges and long/short-edge settings without dropping printer choices", () => {
  const result = printOptions(defaults);
  assert.deepEqual(result.pageRanges, [
    { from: 0, to: 2 },
    { from: 4, to: 4 },
  ]);
  assert.equal(result.copies, 2);
  assert.equal(result.duplexMode, "longEdge");
  assert.equal(result.pagesPerSheet, 2);
  assert.equal(result.deviceName, "Test printer");
  assert.equal(result.silent, true);
  assert.equal(
    printOptions({ ...defaults, duplexMode: "shortEdge", systemDialog: true })
      .silent,
    false,
  );
  assert.equal(
    printOptions({ ...defaults, duplexMode: "simplex" }).duplexMode,
    "simplex",
  );
});
test("validates ranges and numeric limits before printing", () => {
  for (const pages of ["0", "3-1", "abc", "1,,2", "-1", "2-100001"])
    assert.throws(() => parsePageRanges(pages));
  for (const field of [
    { copies: 0 },
    { copies: 1.5 },
    { scaleFactor: 0 },
    { pagesPerSheet: 3 },
    { duplexMode: "other" },
    { pageSize: "other" },
  ])
    assert.throws(() => printOptions({ ...defaults, ...field }));
  assert.equal(parsePageRanges(""), undefined);
});
