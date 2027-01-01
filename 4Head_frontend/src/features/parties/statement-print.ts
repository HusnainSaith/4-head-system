import type { PartyStatementEntry } from "./types";
import { escapePrintText as e, reportDocument } from "@/lib/print-document";

const money = (v: string | number) =>
  Number(v).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const balance = (v: string | number) =>
  `${money(Math.abs(Number(v)))} ${Number(v) > 0 ? "Payable" : Number(v) < 0 ? "Receivable" : "Settled"}`;

export function partyStatementPrintHtml(
  name: string,
  from: string,
  to: string,
  entries: PartyStatementEntry[],
  closing: string,
  netProfitAccount = false,
) {
  const debit = entries.reduce(
    (n, r) => n + (r.entryType === "debit" ? Number(r.amount) : 0),
    0,
  );
  const credit = entries.reduce(
    (n, r) => n + (r.entryType === "credit" ? Number(r.amount) : 0),
    0,
  );
  const opening = entries.length
    ? Number(entries[0].runningBalance) -
      (entries[0].entryType === "credit" ? 1 : -1) * Number(entries[0].amount)
    : Number(closing);
  const rows = entries
    .map(
      (r) =>
        `<tr><td>${e(r.entryDate)}</td><td class="text">${e(r.sourceType.replaceAll("_", " "))}</td><td class="text">${e(r.description || "—")}</td><td>${e(r.quantityKg || "—")}</td><td>${r.ratePerKg ? money(r.ratePerKg) : "—"}</td><td>${r.entryType === "debit" ? money(r.amount) : "—"}</td><td>${r.entryType === "credit" ? money(r.amount) : "—"}</td><td>${balance(r.runningBalance)}</td></tr>`,
    )
    .join("");
  if (netProfitAccount) {
    const compactRows = entries
      .map(
        (entry) =>
          `<tr><td>${e(entry.entryDate)}</td><td>${entry.entryType === "debit" ? money(entry.amount) : "—"}</td><td>${entry.entryType === "credit" ? money(entry.amount) : "—"}</td><td>${Number(entry.runningBalance) < 0 ? "-" : Number(entry.runningBalance) > 0 ? "+" : ""}${money(entry.runningBalance)}</td></tr>`,
      )
      .join("");
    return reportDocument(
      "Net Profit account statement — " + name,
      `<header><div class="brand">4Head Poultry ERP / Accounts</div><h1>Net Profit account statement</h1><h2>${e(name)}</h2><p>${e(from)} to ${e(to)} · Both dates included · Amounts in Rs.</p></header><table class="party-statement"><thead><tr><th>Date</th><th>Debit</th><th>Credit</th><th>Running balance</th></tr></thead><tbody>${compactRows || '<tr><td colspan="4">No entries in the selected period.</td></tr>'}</tbody><tfoot><tr><td>Total</td><td>${money(debit)}</td><td>${money(credit)}</td><td>${Number(closing) < 0 ? "-" : Number(closing) > 0 ? "+" : ""}${money(closing)}</td></tr></tfoot></table>`,
    );
  }
  return reportDocument(
    "Account statement — " + name,
    `<header><div class="brand">4Head Poultry ERP / Accounts</div><h1>Account statement</h1><h2>${e(name)}</h2><p>${e(from)} to ${e(to)} · Both dates included · Amounts in Rs.</p></header><div class="summary"><div>Opening balance<strong>${balance(opening)}</strong></div><div>Period debit<strong>${money(debit)}</strong></div><div>Period credit<strong>${money(credit)}</strong></div></div><table class="party-statement"><colgroup><col style="width:11%"><col style="width:10%"><col style="width:21%"><col style="width:8%"><col style="width:10%"><col style="width:12%"><col style="width:12%"><col style="width:16%"></colgroup><thead><tr><th>Date</th><th class="text">Type</th><th class="text">Notes</th><th>Kg</th><th>Rate/kg</th><th>Debit</th><th>Credit</th><th>Balance</th></tr></thead><tbody>${rows || '<tr><td colspan="8">No entries in the selected period.</td></tr>'}</tbody><tfoot><tr><td colspan="5">Period totals</td><td>${money(debit)}</td><td>${money(credit)}</td><td>${balance(closing)}</td></tr></tfoot></table><div class="closing">Closing balance <strong style="float:right">Rs. ${balance(closing)}</strong></div><p class="footnote">Payable: department owes the party. Receivable: party owes the department. This statement includes the selected period only.</p>`,
  );
}
