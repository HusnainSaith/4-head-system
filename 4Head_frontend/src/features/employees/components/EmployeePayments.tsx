import { useState } from "react";
import { useSelector } from "react-redux";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { selectUserRole } from "@/features/auth/authSlice";
import { PartyStatementPage } from "@/features/parties/components/PartyStatementPage";
import { getApiErrorMessage } from "@/lib/api-error";
import { Role } from "@/types/enums";
import { useEnableEmployeePaymentAccountMutation } from "../employeesApi";
import type { Employee } from "../types";

export function EmployeePayments({ employee }: { employee: Employee }) {
  const role = useSelector(selectUserRole);
  const [enable, state] = useEnableEmployeePaymentAccountMutation();
  const [enabledPartyId, setEnabledPartyId] = useState<string>();
  const partyId = employee.partyId ?? enabledPartyId;
  const canEnable = role === Role.OWNER || role === Role.ACCOUNTANT;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Employee account</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          This statement combines salary, confirmed advances, salary
          withdrawals, and pay/receive. Money paid reduces the employee balance
          immediately.
        </p>
        {partyId ? (
          <PartyStatementPage key={partyId} partyId={partyId} employeeView />
        ) : (
          <>
            <p>No pay/receive account has been enabled for this employee.</p>
            {canEnable ? (
              <Button
                disabled={!employee.departmentId || !employee.isActive}
                isLoading={state.isLoading}
                onClick={async () => {
                  try {
                    const result = await enable(employee.id).unwrap();
                    setEnabledPartyId(result.data.partyId);
                  } catch (error) {
                    toast.error(getApiErrorMessage(error));
                  }
                }}
              >
                Enable Pay / Receive
              </Button>
            ) : (
              <p>Ask an owner or accountant to enable this account.</p>
            )}
            {!employee.departmentId ? (
              <p>Assign a department before enabling payments.</p>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
