import { useState } from "react";
import { DataTable, type DataTableColumn } from "@/components/common/DataTable";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/common/PageHeader";
import { ErrorState } from "@/components/common/ErrorState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useListDepartmentsQuery } from "@/features/departments/departmentsApi";
import { useGetDayBookQuery } from "../reportsApi";
import type { DayBookParams, DayBookParty } from "../day-book-types";
import { printDayBook } from "../day-book-print";
const money = new Intl.NumberFormat("en-PK", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const currency = (value: string) => "Rs. " + money.format(Number(value));
const columns: DataTableColumn<DayBookParty>[] = [
  { id: "name", header: "Party", cell: (r) => r.partyName },
  ...(
    [
      ["sales", "Sales"],
      ["purchases", "Purchases"],
      ["paymentsReceived", "Received"],
      ["paymentsPaid", "Paid"],
      ["periodDebit", "Period debit"],
      ["periodCredit", "Period credit"],
      ["periodPayable", "Period payable"],
      ["periodReceivable", "Period receivable"],
      ["overallPayable", "Overall payable"],
      ["overallReceivable", "Overall receivable"],
    ] as const
  ).map(([id, header]) => ({
    id,
    header,
    align: "right" as const,
    cell: (r: DayBookParty) => currency(r[id]),
  })),
  {
    id: "saleWeightKg",
    header: "Sale weight (kg)",
    cell: (r) => r.saleWeightKg,
    align: "right",
  },
  {
    id: "purchaseWeightKg",
    header: "Purchase weight (kg)",
    cell: (r) => r.purchaseWeightKg,
    align: "right",
  },
];
const columnOrder = [
  "name",
  "sales",
  "purchases",
  "saleWeightKg",
  "purchaseWeightKg",
  "paymentsReceived",
  "paymentsPaid",
  "periodDebit",
  "periodCredit",
  "periodPayable",
  "periodReceivable",
  "overallPayable",
  "overallReceivable",
];
columns.sort((a, b) => columnOrder.indexOf(a.id) - columnOrder.indexOf(b.id));
const compactColumns: DataTableColumn<DayBookParty>[] = [
  {
    id: "party",
    header: "Party",
    cell: (r) => <span className="font-semibold">{r.partyName}</span>,
    className: "min-w-[160px]",
  },
  ...(
    [
      ["sales", "saleWeightKg", "Sales"],
      ["purchases", "purchaseWeightKg", "Purchases"],
    ] as const
  ).map(([amount, weight, header]) => ({
    id: amount,
    header,
    align: "right" as const,
    className: "whitespace-nowrap tabular-nums",
    cell: (r: DayBookParty) => (
      <div>
        <strong>{money.format(Number(r[amount]))}</strong>
        <div className="text-xs text-muted-foreground">
          {Number(r[weight]).toLocaleString("en-PK", {
            minimumFractionDigits: 3,
            maximumFractionDigits: 3,
          })}{" "}
          kg
        </div>
      </div>
    ),
  })),
  ...(
    [
      ["paymentsReceived", "Received"],
      ["paymentsPaid", "Paid"],
    ] as const
  ).map(([id, header]) => ({
    id,
    header,
    align: "right" as const,
    className: "whitespace-nowrap tabular-nums",
    cell: (r: DayBookParty) => money.format(Number(r[id])),
  })),
  ...(
    [
      ["periodPayable", "periodReceivable", "Period balance"],
      ["overallPayable", "overallReceivable", "Overall balance"],
    ] as const
  ).map(([payable, receivable, header]) => ({
    id: header,
    header,
    align: "right" as const,
    className: "whitespace-nowrap tabular-nums",
    cell: (r: DayBookParty) => (
      <div>
        <div>
          {money.format(Number(r[payable]))}{" "}
          <span className="text-xs text-muted-foreground">Payable</span>
        </div>
        <div>
          {money.format(Number(r[receivable]))}{" "}
          <span className="text-xs text-muted-foreground">Receivable</span>
        </div>
      </div>
    ),
  })),
];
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
function today() {
  const d = new Date();
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}
export function DayBookPage() {
  const [from, setFrom] = useState(() => today().slice(0, 8) + "01"),
    [to, setTo] = useState(today),
    [department, setDepartment] = useState("");
  const [detailed, setDetailed] = useState(false);
  const [params, setParams] = useState<DayBookParams | null>(null),
    [page, setPage] = useState(1);
  const departments = useListDepartmentsQuery(),
    query = useGetDayBookQuery(params ?? { from, to }, { skip: !params }),
    data = query.currentData?.data,
    invalid = !!from && !!to && from > to;
  return (
    <PageContainer>
      <PageHeader
        title="Day Book"
        description="One summary per party with sales or purchases in the selected dates."
        actions={
          <Button
            disabled={!data || query.isFetching}
            onClick={() => data && printDayBook(data)}
          >
            Print day book summary
          </Button>
        }
      />
      <form
        className="mb-5 grid gap-4 md:grid-cols-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (invalid || !from || !to) return;
          const next = { from, to, departmentId: department || undefined };
          setPage(1);
          if (JSON.stringify(next) === JSON.stringify(params))
            void query.refetch();
          else setParams(next);
        }}
      >
        <div>
          <Label htmlFor="day-book-from">From</Label>
          <Input
            id="day-book-from"
            type="date"
            value={from}
            required
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="day-book-to">To</Label>
          <Input
            id="day-book-to"
            type="date"
            value={to}
            required
            min={from}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="day-book-department">Department</Label>
          <select
            id="day-book-department"
            className="h-9 w-full rounded border bg-background px-3"
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
          >
            <option value="">All departments</option>
            {departments.data?.data.map((d) => (
              <option value={d.id} key={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <Button
          className="self-end"
          type="submit"
          disabled={invalid || !from || !to || query.isFetching}
        >
          {query.isFetching ? "Loading…" : "Generate day book"}
        </Button>
      </form>
      {invalid && <p role="alert">From date must be on or before To date.</p>}
      <details className="mb-5 rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground">
        <summary className="cursor-pointer font-medium text-foreground">
          How to read this report
        </summary>
        <p className="mt-2">
          Only parties with sales or purchases in the selected dates are
          included. Period balances include their receipts and payments and
          exclude opening-balance entries. Overall balances include all recorded
          dates and opening balances for these same parties.
        </p>
      </details>
      {query.isError ? (
        <ErrorState
          title="Day book could not be loaded"
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : (
        params && (
          <>
            <p className="mb-4 font-medium">
              {params.from} through {params.to}, both dates included.{" "}
              {data?.partyCount ?? 0} parties.
            </p>
            <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {cards.map(([title, key]) => (
                <div key={key} className="rounded-lg border bg-card p-4">
                  <p className="text-sm text-muted-foreground">{title}</p>
                  <strong>{currency(data?.summary[key] ?? "0")}</strong>
                </div>
              ))}
            </div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                Amounts in Rs. · Weights in kg
              </p>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={detailed}
                  onChange={(e) => setDetailed(e.target.checked)}
                />{" "}
                Detailed columns
              </label>
            </div>
            <DataTable
              className="[&_td]:py-3 [&_th]:text-xs [&_td]:tabular-nums"
              columns={detailed ? columns : compactColumns}
              data={data?.parties.slice((page - 1) * 50, page * 50) ?? []}
              getRowId={(r) => r.partyId}
              isLoading={query.isFetching}
              pagination={{ page, pageSize: 50, total: data?.partyCount ?? 0 }}
              onPageChange={setPage}
            />
          </>
        )
      )}
    </PageContainer>
  );
}
