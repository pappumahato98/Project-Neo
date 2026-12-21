'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { useMutation, useQuery } from '@tanstack/react-query'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Separator } from '@/components/ui/separator'
import {
  Calculator, Wallet, AlertTriangle, CheckCircle2, PiggyBank, HeartPulse,
  Receipt, Percent, TrendingDown,
} from 'lucide-react'
import { formatNPR } from '@/lib/nepal-standards'
import { cn } from '@/lib/utils'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/states'

// ── Types ────────────────────────────────────────────────────

/** A single tax slab band. `to === 0` means no upper limit. */
interface TaxSlab {
  label: string
  from: number
  to: number
  rate: number
}

/** Tax computation for one slab of a specific income */
interface SlabComputation {
  slab: TaxSlab
  taxableInSlab: number
  taxInSlab: number
  cumulativeTax: number
}

/** POST /api/nepal-compliance/tax-calculate response */
interface TaxCalcResponse {
  annualIncome: number
  maritalStatus: string
  slabs: SlabComputation[]
  totalTax: number
  effectiveRate: number
  monthlyTDS: number
}

/** GET /api/nepal-compliance/tax-calculate?maritalStatus=… response */
interface TaxSlabsResponse {
  fiscalYear: string
  maritalStatus: string
  slabs: TaxSlab[]
}

/** EPF / SSF contribution triplet */
interface FundContributions {
  employeeContribution: number
  employerContribution: number
  total: number
}

interface PayrollBreakdown {
  grossSalary: number
  basicSalary: number
  allowances: number
  companyFundType: string
  maritalStatus: string
  epf: FundContributions | null
  ssf: FundContributions | null
  incomeTax: number
  monthlyTDS: number
  insuranceDeduction: number
  citDeduction: number
  totalDeductions: number
  netSalary: number
  annualTaxableIncome: number
  annualGrossIncome: number
}

interface GratuityResult {
  dailyRate: number
  perYearAmount: number
  perYearDays: number
  total: number
  eligible: boolean
  ineligibilityReason?: string
}

interface InsuranceResult {
  lifeDeduction: number
  healthDeduction: number
  total: number
  lifeLimit: number
  healthLimit: number
}

interface CitResult {
  amount: number
  citRate: number
  taxRebate: number
}

interface MinimumSalaryCompliance {
  compliant: boolean
  minimumSalary: number
  shortfall: number
}

/** POST /api/nepal-compliance/payroll-preview response */
interface PayrollPreviewResponse {
  breakdown: PayrollBreakdown
  gratuity: GratuityResult | null
  insurance: InsuranceResult | null
  cit: CitResult | null
  minimumSalaryCompliance: MinimumSalaryCompliance
}

type MaritalStatus = 'married' | 'unmarried'
type CompanyFundType = 'EPF' | 'SSF'

interface PayrollPreviewPayload {
  basicSalary: number
  companyType: CompanyFundType
  maritalStatus: MaritalStatus
  yearsOfService?: number
  lifeInsurance?: number
  healthInsurance?: number
  citRate?: number
}

// ── Helpers ──────────────────────────────────────────────────

/** Format a slab band edge, e.g. "NPR 6,00,001" */
function formatEdge(amount: number): string {
  return formatNPR(amount, { showCode: true, noSuffix: true })
}

/** Format a slab band; `to === 0` means no upper limit → "Above NPR …" */
function formatBand(from: number, to: number): string {
  if (to === 0) return `Above ${formatEdge(from - 1)}`
  return `${formatEdge(from)} – ${formatEdge(to)}`
}

/** A labelled label/value row used inside the payroll breakdown table */
function BreakdownRow({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <TableRow className="text-xs">
      <TableCell className="py-1.5 pl-4 text-muted-foreground">{label}</TableCell>
      <TableCell className={cn('py-1.5 pr-4 text-right', strong && 'font-semibold')}>{value}</TableCell>
    </TableRow>
  )
}

/** Section header row inside the payroll breakdown table */
function BreakdownSection({ title }: { title: string }) {
  return (
    <TableRow className="bg-muted/40 hover:bg-muted/40">
      <TableCell colSpan={2} className="py-2 pl-4 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </TableCell>
    </TableRow>
  )
}

