import { fireEvent, render, screen, within } from "@testing-library/react";
import { vi } from "vitest";
import { DayBookPage } from "./DayBookPage";
const mocks = vi.hoisted(() => ({ query: vi.fn(), print: vi.fn() }));
vi.mock("../reportsApi", () => ({ useGetDayBookQuery: mocks.query }));
vi.mock("../day-book-print", () => ({ printDayBook: mocks.print }));
vi.mock("@/features/departments/departmentsApi", () => ({
  useListDepartmentsQuery: () => ({ data: { data: [] } }),
}));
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

it("shows eight cards and one paginated party-summary table, and prints every party", () => {
  const report = {
    from: "2026-09-01",
    to: "2026-09-30",
    departmentId: null,
    parties: Array.from({ length: 125 }, (_, i) => party(i)),
    summary: { sales: "12500", periodReceivable: "3750" },
    partyCount: 125,
    transactionCount: 250,
  };
  mocks.query.mockReturnValue({
    currentData: { data: report },
    isFetching: false,
    refetch: vi.fn(),
  });
  render(<DayBookPage />);
  fireEvent.change(screen.getByLabelText("From"), {
    target: { value: "2026-09-01" },
  });
  fireEvent.change(screen.getByLabelText("To"), {
    target: { value: "2026-09-30" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Generate day book" }));
  expect(screen.getAllByRole("table")).toHaveLength(1);
  expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(
    51,
  );
  expect(screen.queryByText("Active party balances")).not.toBeInTheDocument();
  expect(screen.queryByText("Opening balance")).not.toBeInTheDocument();
  expect(screen.getByRole('columnheader', {name:'Period balance'})).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Detailed columns'));
  expect(
    screen.getByRole("columnheader", { name: "Period debit" }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /^Next$/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Next$/ }));
  expect(screen.getByText("Party 124")).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Print day book summary" }),
  );
  expect(mocks.print).toHaveBeenCalledWith(report);
});
