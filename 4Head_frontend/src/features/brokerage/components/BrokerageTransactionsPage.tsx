import { useDebounce } from "@/hooks/useDebounce";
import { TransactionSearch } from "@/components/common/TransactionSearch";
import {
  formatPartyBalance,
  transactionPartyBalance,
} from "@/features/parties/party-balance";
import { TransactionNotes } from "@/components/common/TransactionNotes";
import React, { useState } from "react";
import { toast } from "sonner";
import { Plus, Handshake } from "lucide-react";
import { useSelector } from "react-redux";
import { DataTable, type DataTableColumn } from "@/components/common/DataTable";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { PageHeader } from "@/components/common/PageHeader";
import { PageSkeleton } from "@/components/common/Skeletons";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { PageContainer } from "@/components/layout/PageContainer";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { selectCurrentUser, selectUserRole } from "@/features/auth/authSlice";
import { getApiErrorMessage } from "@/lib/api-error";
import { useDepartmentParties } from "@/features/parties/useDepartmentParties";
import { PartyType } from "@/features/parties/types";
import { DepartmentBalancesPanel } from "@/features/parties/components/DepartmentBalancesPanel";
import { PartySettlementDialog } from "@/features/parties/components/PartySettlementDialog";
import { DepartmentVehicleSelect } from "@/features/vehicles/components/DepartmentVehicleSelect";
import { InvoiceButton } from "@/features/invoices/components/InvoiceButton";
import { DepartmentCode, Role } from "@/types/enums";
import { PaymentAccountFields } from "@/features/accounts/components";
import type { PaymentAccountSelection } from "@/features/accounts/types";
import {
  useCreateBrokeragePurchaseMutation,
  useCreateBrokerageSaleMutation,
  useDeleteBrokeragePurchaseMutation,
  useDeleteBrokerageSaleMutation,
  useListBrokeragePurchasesQuery,
  useListBrokerageSalesQuery,
  useUpdateBrokeragePurchaseMutation,
  useUpdateBrokerageSaleMutation,
} from "../brokerageApi";
import type {
  BrokeragePurchase,
  BrokerageSale,
  BrokeragePaymentMethod,
} from "../types";

const money = new Intl.NumberFormat("en-PK", {
  style: "currency",
  currency: "PKR",
});
type Kind = "purchase" | "sale";
const lastCreatedForms = new Map<string, FormValues>();

