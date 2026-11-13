'use client'

import { useState, useMemo } from 'react'
import { toast } from 'sonner'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { AccountingError } from './AccountingErrorBoundary'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog'
import {
  Tabs, TabsList, TabsTrigger, TabsContent,
} from '@/components/ui/tabs'
import { Separator } from '@/components/ui/separator'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Building2, CreditCard, ArrowRightLeft, Plus, Pencil, DollarSign,
  Calendar, Search, Upload, AlertTriangle, CheckCircle, Loader2,
  Wallet, RefreshCw,
} from 'lucide-react'
import { formatNPR, cn } from '@/lib/utils'
import { formatDateShort } from '@/lib/format'
import { usePropertyStore } from '@/lib/store'
import { EmptyState, LoadingState, NoResultsState } from '@/components/shared/states'

// ── Types ────────────────────────────────────────────────────

type AccountType = 'checking' | 'savings' | 'fixed'
type AccountStatus = 'active' | 'frozen' | 'closed'
type Currency = 'NPR' | 'USD' | 'EUR'
type TransactionType = 'deposit' | 'withdrawal' | 'transfer' | 'fee'
type TransactionStatus = 'posted' | 'pending'

interface BankAccount {
  id: string
  bankName: string
  accountNumber: string
  accountType: AccountType
  currency: Currency
  currentBalance: number
  availableBalance: number
  openingBalance: number
  branch: string
  ifscSwiftCode: string
  glAccountId: string
  glAccountName?: string
  lastTransactionDate: string
  status: AccountStatus
  createdAt: string
}

interface BankTransaction {
  id: string
  bankAccountId: string
  date: string
  description: string
  reference: string
  debit: number
  credit: number
  balance: number
  type: TransactionType
  status: TransactionStatus
}

interface Transfer {
  id: string
  fromAccountId: string
  fromAccountName: string
  toAccountId: string
  toAccountName: string
  amount: number
  date: string
  reference: string
  notes: string
  status: 'completed' | 'pending' | 'failed'
  createdAt: string
}

interface ReconciliationSummary {
  unreconciledItems: number
  lastReconciledDate: string | null
}

interface BankAccountsData {
  accounts: BankAccount[]
}

interface TransactionsData {
  transactions: BankTransaction[]
}

interface TransfersData {
  transfers: Transfer[]
}

interface ReconciliationData {
  summary: ReconciliationSummary
}

// ── Config ───────────────────────────────────────────────────

const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  checking: 'Checking',
  savings: 'Savings',
  fixed: 'Fixed',
}

const ACCOUNT_STATUS_COLORS: Record<AccountStatus, string> = {
  active: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 border-green-200 dark:border-green-800',
  frozen: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-amber-200 dark:border-amber-800',
  closed: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-red-200 dark:border-red-800',
}

const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  active: 'Active',
  frozen: 'Frozen',
  closed: 'Closed',
}

const TXN_TYPE_LABELS: Record<TransactionType, string> = {
  deposit: 'Deposit',
  withdrawal: 'Withdrawal',
  transfer: 'Transfer',
  fee: 'Fee',
}

const TXN_TYPE_COLORS: Record<TransactionType, string> = {
  deposit: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 border-green-200',
  withdrawal: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-red-200',
  transfer: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border-blue-200',
  fee: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-amber-200',
}

const TXN_STATUS_COLORS: Record<TransactionStatus, string> = {
  posted: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 border-green-200',
  pending: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-amber-200',
}

const TRANSFER_STATUS_COLORS: Record<string, string> = {
  completed: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 border-green-200',
  pending: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-amber-200',
  failed: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-red-200',
}

const CURRENCY_OPTIONS: Currency[] = ['NPR', 'USD', 'EUR']

// ── Helpers ──────────────────────────────────────────────────

function maskAccountNumber(accountNumber: string): string {

  const cleaned = accountNumber.replace(/\s/g, '')
  if (cleaned.length <= 8) return cleaned
  const first4 = cleaned.slice(0, 4)
  const last4 = cleaned.slice(-4)
  const middleLength = cleaned.length - 8
  const masked = '*'.repeat(Math.min(middleLength, 8))
  return `${first4}${masked}${last4}`
}

