import { dayBookPrintHtml } from "./day-book-print";
import type { DayBookReport } from "./day-book-types";
const party = (i: number) => ({
  partyId: String(i),
  partyName: "Party " + i,
  departmentId: "all",
  departmentName: "",
  sales: "100",
  purchases: "50",
  saleWeightKg: "1.234",
  purchaseWeightKg: "2.345",
  paymentsReceived: "30",
  paymentsPaid: "10",
  periodDebit: "110",
  periodCredit: "80",
  periodNet: "-30",
  periodPayable: "0",
  periodReceivable: "30",
  overallPayable: "0",
  overallReceivable: "200",
  openingBalance: "-170",
  closingBalance: "-200",
  currentBalance: "-200",
});

it("prints every party summary once with weights and period balances, without transaction detail", () => {
  const report: DayBookReport = {
    from: "2026-09-01",
    to: "2026-09-30",
    departmentId: null,
    parties: Array.from({ length: 125 }, (_, i) => party(i)),
    summary: { sales: "12500", periodReceivable: "3750" },
    partyCount: 125,
    transactionCount: 250,
  };
  report.parties[124].partyName = "<Supplier>";
  const html = dayBookPrintHtml(report);
  expect(html).toContain("Party 123");
  expect(html).toContain("&lt;Supplier&gt;");
  expect(html).not.toContain("<Supplier>");
  const document = new DOMParser().parseFromString(html, "text/html");
  expect(Array.from(document.querySelectorAll("thead th"), (cell) => cell.textContent))
    .toEqual(["Party", "Sales", "Purchases", "Received", "Paid", "Period balance", "Overall balance"]);
  const rows = Array.from(document.querySelectorAll("tbody tr"));
  expect(rows).toHaveLength(125);
  expect(rows.every((row) => row.children.length === 7)).toBe(true);
  expect(rows[0].children[1].textContent).toContain("1.234 kg");
  expect(rows[0].children[3].textContent).toBe("30.00");
  expect(rows[0].children[4].textContent).toBe("10.00");
  expect(html).not.toContain("Period debit");
  expect(html).not.toContain("All period party activity");
  expect(html).not.toContain("Rate/kg");
  expect(html).not.toContain("Running balance");
  expect(html).toContain("excluding opening-balance entries");
});
