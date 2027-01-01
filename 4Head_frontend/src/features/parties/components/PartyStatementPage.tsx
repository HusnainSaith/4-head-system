import { printDocument } from "@/lib/print-document";
import { partyStatementPrintHtml } from "../statement-print";
import {
  useUpdateSaleMutation as useUpdateWastageSaleMutation,
  useUpdatePurchaseMutation as useUpdateWastagePurchaseMutation,
  useDeleteSaleMutation as useDeleteWastageSaleMutation,
  useDeletePurchaseMutation as useDeleteWastagePurchaseMutation,
} from "@/features/wastage/wastageApi";
import {
  useUpdateShopPurchaseMutation,
  useUpdateShopSaleMutation,
  useDeleteShopSaleMutation,
  useDeleteShopPurchaseMutation,
} from "@/features/fresh-chicken-shop/shopApi";
import { useListDepartmentsQuery } from "@/features/departments/departmentsApi";
import {
  useUpdateBrokeragePurchaseMutation,
  useUpdateBrokerageSaleMutation,
  useDeleteBrokeragePurchaseMutation,
  useDeleteBrokerageSaleMutation,
} from "@/features/brokerage/brokerageApi";
import { TransactionNotes } from "@/components/common/TransactionNotes";
import { useEffect, useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowLeft,
  Pencil,
  Printer,
  ReceiptText,
  Trash2,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { useForm, useWatch } from "react-hook-form";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { z } from "zod";
import { FormField } from "@/components/common/FormField";
import { DataTable, type DataTableColumn } from "@/components/common/DataTable";
import { EmptyState } from "@/components/common/EmptyState";
import { ErrorState } from "@/components/common/ErrorState";
import { PageHeader } from "@/components/common/PageHeader";
import { PageSkeleton } from "@/components/common/Skeletons";
import { PageContainer } from "@/components/layout/PageContainer";
import { PaymentAccountFields } from "@/features/accounts/components";
import type { PaymentAccountSelection } from "@/features/accounts/types";
import { StatCard } from "@/components/common/StatCard";
import { StatCardGrid } from "@/components/common/DashboardBlocks";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Form } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useGetPartyQuery,
  useGetPartyStatementQuery,
  useDeletePartyMutation,
  useDeletePartyPaymentMutation,
  useRecordPartyPaymentMutation,
  useUpdatePartyPaymentMutation,
  useUpdateStatementAdjustmentMutation,
  useDeleteStatementAdjustmentMutation,
} from "@/features/parties/partiesApi";
import {
  useUpdateSupplyPurchaseMutation,
  useUpdateSupplySaleMutation,
  useDeleteSupplyPurchaseMutation,
  useDeleteSupplySaleMutation,
} from "@/features/supply/supplyApi";
import { PartyFormDialog } from "@/features/parties/components/PartyFormDialog";
import { PartyType, type PartyStatementEntry } from "@/features/parties/types";
import { getApiErrorMessage } from "@/lib/api-error";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const partyTypeLabels: Record<PartyType, string> = {
  [PartyType.FARM]: "Farm",
  [PartyType.BROKER]: "Broker",
  [PartyType.SHOP_OWNER]: "Shop owner",
  [PartyType.CUSTOMER]: "Customer",
  [PartyType.FACTORY]: "Factory",
  [PartyType.INTERNAL_DEPARTMENT]: "Internal department",
  [PartyType.RANDOM_USER]: "Random user",
  [PartyType.INVESTOR]: "Investor",
  [PartyType.PARTNER]: "Partner",
  [PartyType.EMPLOYEE]: "Employee",
  [PartyType.DEPARTMENT_NET_PROFIT]: "Department net profit",
};

const money = new Intl.NumberFormat("en-PK", {
  style: "currency",
  currency: "PKR",
  minimumFractionDigits: 2,
});

// ---------------------------------------------------------------------------
// Balance badge — sign convention:
//   LedgerService.getPartyStatement: debit subtracts from balance, credit adds.
//   A negative closing balance means net debits > net credits for this party,
//   i.e. the department receives from the party (receivable).
//   A positive closing balance means the department pays to the party (payable).
// ---------------------------------------------------------------------------

function BalanceBadge({ balance }: { balance: string }) {
  const value = Number(balance);
  if (value < 0)
    return (
      <Badge variant="success">
        Department receives {formatPartyBalance(value)}
      </Badge>
    );
  if (value > 0)
    return (
      <Badge variant="destructive">
        Department pays {formatPartyBalance(value)}
      </Badge>
    );
  return <Badge variant="secondary">Settled</Badge>;
}