function formatCurrencyByCode(amount: number, currency: Currency): string {
  if (currency === 'NPR') return formatNPR(amount)
  if (currency === 'USD') return `$ ${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return `€ ${amount.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

// ── Component ────────────────────────────────────────────────

export function BankAccountsView() {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const queryClient = useQueryClient()

  // ── Local State ───────────────────────────────────────────
  const [activeTab, setActiveTab] = useState('accounts')

  // Bank Accounts tab
  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [editAccount, setEditAccount] = useState<BankAccount | null>(null)

  // Add/Edit form
  const [formBankName, setFormBankName] = useState('')
  const [formAccountNumber, setFormAccountNumber] = useState('')
  const [formAccountType, setFormAccountType] = useState<AccountType>('checking')
  const [formCurrency, setFormCurrency] = useState<Currency>('NPR')
  const [formOpeningBalance, setFormOpeningBalance] = useState('')
  const [formBranch, setFormBranch] = useState('')
  const [formIfscSwift, setFormIfscSwift] = useState('')
  const [formGlAccountId, setFormGlAccountId] = useState('')

  // Transactions tab
  const [txnAccountFilter, setTxnAccountFilter] = useState('all')
  const [txnDateFrom, setTxnDateFrom] = useState('')
  const [txnDateTo, setTxnDateTo] = useState('')
  const [txnSearch, setTxnSearch] = useState('')

  // Transfer tab
  const [transferFrom, setTransferFrom] = useState('')
  const [transferTo, setTransferTo] = useState('')
  const [transferAmount, setTransferAmount] = useState('')
  const [transferDate, setTransferDate] = useState(() => new Date().toISOString().split('T')[0])
  const [transferReference, setTransferReference] = useState('')
  const [transferNotes, setTransferNotes] = useState('')

  // ── Queries ───────────────────────────────────────────────
  const {
    data: accountsData, isLoading: accountsLoading, error: accountsError,
    refetch: refetchAccounts, isFetching: accountsFetching,
  } = useQuery<BankAccountsData>({
    queryKey: ['bank-accounts', pid],
    queryFn: () => apiFetch('/api/bank-accounts'),
  })

  const {
    data: recData, isLoading: recLoading, error: recError,
    refetch: refetchRec,
  } = useQuery<ReconciliationData>({
    queryKey: ['reconciliation-summary', pid],
    queryFn: () => apiFetch('/api/reconciliation?summary=true'),
  })

  // Transactions query (depends on filters)
  const txnParams = useMemo(() => {
    const p = new URLSearchParams()
    if (txnAccountFilter && txnAccountFilter !== 'all') p.set('accountId', txnAccountFilter)
    if (txnDateFrom) p.set('dateFrom', txnDateFrom)
    if (txnDateTo) p.set('dateTo', txnDateTo)
    return p.toString()
  }, [txnAccountFilter, txnDateFrom, txnDateTo])

  const {
    data: transactionsData, isLoading: txnLoading, error: txnError,
    refetch: refetchTxn, isFetching: txnFetching,
  } = useQuery<TransactionsData>({
    queryKey: ['bank-transactions', pid, txnAccountFilter, txnDateFrom, txnDateTo],
    queryFn: () => apiFetch(`/api/bank-accounts/transactions?${txnParams}`),
    enabled: activeTab === 'transactions',
  })

  const {
    data: transfersData, isLoading: transfersLoading, error: transfersError,
    refetch: refetchTransfers, isFetching: transfersFetching,
  } = useQuery<TransfersData>({
    queryKey: ['bank-transfers', pid],
    queryFn: () => apiFetch('/api/bank-accounts/transfers'),
    enabled: activeTab === 'transfer',
  })

  // ── Derived ───────────────────────────────────────────────
  const accounts = accountsData?.accounts ?? []
  const transactions = transactionsData?.transactions ?? []
  const transfers = transfersData?.transfers ?? []
  const recSummary = recData?.summary

  const totalBalance = useMemo(
    () => accounts.filter(a => a.status === 'active').reduce((sum, a) => sum + a.currentBalance, 0),
    [accounts],
  )
  const activeAccountCount = accounts.filter(a => a.status === 'active').length

  // Filtered transactions (search)
  const filteredTransactions = useMemo(() => {
    if (!txnSearch) return transactions
    const q = txnSearch.toLowerCase()
    return transactions.filter(t =>
      t.description.toLowerCase().includes(q) ||
      t.reference.toLowerCase().includes(q) ||
      TXN_TYPE_LABELS[t.type].toLowerCase().includes(q)
    )
  }, [transactions, txnSearch])

  // Running balance calculation
  const transactionsWithRunning = useMemo(() => {
    const result: (BankTransaction & { runningBalance: number })[] = []
    let running = 0
    for (const t of filteredTransactions) {
      running += t.credit - t.debit
      result.push({ ...t, runningBalance: running })
    }
    return result
  }, [filteredTransactions])

  // ── Mutations ─────────────────────────────────────────────
  const createMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/bank-accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    onSuccess: () => {
      toast.success('Bank account created')
      queryClient.invalidateQueries({ queryKey: ['bank-accounts', pid] })
      closeAccountForm()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const updateMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/bank-accounts', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    onSuccess: () => {
      toast.success('Bank account updated')
      queryClient.invalidateQueries({ queryKey: ['bank-accounts', pid] })
      closeAccountForm()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const statusMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/bank-accounts', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    onSuccess: (_, variables) => {
      const action = variables.action as string
      toast.success(`Account ${action === 'freeze' ? 'frozen' : action === 'unfreeze' ? 'unfrozen' : 'closed'}`)
      queryClient.invalidateQueries({ queryKey: ['bank-accounts', pid] })
    },
    onError: (err: Error) => toast.error(err.message),
  })

  const transferMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/bank-accounts/transfers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    onSuccess: () => {
      toast.success('Transfer initiated')
      queryClient.invalidateQueries({ queryKey: ['bank-transfers', pid] })
      queryClient.invalidateQueries({ queryKey: ['bank-accounts', pid] })
      resetTransferForm()
    },
    onError: (err: Error) => toast.error(err.message),
  })

  // ── Handlers ──────────────────────────────────────────────
  function closeAccountForm() {
    setAddDialogOpen(false)
    setEditAccount(null)
    setFormBankName('')
    setFormAccountNumber('')
    setFormAccountType('checking')
    setFormCurrency('NPR')
    setFormOpeningBalance('')
    setFormBranch('')
    setFormIfscSwift('')
    setFormGlAccountId('')
  }

  function openEditAccount(account: BankAccount) {
    setEditAccount(account)
    setFormBankName(account.bankName)
    setFormAccountNumber(account.accountNumber)
    setFormAccountType(account.accountType)
    setFormCurrency(account.currency)
    setFormOpeningBalance(String(account.openingBalance))
    setFormBranch(account.branch)
    setFormIfscSwift(account.ifscSwiftCode)
    setFormGlAccountId(account.glAccountId)
  }

  function handleSaveAccount() {
    if (!formBankName || !formAccountNumber) {
      toast.error('Bank Name and Account Number are required')
      return
    }
    const payload: Record<string, unknown> = {
      bankName: formBankName,
      accountNumber: formAccountNumber,
      accountType: formAccountType,
      currency: formCurrency,
      openingBalance: parseFloat(formOpeningBalance) || 0,
      branch: formBranch || undefined,
      ifscSwiftCode: formIfscSwift || undefined,
      glAccountId: formGlAccountId || undefined,
    }

    if (editAccount) {
      updateMutation.mutate({ id: editAccount.id, ...payload })
    } else {
      createMutation.mutate(payload)
    }
  }

  function handleStatusChange(accountId: string, action: 'freeze' | 'unfreeze' | 'close') {
    statusMutation.mutate({ id: accountId, action })
  }

  function resetTransferForm() {
    setTransferFrom('')
    setTransferTo('')
    setTransferAmount('')
    setTransferDate(new Date().toISOString().split('T')[0])
    setTransferReference('')
    setTransferNotes('')
  }

  function handleTransfer() {
    if (!transferFrom || !transferTo) {
      toast.error('Select both From and To accounts')
      return
    }
    if (transferFrom === transferTo) {
      toast.error('Cannot transfer to the same account')
      return
    }
    const amount = parseFloat(transferAmount)
    if (!amount || amount <= 0) {
      toast.error('Amount must be greater than zero')
      return
    }
    // Sufficient balance check
    const fromAccount = accounts.find(a => a.id === transferFrom)
    if (fromAccount && amount > fromAccount.availableBalance) {
      toast.error(`Insufficient balance. Available: ${formatCurrencyByCode(fromAccount.availableBalance, fromAccount.currency)}`)
      return
    }
    transferMutation.mutate({
      fromAccountId: transferFrom,
      toAccountId: transferTo,
      amount,
      date: transferDate,
      reference: transferReference || undefined,
      notes: transferNotes || undefined,
    })
  }

  // ── Shared loading / error for outer context ──────────────
  const isMainLoading = accountsLoading || recLoading
  const mainError = accountsError || recError

  return (
    <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4 md:p-6 overflow-y-auto">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">Bank Accounts</h1>
          <p className="text-xs text-muted-foreground">Manage bank accounts, transactions and inter-account transfers</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline" size="sm" className="h-7 text-xs"
            onClick={() => { refetchAccounts(); refetchRec() }}
            disabled={accountsFetching}
          >
            <RefreshCw className={cn('h-3 w-3 mr-1', accountsFetching && 'animate-spin')} />
            Refresh
          </Button>
          <Button size="sm" className="h-7 text-xs" onClick={() => setAddDialogOpen(true)}>
            <Plus className="h-3.5 w-3.5 mr-1" />
            Add Account
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="h-7">
          <TabsTrigger value="accounts" className="text-xs h-5 px-3">
            <Building2 className="h-3 w-3 mr-1" />
            Bank Accounts
          </TabsTrigger>
          <TabsTrigger value="transactions" className="text-xs h-5 px-3">
            <CreditCard className="h-3 w-3 mr-1" />
            Transactions
          </TabsTrigger>
          <TabsTrigger value="transfer" className="text-xs h-5 px-3">
            <ArrowRightLeft className="h-3 w-3 mr-1" />
            Transfer
          </TabsTrigger>
        </TabsList>

        {/* ─── Tab 1: Bank Accounts ──────────────────────────── */}
        <TabsContent value="accounts" className="mt-2 space-y-2">
          {isMainLoading ? (
            <>
              <LoadingState variant="cards" count={4} className="grid-cols-2 gap-2 p-0 md:grid-cols-4 lg:grid-cols-4" />
              <LoadingState variant="cards" count={3} className="gap-2 p-0 md:grid-cols-2" />
            </>
          ) : mainError ? (
            <AccountingError error={mainError} onRetry={() => { refetchAccounts(); refetchRec() }} title="Failed to load bank accounts" />
          ) : (
            <>
              {/* KPI Cards */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <Card className="p-3">
                  <div className="flex items-center gap-2">
                    <div className="rounded-full bg-green-100 dark:bg-green-900/30 p-1.5">
                      <DollarSign className="h-3.5 w-3.5 text-green-600 dark:text-green-400" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground truncate">Total Bank Balance</p>
                      <p className="text-sm font-semibold truncate">{formatNPR(totalBalance)}</p>
                    </div>
                  </div>
                </Card>
                <Card className="p-3">
                  <div className="flex items-center gap-2">
                    <div className="rounded-full bg-blue-100 dark:bg-blue-900/30 p-1.5">
                      <Building2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground truncate">Active Accounts</p>
                      <p className="text-sm font-semibold truncate">{activeAccountCount}</p>
                    </div>
                  </div>
                </Card>
                <Card className="p-3">
                  <div className="flex items-center gap-2">
                    <div className="rounded-full bg-amber-100 dark:bg-amber-900/30 p-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground truncate">Unreconciled Items</p>
                      <p className="text-sm font-semibold truncate text-amber-600">{recSummary?.unreconciledItems ?? 0}</p>
                    </div>
                  </div>
                </Card>
                <Card className="p-3">
                  <div className="flex items-center gap-2">
                    <div className="rounded-full bg-purple-100 dark:bg-purple-900/30 p-1.5">
                      <Calendar className="h-3.5 w-3.5 text-purple-600 dark:text-purple-400" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground truncate">Last Reconciled</p>
                      <p className="text-sm font-semibold truncate">
                        {recSummary?.lastReconciledDate ? formatDateShort(recSummary.lastReconciledDate) : 'Never'}
                      </p>
                    </div>
                  </div>
                </Card>
              </div>

              {/* Account Cards */}
              {accounts.length === 0 ? (
                <Card className="p-3">
                  <EmptyState
                    size="sm"
                    icon={Building2}
                    title="No bank accounts configured"
                    description="Add your first bank account to record transactions and transfers."
                    action={
                      <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setAddDialogOpen(true)}>
                        <Plus className="h-3 w-3 mr-1" />
                        Add First Account
                      </Button>
                    }
                  />
                </Card>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                  {accounts.map(account => (
                    <Card key={account.id} className="p-3 flex flex-col gap-2">
                      {/* Header row */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="rounded-full bg-muted p-1.5 shrink-0">
                            <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold truncate">{account.bankName}</p>
                            <p className="text-[10px] text-muted-foreground font-mono">{maskAccountNumber(account.accountNumber)}</p>
                          </div>
                        </div>
                        <Badge variant="outline" className={cn('text-[10px] shrink-0', ACCOUNT_STATUS_COLORS[account.status])}>
                          {ACCOUNT_STATUS_LABELS[account.status]}
                        </Badge>
                      </div>

                      {/* Type & Currency */}
                      <div className="flex items-center gap-1.5">
                        <Badge variant="secondary" className="text-[10px]">
                          {ACCOUNT_TYPE_LABELS[account.accountType]}
                        </Badge>
                        <Badge variant="outline" className="text-[10px]">
                          {account.currency}
                        </Badge>
                      </div>

                      <Separator />

                      {/* Balances */}
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <p className="text-muted-foreground">Current</p>
                          <p className="font-semibold">{formatCurrencyByCode(account.currentBalance, account.currency)}</p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">Available</p>
                          <p className={cn(
                            'font-semibold',
                            account.availableBalance < 0 ? 'text-red-600' : '',
                          )}>
                            {formatCurrencyByCode(account.availableBalance, account.currency)}
                          </p>
                        </div>
                      </div>

                      {/* Footer */}
                      <div className="flex items-center justify-between mt-auto">
                        <p className="text-[10px] text-muted-foreground">
                          Last txn: {account.lastTransactionDate ? formatDateShort(account.lastTransactionDate) : '—'}
                        </p>
                        <div className="flex items-center gap-0.5">
                          <button
                            onClick={() => openEditAccount(account)}
                            className="p-1 rounded hover:bg-muted"
                            title="Edit"
                          >
                            <Pencil className="h-3 w-3 text-muted-foreground" />
                          </button>
                          {account.status === 'active' && (
                            <button
                              onClick={() => handleStatusChange(account.id, 'freeze')}
                              className="p-1 rounded hover:bg-amber-50 dark:hover:bg-amber-950/30"
                              title="Freeze Account"
                            >
                              <AlertTriangle className="h-3 w-3 text-amber-500" />
                            </button>
                          )}
                          {account.status === 'frozen' && (
                            <button
                              onClick={() => handleStatusChange(account.id, 'unfreeze')}
                              className="p-1 rounded hover:bg-green-50 dark:hover:bg-green-950/30"
                              title="Unfreeze Account"
                            >
                              <CheckCircle className="h-3 w-3 text-green-500" />
                            </button>
                          )}
                          {account.status !== 'closed' && (
                            <button
                              onClick={() => handleStatusChange(account.id, 'close')}
                              className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-950/30"
                              title="Close Account"
                            >
                              <CreditCard className="h-3 w-3 text-red-500" />
                            </button>
                          )}
                        </div>
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </>
          )}
        </TabsContent>

        {/* ─── Tab 2: Transactions ──────────────────────────── */}
        <TabsContent value="transactions" className="mt-2 space-y-2">
          {/* Filters */}
          <div className="flex items-center gap-2 flex-wrap">
            <Select value={txnAccountFilter} onValueChange={setTxnAccountFilter}>
              <SelectTrigger className="h-7 w-48 text-xs">
                <SelectValue placeholder="All Accounts" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Accounts</SelectItem>
                {accounts.filter(a => a.status !== 'closed').map(a => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.bankName} — {maskAccountNumber(a.accountNumber)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              type="date" className="h-7 w-32 text-xs"
              value={txnDateFrom} onChange={e => setTxnDateFrom(e.target.value)}
              placeholder="From"
            />
            <Input
              type="date" className="h-7 w-32 text-xs"
              value={txnDateTo} onChange={e => setTxnDateTo(e.target.value)}
              placeholder="To"
            />
            <div className="relative flex-1 min-w-[140px] max-w-xs">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
              <Input
                className="h-7 pl-7 text-xs w-full"
                placeholder="Search transactions..."
                value={txnSearch}
                onChange={e => setTxnSearch(e.target.value)}
              />
            </div>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => refetchTxn()} disabled={txnFetching}>
              <RefreshCw className={cn('h-3 w-3 mr-1', txnFetching && 'animate-spin')} />
              Refresh
            </Button>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => toast.info('Bank statement import (OFX/CSV) will be available in a future update')}>
              <Upload className="h-3 w-3 mr-1" />
              Import Statement
            </Button>
          </div>

          {/* Transactions Table */}
          <Card className="p-3">
            {txnLoading ? (
              <LoadingState variant="table" rows={8} columns={5} />
            ) : txnError ? (
              <AccountingError error={txnError} onRetry={() => refetchTxn()} title="Failed to load transactions" />
            ) : transactionsWithRunning.length === 0 ? (
              (txnAccountFilter !== 'all' || txnDateFrom || txnDateTo || txnSearch) ? (
                // ⑥ No Results — account/date/search filters matched nothing
                <NoResultsState
                  query={txnSearch || undefined}
                  searchLabel="transactions"
                  filterNote={[
                    txnAccountFilter !== 'all' ? 'Account filtered' : null,
                    (txnDateFrom || txnDateTo) ? `Period: ${txnDateFrom || '…'} → ${txnDateTo || '…'}` : null,
                  ].filter(Boolean).join(' · ') || undefined}
                  onClear={() => { setTxnAccountFilter('all'); setTxnDateFrom(''); setTxnDateTo(''); setTxnSearch('') }}
                />
              ) : (
                // ① Empty — no bank transactions yet
                <EmptyState
                  icon={CreditCard}
                  title="No transactions yet"
                  description="Bank transactions appear here as payments and receipts are recorded."
                />
              )
            ) : (
              <ScrollArea className="max-h-[420px]">
                <Table>
                  <TableHeader>
                    <TableRow className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                      <TableHead className="text-xs h-8">Date</TableHead>
                      <TableHead className="text-xs h-8">Description</TableHead>
                      <TableHead className="text-xs h-8 hidden md:table-cell">Reference</TableHead>
                      <TableHead className="text-xs h-8 text-right">Debit</TableHead>
                      <TableHead className="text-xs h-8 text-right">Credit</TableHead>
                      <TableHead className="text-xs h-8 text-right hidden md:table-cell">Balance</TableHead>
                      <TableHead className="text-xs h-8 hidden lg:table-cell">Type</TableHead>
                      <TableHead className="text-xs h-8">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {transactionsWithRunning.map(txn => (
                      <TableRow key={txn.id} className="text-xs">
                        <TableCell className="py-1.5 text-muted-foreground whitespace-nowrap">
                          {formatDateShort(txn.date)}
                        </TableCell>
                        <TableCell className="py-1.5 font-medium max-w-[180px] truncate">
                          {txn.description}
                        </TableCell>
                        <TableCell className="py-1.5 text-muted-foreground hidden md:table-cell font-mono">
                          {txn.reference || '—'}
                        </TableCell>
                        <TableCell className={cn('py-1.5 text-right', txn.debit > 0 ? 'text-red-600' : 'text-muted-foreground')}>
                          {txn.debit > 0 ? formatNPR(txn.debit) : '—'}
                        </TableCell>
                        <TableCell className={cn('py-1.5 text-right', txn.credit > 0 ? 'text-green-600' : 'text-muted-foreground')}>
                          {txn.credit > 0 ? formatNPR(txn.credit) : '—'}
                        </TableCell>
                        <TableCell className="py-1.5 text-right font-medium hidden md:table-cell">
                          {formatNPR(txn.runningBalance)}
                        </TableCell>
                        <TableCell className="py-1.5 hidden lg:table-cell">
                          <Badge variant="outline" className={cn('text-[10px]', TXN_TYPE_COLORS[txn.type])}>
                            {TXN_TYPE_LABELS[txn.type]}
                          </Badge>
                        </TableCell>
                        <TableCell className="py-1.5">
                          <Badge variant="outline" className={cn('text-[10px]', TXN_STATUS_COLORS[txn.status])}>
                            {txn.status === 'posted' ? 'Posted' : 'Pending'}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            )}
          </Card>
        </TabsContent>

        {/* ─── Tab 3: Transfer ──────────────────────────────── */}
        <TabsContent value="transfer" className="mt-2 space-y-2">
          {/* Transfer Form */}
          <Card className="p-3">
            <CardHeader className="p-0 pb-2">
              <CardTitle className="text-xs font-semibold flex items-center gap-1.5">
                <ArrowRightLeft className="h-3.5 w-3.5" />
                Inter-Account Transfer
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 pt-2">
              <div className="grid gap-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {/* From Account */}
                  <div className="grid gap-1.5">
                    <Label className="text-xs">From Account *</Label>
                    <Select value={transferFrom} onValueChange={setTransferFrom}>
                      <SelectTrigger className="h-7 text-xs">
                        <SelectValue placeholder="Select source account" />
                      </SelectTrigger>
                      <SelectContent>
                        {accounts.filter(a => a.status === 'active').map(a => (
                          <SelectItem key={a.id} value={a.id}>
                            {a.bankName} ({a.currency}) — {maskAccountNumber(a.accountNumber)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {transferFrom && (
                      <p className="text-[10px] text-muted-foreground">
                        Available: {formatCurrencyByCode(
                          accounts.find(a => a.id === transferFrom)?.availableBalance ?? 0,
                          accounts.find(a => a.id === transferFrom)?.currency ?? 'NPR',
                        )}
                      </p>
                    )}
                  </div>

                  {/* To Account */}
                  <div className="grid gap-1.5">
                    <Label className="text-xs">To Account *</Label>
                    <Select value={transferTo} onValueChange={setTransferTo}>
                      <SelectTrigger className="h-7 text-xs">
                        <SelectValue placeholder="Select destination account" />
                      </SelectTrigger>
                      <SelectContent>
                        {accounts
                          .filter(a => a.status === 'active' && a.id !== transferFrom)
                          .map(a => (
                            <SelectItem key={a.id} value={a.id}>
                              {a.bankName} ({a.currency}) — {maskAccountNumber(a.accountNumber)}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  {/* Amount */}
                  <div className="grid gap-1.5">
                    <Label className="text-xs">Amount *</Label>
                    <Input
                      type="number" className="h-7 text-xs"
                      value={transferAmount}
                      onChange={e => setTransferAmount(e.target.value)}
                      placeholder="0.00"
                      min="0"
                    />
                  </div>
                  {/* Date */}
                  <div className="grid gap-1.5">
                    <Label className="text-xs">Date</Label>
                    <Input
                      type="date" className="h-7 text-xs"
                      value={transferDate}
                      onChange={e => setTransferDate(e.target.value)}
                    />
                  </div>
                  {/* Reference */}
                  <div className="grid gap-1.5">
                    <Label className="text-xs">Reference</Label>
                    <Input
                      className="h-7 text-xs"
                      value={transferReference}
                      onChange={e => setTransferReference(e.target.value)}
                      placeholder="e.g. TRF-001"
                    />
                  </div>
                </div>

                {/* Notes */}
                <div className="grid gap-1.5">
                  <Label className="text-xs">Notes</Label>
                  <Input
                    className="h-7 text-xs"
                    value={transferNotes}
                    onChange={e => setTransferNotes(e.target.value)}
                    placeholder="Transfer notes (optional)"
                  />
                </div>

                {/* Validation warnings */}
                {transferFrom && transferTo && transferFrom === transferTo && (
                  <div className="flex items-center gap-1.5 text-xs text-amber-600">
                    <AlertTriangle className="h-3 w-3" />
                    Cannot transfer to the same account
                  </div>
                )}
                {transferFrom && transferAmount && (() => {
                  const amt = parseFloat(transferAmount)
                  const fromAcct = accounts.find(a => a.id === transferFrom)
                  if (fromAcct && amt > fromAcct.availableBalance) {
                    return (
                      <div className="flex items-center gap-1.5 text-xs text-red-600">
                        <AlertTriangle className="h-3 w-3" />
                        Insufficient balance (Available: {formatCurrencyByCode(fromAcct.availableBalance, fromAcct.currency)})
                      </div>
                    )
                  }
                  return null
                })()}

                <div className="flex items-center justify-end gap-2">
                  <Button variant="outline" size="sm" className="h-7 text-xs" onClick={resetTransferForm}>
                    Clear
                  </Button>
                  <Button
                    size="sm" className="h-7 text-xs"
                    onClick={handleTransfer}
                    disabled={
                      transferMutation.isPending ||
                      !transferFrom ||
                      !transferTo ||
                      transferFrom === transferTo ||
                      !transferAmount ||
                      parseFloat(transferAmount) <= 0
                    }
                  >
                    {transferMutation.isPending ? (
                      <><Loader2 className="h-3 w-3 mr-1 animate-spin" />Processing...</>
                    ) : (
                      <><ArrowRightLeft className="h-3 w-3 mr-1" />Transfer</>
                    )}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Transfer History */}
          <Card className="p-3">
            <CardHeader className="p-0 pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="text-xs font-semibold flex items-center gap-1.5">
                  <Wallet className="h-3.5 w-3.5" />
                  Transfer History
                </CardTitle>
                <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => refetchTransfers()} disabled={transfersFetching}>
                  <RefreshCw className={cn('h-3 w-3 mr-1', transfersFetching && 'animate-spin')} />
                  Refresh
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-0 pt-2">
              {transfersLoading ? (
                <LoadingState variant="table" rows={5} columns={5} />
              ) : transfersError ? (
                <AccountingError error={transfersError} onRetry={() => refetchTransfers()} title="Failed to load transfers" />
              ) : transfers.length === 0 ? (
                <EmptyState
                  size="sm"
                  icon={ArrowRightLeft}
                  title="No transfers recorded"
                  description="Inter-account transfers will appear here once recorded."
                />
              ) : (
                <ScrollArea className="max-h-[320px]">
                  <Table>
                    <TableHeader>
                      <TableRow className="sticky top-0 z-10 bg-card shadow-[0_1px_2px_0_rgb(0_0_0/0.05)] dark:shadow-[0_1px_2px_0_rgb(0_0_0/0.3)]">
                        <TableHead className="text-xs h-8">Date</TableHead>
                        <TableHead className="text-xs h-8">From</TableHead>
                        <TableHead className="text-xs h-8">To</TableHead>
                        <TableHead className="text-xs h-8 text-right">Amount</TableHead>
                        <TableHead className="text-xs h-8 hidden md:table-cell">Reference</TableHead>
                        <TableHead className="text-xs h-8 hidden lg:table-cell">Notes</TableHead>
                        <TableHead className="text-xs h-8">Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {transfers.map(t => (
                        <TableRow key={t.id} className="text-xs">
                          <TableCell className="py-1.5 text-muted-foreground whitespace-nowrap">
                            {formatDateShort(t.date)}
                          </TableCell>
                          <TableCell className="py-1.5 font-medium max-w-[120px] truncate">
                            {t.fromAccountName}
                          </TableCell>
                          <TableCell className="py-1.5 font-medium max-w-[120px] truncate">
                            {t.toAccountName}
                          </TableCell>
                          <TableCell className="py-1.5 text-right font-semibold">
                            {formatNPR(t.amount)}
                          </TableCell>
                          <TableCell className="py-1.5 text-muted-foreground font-mono hidden md:table-cell">
                            {t.reference || '—'}
                          </TableCell>
                          <TableCell className="py-1.5 text-muted-foreground max-w-[140px] truncate hidden lg:table-cell">
                            {t.notes || '—'}
                          </TableCell>
                          <TableCell className="py-1.5">
                            <Badge variant="outline" className={cn('text-[10px]', TRANSFER_STATUS_COLORS[t.status] ?? '')}>
                              {t.status.charAt(0).toUpperCase() + t.status.slice(1)}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </ScrollArea>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* ─── Add / Edit Bank Account Dialog ──────────────────── */}
      <Dialog open={addDialogOpen || !!editAccount} onOpenChange={(open) => { if (!open) closeAccountForm() }}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-sm">
              {editAccount ? 'Edit Bank Account' : 'Add Bank Account'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {editAccount ? 'Update bank account details' : 'Register a new bank account for the property'}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            {/* Bank Name */}
            <div className="grid gap-1.5">
              <Label className="text-xs">Bank Name *</Label>
              <Input
                className="h-8 text-xs" value={formBankName}
                onChange={e => setFormBankName(e.target.value)}
                placeholder="e.g. Nabil Bank"
              />
            </div>

            {/* Account Number */}
            <div className="grid gap-1.5">
              <Label className="text-xs">Account Number *</Label>
              <Input
                className="h-8 text-xs" value={formAccountNumber}
                onChange={e => setFormAccountNumber(e.target.value)}
                placeholder="e.g. 1234567890"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              {/* Account Type */}
              <div className="grid gap-1.5">
                <Label className="text-xs">Account Type</Label>
                <Select value={formAccountType} onValueChange={(v) => setFormAccountType(v as AccountType)}>
                  <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="checking">Checking</SelectItem>
                    <SelectItem value="savings">Savings</SelectItem>
                    <SelectItem value="fixed">Fixed</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Currency */}
              <div className="grid gap-1.5">
                <Label className="text-xs">Currency</Label>
                <Select value={formCurrency} onValueChange={(v) => setFormCurrency(v as Currency)}>
                  <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CURRENCY_OPTIONS.map(c => (
                      <SelectItem key={c} value={c}>{c}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Opening Balance */}
            <div className="grid gap-1.5">
              <Label className="text-xs">Opening Balance</Label>
              <Input
                type="number" className="h-8 text-xs"
                value={formOpeningBalance}
                onChange={e => setFormOpeningBalance(e.target.value)}
                placeholder="0"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              {/* Branch */}
              <div className="grid gap-1.5">
                <Label className="text-xs">Branch</Label>
                <Input
                  className="h-8 text-xs" value={formBranch}
                  onChange={e => setFormBranch(e.target.value)}
                  placeholder="e.g. Thamel Branch"
                />
              </div>

              {/* IFSC / SWIFT Code */}
              <div className="grid gap-1.5">
                <Label className="text-xs">IFSC / SWIFT Code</Label>
                <Input
                  className="h-8 text-xs" value={formIfscSwift}
                  onChange={e => setFormIfscSwift(e.target.value)}
                  placeholder="e.g. NABILNPKA"
                />
              </div>
            </div>

            {/* GL Account Link */}
            <div className="grid gap-1.5">
              <Label className="text-xs">GL Account Link</Label>
              <Input
                className="h-8 text-xs" value={formGlAccountId}
                onChange={e => setFormGlAccountId(e.target.value)}
                placeholder="e.g. 1120 — Bank — Nabil"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={closeAccountForm}>
              Cancel
            </Button>
            <Button
              size="sm" className="h-7 text-xs"
              onClick={handleSaveAccount}
              disabled={createMutation.isPending || updateMutation.isPending}
            >
              {(createMutation.isPending || updateMutation.isPending) ? (
                <><Loader2 className="h-3 w-3 mr-1 animate-spin" />Saving...</>
              ) : (
                editAccount ? 'Update' : 'Create'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