// ── Component ────────────────────────────────────────────────

export function TaxPayrollView() {
  // Income tax calculator inputs
  const [incomeInput, setIncomeInput] = useState('1200000')
  const [taxMarital, setTaxMarital] = useState<MaritalStatus>('unmarried')

  // Payroll preview inputs
  const [basicSalaryInput, setBasicSalaryInput] = useState('30000')
  const [companyFund, setCompanyFund] = useState<CompanyFundType>('SSF')
  const [payrollMarital, setPayrollMarital] = useState<MaritalStatus>('unmarried')
  const [yearsInput, setYearsInput] = useState('')
  const [lifeInsuranceInput, setLifeInsuranceInput] = useState('')
  const [healthInsuranceInput, setHealthInsuranceInput] = useState('')
  const [citRateInput, setCitRateInput] = useState('')

  // ── Income tax calculation (POST) ──────────────────────────
  const taxMutation = useMutation({
    mutationFn: (payload: { annualIncome: number; maritalStatus: MaritalStatus }) =>
      apiFetch<TaxCalcResponse>('/api/nepal-compliance/tax-calculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    onError: (err: Error) => toast.error(err.message),
  })

  // ── Payroll preview (POST) ─────────────────────────────────
  const payrollMutation = useMutation({
    mutationFn: (payload: PayrollPreviewPayload) =>
      apiFetch<PayrollPreviewResponse>('/api/nepal-compliance/payroll-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    onError: (err: Error) => toast.error(err.message),
  })

  // ── Slab reference tables (GET, fixed marital status each) ─
  const unmarriedSlabsQuery = useQuery<TaxSlabsResponse>({
    queryKey: ['nepal-compliance', 'tax-slabs', 'unmarried'],
    queryFn: () => apiFetch('/api/nepal-compliance/tax-calculate?maritalStatus=unmarried'),
  })
  const marriedSlabsQuery = useQuery<TaxSlabsResponse>({
    queryKey: ['nepal-compliance', 'tax-slabs', 'married'],
    queryFn: () => apiFetch('/api/nepal-compliance/tax-calculate?maritalStatus=married'),
  })

  // ── Handlers ───────────────────────────────────────────────
  const handleCalculateTax = () => {
    const annualIncome = Number(incomeInput)
    if (incomeInput.trim() === '' || !Number.isFinite(annualIncome) || annualIncome < 0) {
      toast.error('Annual income must be a non-negative number')
      return
    }
    taxMutation.mutate({ annualIncome, maritalStatus: taxMarital })
  }

  const handlePreviewPayroll = () => {
    const basicSalary = Number(basicSalaryInput)
    if (basicSalaryInput.trim() === '' || !Number.isFinite(basicSalary) || basicSalary <= 0) {
      toast.error('Basic salary must be a positive number')
      return
    }

    const payload: PayrollPreviewPayload = {
      basicSalary,
      companyType: companyFund,
      maritalStatus: payrollMarital,
    }

    if (yearsInput.trim() !== '') {
      const years = Number(yearsInput)
      if (!Number.isFinite(years) || years < 0) {
        toast.error('Years of service must be a non-negative number')
        return
      }
      payload.yearsOfService = years
    }
    if (lifeInsuranceInput.trim() !== '') {
      const life = Number(lifeInsuranceInput)
      if (!Number.isFinite(life) || life < 0) {
        toast.error('Life insurance premium must be a non-negative number')
        return
      }
      payload.lifeInsurance = life
    }
    if (healthInsuranceInput.trim() !== '') {
      const health = Number(healthInsuranceInput)
      if (!Number.isFinite(health) || health < 0) {
        toast.error('Health insurance premium must be a non-negative number')
        return
      }
      payload.healthInsurance = health
    }
    if (citRateInput.trim() !== '') {
      const cit = Number(citRateInput)
      if (!Number.isFinite(cit) || cit < 0 || cit > 100) {
        toast.error('CIT rate must be between 0 and 100')
        return
      }
      payload.citRate = cit
    }

    payrollMutation.mutate(payload)
  }

  // ── Derived values ─────────────────────────────────────────
  const taxResult = taxMutation.data ?? null
  // The slab the income falls into = the last slab with taxable income in it
  const activeSlabIndex = taxResult
    ? taxResult.slabs.reduce((last, s, i) => (s.taxableInSlab > 0 ? i : last), -1)
    : -1

  const payrollResult = payrollMutation.data ?? null
  const breakdown = payrollResult?.breakdown
  const fund = breakdown
    ? (breakdown.companyFundType === 'EPF' ? breakdown.epf : breakdown.ssf)
    : null

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div>
        <h1 className="text-sm font-semibold text-gray-700 dark:text-gray-200 tracking-tight">
          Income Tax &amp; Payroll
        </h1>
        <p className="text-xs text-muted-foreground">
          Nepal income tax (FY 2081/82) and Labour Act 2074 payroll calculations
        </p>
      </div>

      <Tabs defaultValue="income-tax">
        <TabsList className="h-8">
          <TabsTrigger value="income-tax" className="text-xs h-6 px-3">
            <Calculator className="h-3.5 w-3.5 mr-1" aria-hidden="true" />Income Tax Calculator
          </TabsTrigger>
          <TabsTrigger value="payroll" className="text-xs h-6 px-3">
            <Wallet className="h-3.5 w-3.5 mr-1" aria-hidden="true" />Payroll Preview
          </TabsTrigger>
        </TabsList>

        {/* ─── Tab: Income Tax Calculator ─────────────────────── */}
        <TabsContent value="income-tax" className="mt-3 space-y-4">
          <div className="grid gap-4 lg:grid-cols-5">
            {/* Inputs card */}
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-sm">Calculator Inputs</CardTitle>
                <CardDescription>
                  Annual taxable income and filing status for FY 2081/82
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="annual-income" className="text-xs">Annual Income (NPR)</Label>
                  <Input inputMode="numeric"
                    id="annual-income"
                    type="number"
                    min={0}
                    value={incomeInput}
                    onChange={(e) => setIncomeInput(e.target.value)}
                    placeholder="e.g. 1200000"
                    aria-label="Annual income in NPR"
                  />
                  <p className="text-[11px] text-muted-foreground">Nepalese Rupees, per fiscal year</p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="tax-marital" className="text-xs">Marital Status</Label>
                  <Select value={taxMarital} onValueChange={(v) => setTaxMarital(v as MaritalStatus)}>
                    <SelectTrigger id="tax-marital" className="w-full" aria-label="Marital status">
                      <SelectValue placeholder="Select status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unmarried">Unmarried</SelectItem>
                      <SelectItem value="married">Married</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">
                    Married filers get a higher 1% slab threshold
                  </p>
                </div>
                <Button
                  onClick={handleCalculateTax}
                  disabled={taxMutation.isPending}
                  className="w-full gap-1.5"
                >
                  <Calculator className="h-4 w-4" aria-hidden="true" />
                  {taxMutation.isPending ? 'Calculating…' : 'Calculate'}
                </Button>
              </CardContent>
            </Card>

            {/* Results card */}
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle className="text-sm">Tax Result</CardTitle>
                <CardDescription>
                  Slab-by-slab computation for the entered annual income
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {taxMutation.isPending ? (
                  <LoadingState variant="table" rows={6} columns={5} />
                ) : !taxResult ? (
                  <EmptyState
                    icon={Calculator}
                    title="Enter an income and calculate"
                    description="The slab-by-slab tax breakdown, monthly TDS and effective rate will appear here."
                  />
                ) : (
                  <>
                    {/* Headline figures */}
                    <div className="space-y-3 rounded-lg bg-muted/30 p-4">
                      <div>
                        <p className="text-xs text-muted-foreground">Total annual income tax</p>
                        <p className="text-2xl font-bold tracking-tight text-rose-600 dark:text-rose-400">
                          {formatNPR(taxResult.totalTax)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          on {formatNPR(taxResult.annualIncome, { showCode: true })} annual income
                        </p>
                      </div>
                      <Separator />
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div className="flex items-center gap-2">
                          <Percent className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <div className="min-w-0">
                            <p className="text-[11px] text-muted-foreground">Effective rate</p>
                            <p className="text-sm font-semibold truncate">{taxResult.effectiveRate.toFixed(2)}%</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <TrendingDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <div className="min-w-0">
                            <p className="text-[11px] text-muted-foreground">Monthly TDS</p>
                            <p className="text-sm font-semibold truncate">{formatNPR(taxResult.monthlyTDS)}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                          <div className="min-w-0">
                            <p className="text-[11px] text-muted-foreground">Net income after tax</p>
                            <p className="text-sm font-semibold truncate text-emerald-600 dark:text-emerald-400">
                              {formatNPR(taxResult.annualIncome - taxResult.totalTax)}
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Slab-by-slab table */}
                    <Table scrollClassName="overflow-y-auto">
                        <TableHeader>
                          <TableRow>
                            <TableHead className="text-xs h-8">Slab</TableHead>
                            <TableHead className="text-xs h-8">Band</TableHead>
                            <TableHead className="text-xs h-8 text-right">Rate</TableHead>
                            <TableHead className="text-xs h-8 text-right">Taxable in Slab</TableHead>
                            <TableHead className="text-xs h-8 text-right">Tax</TableHead>
                            <TableHead className="text-xs h-8 text-right">Cumulative</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {taxResult.slabs.map((s, i) => (
                            <TableRow
                              key={s.slab.label}
                              className={cn(
                                'text-xs',
                                i === activeSlabIndex && 'bg-amber-50 dark:bg-amber-950/30',
                              )}
                            >
                              <TableCell className="py-1.5 font-medium whitespace-nowrap">{s.slab.label}</TableCell>
                              <TableCell className="py-1.5 text-muted-foreground whitespace-nowrap">
                                {formatBand(s.slab.from, s.slab.to)}
                              </TableCell>
                              <TableCell className="py-1.5 text-right">
                                <Badge variant="outline" className="text-xs">{s.slab.rate}%</Badge>
                              </TableCell>
                              <TableCell className="py-1.5 text-right">
                                {formatNPR(s.taxableInSlab, { noSuffix: true })}
                              </TableCell>
                              <TableCell className="py-1.5 text-right">
                                {formatNPR(s.taxInSlab, { noSuffix: true })}
                              </TableCell>
                              <TableCell className="py-1.5 text-right font-medium">
                                {formatNPR(s.cumulativeTax, { noSuffix: true })}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                    </Table>
                  </>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Slab reference card */}
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Tax Slab Reference (FY 2081/82)</CardTitle>
              <CardDescription>
                Statutory income tax bands for unmarried and married filers
              </CardDescription>
            </CardHeader>
            <CardContent>
              {unmarriedSlabsQuery.isLoading || marriedSlabsQuery.isLoading ? (
                <LoadingState variant="table" rows={6} columns={3} />
              ) : unmarriedSlabsQuery.isError || marriedSlabsQuery.isError ? (
                <ErrorState
                  message={(unmarriedSlabsQuery.error as Error | null)?.message
                    ?? (marriedSlabsQuery.error as Error | null)?.message
                    ?? 'Failed to load tax slabs.'}
                  onRetry={() => {
                    void unmarriedSlabsQuery.refetch()
                    void marriedSlabsQuery.refetch()
                  }}
                />
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {[
                    { title: 'Unmarried', data: unmarriedSlabsQuery.data },
                    { title: 'Married', data: marriedSlabsQuery.data },
                  ].map(({ title, data }) => (
                    <div key={title} className="overflow-x-auto rounded-lg">
                      <div className="border-b border-border bg-muted/40 px-3 py-2">
                        <p className="text-xs font-semibold">{title}</p>
                      </div>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="text-xs h-8">Slab</TableHead>
                            <TableHead className="text-xs h-8">Income Band</TableHead>
                            <TableHead className="text-xs h-8 text-right">Rate</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {(data?.slabs ?? []).map((slab) => (
                            <TableRow key={slab.label} className="text-xs">
                              <TableCell className="py-1.5 font-medium whitespace-nowrap">{slab.label}</TableCell>
                              <TableCell className="py-1.5 text-muted-foreground whitespace-nowrap">
                                {formatBand(slab.from, slab.to)}
                              </TableCell>
                              <TableCell className="py-1.5 text-right">
                                <Badge variant="outline" className="text-xs">{slab.rate}%</Badge>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ─── Tab: Payroll Preview ───────────────────────────── */}
        <TabsContent value="payroll" className="mt-3 space-y-4">
          <div className="grid gap-4 lg:grid-cols-5">
            {/* Inputs card */}
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-sm">Payroll Inputs</CardTitle>
                <CardDescription>
                  Monthly salary structure per the Labour Act 2074
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="basic-salary" className="text-xs">Basic Salary (NPR / month)</Label>
                  <Input inputMode="decimal"
                    id="basic-salary"
                    type="number"
                    min={0}
                    value={basicSalaryInput}
                    onChange={(e) => setBasicSalaryInput(e.target.value)}
                    placeholder="e.g. 30000"
                    aria-label="Basic salary in NPR per month"
                  />
                  <p className="text-[11px] text-muted-foreground">Basic is 45% of gross by convention</p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="company-fund" className="text-xs">Company Fund</Label>
                    <Select value={companyFund} onValueChange={(v) => setCompanyFund(v as CompanyFundType)}>
                      <SelectTrigger id="company-fund" className="w-full" aria-label="Company fund type">
                        <SelectValue placeholder="Select fund" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="SSF">SSF</SelectItem>
                        <SelectItem value="EPF">EPF</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="payroll-marital" className="text-xs">Marital Status</Label>
                    <Select value={payrollMarital} onValueChange={(v) => setPayrollMarital(v as MaritalStatus)}>
                      <SelectTrigger id="payroll-marital" className="w-full" aria-label="Marital status">
                        <SelectValue placeholder="Select status" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="unmarried">Unmarried</SelectItem>
                        <SelectItem value="married">Married</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="years-service" className="text-xs">Years of Service (optional)</Label>
                  <Input inputMode="numeric"
                    id="years-service"
                    type="number"
                    min={0}
                    value={yearsInput}
                    onChange={(e) => setYearsInput(e.target.value)}
                    placeholder="e.g. 4"
                    aria-label="Years of service"
                  />
                  <p className="text-[11px] text-muted-foreground">Needed for gratuity (3+ years to qualify)</p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="life-insurance" className="text-xs">Life Insurance (NPR / yr, optional)</Label>
                    <Input inputMode="numeric"
                      id="life-insurance"
                      type="number"
                      min={0}
                      value={lifeInsuranceInput}
                      onChange={(e) => setLifeInsuranceInput(e.target.value)}
                      placeholder="e.g. 25000"
                      aria-label="Annual life insurance premium"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="health-insurance" className="text-xs">Health Insurance (NPR / yr, optional)</Label>
                    <Input inputMode="numeric"
                      id="health-insurance"
                      type="number"
                      min={0}
                      value={healthInsuranceInput}
                      onChange={(e) => setHealthInsuranceInput(e.target.value)}
                      placeholder="e.g. 20000"
                      aria-label="Annual health insurance premium"
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="cit-rate" className="text-xs">CIT Rate % (optional)</Label>
                  <Input inputMode="decimal"
                    id="cit-rate"
                    type="number"
                    min={0}
                    max={100}
                    value={citRateInput}
                    onChange={(e) => setCitRateInput(e.target.value)}
                    placeholder="e.g. 10"
                    aria-label="CIT contribution rate percentage"
                  />
                  <p className="text-[11px] text-muted-foreground">0–100% of basic salary invested in CIT</p>
                </div>
                <Button
                  onClick={handlePreviewPayroll}
                  disabled={payrollMutation.isPending}
                  className="w-full gap-1.5"
                >
                  <Receipt className="h-4 w-4" aria-hidden="true" />
                  {payrollMutation.isPending ? 'Previewing…' : 'Preview Payroll'}
                </Button>
              </CardContent>
            </Card>

            {/* Results card */}
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle className="text-sm">Payroll Result</CardTitle>
                <CardDescription>
                  Monthly breakdown with statutory deductions and contributions
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {payrollMutation.isPending ? (
                  <LoadingState variant="table" rows={8} columns={4} />
                ) : !payrollResult || !breakdown ? (
                  <EmptyState
                    icon={Wallet}
                    title="Enter salary details and preview"
                    description="The full payroll breakdown with SSF/EPF, TDS, insurance and gratuity will appear here."
                  />
                ) : (
                  <>
                    {/* Minimum salary compliance banner */}
                    {!payrollResult.minimumSalaryCompliance.compliant && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30"
                      >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                        <p className="text-xs text-amber-800 dark:text-amber-400">
                          Basic salary is {formatNPR(payrollResult.minimumSalaryCompliance.shortfall, { showCode: true, noSuffix: true })}{' '}
                          below the legal minimum ({formatNPR(payrollResult.minimumSalaryCompliance.minimumSalary, { showCode: true, noSuffix: true })}/month)
                        </p>
                      </div>
                    )}

                    {/* Stat cards */}
                    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                      <Card className="col-span-2 border border-emerald-200 p-4 dark:border-emerald-900">
                        <p className="text-xs text-muted-foreground">Net Salary (monthly)</p>
                        <p className="text-2xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400">
                          {formatNPR(breakdown.netSalary)}
                        </p>
                      </Card>
                      <Card className="p-3">
                        <p className="text-xs text-muted-foreground truncate">Gross Salary</p>
                        <p className="text-sm font-semibold truncate">{formatNPR(breakdown.grossSalary, { noSuffix: true })}</p>
                      </Card>
                      <Card className="p-3">
                        <p className="text-xs text-muted-foreground truncate">Monthly TDS</p>
                        <p className="text-sm font-semibold truncate">{formatNPR(breakdown.monthlyTDS, { noSuffix: true })}</p>
                      </Card>
                      <Card className="col-span-2 p-3 lg:col-span-4">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs text-muted-foreground">Total Deductions (monthly)</p>
                          <p className="text-sm font-semibold">{formatNPR(breakdown.totalDeductions, { noSuffix: true })}</p>
                        </div>
                      </Card>
                    </div>

                    {/* Detailed breakdown table */}
                    <div className="rounded-lg overflow-hidden">
                      <Table scrollClassName="overflow-y-auto">
                        <TableBody>
                          <BreakdownSection title="Earnings (monthly)" />
                          <BreakdownRow label="Gross Salary" value={formatNPR(breakdown.grossSalary, { noSuffix: true })} strong />
                          <BreakdownRow label="Basic Salary" value={formatNPR(breakdown.basicSalary, { noSuffix: true })} />
                          <BreakdownRow label="Allowances" value={formatNPR(breakdown.allowances, { noSuffix: true })} />

                          {fund && (
                            <>
                              <BreakdownSection title={`${breakdown.companyFundType} Contributions (monthly)`} />
                              <BreakdownRow label="Employee share (deducted)" value={formatNPR(fund.employeeContribution, { noSuffix: true })} />
                              <BreakdownRow label="Employer share" value={formatNPR(fund.employerContribution, { noSuffix: true })} />
                              <BreakdownRow label="Total deposited" value={formatNPR(fund.total, { noSuffix: true })} strong />
                            </>
                          )}

                          <BreakdownSection title="Deductions (monthly)" />
                          {fund && (
                            <BreakdownRow label={`${breakdown.companyFundType} employee contribution`} value={formatNPR(fund.employeeContribution, { noSuffix: true })} />
                          )}
                          <BreakdownRow label="Monthly TDS (income tax)" value={formatNPR(breakdown.monthlyTDS, { noSuffix: true })} />
                          <BreakdownRow label="Insurance" value={formatNPR(breakdown.insuranceDeduction, { noSuffix: true })} />
                          <BreakdownRow label="CIT" value={formatNPR(breakdown.citDeduction, { noSuffix: true })} />
                          <BreakdownRow label="Total deductions" value={formatNPR(breakdown.totalDeductions, { noSuffix: true })} strong />

                          <BreakdownSection title="Annual View" />
                          <BreakdownRow label="Annual gross income" value={formatNPR(breakdown.annualGrossIncome, { noSuffix: true })} />
                          <BreakdownRow label="Annual taxable income" value={formatNPR(breakdown.annualTaxableIncome, { noSuffix: true })} strong />
                        </TableBody>
                      </Table>
                    </div>

                    {/* Optional detail cards */}
                    <div className="grid gap-2 md:grid-cols-3">
                      {payrollResult.gratuity && (
                        <Card className="p-4">
                          <div className="flex items-center gap-2">
                            {payrollResult.gratuity.eligible ? (
                              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                            ) : (
                              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                            )}
                            <h3 className="text-sm font-semibold">Gratuity</h3>
                          </div>
                          <p className={cn(
                            'mt-2 text-xs font-medium',
                            payrollResult.gratuity.eligible
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400',
                          )}>
                            {payrollResult.gratuity.eligible
                              ? `Eligible — ${formatNPR(payrollResult.gratuity.total, { noSuffix: true })} total${typeof payrollMutation.variables?.yearsOfService === 'number' ? ` after ${payrollMutation.variables.yearsOfService} year${payrollMutation.variables.yearsOfService === 1 ? '' : 's'}` : ''}`
                              : `Not eligible — ${payrollResult.gratuity.ineligibilityReason ?? 'minimum service period not met'}`}
                          </p>
                          <dl className="mt-2 space-y-1 text-xs text-muted-foreground">
                            <div className="flex justify-between gap-2">
                              <dt>Daily rate</dt>
                              <dd>{formatNPR(payrollResult.gratuity.dailyRate, { noSuffix: true })}</dd>
                            </div>
                            <div className="flex justify-between gap-2">
                              <dt>Per year ({payrollResult.gratuity.perYearDays} days)</dt>
                              <dd>{formatNPR(payrollResult.gratuity.perYearAmount, { noSuffix: true })}</dd>
                            </div>
                          </dl>
                        </Card>
                      )}

                      {payrollResult.cit && (
                        <Card className="p-4">
                          <div className="flex items-center gap-2">
                            <PiggyBank className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                            <h3 className="text-sm font-semibold">CIT Investment</h3>
                          </div>
                          <dl className="mt-2 space-y-1 text-xs text-muted-foreground">
                            <div className="flex justify-between gap-2">
                              <dt>Monthly CIT</dt>
                              <dd className="font-medium text-foreground">{formatNPR(payrollResult.cit.amount, { noSuffix: true })}</dd>
                            </div>
                            <div className="flex justify-between gap-2">
                              <dt>Rate</dt>
                              <dd>{payrollResult.cit.citRate}%</dd>
                            </div>
                            <div className="flex justify-between gap-2">
                              <dt>Estimated tax rebate</dt>
                              <dd>{formatNPR(payrollResult.cit.taxRebate, { noSuffix: true })}</dd>
                            </div>
                          </dl>
                        </Card>
                      )}

                      {payrollResult.insurance && (
                        <Card className="p-4">
                          <div className="flex items-center gap-2">
                            <HeartPulse className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                            <h3 className="text-sm font-semibold">Insurance Deductions</h3>
                          </div>
                          <dl className="mt-2 space-y-1 text-xs text-muted-foreground">
                            <div className="flex justify-between gap-2">
                              <dt>Life (limit {formatNPR(payrollResult.insurance.lifeLimit, { showCode: true, noSuffix: true })})</dt>
                              <dd>{formatNPR(payrollResult.insurance.lifeDeduction, { noSuffix: true })}</dd>
                            </div>
                            <div className="flex justify-between gap-2">
                              <dt>Health (limit {formatNPR(payrollResult.insurance.healthLimit, { showCode: true, noSuffix: true })})</dt>
                              <dd>{formatNPR(payrollResult.insurance.healthDeduction, { noSuffix: true })}</dd>
                            </div>
                            <div className="flex justify-between gap-2">
                              <dt>Total (annual)</dt>
                              <dd className="font-medium text-foreground">{formatNPR(payrollResult.insurance.total, { noSuffix: true })}</dd>
                            </div>
                          </dl>
                        </Card>
                      )}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