// ---------------------------------------------------------------------------
// Record-payment dialog
const paymentSchema = z.object({
  amount: z
    .string()
    .min(1, "Amount is required")
    .refine(
      (v) => Number.isFinite(Number(v)) && Number(v) > 0,
      "Must be a positive number",
    ),
  paymentDate: z.string().min(1, "Date is required"),
  paymentMethod: z.enum(["cash", "bank"], {
    error: "Payment method is required",
  }),
  direction: z.enum(["received", "paid"]),
  notes: z.string(),
});

type PaymentFormValues = z.infer<typeof paymentSchema>;
type SavedPartyPaymentForm = PaymentFormValues & {
  accountSelection: PaymentAccountSelection;
};

function RecordPaymentDialog({
  partyId,
  editingEntry,
  open,
  onOpenChange,
}: {
  partyId: string;
  editingEntry?: PartyStatementEntry | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [recordPayment, recordState] = useRecordPartyPaymentMutation();
  const [updatePayment, updateState] = useUpdatePartyPaymentMutation();
  const [accountSelection, setAccountSelection] =
    useState<PaymentAccountSelection>({});
  const [lastSavedForm, setLastSavedForm] = useState<SavedPartyPaymentForm>();
  const form = useForm<PaymentFormValues>({
    resolver: zodResolver(paymentSchema),
    defaultValues: {
      amount: editingEntry?.amount ?? "",
      paymentDate:
        editingEntry?.entryDate ?? new Date().toISOString().slice(0, 10),
      paymentMethod: "cash",
      direction: editingEntry?.entryType === "credit" ? "received" : "paid",
      notes: editingEntry?.description ?? "",
    },
  });
  const paymentMethod = useWatch({
    control: form.control,
    name: "paymentMethod",
  });

  useEffect(() => {
    if (open) {
      const saved = !editingEntry ? lastSavedForm : undefined;
      form.reset(
        saved ?? {
          amount: editingEntry?.amount ?? "",
          paymentDate:
            editingEntry?.entryDate ?? new Date().toISOString().slice(0, 10),
          paymentMethod: "cash",
          direction: editingEntry?.entryType === "credit" ? "received" : "paid",
          notes: editingEntry?.description ?? "",
        },
      );
      setAccountSelection(saved?.accountSelection ?? {});
    }
  }, [editingEntry, form, lastSavedForm, open]);

  const onSubmit = async (values: PaymentFormValues, saveAndNew = false) => {
    form.clearErrors("root");
    try {
      const body = {
        amount: Number(values.amount),
        paymentDate: values.paymentDate,
        paymentMethod: values.paymentMethod,
        ...accountSelection,
        direction: values.direction,
        notes: values.notes || undefined,
      };
      if (editingEntry) {
        await updatePayment({
          id: partyId,
          paymentId: editingEntry.sourceId,
          body,
        }).unwrap();
        toast.success("Payment updated");
      } else {
        await recordPayment({ id: partyId, body }).unwrap();
        toast.success("Payment recorded");
        setLastSavedForm({ ...values, accountSelection });
      }
      if (saveAndNew && !editingEntry) {
        form.clearErrors();
      } else {
        onOpenChange(false);
      }
    } catch (error) {
      const message = getApiErrorMessage(error);
      form.setError("root.server", { type: "server", message });
      toast.error(message);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) form.reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {editingEntry ? "Edit payment" : "Record payment"}
          </DialogTitle>
          <DialogDescription>
            Record a cash or bank payment to or from this party.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            className="space-y-4"
            onSubmit={form.handleSubmit((values) => onSubmit(values))}
            noValidate
          >
            {form.formState.errors.root?.server?.message ? (
              <Alert variant="destructive">
                <AlertDescription>
                  {form.formState.errors.root.server.message}
                </AlertDescription>
              </Alert>
            ) : null}
            <FormField
              control={form.control}
              name="direction"
              label="Direction"
              required
            >
              {(field) => (
                <Select
                  value={field.value}
                  onValueChange={(value) => {
                    field.onChange(value);
                    setAccountSelection({});
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="received">
                      Received from party
                    </SelectItem>
                    <SelectItem value="paid">Paid to party</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </FormField>
            <PaymentAccountFields
              paymentMethod={paymentMethod}
              value={accountSelection}
              onChange={setAccountSelection}
              adminOnly
            />
            <FormField
              control={form.control}
              name="amount"
              label="Amount (PKR)"
              required
            >
              {(field) => (
                <Input
                  {...field}
                  type="number"
                  min="0.01"
                  step="0.01"
                  placeholder="0.00"
                />
              )}
            </FormField>
            <FormField
              control={form.control}
              name="paymentDate"
              label="Date"
              required
            >
              {(field) => <Input {...field} type="date" />}
            </FormField>
            <FormField
              control={form.control}
              name="paymentMethod"
              label="Payment method"
              required
            >
              {(field) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select method" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash</SelectItem>
                    <SelectItem value="bank">Bank</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </FormField>
            <FormField control={form.control} name="notes" label="Notes">
              {(field) => <Input {...field} placeholder="Optional note" />}
            </FormField>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={
                  recordState.isLoading ||
                  updateState.isLoading ||
                  Boolean(editingEntry)
                }
                onClick={form.handleSubmit((values) => onSubmit(values, true))}
              >
                Save and New
              </Button>
              <Button
                type="submit"
                isLoading={recordState.isLoading || updateState.isLoading}
              >
                {editingEntry ? "Update payment" : "Record payment"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function TransactionEditDialog({
  entry,
  departmentType,
  open,
  onOpenChange,
}: {
  entry: PartyStatementEntry | null;
  departmentType?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [date, setDate] = useState(entry?.entryDate ?? "");
  const [quantity, setQuantity] = useState(entry?.quantityKg ?? "");
  const [rate, setRate] = useState(entry?.ratePerKg ?? "");
  const [amount, setAmount] = useState(
    entry?.settlementAmount ?? entry?.paymentAmount ?? entry?.amount ?? "",
  );

  const [direction, setDirection] = useState<"received" | "paid">(
    entry?.entryType === "credit" ? "received" : "paid",
  );
  const [notes, setNotes] = useState(entry?.description ?? "");
  const [updateSale, saleState] = useUpdateSupplySaleMutation();
  const [updatePurchase, purchaseState] = useUpdateSupplyPurchaseMutation();
  const [updateBrokerageSale, brokerageSaleState] =
    useUpdateBrokerageSaleMutation();
  const [updateBrokeragePurchase, brokeragePurchaseState] =
    useUpdateBrokeragePurchaseMutation();
  const [updateWastageSale, wastageSaleState] = useUpdateWastageSaleMutation();
  const [updateWastagePurchase, wastagePurchaseState] =
    useUpdateWastagePurchaseMutation();
  const [updateShopPurchase, shopPurchaseState] =
    useUpdateShopPurchaseMutation();
  const [updateShopSale, shopSaleState] = useUpdateShopSaleMutation();
  const [updatePayment, paymentState] = useUpdatePartyPaymentMutation();
  const [updateAdjustment, adjustmentState] =
    useUpdateStatementAdjustmentMutation();

  useEffect(() => {
    if (open) {
      setDate(entry?.entryDate ?? "");
      setQuantity(entry?.quantityKg ?? "");
      setRate(entry?.ratePerKg ?? "");
      setAmount(
        entry?.settlementAmount ?? entry?.paymentAmount ?? entry?.amount ?? "",
      );
      setDirection(entry?.entryType === "credit" ? "received" : "paid");
      setNotes(entry?.description ?? "");
    }
  }, [entry, open]);

  const save = async () => {
    if (!entry || !date) return;
    try {
      if (entry.sourceType === "sale") {
        const body = {
          saleDate: date,
          ...(quantity && quantity !== entry.quantityKg
            ? { quantityKg: Number(quantity) }
            : {}),
          ...(rate && rate !== entry.ratePerKg
            ? { ratePerKg: Number(rate) }
            : {}),
          ...(notes !== (entry.description ?? "") ? { notes } : {}),
        };
        if (departmentType === "BROKERAGE") {
          const { notes: description, ...fields } = body;
          await updateBrokerageSale({
            id: entry.sourceId,
            body: {
              ...fields,
              ...(description !== undefined ? { description } : {}),
            },
          }).unwrap();
        } else if (departmentType === "SUPPLY")
          await updateSale({ id: entry.sourceId, body }).unwrap();
        else if (departmentType === "WASTAGE")
          await updateWastageSale({ id: entry.sourceId, body }).unwrap();
        else if (departmentType === "FRESH_CHICKEN_SHOP")
          await updateShopSale({ id: entry.sourceId, body }).unwrap();
        else
          throw new Error("Open this transaction in its department to edit it");
      } else if (entry.sourceType === "purchase") {
        const body = {
          purchaseDate: date,
          ...(quantity && quantity !== entry.quantityKg
            ? { quantityKg: Number(quantity) }
            : {}),
          ...(rate && rate !== entry.ratePerKg
            ? { ratePerKg: Number(rate) }
            : {}),
          ...(notes !== (entry.description ?? "") ? { notes } : {}),
        };
        if (departmentType === "BROKERAGE") {
          const { notes: description, ...fields } = body;
          await updateBrokeragePurchase({
            id: entry.sourceId,
            body: {
              ...fields,
              ...(description !== undefined ? { description } : {}),
            },
          }).unwrap();
        } else if (departmentType === "SUPPLY")
          await updatePurchase({ id: entry.sourceId, body }).unwrap();
        else if (departmentType === "WASTAGE")
          await updateWastagePurchase({ id: entry.sourceId, body }).unwrap();
        else if (departmentType === "FRESH_CHICKEN_SHOP")
          await updateShopPurchase({
            id: entry.sourceId,
            body: {
              purchaseDate: date,
              ...(notes !== (entry.description ?? "") ? { notes } : {}),
            },
          }).unwrap();
        else
          throw new Error("Open this transaction in its department to edit it");
      } else if (
        entry.sourceType === "party_adjustment" ||
        entry.sourceType === "opening_balance"
      ) {
        await updateAdjustment({
          id: entry.partyId ?? "",
          entryId: entry.id,
          body: {
            date,
            amount: Number(amount),
            entryType: direction === "received" ? "credit" : "debit",
            notes,
          },
        }).unwrap();
      } else if (entry.sourceType === "payment") {
        const body = {
          paymentDate: date,
          ...(amount !== (entry.paymentAmount ?? entry.amount)
            ? { amount: Number(amount) }
            : {}),
          ...(direction !== (entry.entryType === "credit" ? "received" : "paid")
            ? { direction }
            : {}),
          ...(notes !== (entry.description ?? "") ? { notes } : {}),
        };
        await updatePayment({
          id: entry.partyId ?? "",
          paymentId: entry.sourceId,
          body,
        }).unwrap();
      }
      toast.success("Transaction updated");
      onOpenChange(false);
    } catch (error) {
      toast.error(getApiErrorMessage(error));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Edit transaction</DialogTitle>
          <DialogDescription>
            If you change only the date, the existing accounting entries are
            moved without a cancellation reversal.
          </DialogDescription>
        </DialogHeader>
        <Label htmlFor="transaction-date">Date</Label>
        <Input
          id="transaction-date"
          type="date"
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
        {entry?.sourceType === "payment" ||
        entry?.sourceType === "party_adjustment" ||
        entry?.sourceType === "opening_balance" ? (
          <>
            <Label htmlFor="transaction-amount">Amount</Label>
            <Input
              id="transaction-amount"
              type="number"
              min="0.01"
              step="0.01"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
            {!entry?.settlementAmount && (
              <>
                <Label htmlFor="transaction-direction">Direction</Label>
                <Select
                  value={direction}
                  onValueChange={(value) =>
                    setDirection(value as "received" | "paid")
                  }
                >
                  <SelectTrigger id="transaction-direction">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="received">
                      {entry?.sourceType === "party_adjustment" ||
                      entry?.sourceType === "opening_balance"
                        ? "Increase balance (credit)"
                        : "Received"}
                    </SelectItem>
                    <SelectItem value="paid">
                      {entry?.sourceType === "party_adjustment" ||
                      entry?.sourceType === "opening_balance"
                        ? "Decrease balance (debit)"
                        : "Paid"}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </>
            )}
          </>
        ) : (
          <>
            <Label htmlFor="transaction-quantity">Quantity (kg)</Label>
            <Input
              disabled={
                departmentType === "FRESH_CHICKEN_SHOP" &&
                entry?.sourceType === "purchase"
              }
              id="transaction-quantity"
              type="number"
              min="0.001"
              step="0.001"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
            <Label htmlFor="transaction-rate">Rate/kg</Label>
            <Input
              disabled={
                departmentType === "FRESH_CHICKEN_SHOP" &&
                entry?.sourceType === "purchase"
              }
              id="transaction-rate"
              type="number"
              min="0.01"
              step="0.01"
              value={rate}
              onChange={(event) => setRate(event.target.value)}
            />
          </>
        )}
        <Label htmlFor="transaction-notes">Notes</Label>
        <Input
          id="transaction-notes"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => void save()}
            isLoading={
              saleState.isLoading ||
              purchaseState.isLoading ||
              paymentState.isLoading ||
              brokerageSaleState.isLoading ||
              brokeragePurchaseState.isLoading ||
              adjustmentState.isLoading ||
              wastageSaleState.isLoading ||
              wastagePurchaseState.isLoading ||
              shopSaleState.isLoading ||
              shopPurchaseState.isLoading
            }
          >
            Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export function PartyStatementPage({
  partyId,
  employeeView = false,
}: { partyId?: string; employeeView?: boolean } = {}) {
  const navigate = useNavigate();
  const departmentsQuery = useListDepartmentsQuery();
  const departmentTypeFor = (departmentId: string) =>
    departmentsQuery.data?.data.find(
      (department) => department.id === departmentId,
    )?.type;
  const [deleteBrokerageSale] = useDeleteBrokerageSaleMutation();
  const [deleteBrokeragePurchase] = useDeleteBrokeragePurchaseMutation();
  const [deleteWastageSale] = useDeleteWastageSaleMutation();
  const [deleteWastagePurchase] = useDeleteWastagePurchaseMutation();
  const [deleteShopSale] = useDeleteShopSaleMutation();
  const [deleteShopPurchase] = useDeleteShopPurchaseMutation();
  const [deleteSupplySale] = useDeleteSupplySaleMutation();
  const [deleteSupplyPurchase] = useDeleteSupplyPurchaseMutation();
  const { id: routeId } = useParams<{ id: string }>();
  const id = partyId ?? routeId;
  const StatementContainer = employeeView ? "section" : PageContainer;
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [editingPayment, setEditingPayment] =
    useState<PartyStatementEntry | null>(null);
  const [editingTransaction, setEditingTransaction] =
    useState<PartyStatementEntry | null>(null);
  const [partyDialogOpen, setPartyDialogOpen] = useState(false);
  const [deleteParty, deletePartyState] = useDeletePartyMutation();
  const [deletePartyPayment] = useDeletePartyPaymentMutation();
  const [deleteAdjustment] = useDeleteStatementAdjustmentMutation();

  const partyQuery = useGetPartyQuery(id ?? "", { skip: !id });

  // Unfiltered query drives the balance badge in the header — always shows
  // the full closing balance regardless of the date filter applied to the table.
  const fullStatementQuery = useGetPartyStatementQuery(
    { id: id ?? "" },
    { skip: !id },
  );

  // Filtered query drives the table rows.
  const filteredStatementQuery = useGetPartyStatementQuery(
    {
      id: id ?? "",
      ...(startDate ? { startDate } : {}),
      ...(endDate ? { endDate } : {}),
    },
    { skip: !id },
  );

  const entries = useMemo(
    () => filteredStatementQuery.data?.data.entries ?? [],
    [filteredStatementQuery.data],
  );
  const isInvestorParty =
    partyQuery.data?.data.partyType === PartyType.INVESTOR;
  const isNetProfitParty =
    partyQuery.data?.data.partyType === PartyType.DEPARTMENT_NET_PROFIT;

  const columns = useMemo<DataTableColumn<PartyStatementEntry>[]>(() => {
    const statementColumns: DataTableColumn<PartyStatementEntry>[] = [
      {
        id: "entryDate",
        header: "Date",
        cell: (entry) => entry.entryDate,
      },
      {
        id: "type",
        header: "Type",
        cell: (entry) => (
          <span className="capitalize">
            {entry.sourceType.replaceAll("_", " ")}
          </span>
        ),
      },
      {
        id: "description",
        header: "Notes",
        cell: (entry) => <TransactionNotes notes={entry.description} />,
      },
      {
        id: "quantityKg",
        header: "Weight",
        cell: (entry) => (entry.quantityKg ? `${entry.quantityKg} kg` : "—"),
      },
      {
        id: "ratePerKg",
        header: "Rate/kg",
        align: "right",
        cell: (entry) =>
          entry.ratePerKg ? money.format(Number(entry.ratePerKg)) : "—",
      },
      {
        id: "debit",
        header: "Debit",
        align: "right",
        cell: (entry) =>
          entry.entryType === "debit"
            ? money.format(Number(entry.amount))
            : "—",
      },
      {
        id: "credit",
        header: "Credit",
        align: "right",
        cell: (entry) =>
          entry.entryType === "credit"
            ? money.format(Number(entry.amount))
            : "—",
      },
      {
        id: "runningBalance",
        header: isInvestorParty ? "Investor balance" : "Running balance",
        align: "right",
        cell: (entry) => {
          const val = Number(entry.runningBalance);
          if (isInvestorParty) {
            if (val > 0)
              return (
                <span className="text-destructive">
                  {formatPartyBalance(val)} Payable
                </span>
              );
            if (val < 0)
              return (
                <span className="text-emerald-700">
                  {formatPartyBalance(val)} Receivable
                </span>
              );
            return <span>Settled</span>;
          }
          return (
            <span className={val > 0 ? "text-destructive" : undefined}>
              {formatPartyBalance(val)}
            </span>
          );
        },
      },
      {
        id: "actions",
        header: "Actions",
        align: "right",
        cell: (entry) =>
          [
            "sale",
            "purchase",
            "payment",
            "party_adjustment",
            "opening_balance",
          ].includes(entry.sourceType) &&
          (!entry.settlementStatus || entry.settlementStatus === "active") ? (
            <div className="flex justify-end gap-2 print:hidden">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (entry.sourceType === "sale") {
                    setEditingTransaction(entry);
                  } else if (entry.sourceType === "purchase") {
                    setEditingTransaction(entry);
                  } else if (
                    entry.sourceType === "party_adjustment" ||
                    entry.sourceType === "opening_balance"
                  ) {
                    setEditingTransaction(entry);
                  } else if (entry.sourceType === "payment") {
                    setEditingTransaction(entry);
                  } else {
                    toast.info(
                      "This transaction cannot be edited from the statement",
                    );
                  }
                }}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden />
                Edit
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={async () => {
                  if (entry.sourceType === "sale") {
                    if (
                      !window.confirm(
                        "Cancel this sale and reverse its stock and ledger entries?",
                      )
                    )
                      return;
                    try {
                      const type = departmentTypeFor(entry.departmentId);
                      if (type === "BROKERAGE")
                        await deleteBrokerageSale(entry.sourceId).unwrap();
                      else if (type === "SUPPLY")
                        await deleteSupplySale(entry.sourceId).unwrap();
                      else if (type === "WASTAGE")
                        await deleteWastageSale(entry.sourceId).unwrap();
                      else if (type === "FRESH_CHICKEN_SHOP")
                        await deleteShopSale(entry.sourceId).unwrap();
                      else
                        throw new Error(
                          "Open this transaction in its department to cancel it",
                        );
                      toast.success("Sale cancelled");
                    } catch (error) {
                      toast.error(getApiErrorMessage(error));
                    }
                  } else if (entry.sourceType === "purchase") {
                    if (
                      !window.confirm(
                        "Cancel this purchase and reverse its stock and ledger entries?",
                      )
                    )
                      return;
                    try {
                      const type = departmentTypeFor(entry.departmentId);
                      if (type === "BROKERAGE")
                        await deleteBrokeragePurchase(entry.sourceId).unwrap();
                      else if (type === "SUPPLY")
                        await deleteSupplyPurchase(entry.sourceId).unwrap();
                      else if (type === "WASTAGE")
                        await deleteWastagePurchase(entry.sourceId).unwrap();
                      else if (type === "FRESH_CHICKEN_SHOP")
                        await deleteShopPurchase(entry.sourceId).unwrap();
                      else
                        throw new Error(
                          "Open this transaction in its department to cancel it",
                        );
                      toast.success("Purchase cancelled");
                    } catch (error) {
                      toast.error(getApiErrorMessage(error));
                    }
                  } else if (entry.sourceType === "payment") {
                    if (
                      !window.confirm(
                        "Delete this payment and reverse its ledger entries?",
                      )
                    )
                      return;
                    try {
                      await deletePartyPayment({
                        id: id!,
                        paymentId: entry.sourceId,
                      }).unwrap();
                      toast.success("Payment reversed and deleted");
                    } catch (error) {
                      toast.error(getApiErrorMessage(error));
                    }
                  } else if (
                    entry.sourceType === "party_adjustment" ||
                    entry.sourceType === "opening_balance"
                  ) {
                    if (
                      !window.confirm(
                        "Delete this adjustment or reverse its settlement and restore the affected balances?",
                      )
                    )
                      return;
                    try {
                      await deleteAdjustment({
                        id: id!,
                        entryId: entry.id,
                      }).unwrap();
                      toast.success("Adjustment removed");
                    } catch (error) {
                      toast.error(getApiErrorMessage(error));
                    }
                  } else {
                    toast.info(
                      "This transaction cannot be cancelled from the statement",
                    );
                  }
                }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
                Delete
              </Button>
            </div>
          ) : (
            <span className="text-muted-foreground">
              {entry.settlementStatus === "reversed"
                ? "Reversed"
                : "System entry"}
            </span>
          ),
      },
    ];
    if (!isNetProfitParty) return statementColumns;
    const netProfitColumnIds = new Set([
      "entryDate",
      "debit",
      "credit",
      "runningBalance",
    ]);
    return statementColumns.filter((column) =>
      netProfitColumnIds.has(column.id),
    );
  }, [
    deletePartyPayment,
    deleteAdjustment,
    id,
    isInvestorParty,
    isNetProfitParty,
    departmentsQuery.data,
    deleteBrokerageSale,
    deleteBrokeragePurchase,
    deleteWastageSale,
    deleteWastagePurchase,
    deleteShopSale,
    deleteShopPurchase,
    deleteSupplySale,
    deleteSupplyPurchase,
  ]);

  // --- Guard: missing id ---
  if (!id) {
    return (
      <PageContainer>
        <ErrorState title="Party ID is missing" />
      </PageContainer>
    );
  }

  // --- Loading ---
  if (
    partyQuery.isLoading ||
    fullStatementQuery.isLoading ||
    filteredStatementQuery.isLoading
  ) {
    return <PageSkeleton rows={7} />;
  }

  // --- Error ---
  if (
    partyQuery.isError ||
    fullStatementQuery.isError ||
    filteredStatementQuery.isError
  ) {
    return (
      <PageContainer>
        <ErrorState
          title="Statement could not be loaded"
          error={partyQuery.error ?? fullStatementQuery.error}
          onRetry={() => {
            void partyQuery.refetch();
            void fullStatementQuery.refetch();
            void filteredStatementQuery.refetch();
          }}
        />
      </PageContainer>
    );
  }

  const partyData = partyQuery.data?.data;
  if (!partyData) {
    return (
      <PageContainer>
        <EmptyState title="Party not found" />
      </PageContainer>
    );
  }

  const closingBalance = fullStatementQuery.data?.data.closingBalance ?? "0.00";
  const isInternal = partyData.partyType === PartyType.INTERNAL_DEPARTMENT;
  const isNetProfit = isNetProfitParty;
  const isInvestor = partyData.partyType === PartyType.INVESTOR;
  const departmentOptions = [
    ...partyData.departments,
    ...(partyData.primaryDepartment ? [partyData.primaryDepartment] : []),
    ...(partyData.linkedDepartment ? [partyData.linkedDepartment] : []),
  ].filter(
    (department, index, options) =>
      options.findIndex(
        ({ id: departmentId }) => departmentId === department.id,
      ) === index,
  );
  const hasStatementPeriod = Boolean(startDate && endDate);
  const totalDebit = entries.reduce(
    (sum, entry) =>
      entry.entryType === "debit" ? sum + Number(entry.amount) : sum,
    0,
  );
  const totalCredit = entries.reduce(
    (sum, entry) =>
      entry.entryType === "credit" ? sum + Number(entry.amount) : sum,
    0,
  );
  const periodClosingBalance = entries.at(-1)?.runningBalance ?? "0.00";

  return (
    <StatementContainer
      className={employeeView ? "statement-print space-y-6" : "statement-print"}
    >
      <PageHeader
        title={employeeView ? "Employee account statement" : partyData.name}
        description={
          <span className="print:hidden">
            {partyTypeLabels[partyData.partyType]}
          </span>
        }
        breadcrumb={
          employeeView ? undefined : (
            <Link
              to="/parties"
              className="print:hidden inline-flex items-center gap-1 hover:underline"
            >
              <ArrowLeft className="h-3 w-3" aria-hidden />
              Parties
            </Link>
          )
        }
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {!isNetProfit && <BalanceBadge balance={closingBalance} />}
            {!isInternal && !isNetProfit && !employeeView ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => setPartyDialogOpen(true)}
                  title="Edit party"
                >
                  <Pencil className="h-4 w-4" aria-hidden />
                  Edit
                </Button>
                <Button
                  variant="destructive"
                  disabled={deletePartyState.isLoading}
                  onClick={async () => {
                    if (!window.confirm(`Delete ${partyData.name}?`)) return;
                    try {
                      await deleteParty(partyData.id).unwrap();
                      toast.success("Party deleted");
                      navigate("/parties");
                    } catch (error) {
                      toast.error(getApiErrorMessage(error));
                    }
                  }}
                  title="Delete party"
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                  Delete
                </Button>
              </>
            ) : null}
            {!isInternal && !isNetProfit && !isInvestor ? (
              <Button onClick={() => setPaymentDialogOpen(true)}>
                <ReceiptText className="h-4 w-4" aria-hidden />
                Record payment
              </Button>
            ) : null}
          </div>
        }
      />

      {!isNetProfit && (
        <StatCardGrid>
          <StatCard
            label="Payable to party"
            value={money.format(Math.max(Number(closingBalance), 0))}
            icon={TrendingUp}
            tone="danger"
          />
          <StatCard
            label="Receivable from party"
            value={money.format(Math.max(-Number(closingBalance), 0))}
            icon={TrendingDown}
            tone="success"
          />
        </StatCardGrid>
      )}

      {/* Date range filter */}
      <div className="grid gap-4 sm:grid-cols-2 print:hidden">
        <div className="space-y-2">
          <Label htmlFor="statement-start-date">From</Label>
          <Input
            id="statement-start-date"
            type="date"
            value={startDate}
            max={endDate || undefined}
            onChange={(e) => setStartDate(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="statement-end-date">To</Label>
          <Input
            id="statement-end-date"
            type="date"
            value={endDate}
            min={startDate || undefined}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </div>
      </div>

      <div className="flex justify-end print:hidden">
        <Button
          variant="outline"
          disabled={!hasStatementPeriod || filteredStatementQuery.isFetching}
          onClick={() =>
            void printDocument(
              partyStatementPrintHtml(
                partyData.name,
                startDate,
                endDate,
                entries,
                filteredStatementQuery.data?.data.closingBalance ??
                  periodClosingBalance,
                isNetProfit,
              ),
            )
          }
          title={
            hasStatementPeriod
              ? "Print statement for the selected dates"
              : "Select both dates before printing"
          }
        >
          <Printer className="h-4 w-4" aria-hidden />
          Print statement
        </Button>
      </div>

      {/* Statement table */}
      <DataTable
        columns={columns}
        data={entries}
        getRowId={(entry) => entry.id}
        footerContent={
          entries.length ? (
            isNetProfit ? (
              <tr className="statement-total-row">
                <td>Total</td>
                <td className="text-right">{money.format(totalDebit)}</td>
                <td className="text-right">{money.format(totalCredit)}</td>
                <td className="text-right">
                  {formatPartyBalance(periodClosingBalance)}
                </td>
              </tr>
            ) : (
              <>
                <tr className="statement-total-row">
                  <td colSpan={4} className="text-right">
                    Total
                  </td>
                  <td className="text-right">{money.format(totalDebit)}</td>
                  <td className="text-right">{money.format(totalCredit)}</td>
                  <td className="text-right">
                    {formatPartyBalance(periodClosingBalance)}
                  </td>
                </tr>
                <tr className="statement-closing-row">
                  <td colSpan={7} className="text-right">
                    Closing Balance
                  </td>
                  <td className="text-right">
                    {formatPartyBalance(periodClosingBalance)}
                  </td>
                </tr>
              </>
            )
          ) : null
        }
        emptyContent={
          <EmptyState
            icon={ReceiptText}
            title="No statement entries"
            description={
              startDate || endDate
                ? "No ledger entries exist for the selected date range."
                : "No ledger entries have been posted for this party yet."
            }
          />
        }
      />

      {/* Record payment dialog */}
      <RecordPaymentDialog
        partyId={id}
        editingEntry={editingPayment}
        open={paymentDialogOpen}
        onOpenChange={(open) => {
          setPaymentDialogOpen(open);
          if (!open) setEditingPayment(null);
        }}
      />
      <TransactionEditDialog
        departmentType={
          editingTransaction
            ? departmentTypeFor(editingTransaction.departmentId)
            : undefined
        }
        entry={editingTransaction}
        open={Boolean(editingTransaction)}
        onOpenChange={(open) => {
          if (!open) setEditingTransaction(null);
        }}
      />
      {partyDialogOpen ? (
        <PartyFormDialog
          open
          onOpenChange={setPartyDialogOpen}
          party={{ ...partyData, currentBalance: closingBalance }}
          departmentOptions={departmentOptions}
        />
      ) : null}
    </StatementContainer>
  );
}
import { formatPartyBalance } from "../party-balance";
