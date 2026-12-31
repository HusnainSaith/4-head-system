import type { DayBookReport } from "./day-book-types";
import {
  printDocument,
  reportDocument,
  escapePrintText,
} from "@/lib/print-document";
export const escapeDayBookText = escapePrintText;
const money = new Intl.NumberFormat("en-PK", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const weight = new Intl.NumberFormat("en-PK", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});

const printStyles = `
  .summary { grid-template-columns: repeat(4, minmax(0, 1fr)); font-size: 12px; }
  .summary strong { font-size: 15px; }
  .day-book { font-size: 14px; line-height: 1.4; }
  .day-book th { font-size: 11px; }
  .day-book th, .day-book td { padding: 9px 6px; vertical-align: middle; }
  .day-book .party { font-weight: 600; }
  .day-book .amount { white-space: nowrap; }
  .day-book .detail { color: #526078; font-size: 11px; }
  body[data-print-orientation="portrait"] .day-book { font-size: 11px; }
  body[data-print-orientation="portrait"] .day-book th,
  body[data-print-orientation="portrait"] .day-book .detail { font-size: 10px; }
`;

export function dayBookPrintHtml(report: DayBookReport) {
  const e = escapePrintText,
    m = (v: unknown) => e(money.format(Number(v || 0)));
  const trade = (amount: string, kg: string) =>
    `<strong class="amount">${m(amount)}</strong><div class="detail">${e(weight.format(Number(kg || 0)))} kg</div>`;
  const balance = (payable: string, receivable: string) =>
    `<div><span class="amount">${m(payable)}</span> <span class="detail">Payable</span></div>
     <div><span class="amount">${m(receivable)}</span> <span class="detail">Receivable</span></div>`;
  const rows = report.parties
    .map(
      (r) =>
        `<tr>
          <td class="party">${e(r.partyName)}</td>
          <td>${trade(r.sales, r.saleWeightKg)}</td>
          <td>${trade(r.purchases, r.purchaseWeightKg)}</td>
          <td class="amount">${m(r.paymentsReceived)}</td>
          <td class="amount">${m(r.paymentsPaid)}</td>
          <td>${balance(r.periodPayable, r.periodReceivable)}</td>
          <td>${balance(r.overallPayable, r.overallReceivable)}</td>
        </tr>`,
    )
    .join("");
  const cards = [
    ["Period sales", "sales"],
    ["Period purchases", "purchases"],
    ["Payments received", "paymentsReceived"],
    ["Payments paid", "paymentsPaid"],
    ["Period payable", "periodPayable"],
    ["Period receivable", "periodReceivable"],
    ["Overall payable", "currentPayable"],
    ["Overall receivable", "currentReceivable"],
  ];
  return reportDocument(
    "Day Book Summary",
    `<style>${printStyles}</style>
    <header><div class="brand">4Head Poultry ERP / Reports</div>
    <h1>Day Book — Party Summary</h1>
    <p>${e(report.from)} through ${e(report.to)} · Both dates included · ${report.partyCount} parties · Amounts in Rs.</p></header>
    <div class="summary">${cards.map(([label, key]) => `<div>${label}<strong>${m(report.summary[key])}</strong></div>`).join("")}</div>
    <table class="day-book">
      <colgroup>${[16, 12, 13, 11, 11, 18, 19].map((width) => `<col style="width:${width}%">`).join("")}</colgroup>
      <thead><tr><th>Party</th><th>Sales</th><th>Purchases</th><th>Received</th><th>Paid</th><th>Period balance</th><th>Overall balance</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="7">No parties with sales or purchases in this range.</td></tr>'}</tbody>
    </table>
    <p class="footnote">Period balances include receipts and payments, excluding opening-balance entries. Overall balances include all dates and opening balances for these same parties. Payable: department owes the party. Receivable: party owes the department.</p>`,
    true,
  );
}
export function printDayBook(report: DayBookReport) {
  void printDocument(dayBookPrintHtml(report), true);
}
