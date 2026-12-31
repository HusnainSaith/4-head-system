import { fireEvent, render, screen, waitFor } from "@testing-library/react";
const mutations = vi.hoisted(() => ({ update: vi.fn(), remove: vi.fn(), role: 'owner' }));
vi.mock('react-redux', () => ({ useSelector: () => mutations.role }));

vi.mock("@/features/accounts/components", () => ({
  PaymentAccountFields: () => null,
}));
vi.mock("@/features/parties/partiesApi", () => ({
  useListPartiesQuery: () => ({ data: { data: { items: [] } } }),
}));
vi.mock("@/features/vehicles/vehiclesApi", () => ({
  useListDepartmentsQuery: () => ({ data: { data: [{ id: 'brokerage', name: 'Brokerage' }] } }),
}));
vi.mock("../investmentsApi", () => ({
  useListInvestorsQuery: () => ({
    data: {
      data: {
        items: [
          {
            id: "investor-1",
            partyId: "party-1",
            party: { name: "Shafique" },
            investorType: "brother",
            status: "active",
            accountBalance: "125000.00",
          },
        ],
      },
    },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useGetInvestorLedgerQuery: () => ({
    data: { data: { openingOrExternalBalance: "0.00", capital: [{
      id: 'profit-1', investorId: 'investor-1', transactionType: 'manual_profit', amount: '4060.00',
      transactionDate: '2026-10-31', departmentId: 'brokerage', department: { name: 'Brokerage' },
      balanceAfter: '125000.00', reference: 'October', notes: 'Profit allocation',
    }] } },
    isError: false,
    refetch: vi.fn(),
  }),
  useCreateInvestorMutation: () => [vi.fn(), { isLoading: false }],
  useRecordInvestorTransactionMutation: () => [vi.fn(), { isLoading: false }],
  useUpdateInvestorTransactionMutation: () => [mutations.update, { isLoading: false }],
  useDeleteInvestorTransactionMutation: () => [mutations.remove, { isLoading: false }],
}));

import { InvestmentsPage } from "./InvestmentsPage";
describe("InvestmentsPage", () => {
  beforeEach(() => { mutations.role = 'owner'; mutations.update.mockReset(); mutations.remove.mockReset(); });
  it("shows unified investor and Shafique balances", () => {
    render(<InvestmentsPage />);
    expect(screen.getByText("Investor Accounts")).toBeInTheDocument();
    expect(screen.getByText("Shafique balance")).toBeInTheDocument();
    expect(screen.getByText("Shafique")).toBeInTheDocument();
    expect(screen.getByText("Shafique / Brother account")).toBeInTheDocument();
    expect(screen.getAllByText(/125,000/).length).toBeGreaterThan(0);
  });
  it('prefills and updates date, amount, reference and notes', async () => {
    mutations.update.mockReturnValue({ unwrap: () => Promise.resolve({}) });
    render(<InvestmentsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Update' }));
    expect(screen.getByRole('heading', { name: 'Update account transaction' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '5000.25' } });
    fireEvent.change(screen.getByDisplayValue('2026-10-31'), { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByDisplayValue('October'), { target: { value: 'Correction' } });
    fireEvent.change(screen.getByDisplayValue('Profit allocation'), { target: { value: 'Updated note' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mutations.update).toHaveBeenCalledWith({ id: 'investor-1', transactionId: 'profit-1', partyId: 'party-1', body: expect.objectContaining({ action: 'profit', amount: '5000.25', transactionDate: '2026-11-01', departmentId: 'brokerage', reference: 'Correction', notes: 'Updated note' }) }));
  });
  it('requires confirmation before deleting and supports cancel', async () => {
    mutations.remove.mockReturnValue({ unwrap: () => Promise.resolve({}) });
    render(<InvestmentsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(mutations.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mutations.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(mutations.remove).toHaveBeenCalledWith({ id: 'investor-1', transactionId: 'profit-1', partyId: 'party-1' }));
  });
  it('hides update and delete from accountants', () => {
    mutations.role = 'accountant'; render(<InvestmentsPage />);
    expect(screen.queryByRole('button', { name: 'Update' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });
});
