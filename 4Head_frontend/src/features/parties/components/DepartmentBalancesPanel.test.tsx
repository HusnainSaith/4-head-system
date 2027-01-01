import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DepartmentCode } from "@/types/enums";
import { PartyType } from "@/features/parties/types";

const mockRecordPayment = vi.fn();
const mockGetBalances = vi.fn();

vi.mock("@/features/parties/partiesApi", () => ({
  useListDepartmentPaymentsQuery: () => ({
    data: { data: { items: [], pagination: { total: 0 } } },
  }),
  useGetDepartmentBalancesQuery: (...args: unknown[]) =>
    mockGetBalances(...args),
  useRecordPartyPaymentMutation: () => [
    mockRecordPayment,
    { isLoading: false },
  ],
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/features/accounts/components", () => ({
  PaymentAccountFields: () => null,
}));

import { DepartmentBalancesPanel } from "./DepartmentBalancesPanel";

const balances = {
  success: true,
  data: {
    departmentId: "87598245-8efd-4b2c-b147-efb6c535abfe",
    totalPayable: "600.00",
    totalReceivable: "350.00",
    parties: [
      {
        partyId: "11111111-1111-4111-8111-111111111111",
        partyName: "Test Supplier",
        partyType: "farm",
        balance: "600.00",
      },
      {
        partyId: "22222222-2222-4222-8222-222222222222",
        partyName: "Test Buyer",
        partyType: "buyer",
        balance: "-350.00",
      },
      {
        partyId: "33333333-3333-4333-8333-333333333333",
        partyName: "Zero Balance Party",
        partyType: "buyer",
        balance: "0.00",
      },
      {
        partyId: "44444444-4444-4444-8444-444444444444",
        partyName: "Supply Net Profit",
        partyType: PartyType.DEPARTMENT_NET_PROFIT,
        balance: "-260400.00",
        netProfit: "-260488.00",
        settlementAdjustment: "88.00",
      },
    ],
  },
};

