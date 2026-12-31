import { apiSlice } from "@/store/apiSlice";
import type { ApiResponse } from "@/types/api";
import type {
  CreateAdvanceRequest,
  CreateBonusRequest,
  CreateEmployeeRequest,
  Employee,
  EmployeeAdvance,
  EmployeeBonus,
  PaySalaryRunRequest,
  RunPayrollRequest,
  SalaryRun,
  SalaryAccount,
  SalaryWithdrawal,
  CreateSalaryWithdrawalRequest,
} from "./types";
import type { PaymentAccountSelection } from "@/features/accounts/types";

export const employeesApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    listEmployees: builder.query<
      ApiResponse<Employee[]>,
      { departmentId?: string } | void
    >({
      query: (p) => ({ url: "/employees", params: p || undefined }),
      providesTags: (r) => [
        { type: "Employee", id: "LIST" },
        ...(r?.data.map(({ id }) => ({ type: "Employee" as const, id })) ?? []),
      ],
    }),
    getEmployee: builder.query<ApiResponse<Employee>, string>({
      query: (id) => `/employees/${id}`,
      providesTags: (_r, _e, id) => [{ type: "Employee", id }],
    }),
    enableEmployeePaymentAccount: builder.mutation<
      ApiResponse<{ partyId: string }>,
      string
    >({
      query: (id) => ({
        url: "/employees/" + id + "/payment-account",
        method: "POST",
      }),
      invalidatesTags: (_r, _e, id) => [
        "SalaryAccount",
        "SalaryRun",
        "PartyStatement",
        { type: "Employee", id },
        { type: "Employee", id: "LIST" },
        { type: "Party", id: "LIST" },
      ],
    }),
    createEmployee: builder.mutation<
      ApiResponse<Employee>,
      CreateEmployeeRequest
    >({
      query: (body) => ({ url: "/employees", method: "POST", body }),
      invalidatesTags: [
        { type: "Employee", id: "LIST" },
        "Party",
        "PartyStatement",
      ],
    }),
    updateEmployee: builder.mutation<
      ApiResponse<Employee>,
      { id: string; body: Partial<CreateEmployeeRequest> }
    >({
      query: ({ id, body }) => ({
        url: `/employees/${id}`,
        method: "PATCH",
        body,
      }),
      invalidatesTags: (_r, _e, { id }) => [
        { type: "Employee", id },
        { type: "Employee", id: "LIST" },
      ],
    }),
    deactivateEmployee: builder.mutation<ApiResponse<void>, string>({
      query: (id) => ({ url: `/employees/${id}`, method: "DELETE" }),
      invalidatesTags: (_r, _e, id) => [
        { type: "Employee", id },
        { type: "Employee", id: "LIST" },
      ],
    }),
    activateEmployee: builder.mutation<ApiResponse<Employee>, string>({
      query: (id) => ({ url: `/employees/${id}/activate`, method: "PATCH" }),
      invalidatesTags: (_r, _e, id) => [
        { type: "Employee", id },
        { type: "Employee", id: "LIST" },
      ],
    }),
    listAdvances: builder.query<ApiResponse<EmployeeAdvance[]>, string>({
      query: (id) => `/employees/${id}/advances`,
      providesTags: (_r, _e, id) => [{ type: "EmployeeAdvance", id }],
    }),
    createAdvance: builder.mutation<
      ApiResponse<EmployeeAdvance>,
      { employeeId: string; body: CreateAdvanceRequest }
    >({
      query: ({ employeeId, body }) => ({
        url: `/employees/${employeeId}/advances`,
        method: "POST",
        body,
      }),
      invalidatesTags: (_r, _e, { employeeId }) => [
        { type: "EmployeeAdvance", id: employeeId },
      ],
    }),
    updateAdvance: builder.mutation<
      ApiResponse<EmployeeAdvance>,
      { employeeId: string; advanceId: string; body: CreateAdvanceRequest }
    >({
      query: ({ employeeId, advanceId, body }) => ({
        url: "/employees/" + employeeId + "/advances/" + advanceId,
        method: "PATCH",
        body,
      }),
      invalidatesTags: (_r, _e, { employeeId }) => [
        "Party",
        "PartyStatement",
        "DepartmentBalance",
        "SalaryRun",
        { type: "SalaryAccount", id: employeeId },
        { type: "EmployeeAdvance", id: employeeId },
        "Account",
      ],
    }),
    deleteAdvance: builder.mutation<
      ApiResponse<void>,
      { employeeId: string; advanceId: string }
    >({
      query: ({ employeeId, advanceId }) => ({
        url: "/employees/" + employeeId + "/advances/" + advanceId,
        method: "DELETE",
      }),
      invalidatesTags: (_r, _e, { employeeId }) => [
        "Party",
        "PartyStatement",
        "DepartmentBalance",
        "SalaryRun",
        { type: "SalaryAccount", id: employeeId },
        { type: "EmployeeAdvance", id: employeeId },
        "Account",
      ],
    }),
    confirmAdvance: builder.mutation<
      ApiResponse<EmployeeAdvance>,
      {
        employeeId: string;
        advanceId: string;
        paymentMethod: "cash" | "bank";
      } & PaymentAccountSelection
    >({
      query: ({ employeeId, advanceId, ...body }) => ({
        url: `/employees/${employeeId}/advances/${advanceId}/confirm`,
        method: "POST",
        body,
      }),
      invalidatesTags: (_r, _e, { employeeId }) => [
        { type: "Employee", id: employeeId },
        "Party",
        "PartyStatement",
        "DepartmentBalance",
        "SalaryRun",
        { type: "SalaryAccount", id: employeeId },
        { type: "EmployeeAdvance", id: employeeId },
        "Account",
      ],
    }),
    listBonuses: builder.query<ApiResponse<EmployeeBonus[]>, string>({
      query: (id) => `/employees/${id}/bonuses`,
      providesTags: (_r, _e, id) => [{ type: "EmployeeBonus", id }],
    }),
    createBonus: builder.mutation<
      ApiResponse<EmployeeBonus>,
      { employeeId: string; body: CreateBonusRequest }
    >({
      query: ({ employeeId, body }) => ({
        url: `/employees/${employeeId}/bonuses`,
        method: "POST",
        body,
      }),
      invalidatesTags: (_r, _e, { employeeId }) => [
        "Party",
        "PartyStatement",
        "DepartmentBalance",
        { type: "EmployeeBonus", id: employeeId },
        "SalaryRun",
        { type: "SalaryAccount", id: employeeId },
        "SupplyReport",
        "BrokerageReport",
        "WastageReport",
        "ShopReport",
        "ConsolidatedReport",
      ],
    }),
    updateBonus: builder.mutation<
      ApiResponse<EmployeeBonus>,
      { employeeId: string; bonusId: string; body: CreateBonusRequest }
    >({
      query: ({ employeeId, bonusId, body }) => ({
        url: `/employees/${employeeId}/bonuses/${bonusId}`,
        method: "PATCH",
        body,
      }),
      invalidatesTags: (_r, _e, { employeeId }) => [
        "Party",
        "PartyStatement",
        "DepartmentBalance",
        { type: "EmployeeBonus", id: employeeId },
        { type: "SalaryAccount", id: employeeId },
        "SalaryRun",
        "Account",
        "ConsolidatedReport",
        "SupplyReport",
        "BrokerageReport",
        "WastageReport",
        "ShopReport",
      ],
    }),
    deleteBonus: builder.mutation<
      ApiResponse<void>,
      { employeeId: string; bonusId: string }
    >({
      query: ({ employeeId, bonusId }) => ({
        url: `/employees/${employeeId}/bonuses/${bonusId}`,
        method: "DELETE",
      }),
      invalidatesTags: (_r, _e, { employeeId }) => [
        "Party",
        "PartyStatement",
        "DepartmentBalance",
        { type: "EmployeeBonus", id: employeeId },
        { type: "SalaryAccount", id: employeeId },
        "SalaryRun",
        "Account",
        "ConsolidatedReport",
        "SupplyReport",
        "BrokerageReport",
        "WastageReport",
        "ShopReport",
      ],
    }),
    updatePayroll: builder.mutation<
      ApiResponse<SalaryRun>,
      {
        employeeId: string;
        runId: string;
        body: {
          periodMonth?: number;
          periodYear?: number;
          baseSalary: number;
          manualDeduction: number;
          deductionReason?: string;
        };
      }
    >({
      query: ({ employeeId, runId, body }) => ({
        url: "/employees/" + employeeId + "/payroll/" + runId,
        method: "PATCH",
        body,
      }),
      invalidatesTags: [
        "Invoice",
        "SalaryAccount",
        "SalaryRun",
        "Party",
        "PartyStatement",
        "DepartmentBalance",
        "ConsolidatedReport",
        "SupplyReport",
        "BrokerageReport",
        "WastageReport",
        "ShopReport",
      ],
    }),
    cancelPayroll: builder.mutation<
      ApiResponse<void>,
      { employeeId: string; runId: string }
    >({
      query: ({ employeeId, runId }) => ({
        url: "/employees/" + employeeId + "/payroll/" + runId + "/cancel",
        method: "POST",
      }),
      invalidatesTags: [
        "PartyStatement",
        "Party",
        "DepartmentBalance",
        "SalaryAccount",
        "SalaryRun",
        "Account",
        "ConsolidatedReport",
      ],
    }),
    runPayroll: builder.mutation<ApiResponse<SalaryRun>, RunPayrollRequest>({
      query: (body) => ({ url: "/payroll/runs", method: "POST", body }),
      invalidatesTags: (_r, _e, b) => [
        "PartyStatement",
        "Party",
        "DepartmentBalance",
        "SalaryRun",
        { type: "EmployeeAdvance", id: b.employeeId },
        { type: "SalaryAccount", id: b.employeeId },
        { type: "ConsolidatedReport", id: "PROFIT_LOSS" },
      ],
    }),
    listSalaryRuns: builder.query<
      ApiResponse<SalaryRun[]>,
      {
        departmentId?: string;
        periodMonth?: number;
        periodYear?: number;
      } | void
    >({
      query: (params) => ({
        url: "/payroll/runs",
        params: params || undefined,
      }),
      providesTags: (r) => [
        { type: "SalaryRun", id: "LIST" },
        ...(r?.data.map(({ id }) => ({ type: "SalaryRun" as const, id })) ??
          []),
      ],
    }),
    getSalaryRun: builder.query<ApiResponse<SalaryRun>, string>({
      query: (id) => `/payroll/runs/${id}`,
      providesTags: (_r, _e, id) => [{ type: "SalaryRun", id }],
    }),
    markSalaryRunPaid: builder.mutation<
      ApiResponse<SalaryRun>,
      { id: string; body: PaySalaryRunRequest }
    >({
      query: ({ id, body }) => ({
        url: `/payroll/runs/${id}/pay`,
        method: "POST",
        body,
      }),
      invalidatesTags: (_r, _e, { id }) => [
        "Party",
        "PartyStatement",
        "DepartmentBalance",
        "SalaryAccount",
        "Account",
        { type: "SalaryRun", id },
        { type: "SalaryRun", id: "LIST" },
        { type: "ConsolidatedReport", id: "PROFIT_LOSS" },
        { type: "ConsolidatedReport", id: "PARTNER_SHARE" },
        { type: "ConsolidatedReport", id: "PAYROLL" },
        { type: "BrokerageReport", id: "PROFIT_LOSS" },
        { type: "SupplyReport", id: "PROFIT_LOSS" },
        { type: "WastageReport", id: "PROFIT_LOSS" },
        { type: "ShopReport", id: "PROFIT_LOSS" },
      ],
    }),
    getSalaryAccount: builder.query<ApiResponse<SalaryAccount>, string>({
      query: (employeeId) => `/employees/${employeeId}/salary-account`,
      providesTags: (_r, _e, employeeId) => [
        { type: "SalaryAccount", id: employeeId },
      ],
    }),
    updateSalaryWithdrawal: builder.mutation<
      ApiResponse<SalaryWithdrawal>,
      {
        employeeId: string;
        withdrawalId: string;
        body: CreateSalaryWithdrawalRequest;
      }
    >({
      query: ({ employeeId, withdrawalId, body }) => ({
        url:
          "/employees/" +
          employeeId +
          "/salary-account/withdrawals/" +
          withdrawalId,
        method: "PATCH",
        body,
      }),
      invalidatesTags: (_r, _e, { employeeId }) => [
        "Party",
        "PartyStatement",
        "DepartmentBalance",
        { type: "SalaryAccount", id: employeeId },
        "SalaryRun",
        "Account",
        "ConsolidatedReport",
      ],
    }),
    deleteSalaryWithdrawal: builder.mutation<
      ApiResponse<void>,
      { employeeId: string; withdrawalId: string }
    >({
      query: ({ employeeId, withdrawalId }) => ({
        url:
          "/employees/" +
          employeeId +
          "/salary-account/withdrawals/" +
          withdrawalId,
        method: "DELETE",
      }),
      invalidatesTags: (_r, _e, { employeeId }) => [
        "Party",
        "PartyStatement",
        "DepartmentBalance",
        { type: "SalaryAccount", id: employeeId },
        "SalaryRun",
        "Account",
        "ConsolidatedReport",
      ],
    }),
    withdrawSalary: builder.mutation<
      ApiResponse<SalaryWithdrawal>,
      { employeeId: string; body: CreateSalaryWithdrawalRequest }
    >({
      query: ({ employeeId, body }) => ({
        url: `/employees/${employeeId}/salary-account/withdrawals`,
        method: "POST",
        body,
      }),
      invalidatesTags: (_r, _e, { employeeId }) => [
        "Party",
        "PartyStatement",
        "DepartmentBalance",
        { type: "SalaryAccount", id: employeeId },
        "SalaryRun",
        "Account",
        "ConsolidatedReport",
      ],
    }),
  }),
});
export const {
  useEnableEmployeePaymentAccountMutation,
  useListEmployeesQuery,
  useGetEmployeeQuery,
  useCreateEmployeeMutation,
  useUpdateEmployeeMutation,
  useDeactivateEmployeeMutation,
  useActivateEmployeeMutation,
  useListAdvancesQuery,
  useCreateAdvanceMutation,
  useConfirmAdvanceMutation,
  useUpdateAdvanceMutation,
  useDeleteAdvanceMutation,
  useListBonusesQuery,
  useCreateBonusMutation,
  useUpdateBonusMutation,
  useDeleteBonusMutation,
  useRunPayrollMutation,
  useUpdatePayrollMutation,
  useCancelPayrollMutation,
  useListSalaryRunsQuery,
  useGetSalaryRunQuery,
  useMarkSalaryRunPaidMutation,
  useGetSalaryAccountQuery,
  useWithdrawSalaryMutation,
  useUpdateSalaryWithdrawalMutation,
  useDeleteSalaryWithdrawalMutation,
} = employeesApi;
