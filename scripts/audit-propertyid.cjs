// Audit: find .create(/.createMany( calls on models with a 'prop-001' default
// whose data block doesn't set propertyId. Heuristic: look at the 22 lines
// after the call for 'propertyId' before the closing '})'.
const fs = require('fs'), path = require('path')
const models = `AccountingPeriod Asset AssetConditionLog AssetDisposal Attendance BankAccount BankTransaction BankTransfer BenefitPlan BookingContact Budget Campaign CashierShift Channel CompetitorRate CostAllocation CostCenter DailyRate DeductionType Department DepreciationEntry DisciplinaryAction EmployeeBenefit EmployeeDeduction EmployeeDocument Event FeatureFlag FixedAsset Folio FolioPayment FolioTransaction GoodsReceivedNote GoodsReceivedNoteLine Grievance Guest GuestDocument HkInspectionAudit HkTask HkWorkFlow InventoryItem Invoice InvoiceLineItem JobApplication JobPosting JournalEntry JournalEntryLine LeaveRequest LedgerAccount LostFound LoyaltyTransaction MenuItem NightAudit OrderItem Outlet OvertimeEntry Payroll PerformanceReview PosActivity PosCompany PosDeliveryPerson PosOrder PosPayment PosReservation PosSetting PosTable ProfitCenter PurchaseOrder RatePlan Recipe RecipeIngredient Reconciliation Requisition Room RoomMoveLog RoomRatePosting RoomRestriction RoomType SalaryStructure ShiftAssignment ShiftExchange StaffAnnouncement StaffDocument StaffPerformance StaffShift StockMovement SupportTicket SystemSetting TaxConfiguration TaxDeduction TaxReturn TrainingEnrollment TrainingSession Vendor WaitlistEntry WakeUpCall WorkOrder`.split(/\s+/)
const prisma = new RegExp(String.raw`db\.(\w+)\.(create|createMany|upsert)\s*\(`, 'g')
const walk = (dir, out=[]) => { for (const e of fs.readdirSync(dir,{withFileTypes:true})) { const p = path.join(dir,e.name); if (e.isDirectory()) walk(p,out); else if (/\.(ts|tsx)$/.test(e.name)) out.push(p) } return out }
const files = walk('src')
const findings = []
for (const f of files) {
  const src = fs.readFileSync(f,'utf8')
  const lines = src.split('\n')
  let m
  prisma.lastIndex = 0
  while ((m = prisma.exec(src))) {
    const model = m[1]
    if (!models.some(mm => mm.toLowerCase() === model.toLowerCase())) continue
    const startLine = src.slice(0,m.index).split('\n').length - 1
    const window = lines.slice(startLine, startLine + 30).join('\n')
    // relative offset of the match inside the window (window starts at the
    // match's own line start, so the first indexOf is the match itself)
    const relIdx = window.indexOf(m[0])
    // stop at next db. call AFTER the current match to avoid bleeding into
    // the next create
    const after = window.slice(relIdx + m[0].length)
    const nextCall = after.search(/db\.\w+\.(create|createMany|update|updateMany|findMany|findFirst|findUnique|upsert|delete|count|aggregate)\s*\(/)
    const scope = nextCall > 0 ? window.slice(0, relIdx + m[0].length + nextCall) : window
    if (!/propertyId/.test(scope)) findings.push(`${f}:${startLine+1} db.${model}.${m[2]}() — no propertyId`)
  }
}
console.log(findings.length ? findings.join('\n') : 'CLEAN')
console.log(`--- ${findings.length} finding(s)`)