describe("DepartmentBalancesPanel", () => {
  beforeAll(() => {
    Object.defineProperties(HTMLElement.prototype, {
      hasPointerCapture: { value: () => false, configurable: true },
      setPointerCapture: { value: () => undefined, configurable: true },
      releasePointerCapture: { value: () => undefined, configurable: true },
      scrollIntoView: { value: () => undefined, configurable: true },
    });
  });

  beforeEach(() => {
    mockRecordPayment.mockReset();
    mockGetBalances.mockReset();
    mockGetBalances.mockReturnValue({
      data: balances,
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    });
  });

  it("requests only the selected department and displays payable and receivable totals", () => {
    render(<DepartmentBalancesPanel departmentCode={DepartmentCode.WASTAGE} />);

    expect(mockGetBalances).toHaveBeenCalledWith(DepartmentCode.WASTAGE);
    expect(screen.getByText("Total payable")).toBeInTheDocument();
    expect(screen.getByText("Total receivable")).toBeInTheDocument();
    expect(screen.getByText(/\+.*600/)).toBeInTheDocument();
    expect(screen.getByText(/-.*350/)).toBeInTheDocument();
    expect(screen.getByText("Net Profit account")).toBeInTheDocument();
    expect(screen.getByText(/P&L.*260,488.*Settlements.*88/)).toBeInTheDocument();
    expect(screen.getByText(/-.*260,400/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /view net profit account statement/i }),
    ).toHaveAttribute("href", "/parties/44444444-4444-4444-8444-444444444444");
  });

  it("records a payment against a party in this department", async () => {
    mockRecordPayment.mockReturnValue({
      unwrap: () => Promise.resolve({ success: true }),
    });
    const user = userEvent.setup();
    render(
      <DepartmentBalancesPanel departmentCode={DepartmentCode.BROKERAGE} />,
    );

    await user.click(screen.getByRole("button", { name: /record payment/i }));
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(
      await screen.findByRole("option", { name: /test supplier/i }),
    );
    await user.type(screen.getByRole("spinbutton", { name: /amount/i }), "250");
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(mockRecordPayment).toHaveBeenCalledWith({
        id: "11111111-1111-4111-8111-111111111111",
        body: expect.objectContaining({
          departmentId: "87598245-8efd-4b2c-b147-efb6c535abfe",
          amount: 250,
          direction: "paid",
        }),
      });
    });
  });

  it("searches parties and includes saved zero-balance parties", async () => {
    const user = userEvent.setup();
    render(<DepartmentBalancesPanel departmentCode={DepartmentCode.WASTAGE} />);

    await user.click(screen.getByRole("button", { name: /record payment/i }));
    expect(screen.getByLabelText(/search party/i)).toBeInTheDocument();
    await user.click(screen.getAllByRole("combobox")[0]);
    expect(
      screen.getByRole("option", { name: /zero balance party/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: /test supplier/i }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("option", { name: /test supplier/i }));
    await user.type(screen.getByLabelText(/search party/i), "buyer");
    await user.click(screen.getAllByRole("combobox")[0]);
    expect(
      screen.getByRole("option", { name: /test buyer/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /test supplier/i }),
    ).not.toBeInTheDocument();
  });

  it("keeps the system Net Profit account out of cash payment selectors", async () => {
    const user = userEvent.setup();
    render(<DepartmentBalancesPanel departmentCode={DepartmentCode.SUPPLY} />);

    await user.click(screen.getByRole("button", { name: /record payment/i }));
    await user.click(screen.getAllByRole("combobox")[0]);

    expect(
      screen.queryByRole("option", { name: /supply net profit/i }),
    ).not.toBeInTheDocument();
  });

  it("shows a negative party in the payment form and records an advance", async () => {
    mockRecordPayment.mockReturnValue({
      unwrap: () => Promise.resolve({ success: true }),
    });
    const user = userEvent.setup();
    render(
      <DepartmentBalancesPanel departmentCode={DepartmentCode.BROKERAGE} />,
    );

    await user.click(screen.getByRole("button", { name: /record payment/i }));
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(
      await screen.findByRole("option", { name: /test buyer/i }),
    );
    expect(
      screen.getByText(/additional payment\/advance/i),
    ).toBeInTheDocument();
    await user.type(screen.getByRole("spinbutton", { name: /amount/i }), "400");
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() =>
      expect(mockRecordPayment).toHaveBeenCalledWith({
        id: "22222222-2222-4222-8222-222222222222",
        body: expect.objectContaining({ amount: 400, direction: "paid" }),
      }),
    );
  });

  it("records a receipt only against a receivable party in this department", async () => {
    mockRecordPayment.mockReturnValue({
      unwrap: () => Promise.resolve({ success: true }),
    });
    const user = userEvent.setup();
    render(<DepartmentBalancesPanel departmentCode={DepartmentCode.SUPPLY} />);

    await user.click(screen.getByRole("button", { name: /record receipt/i }));
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(
      await screen.findByRole("option", { name: /test buyer/i }),
    );
    await user.type(screen.getByRole("spinbutton", { name: /amount/i }), "100");
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(mockRecordPayment).toHaveBeenCalledWith({
        id: "22222222-2222-4222-8222-222222222222",
        body: expect.objectContaining({
          departmentId: "87598245-8efd-4b2c-b147-efb6c535abfe",
          amount: 100,
          direction: "received",
        }),
      });
    });
  });

  it("allows receipt from a positive-balance (payable) party and shows split hint", async () => {
    mockRecordPayment.mockReturnValue({
      unwrap: () => Promise.resolve({ success: true }),
    });
    const user = userEvent.setup();
    render(<DepartmentBalancesPanel departmentCode={DepartmentCode.SUPPLY} />);

    await user.click(screen.getByRole("button", { name: /record receipt/i }));
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(
      await screen.findByRole("option", { name: /test supplier/i }),
    );
    await user.type(
      screen.getByRole("spinbutton", { name: /amount/i }),
      "1000",
    );

    expect(
      screen.getByText(/payable balance will increase/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() =>
      expect(mockRecordPayment).toHaveBeenCalledWith({
        id: "11111111-1111-4111-8111-111111111111",
        body: expect.objectContaining({ amount: 1000, direction: "received" }),
      }),
    );
  });

  it("allows overpayment on receipt and shows advance credit hint", async () => {
    mockRecordPayment.mockReturnValue({
      unwrap: () => Promise.resolve({ success: true }),
    });
    const user = userEvent.setup();
    render(<DepartmentBalancesPanel departmentCode={DepartmentCode.SUPPLY} />);

    await user.click(screen.getByRole("button", { name: /record receipt/i }));
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(
      await screen.findByRole("option", { name: /test buyer/i }),
    );
    await user.type(screen.getByRole("spinbutton", { name: /amount/i }), "420");

    expect(screen.getByText(/Balance after receipt:.*\+.*70.*Payable/)).toBeInTheDocument();
    // Only the 70 excess becomes payable after the 350 receivable clears.
    expect(
      screen.getByText(/clears the payable balance|advance credit/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() =>
      expect(mockRecordPayment).toHaveBeenCalledWith({
        id: "22222222-2222-4222-8222-222222222222",
        body: expect.objectContaining({ amount: 420, direction: "received" }),
      }),
    );
  });

  it("records a payment overage as an advance", async () => {
    mockRecordPayment.mockReturnValue({
      unwrap: () => Promise.resolve({ success: true }),
    });
    const user = userEvent.setup();
    render(<DepartmentBalancesPanel departmentCode={DepartmentCode.WASTAGE} />);

    await user.click(screen.getByRole("button", { name: /record payment/i }));
    await user.click(screen.getAllByRole("combobox")[0]);
    await user.click(
      await screen.findByRole("option", { name: /test supplier/i }),
    );
    await user.type(screen.getByRole("spinbutton", { name: /amount/i }), "601");
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() =>
      expect(mockRecordPayment).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({ amount: 601, direction: "paid" }),
        }),
      ),
    );
  });
});
