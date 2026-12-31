import { PrintReportButton } from '@/components/common/PrintReportButton';
import { useState } from "react";
import { PageContainer } from "@/components/layout/PageContainer";
import { PageHeader } from "@/components/common/PageHeader";
import { PageSkeleton } from "@/components/common/Skeletons";
import { ErrorState } from "@/components/common/ErrorState";
import { StatCard } from "@/components/common/StatCard";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useGetBrokerageProfitLossQuery } from "../brokerageApi";
import { DepartmentBalancesPanel } from "@/features/parties/components/DepartmentBalancesPanel";
import { DepartmentCode } from "@/types/enums";

const money = new Intl.NumberFormat("en-PK", {
  style: "currency",
  currency: "PKR",
});
export function BrokerageReportPage() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const invalid = Boolean(from && to && from > to);
  const query = useGetBrokerageProfitLossQuery(
    invalid ? undefined : { from: from || undefined, to: to || undefined },
    { skip: invalid },
  );
  return (
    <PageContainer>
      <PageHeader title="Brokerage Profit and Loss" actions={<PrintReportButton />} />
      <DepartmentBalancesPanel departmentCode={DepartmentCode.BROKERAGE} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="report-from">From</Label>
          <Input
            id="report-from"
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => {
              const value = e.target.value;
              setFrom(value);
              if (!to) setTo(value);
            }}
          />
        </div>
        <div>
          <Label htmlFor="report-to">To</Label>
          <Input
            id="report-to"
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Both dates are included. For a single-day report, use the same date in
        From and To.
      </p>
      {invalid ? (
        <ErrorState
          title="Invalid date range"
          description="From date must not be after To date."
        />
      ) : query.isLoading ? (
        <PageSkeleton rows={3} />
      ) : query.isError || !query.data?.data ? (
        <ErrorState
          title="Report could not be loaded"
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Revenue totals active sales dated in this period. COGS totals active
            purchases dated in this period. Net profit subtracts purchase
            amounts, operating expenses and payroll from revenue. Stock average
            cost and stored sales commissions are excluded.
          </p>
          {Number(query.data.data.purchaseQuantityKg) !==
            Number(query.data.data.saleQuantityKg) && (
            <p role="status" className="rounded-lg border p-4 text-sm">
              Purchase and sale weights differ by{" "}
              {Math.abs(
                Number(query.data.data.purchaseQuantityKg) -
                  Number(query.data.data.saleQuantityKg),
              ).toFixed(3)}{" "}
              kg in this period. Check transaction dates and stock carried from
              other dates when reviewing this profit.
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <StatCard
              label="Purchase weight"
              value={`${query.data.data.purchaseQuantityKg} kg`}
            />
            <StatCard
              label="Sale weight"
              value={`${query.data.data.saleQuantityKg} kg`}
            />
            <StatCard
              label="Shrinkage"
              value={`${query.data.data.shrinkageKg} kg`}
              tone="danger"
            />
            <StatCard
              label="Revenue"
              value={money.format(Number(query.data.data.revenue))}
              tone="success"
            />
            <StatCard
              label="COGS"
              value={money.format(Number(query.data.data.cogs))}
              tone="danger"
            />
            <StatCard
              label="Operating expenses"
              value={money.format(Number(query.data.data.operatingExpenses))}
              tone="danger"
            />
            <StatCard
              label="Payroll"
              value={money.format(Number(query.data.data.payrollExpenses))}
              tone="danger"
            />
            <StatCard
              label="Net profit"
              value={money.format(Number(query.data.data.netProfit))}
              tone={
                Number(query.data.data.netProfit) >= 0 ? "success" : "danger"
              }
            />
          </div>
        </>
      )}
    </PageContainer>
  );
}