export function BrokerageTransactionsPage({ kind }: { kind: Kind }) {
  const userId = useSelector(selectCurrentUser)?.id;
  const formCacheKey = userId ? `${userId}:${kind}` : undefined;
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebounce(search.trim(), 300);
  const [filterDate, setFilterDate] = useState<string>("");
  const purchases = useListBrokeragePurchasesQuery(
    {
      search: debouncedSearch || undefined,
      page,
      limit: 20,
      from: filterDate || undefined,
      to: filterDate || undefined,
    },
    {
      skip: kind !== "purchase",
    },
  );
  const sales = useListBrokerageSalesQuery(
    {
      search: debouncedSearch || undefined,
      page,
      limit: 20,
      from: filterDate || undefined,
      to: filterDate || undefined,
    },
    {
      skip: kind !== "sale",
    },
  );
  const query = kind === "purchase" ? purchases : sales;
  const role = useSelector(selectUserRole);
  const canWrite =
    role === Role.OWNER ||
    role === Role.ACCOUNTANT ||
    role === Role.DEPARTMENT_STAFF;
  const canInvoice = role === Role.OWNER || role === Role.ACCOUNTANT;
  const canEdit = role === Role.OWNER || role === Role.ACCOUNTANT;
  const [open, setOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<
    (BrokeragePurchase | BrokerageSale) | null
  >(null);
  const [pendingDelete, setPendingDelete] = useState<
    BrokeragePurchase | BrokerageSale | null
  >(null);
  const [showSettlement, setShowSettlement] = useState(false);
  const [createPurchase, purchaseState] = useCreateBrokeragePurchaseMutation();
  const [createSale, saleState] = useCreateBrokerageSaleMutation();
  const [updatePurchase, updatePurchaseState] =
    useUpdateBrokeragePurchaseMutation();
  const [updateSale, updateSaleState] = useUpdateBrokerageSaleMutation();
  const [deletePurchase, deletePurchaseState = { isLoading: false }] =
    useDeleteBrokeragePurchaseMutation();
  const [deleteSale, deleteSaleState = { isLoading: false }] =
    useDeleteBrokerageSaleMutation();

  const queryData =
    query.currentData ?? (query.isFetching ? undefined : query.data);
  const allRecords = (queryData?.data?.items ?? []) as Array<
    BrokeragePurchase | BrokerageSale
  >;

  const filteredRecords = allRecords;

  // Calculate totals for filtered date
  const pageTotals = {
    totalAmount: filteredRecords.reduce(
      (sum, r) => sum + Number(r.totalAmount),
      0,
    ),
    settled:
      kind === "purchase"
        ? filteredRecords.reduce(
            (sum, r) => sum + Number((r as BrokeragePurchase).amountPaid),
            0,
          )
        : filteredRecords.reduce(
            (sum, r) => sum + Number((r as BrokerageSale).amountReceived),
            0,
          ),
    outstanding: filteredRecords.reduce(
      (sum, r) => sum + Number(r.outstandingAmount),
      0,
    ),
  };

  const filteredTotals = queryData?.data?.summary ?? pageTotals;

  const columns: DataTableColumn<BrokeragePurchase | BrokerageSale>[] = [
    {
      id: "notes",
      header: "Notes",
      cell: (row) => <TransactionNotes notes={row.description} />,
    },
    {
      id: "party",
      header: kind === "purchase" ? "Seller (Farm)" : "Buyer",
      cell: (row) =>
        kind === "sale" &&
        (row as BrokerageSale).destinationType === "supply" ? (
          <span className="font-medium">Supply department</span>
        ) : row.partyId ? (
          <a
            className="font-medium text-primary hover:underline"
            href={`/parties/${row.partyId}`}
          >
            {row.party?.name ?? "View statement"}
          </a>
        ) : (
          (row.party?.name ?? "—")
        ),
    },
    {
      id: "quantity",
      header: "Weight",
      cell: (row) => `${row.quantityKg} kg`,
      align: "right",
    },
    {
      id: "rate",
      header: "Rate/kg",
      cell: (row) => money.format(Number(row.ratePerKg)),
      align: "right",
    },
    {
      id: "total",
      header: "Total",
      cell: (row) => money.format(Number(row.totalAmount)),
      align: "right",
    },
    {
      id: "settled",
      header: kind === "purchase" ? "Paid" : "Received",
      cell: (row) =>
        money.format(
          Number(
            kind === "purchase"
              ? (row as BrokeragePurchase).amountPaid
              : (row as BrokerageSale).amountReceived,
          ),
        ),
      align: "right",
    },
    {
      id: "outstanding",
      header: kind === "purchase" ? "Initial payable" : "Initial receivable",
      cell: (row) =>
        formatPartyBalance(
          transactionPartyBalance(kind, row.outstandingAmount),
        ),
      align: "right",
    },
    { id: "payment", header: "Payment", cell: (row) => row.paymentMethod },
    {
      id: "date",
      header: "Date",
      cell: (row) =>
        kind === "purchase"
          ? (row as BrokeragePurchase).purchaseDate
          : (row as BrokerageSale).saleDate,
    },
    ...(canWrite || canInvoice || canEdit
      ? [
          {
            id: "actions",
            header: "Actions",
            cell: (row: BrokeragePurchase | BrokerageSale) => (
              <div className="flex justify-end gap-2">
                {canInvoice ? (
                  <InvoiceButton
                    sourceType={kind}
                    sourceId={row.id}
                    label="Print"
                  />
                ) : null}
                {canEdit ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setEditingRecord(row);
                      setOpen(true);
                    }}
                  >
                    Edit
                  </Button>
                ) : null}
                {canWrite ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setPendingDelete(row)}
                  >
                    Delete
                  </Button>
                ) : null}
              </div>
            ),
            align: "right" as const,
          },
        ]
      : []),
  ];

  if (query.isLoading) return <PageSkeleton rows={6} />;
  if (query.isError)
    return (
      <PageContainer>
        <ErrorState
          title={`${kind === "purchase" ? "Purchases" : "Sales"} could not be loaded`}
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      </PageContainer>
    );

  return (
    <PageContainer>
      <PageHeader
        title={`Brokerage ${kind === "purchase" ? "Purchases" : "Sales"}`}
        actions={
          canWrite ? (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setShowSettlement(true)}>
                <Handshake className="h-4 w-4" />
                Settle Payment
              </Button>
              <Button
                onClick={() => {
                  setEditingRecord(null);
                  setOpen(true);
                }}
              >
                <Plus />
                Record {kind}
              </Button>
            </div>
          ) : undefined
        }
      />
      <DepartmentBalancesPanel departmentCode={DepartmentCode.BROKERAGE} />

      {/* Date Filter */}
      <div className="mb-4 flex gap-2">
        <Input
          type="date"
          value={filterDate}
          onChange={(e) => {
            setFilterDate(e.target.value);
            setPage(1);
          }}
          aria-label="Filter transactions by date"
          placeholder="Filter by date"
          className="w-48"
        />
        {filterDate && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setFilterDate("");
              setPage(1);
            }}
          >
            Clear filter
          </Button>
        )}
      </div>

      {/* Filtered Totals Display */}
      {filterDate && (
        <div className="mb-4 grid grid-cols-3 gap-4">
          <div className="rounded-lg border bg-blue-50 p-4">
            <div className="text-sm font-medium text-gray-600">
              TOTAL {kind === "purchase" ? "PURCHASES" : "SALES"}
            </div>
            <div className="mt-2 text-2xl font-bold">
              {money.format(Number(filteredTotals.totalAmount))}
            </div>
            <div className="mt-1 text-xs text-gray-500">
              {kind === "purchase"
                ? "Department owes parties"
                : "Department receives from parties"}
            </div>
          </div>

          <div className="rounded-lg border bg-green-50 p-4">
            <div className="text-sm font-medium text-gray-600">
              {kind === "purchase" ? "PAID" : "RECEIVED"}
            </div>
            <div className="mt-2 text-2xl font-bold">
              {money.format(Number(filteredTotals.settled))}
            </div>
            <div className="mt-1 text-xs text-gray-500">
              {kind === "purchase"
                ? "Amount paid to parties"
                : "Amount received from parties"}
            </div>
          </div>

          <div className="rounded-lg border bg-orange-50 p-4">
            <div className="text-sm font-medium text-gray-600">OUTSTANDING</div>
            <div className="mt-2 text-2xl font-bold">
              {formatPartyBalance(
                transactionPartyBalance(kind, filteredTotals.outstanding),
              )}
            </div>
            <div className="mt-1 text-xs text-gray-500">
              {kind === "purchase"
                ? "Still owe parties"
                : "Still to receive from parties"}
            </div>
          </div>
        </div>
      )}

      <TransactionSearch
        value={search}
        onChange={(value) => {
          setSearch(value);
          setPage(1);
        }}
      />
      <DataTable
        columns={columns}
        data={filteredRecords}
        isLoading={query.isFetching}
        pagination={
          queryData?.data?.pagination
            ? { page, pageSize: 20, total: queryData.data.pagination.total }
            : undefined
        }
        onPageChange={setPage}
        getRowId={(row) => row.id}
        emptyContent={<EmptyState title={`No ${kind}s recorded`} />}
      />

      <TransactionDialog
        kind={kind}
        open={open}
        editingRecord={editingRecord}
        lastCreated={
          formCacheKey ? lastCreatedForms.get(formCacheKey) : undefined
        }
        loading={
          purchaseState.isLoading ||
          saleState.isLoading ||
          updatePurchaseState?.isLoading ||
          updateSaleState?.isLoading
        }
        onClose={() => {
          setOpen(false);
          setEditingRecord(null);
        }}
        onSubmit={async (values, saveAndNew) => {
          try {
            if (editingRecord) {
              // Edit mode
              if (kind === "purchase") {
                await updatePurchase({
                  id: editingRecord.id,
                  body: {
                    partyId: values.partyId || undefined,
                    quantityKg: values.quantityKg,
                    ratePerKg: values.ratePerKg,
                    amountPaid: values.paymentAmount,
                    paymentMethod: values.paymentMethod,
                    ...values.accountSelection,
                    purchaseDate: values.date,
                    vehicleId: values.vehicleId || undefined,
                    description: values.description || undefined,
                  },
                }).unwrap();
              } else {
                await updateSale({
                  id: editingRecord.id,
                  body: {
                    partyId: values.partyId || undefined,
                    quantityKg: values.quantityKg,
                    ratePerKg: values.ratePerKg,
                    amountReceived: values.paymentAmount,
                    paymentMethod: values.paymentMethod,
                    ...values.accountSelection,
                    saleDate: values.date,
                    vehicleId: values.vehicleId || undefined,
                    description: values.description || undefined,
                  },
                }).unwrap();
              }
              toast.success(
                `${kind === "purchase" ? "Purchase" : "Sale"} updated`,
              );
            } else {
              // Create mode
              if (kind === "purchase") {
                await createPurchase({
                  partyId: values.partyId || undefined,
                  quantityKg: values.quantityKg,
                  ratePerKg: values.ratePerKg,
                  amountPaid: values.paymentAmount,
                  paymentMethod: values.paymentMethod,
                  ...values.accountSelection,
                  purchaseDate: values.date,
                  vehicleId: values.vehicleId || undefined,
                  description: values.description || undefined,
                }).unwrap();
              } else {
                await createSale({
                  partyId: values.partyId || undefined,
                  quantityKg: values.quantityKg,
                  ratePerKg: values.ratePerKg,
                  amountReceived: values.paymentAmount,
                  paymentMethod: values.paymentMethod,
                  ...values.accountSelection,
                  saleDate: values.date,
                  vehicleId: values.vehicleId || undefined,
                  description: values.description || undefined,
                  destinationType: values.destinationType,
                }).unwrap();
              }
              if (formCacheKey) lastCreatedForms.set(formCacheKey, values);
              toast.success(
                `${kind === "purchase" ? "Purchase" : "Sale"} recorded`,
              );
            }
            if (!saveAndNew || editingRecord) {
              setOpen(false);
              setEditingRecord(null);
            }
          } catch (error) {
            toast.error(getApiErrorMessage(error));
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(nextOpen) => !nextOpen && setPendingDelete(null)}
        title={`Cancel this ${kind}?`}
        description="Stock and ledger effects will be reversed. This audit-safe cancellation cannot be undone."
        confirmLabel={`Cancel ${kind}`}
        destructive
        loading={deletePurchaseState.isLoading || deleteSaleState.isLoading}
        onConfirm={() => {
          if (!pendingDelete) return;
          const mutation =
            kind === "purchase"
              ? deletePurchase(pendingDelete.id)
              : deleteSale(pendingDelete.id);
          void mutation
            .unwrap()
            .then(() => {
              toast.success(
                `${kind === "purchase" ? "Purchase" : "Sale"} cancelled`,
              );
              setPendingDelete(null);
            })
            .catch((error) => toast.error(getApiErrorMessage(error)));
        }}
      />

      <PartySettlementDialog
        open={showSettlement}
        onOpenChange={setShowSettlement}
        departmentCode={DepartmentCode.BROKERAGE}
      />
    </PageContainer>
  );
}

