vi.mock("@/features/departments/departmentsApi", () => ({
  useListDepartmentsQuery: () => ({
    data: {
      data: [
        { id: "brokerage-dept", type: "BROKERAGE" },
        { id: "d1", type: "WASTAGE" },
      ],
    },
  }),
}));
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Role } from "@/types/enums";
import { PartyType } from "@/features/parties/types";
import { BrokerageTransactionsPage } from "./BrokerageTransactionsPage";

vi.mock("@/features/parties/components/DepartmentBalancesPanel", () => ({
  DepartmentBalancesPanel: () => null,
}));
vi.mock("@/features/parties/components/PartySettlementDialog", () => ({
  PartySettlementDialog: () => null,
}));
vi.mock("@/features/accounts/components", () => ({
  PaymentAccountFields: () => null,
}));

const listPurchases = vi.fn();
const listSales = vi.fn();
const createPurchase = vi.fn();
const createSale = vi.fn();
const updatePurchase = vi.fn();
let userNumber = 0;

vi.mock("react-redux", () => ({
  useSelector: (selector: (state: unknown) => unknown) =>
    selector({ auth: { user: { id: String(userNumber), role: { name: Role.OWNER } } } }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/features/parties/partiesApi", () => ({
  useListPartiesQuery: ({ type }: { type: PartyType }) => ({
    currentData: {
      data: {
        items:
          type === PartyType.BROKER
            ? [
                {
                  id: "broker-1",
                  name: "Broker Party A",
                  partyType: PartyType.BROKER,
                },
                { id: "employee-1", name: "Employee A", partyType: PartyType.EMPLOYEE },
                { id: "partner-1", name: "Partner A", partyType: PartyType.PARTNER },
                { id: "investor-1", name: "Investor A", partyType: PartyType.INVESTOR },
              ]
            : type === PartyType.SHOP_OWNER
              ? [{ id: "shop-1", name: "Shop Owner A", partyType: PartyType.SHOP_OWNER }]
              : [],
      },
    },
  }),
}));
vi.mock("@/features/vehicles/components/DepartmentVehicleSelect", () => ({
  DepartmentVehicleSelect: () => null,
}));
vi.mock("@/features/invoices/components/InvoiceButton", () => ({
  InvoiceButton: () => null,
}));
vi.mock("../brokerageApi", () => ({
  useListBrokeragePurchasesQuery: (args:unknown) => (listPurchases(args), {
    data: {
      data: {
        summary:{totalAmount:"9000.00",settled:"1000.00",outstanding:"8000.00"},
        pagination:{page:1,limit:20,total:45,totalPages:3,hasNextPage:true,hasPreviousPage:false},
        items: [
          {
            id: "purchase-1",
            partyId: "broker-1",
            party: { name: "Farm A" },
            quantityKg: "10.000",
            ratePerKg: "100.00",
            totalAmount: "1000.00",
            amountPaid: "400.00",
            outstandingAmount: "600.00",
            paymentMethod: "credit",
            description: "Saved transaction note",
            purchaseDate: "2026-07-13",
          },
        ],
      },
    },
    isLoading: false,
    isError: false,
  }),
  useListBrokerageSalesQuery: (args:unknown) => (listSales(args), {
    data: {
      data: {
        summary:{totalAmount:"9000.00",settled:"1000.00",outstanding:"8000.00"},
        pagination:{page:1,limit:20,total:45,totalPages:3,hasNextPage:true,hasPreviousPage:false},
        items: [
          {
            id: "sale-1",
            party: { name: "Buyer A" },
            quantityKg: "5.000",
            ratePerKg: "120.00",
            commissionPerKg: "20.00",
            totalAmount: "600.00",
            amountReceived: "250.00",
            outstandingAmount: "350.00",
            paymentMethod: "credit",
            description: "Saved transaction note",
            saleDate: "2026-07-13",
          },
        ],
      },
    },
    isLoading: false,
    isError: false,
  }),
  useCreateBrokeragePurchaseMutation: () => [
    createPurchase,
    { isLoading: false },
  ],
  useCreateBrokerageSaleMutation: () => [createSale, { isLoading: false }],
  useUpdateBrokeragePurchaseMutation: () => [updatePurchase, { isLoading: false }],
  useUpdateBrokerageSaleMutation: () => [vi.fn(), { isLoading: false }],
  useDeleteBrokeragePurchaseMutation: () => [vi.fn()],
  useDeleteBrokerageSaleMutation: () => [vi.fn()],
}));

describe("Brokerage transaction balances", () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  beforeEach(() => {
    userNumber += 1;
    updatePurchase.mockReset();
    createPurchase.mockReset();
    createSale.mockReset();
  });

  it("clears a stale paid amount when editing a credit purchase", async () => {
    updatePurchase.mockReturnValue({ unwrap: () => Promise.resolve({}) });
    render(<BrokerageTransactionsPage kind="purchase" />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Amount paid")).toHaveValue(0);
    expect(screen.getByLabelText("Amount paid")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(updatePurchase).toHaveBeenCalledWith({
      id: "purchase-1",
      body: expect.objectContaining({ paymentMethod: "credit", amountPaid: 0, partyId: "broker-1", purchaseDate: "2026-07-13" }),
    }));
  });

  it("resets paid to zero when switching a purchase to credit", async () => {
    createPurchase.mockReturnValue({ unwrap: () => Promise.resolve({}) });
    render(<BrokerageTransactionsPage kind="purchase" />);
    fireEvent.click(screen.getByRole("button", { name: /record purchase/i }));
    fireEvent.change(screen.getByLabelText("Amount paid"), { target: { value: "100" } });
    // Payment method is the combobox initially displaying Cash.
    fireEvent.click(screen.getAllByRole("combobox").find(el => el.textContent === "Cash")!);
    fireEvent.click(await screen.findByRole("option", { name: "Credit" }));
    expect(screen.getByLabelText("Amount paid")).toHaveValue(0);
    expect(screen.getByLabelText("Amount paid")).toBeDisabled();
  });

  it("shows purchase paid/payable values and submits amountPaid", async () => {
    createPurchase.mockReturnValue({ unwrap: () => Promise.resolve({}) });
    render(<BrokerageTransactionsPage kind="purchase" />);
    expect(screen.getByText("Saved transaction note")).toBeInTheDocument();

    expect(screen.getByText("Initial payable")).toBeInTheDocument();
    expect(screen.getByText(/600/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /record purchase/i }));
    const numbers = screen.getAllByRole("spinbutton");
    fireEvent.change(numbers[0], { target: { value: "5" } });
    fireEvent.change(numbers[1], { target: { value: "20" } });
    fireEvent.change(numbers[2], { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(createPurchase).toHaveBeenCalledWith(
        expect.objectContaining({ amountPaid: 100, quantityKg: 5 }),
      ),
    );
  });

  it.each([
    ["purchase", /record purchase/i, "Seller (Farm or Broker)"],
    ["sale", /record sale/i, "Buyer (Customer, Shop Owner or Broker)"],
  ] as const)(
    "allows a broker party in a Brokerage %s",
    async (kind, buttonName, partyLabel) => {
      render(<BrokerageTransactionsPage kind={kind} />);
      expect(screen.getByText("Saved transaction note")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: buttonName }));
      fireEvent.click(screen.getByLabelText(partyLabel));

      expect(
        await screen.findByRole("option", { name: "Broker Party A" }),
      ).toBeInTheDocument();
      for (const name of ["Employee A", "Partner A", "Investor A"]) {
        expect(screen.queryByRole("option", { name })).not.toBeInTheDocument();
      }
      expect(Boolean(screen.queryByRole("option", { name: "Shop Owner A" })))
        .toBe(kind === "sale");
    },
  );

  it("shows sale received/receivable values and submits amountReceived", async () => {
    createSale.mockReturnValue({ unwrap: () => Promise.resolve({}) });
    render(<BrokerageTransactionsPage kind="sale" />);
    expect(screen.getByText("Saved transaction note")).toBeInTheDocument();

    expect(screen.getByText("Initial receivable")).toBeInTheDocument();
    expect(screen.getByText(/350/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /record sale/i }));
    const numbers = screen.getAllByRole("spinbutton");
    fireEvent.change(numbers[0], { target: { value: "5" } });
    fireEvent.change(numbers[1], { target: { value: "20" } });
    fireEvent.change(numbers[2], { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(createSale).toHaveBeenCalledWith(
        expect.objectContaining({ amountReceived: 100, quantityKg: 5 }),
      ),
    );
  });

  it("offers only external buyers and supports party search", () => {
    render(<BrokerageTransactionsPage kind="sale" />);
    fireEvent.click(screen.getByRole("button", { name: /record sale/i }));
    expect(screen.queryByText(/automatic transfer/i)).not.toBeInTheDocument();
    expect(
      screen.getByLabelText("Buyer (Customer, Shop Owner or Broker)"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: "Search parties" }),
    ).toBeInTheDocument();
  });

  it.each(["sale", "purchase"] as const)("reopens the %s with the last successful entry after a failed save", async (kind) => {
    const create = kind === "sale" ? createSale : createPurchase;
    const record = new RegExp(`record ${kind}`, "i");
    create.mockReturnValueOnce({ unwrap: async () => ({}) })
      .mockReturnValueOnce({ unwrap: async () => { throw new Error("Save failed"); } });
    const page = render(<BrokerageTransactionsPage kind={kind} />);
    fireEvent.click(screen.getByRole("button", { name: record }));
    fireEvent.click(screen.getByLabelText(/^(Buyer|Seller) \(/));
    fireEvent.click(await screen.findByRole("option", { name: "Broker Party A" }));
    fireEvent.change(screen.getByLabelText(/Weight \(kg\)/), { target: { value: "20" } });
    fireEvent.change(screen.getByLabelText(/Rate per kg/), { target: { value: "390" } });
    fireEvent.change(screen.getByLabelText(/Date/), { target: { value: "2026-11-10" } });
    fireEvent.click(screen.getAllByRole("combobox").find((el) => el.textContent === "Cash")!);
    fireEvent.click(await screen.findByRole("option", { name: "Credit" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const reopen = () => fireEvent.click(screen.getByRole("button", { name: record }));
    const checkPrefill = () => {
      expect(screen.getByLabelText(/^(Buyer|Seller) \(/)).toHaveTextContent("Broker Party A");
      expect(screen.getByLabelText(/Weight \(kg\)/)).toHaveValue(20);
      expect(screen.getByLabelText(/Rate per kg/)).toHaveValue(390);
      expect(screen.getByLabelText(/Date/)).toHaveValue("2026-11-10");
      expect(screen.getByLabelText("Payment method")).toHaveTextContent("Credit");
    };
    reopen();
    checkPrefill();
    fireEvent.change(screen.getByLabelText(/Weight \(kg\)/), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ quantityKg: 25, ratePerKg: 390, partyId: "broker-1" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    page.unmount();
    render(<BrokerageTransactionsPage kind={kind} />);
    reopen();
    checkPrefill();
  });
});

it.each(['purchase','sale'] as const)('sends the %s date to the server, resets pagination and uses full-filter totals',async kind=>{
 const spy=kind==='sale'?listSales:listPurchases;spy.mockClear();render(<BrokerageTransactionsPage kind={kind}/>);
 fireEvent.click(screen.getByRole('button',{name:/next/i}));expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({page:2}));
 fireEvent.change(screen.getByLabelText('Filter transactions by date'),{target:{value:'2026-10-12'}});
 expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({page:1,from:'2026-10-12',to:'2026-10-12',limit:20}));
 expect(screen.getByText(/9,000/)).toBeInTheDocument();
 fireEvent.change(screen.getByRole('textbox',{name:'Search transactions'}),{target:{value:'Buyer'}});
 await waitFor(()=>expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({search:'Buyer',page:1})));
});
