import { describe, it, expect } from "vitest";
import { partyStatementPrintHtml } from "./statement-print";
import type { PartyStatementEntry } from "./types";

describe("dedicated statement print document", () => {
  const row = {
    id: "1",
    entryDate: "2026-10-18",
    sourceType: "payment",
    entryType: "debit",
    amount: "350000",
    description: "<script>unsafe</script>",
    runningBalance: "-350000",
  } as PartyStatementEntry;
  it("prints balances and escapes text without application action controls or stylesheets", () => {
    const html = partyStatementPrintHtml(
      "<Customer>",
      "2026-10-18",
      "2026-10-18",
      [row],
      "-350000",
    );
    expect(html).toContain("350,000.00 Receivable");
    expect(html).toContain("&lt;Customer&gt;");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("button");
    expect(html).not.toContain("stylesheet");
    expect(html).toContain("Closing balance");
    expect(html).toContain("table-header-group");
  });
  it("retains every row for multi-page output and supports an empty range", () => {
    const html = partyStatementPrintHtml(
      "Customer",
      "2026-10-01",
      "2026-10-28",
      Array.from({ length: 200 }, (_, i) => ({
        ...row,
        description: "Row " + i,
      })),
      "-350000",
    );
    expect(html).toContain("Row 199");
    expect(html.match(/<tr>/g)?.length).toBe(202);
    expect(
      partyStatementPrintHtml("Customer", "2026-10-18", "2026-10-18", [], "0"),
    ).toContain("No entries");
  });

  it("prints Net Profit statements with only the four ledger columns", () => {
    const html = partyStatementPrintHtml(
      "Supply Net Profit",
      "2026-12-31",
      "2026-12-31",
      [row],
      "-349912.00",
      true,
    );

    expect(html).toContain("<th>Date</th>");
    expect(html).toContain("<th>Debit</th>");
    expect(html).toContain("<th>Credit</th>");
    expect(html).toContain("<th>Running balance</th>");
    expect(html).not.toContain("<th>Type</th>");
    expect(html).not.toContain("<th>Notes</th>");
    expect(html).not.toContain("<th>Kg</th>");
    expect(html).not.toContain("<th>Rate/kg</th>");
  });
});
