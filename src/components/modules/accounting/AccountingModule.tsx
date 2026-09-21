'use client'

import { useNavigationStore } from '@/lib/store'
import { FinancialDashboardView } from './FinancialDashboardView'
import { LedgerView } from './LedgerView'
import { JournalView } from './JournalView'
import { FinancialReportsView } from './FinancialReportsView'
import { InvoicesView } from './InvoicesView'
import { BudgetView } from './BudgetView'
import { TrialBalanceView } from './TrialBalanceView'
import { CashFlowView } from './CashFlowView'
import { AccountsReceivableView } from './AccountsReceivableView'
import { AccountsPayableView } from './AccountsPayableView'
import { ProfitCenterView } from './ProfitCenterView'
import { ReconciliationView } from './ReconciliationView'
import { PeriodCloseView } from './PeriodCloseView'
import { TaxManagementView } from './TaxManagementView'
import { FixedAssetsView } from './FixedAssetsView'
import { BankAccountsView } from './BankAccountsView'
import { CostCenterView } from './CostCenterView'
import { AuditTrailView } from './AuditTrailView'

export default function AccountingModule() {
  const { activeSubModule } = useNavigationStore()

  switch (activeSubModule) {
    case 'fin-dashboard':
      return <FinancialDashboardView />
    case 'ledger':
      return <LedgerView />
    case 'journal':
      return <JournalView />
    case 'reports':
      return <FinancialReportsView />
    case 'invoices':
      return <InvoicesView />
    case 'budget':
      return <BudgetView />
    case 'trial-balance':
      return <TrialBalanceView />
    case 'cash-flow':
      return <CashFlowView />
    case 'accounts-receivable':
      return <AccountsReceivableView />
    case 'accounts-payable':
      return <AccountsPayableView />
    case 'profit-centers':
      return <ProfitCenterView />
    case 'reconciliation':
      return <ReconciliationView />
    case 'period-close':
      return <PeriodCloseView />
    case 'tax-management':
      return <TaxManagementView />
    case 'fixed-assets':
      return <FixedAssetsView />
    case 'bank-accounts':
      return <BankAccountsView />
    case 'cost-centers':
      return <CostCenterView />
    case 'audit-trail':
      return <AuditTrailView />
    default:
      return <FinancialDashboardView />
  }
}
