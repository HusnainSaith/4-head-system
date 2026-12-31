export interface DayBookTransaction {
  id: string;
  kind: "sale" | "purchase";
  date: string;
  departmentId: string;
  departmentName: string;
  departmentType: string;
  partyId: string | null;
  partyName: string;
  quantityKg: string;
  ratePerKg: string;
  totalAmount: string;
  settled: string;
  outstanding: string;
  notes: string | null;
}
export interface DayBookParty {
  saleWeightKg: string;
  purchaseWeightKg: string;
  periodPayable: string;
  periodReceivable: string;
  overallPayable: string;
  overallReceivable: string;
  partyId: string;
  partyName: string;
  departmentId: string;
  departmentName: string;
  sales: string;
  purchases: string;
  paymentsReceived: string;
  paymentsPaid: string;
  periodNet: string;
  openingBalance: string;
  periodDebit: string;
  periodCredit: string;
  closingBalance: string;
  currentBalance: string;
}
export interface DayBookActivity {
  id: string;
  date: string;
  departmentId: string;
  departmentName: string;
  partyId: string;
  partyName: string;
  sourceType: string;
  sourceId: string;
  entryType: "debit" | "credit";
  amount: string;
  notes: string | null;
  runningBalance: string;
}
export interface DayBookReport {
  from: string;
  to: string;
  departmentId: string | null;
  parties: DayBookParty[];
  summary: Record<string, string>;
  transactionCount: number;
  partyCount: number;
}
export interface DayBookParams {
  from: string;
  to: string;
  departmentId?: string;
}
