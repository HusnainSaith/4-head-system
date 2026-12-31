import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BrokerageReportPage } from './BrokerageReportPage';

vi.mock('@/features/parties/components/DepartmentBalancesPanel', () => ({
  DepartmentBalancesPanel: () => null,
}));
vi.mock('../brokerageApi', () => ({
  useGetBrokerageProfitLossQuery: () => ({
    data: { data: { revenue: '9153087', cogs: '7926694',
      operatingExpenses: '0', payrollExpenses: '0', netProfit: '1226393',
      purchaseQuantityKg: '22140.000', saleQuantityKg: '24845.000', shrinkageKg: '0.000' } },
  }),
}));

describe('Brokerage dated transaction report', () => {
  it('explains the purchase-cost basis and exposes the actual weight discrepancy', () => {
    render(<BrokerageReportPage />);
    expect(screen.getByText(/COGS totals active/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('2705.000 kg');
    expect(screen.getByRole('status')).toHaveTextContent('stock carried from other dates');
    expect(screen.getByText(/1,226,393/)).toBeInTheDocument();
  });
});
