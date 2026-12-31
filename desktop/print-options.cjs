function parsePageRanges(value = "") {
  if (!value.trim()) return undefined;
  const ranges = value.split(",").map((part) => {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part.trim());
    if (!match) throw Error("Enter pages such as 1-3, 5, 8-10");
    const from = Number(match[1]),
      to = Number(match[2] || match[1]);
    if (from < 1 || to < from || to > 100000)
      throw Error("Page ranges must start at 1 and run forwards");
    return { from: from - 1, to: to - 1 };
  });
  return ranges;
}
function printOptions(value = {}) {
  const copies = Number(value.copies),
    scaleFactor = Number(value.scaleFactor),
    pagesPerSheet = Number(value.pagesPerSheet);
  if (!Number.isInteger(copies) || copies < 1 || copies > 999)
    throw Error("Copies must be between 1 and 999");
  if (!Number.isFinite(scaleFactor) || scaleFactor < 25 || scaleFactor > 200)
    throw Error("Scale must be between 25% and 200%");
  if (![1, 2, 4, 6, 9, 16].includes(pagesPerSheet))
    throw Error("Invalid pages per sheet");
  if (!["simplex", "longEdge", "shortEdge"].includes(value.duplexMode))
    throw Error("Invalid sided printing mode");
  if (!["A4", "Letter", "Legal"].includes(value.pageSize))
    throw Error("Invalid paper size");
  return {
    silent: !value.systemDialog,
    printBackground: true,
    deviceName: String(value.deviceName || ""),
    copies,
    scaleFactor,
    pagesPerSheet,
    duplexMode: value.duplexMode,
    pageSize: value.pageSize,
    landscape: !!value.landscape,
    color: !!value.color,
    collate: !!value.collate,
    pageRanges: parsePageRanges(value.pages),
    margins: { marginType: "default" },
  };
}
module.exports = { parsePageRanges, printOptions };