type FormValues = {
  destinationType?: "external";
  partyId?: string;
  partyName?: string;
  quantityKg: number;
  ratePerKg: number;
  paymentAmount?: number;
  paymentMethod: BrokeragePaymentMethod;
  accountSelection: PaymentAccountSelection;
  date: string;
  vehicleId?: string;
  description?: string;
};

function TransactionDialog({
  kind,
  open,
  editingRecord,
  lastCreated,
  loading,
  onClose,
  onSubmit,
}: {
  kind: Kind;
  open: boolean;
  editingRecord: (BrokeragePurchase | BrokerageSale) | null;
  lastCreated?: FormValues;
  loading: boolean;
  onClose: () => void;
  onSubmit: (values: FormValues, saveAndNew?: boolean) => Promise<void>;
}) {
  const [partySearch, setPartySearch] = useState("");
  const [partyId, setPartyId] = useState("");
  const destinationType = "external";
  const [quantity, setQuantity] = useState("");
  const [rate, setRate] = useState("");
  const [paymentMethod, setPaymentMethod] =
    useState<BrokeragePaymentMethod>("cash");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [accountSelection, setAccountSelection] =
    useState<PaymentAccountSelection>({});
  const [date, setDate] = useState("");
  const [description, setDescription] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const [formError, setFormError] = useState("");

  React.useEffect(() => {
    if (!open) return;
    setPartySearch("");
    if (editingRecord) {
      setAccountSelection({
        cashAccountId: editingRecord.cashAccountId,
        bankAccountId: editingRecord.bankAccountId,
        bankTransactionMethod: editingRecord.bankTransactionMethod,
        chequeNumber: editingRecord.chequeNumber,
        appReference: editingRecord.appReference,
      });
      setPartyId(editingRecord.partyId || "");
      setQuantity(editingRecord.quantityKg.toString());
      setRate(editingRecord.ratePerKg.toString());
      setPaymentMethod(
        (editingRecord.paymentMethod as BrokeragePaymentMethod) || "cash",
      );
      setDescription(editingRecord.description || "");
      setVehicleId(editingRecord.vehicleId || "");

      if (kind === "purchase") {
        setPaymentAmount(
          editingRecord.paymentMethod === "credit"
            ? "0"
            : (editingRecord as BrokeragePurchase).amountPaid.toString(),
        );
        setDate(
          String((editingRecord as BrokeragePurchase).purchaseDate).slice(
            0,
            10,
          ),
        );
      } else {
        setPaymentAmount(
          (editingRecord as BrokerageSale).amountReceived.toString(),
        );
        setDate(String((editingRecord as BrokerageSale).saleDate).slice(0, 10));
      }
    } else {
      setPartyId(lastCreated?.partyId ?? "");
      setQuantity(lastCreated?.quantityKg.toString() ?? "");
      setRate(lastCreated?.ratePerKg.toString() ?? "");
      setPaymentMethod(lastCreated?.paymentMethod ?? "cash");
      setPaymentAmount(lastCreated?.paymentAmount?.toString() ?? "");
      setAccountSelection(lastCreated?.accountSelection ?? {});
      setDate(lastCreated?.date ?? new Date().toISOString().slice(0, 10));
      setDescription(lastCreated?.description ?? "");
      setVehicleId(lastCreated?.vehicleId ?? "");
    }
    setFormError("");
  }, [editingRecord, kind, open, lastCreated]);

  const primaryPartyType =
    kind === "purchase" ? PartyType.FARM : PartyType.CUSTOMER;
  const primaryPartiesQuery = useDepartmentParties(
    DepartmentCode.BROKERAGE,
    {
      type: primaryPartyType,
      search: partySearch.trim() || undefined,
      limit: 100,
    },
    { skip: !open },
  );
  const brokerPartiesQuery = useDepartmentParties(
    DepartmentCode.BROKERAGE,
    {
      type: PartyType.BROKER,
      search: partySearch.trim() || undefined,
      limit: 100,
    },
    { skip: !open },
  );
  const shopOwnerPartiesQuery = useDepartmentParties(
    DepartmentCode.BROKERAGE,
    {
      type: PartyType.SHOP_OWNER,
      search: partySearch.trim() || undefined,
      limit: 100,
    },
    { skip: !open || kind !== "sale" },
  );
  const allowedPartyTypes =
    kind === "purchase"
      ? [PartyType.FARM, PartyType.BROKER]
      : [PartyType.CUSTOMER, PartyType.SHOP_OWNER, PartyType.BROKER];
  const parties = [
    ...(primaryPartiesQuery.data?.data?.items ?? []),
    ...(brokerPartiesQuery.data?.data?.items ?? []),
    ...(shopOwnerPartiesQuery.data?.data?.items ?? []),
  ].filter(
    (party, index, allParties) =>
      allowedPartyTypes.includes(party.partyType) &&
      allParties.findIndex((candidate) => candidate.id === party.id) === index,
  );
  const selectedPartyName =
    parties.find((party) => party.id === partyId)?.name ??
    (editingRecord?.partyId === partyId
      ? editingRecord?.party?.name
      : undefined) ??
    (lastCreated?.partyId === partyId ? lastCreated?.partyName : undefined);

  const handleClose = () => {
    setFormError("");
    onClose();
  };

  const handleSubmit = (
    event: { preventDefault: () => void },
    saveAndNew = false,
  ) => {
    event.preventDefault();
    setFormError("");
    const q = Number(quantity);
    const r = Number(rate);
    if (!Number.isFinite(q) || q <= 0) {
      setFormError("Weight must be a positive number.");
      return;
    }
    if (!Number.isFinite(r) || r <= 0) {
      setFormError("Rate per kg must be a positive number.");
      return;
    }
    const total = q * r;
    const enteredPayment =
      paymentAmount === "" ? undefined : Number(paymentAmount);
    if (
      enteredPayment !== undefined &&
      (!Number.isFinite(enteredPayment) || enteredPayment < 0)
    ) {
      setFormError(
        `${kind === "purchase" ? "Amount paid" : "Amount received"} cannot be negative.`,
      );
      return;
    }
    if (enteredPayment !== undefined && enteredPayment > total) {
      setFormError(
        `${kind === "purchase" ? "Amount paid" : "Amount received"} cannot exceed the total.`,
      );
      return;
    }
    const effectivePayment =
      enteredPayment ?? (paymentMethod === "cash" ? total : 0);
    if (effectivePayment < total && !partyId) {
      setFormError("Select a party when an outstanding balance remains.");
      return;
    }
    if (!date) {
      setFormError("Date is required.");
      return;
    }
    void onSubmit(
      {
        partyName: selectedPartyName,
        partyId: partyId || undefined,
        destinationType: kind === "sale" ? destinationType : undefined,
        quantityKg: q,
        ratePerKg: r,
        paymentAmount:
          kind === "purchase" && paymentMethod === "credit"
            ? 0
            : enteredPayment,
        paymentMethod,
        accountSelection,
        date,
        vehicleId: vehicleId || undefined,
        description: description || undefined,
      },
      saveAndNew,
    );
  };

  const partyLabel =
    kind === "purchase"
      ? "Seller (Farm or Broker)"
      : "Buyer (Customer, Shop Owner or Broker)";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) handleClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {editingRecord ? "Edit" : "Record"} {kind}
          </DialogTitle>
          <DialogDescription>
            {editingRecord
              ? `Update this ${kind} record`
              : kind === "purchase"
                ? "Record a new brokerage purchase from a farm or broker."
                : "Record a new brokerage sale to a customer or broker."}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => handleSubmit(event)}>
          {formError ? (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}

          {
            <div className="space-y-1.5">
              <Label htmlFor={`${kind}-party`}>{partyLabel}</Label>
              <Input
                aria-label="Search parties"
                placeholder="Search parties…"
                value={partySearch}
                onChange={(e) => setPartySearch(e.target.value)}
              />
              <Select
                value={partyId || "none"}
                onValueChange={(v) => setPartyId(v === "none" ? "" : v)}
              >
                <SelectTrigger id={`${kind}-party`}>
                  <SelectValue
                    placeholder={`Select ${partyLabel.toLowerCase()}`}
                  >
                    {selectedPartyName}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">— None —</SelectItem>
                  {parties
                    .filter((p) =>
                      p.name
                        .toLowerCase()
                        .includes(partySearch.toLowerCase().trim()),
                    )
                    .map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          }

          <div className="space-y-1.5">
            <Label htmlFor={`${kind}-quantity`}>
              Weight (kg) <span className="text-destructive">*</span>
            </Label>
            <Input
              id={`${kind}-quantity`}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              type="number"
              min="0.001"
              step="0.001"
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${kind}-rate`}>
              Rate per kg <span className="text-destructive">*</span>
            </Label>
            <Input
              id={`${kind}-rate`}
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              type="number"
              min="0.01"
              step="0.01"
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${kind}-payment-method`}>Payment method</Label>
            <Select
              value={paymentMethod}
              onValueChange={(v) => {
                setPaymentMethod(v as BrokeragePaymentMethod);
                if (kind === "purchase" && v === "credit")
                  setPaymentAmount("0");
                setAccountSelection({});
              }}
            >
              <SelectTrigger id={`${kind}-payment-method`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="cash">Cash</SelectItem>
                <SelectItem value="bank">Bank</SelectItem>
                <SelectItem value="credit">Credit</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <PaymentAccountFields
            paymentMethod={paymentMethod}
            value={accountSelection}
            onChange={setAccountSelection}
          />

          <div className="space-y-1.5">
            <Label htmlFor={`${kind}-payment-amount`}>
              {kind === "purchase" ? "Amount paid" : "Amount received"}
            </Label>
            <Input
              id={`${kind}-payment-amount`}
              disabled={kind === "purchase" && paymentMethod === "credit"}
              value={paymentAmount}
              onChange={(e) => setPaymentAmount(e.target.value)}
              type="number"
              min="0"
              step="0.01"
              placeholder={
                paymentMethod === "cash" ? "Blank = full amount" : "0.00"
              }
            />
            <p className="text-xs text-muted-foreground">
              Total:{" "}
              {money.format((Number(quantity) || 0) * (Number(rate) || 0))}. Any
              balance is posted to the selected party.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${kind}-date`}>
              Date <span className="text-destructive">*</span>
            </Label>
            <Input
              id={`${kind}-date`}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              type="date"
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${kind}-description`}>Description</Label>
            <Input
              id={`${kind}-description`}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional note"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Vehicle</Label>
            <DepartmentVehicleSelect
              departmentCode={DepartmentCode.BROKERAGE}
              value={vehicleId}
              onChange={setVehicleId}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={handleClose}>
              Cancel
            </Button>
            {!editingRecord ? (
              <Button
                type="button"
                variant="outline"
                disabled={loading}
                onClick={(event) => handleSubmit(event, true)}
              >
                Save and New
              </Button>
            ) : null}
            <Button type="submit" isLoading={loading}>
              {editingRecord ? "Update" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
