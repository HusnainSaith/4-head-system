import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EmployeePayments } from "./EmployeePayments";
import type { Employee } from "../types";
const mock = vi.hoisted(() => ({
  enable: vi.fn(),
  role: "owner",
  error: vi.fn(),
}));
vi.mock("react-redux", () => ({ useSelector: () => mock.role }));
vi.mock("sonner", () => ({ toast: { error: mock.error } }));
vi.mock("../employeesApi", () => ({
  useEnableEmployeePaymentAccountMutation: () => [
    mock.enable,
    { isLoading: false },
  ],
}));
vi.mock("@/features/parties/components/PartyStatementPage", () => ({
  PartyStatementPage: ({
    partyId,
    employeeView,
  }: {
    partyId: string;
    employeeView: boolean;
  }) => (
    <div>
      Statement {partyId} {String(employeeView)}
    </div>
  ),
}));
const employee = {
  id: "employee-1",
  fullName: "Worker",
  departmentId: "dept-1",
  isActive: true,
} as Employee;
beforeEach(() => {
  mock.role = "owner";
  vi.clearAllMocks();
});
it("enables an account explicitly and displays the linked statement", async () => {
  mock.enable.mockReturnValue({
    unwrap: () => Promise.resolve({ data: { partyId: "party-1" } }),
  });
  render(<EmployeePayments employee={employee} />);
  expect(mock.enable).not.toHaveBeenCalled();
  await userEvent.click(
    screen.getByRole("button", { name: "Enable Pay / Receive" }),
  );
  expect(mock.enable).toHaveBeenCalledWith("employee-1");
  expect(await screen.findByText("Statement party-1 true")).toBeInTheDocument();
});
it("opens an existing statement without another account request", () => {
  render(
    <EmployeePayments employee={{ ...employee, partyId: "existing-party" }} />,
  );
  expect(screen.getByText("Statement existing-party true")).toBeInTheDocument();
  expect(mock.enable).not.toHaveBeenCalled();
});
it("shows a failed activation and allows retry", async () => {
  mock.enable.mockReturnValue({
    unwrap: () => Promise.reject(new Error("Failed")),
  });
  render(<EmployeePayments employee={employee} />);
  await userEvent.click(
    screen.getByRole("button", { name: "Enable Pay / Receive" }),
  );
  await waitFor(() => expect(mock.error).toHaveBeenCalled());
  expect(
    screen.getByRole("button", { name: "Enable Pay / Receive" }),
  ).toBeEnabled();
});
it.each([{ departmentId: "" }, { isActive: false }])(
  "disables activation for an unavailable employee %j",
  (override) => {
    render(<EmployeePayments employee={{ ...employee, ...override }} />);
    expect(
      screen.getByRole("button", { name: "Enable Pay / Receive" }),
    ).toBeDisabled();
  },
);
it("requires an owner or accountant to enable an account", () => {
  mock.role = "department_staff";
  render(<EmployeePayments employee={employee} />);
  expect(
    screen.queryByRole("button", { name: "Enable Pay / Receive" }),
  ).not.toBeInTheDocument();
});
