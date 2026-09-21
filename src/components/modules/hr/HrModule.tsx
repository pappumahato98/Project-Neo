'use client'

import { useNavigationStore } from '@/lib/store'
import { HrDashboardView } from './HrDashboardView'
import { EmployeesView } from './EmployeesView'
import { DepartmentsView } from './DepartmentsView'
import { OnboardingWizard } from './OnboardingWizard'
import { AttendanceView } from './AttendanceView'
import { OvertimeView } from './OvertimeView'
import { PayrollView } from './PayrollView'
import { CompensationView } from './CompensationView'
import { SchedulesView } from './SchedulesView'
import { PerformanceView } from './PerformanceView'
import { LeaveManagementView } from './LeaveManagementView'
import { TrainingView } from './TrainingView'
import { ShiftExchangeView } from './ShiftExchangeView'
import { RecruitmentView } from './RecruitmentView'
import { EmployeeDocumentsView } from './EmployeeDocumentsView'
import { GrievancesView } from './GrievancesView'
import { PayslipView } from './PayslipView'
import { OrgChartView } from './OrgChartView'

export default function HrModule() {
  const { activeSubModule } = useNavigationStore()

  switch (activeSubModule) {
    case 'hr-dashboard':
      return <HrDashboardView />
    case 'employees':
      return <EmployeesView />
    case 'departments':
      return <DepartmentsView />
    case 'onboarding':
      return <OnboardingWizard />
    case 'attendance':
      return <AttendanceView />
    case 'overtime':
      return <OvertimeView />
    case 'payroll':
      return <PayrollView />
    case 'compensation':
      return <CompensationView />
    case 'schedules':
      return <SchedulesView />
    case 'performance':
      return <PerformanceView />
    case 'leave':
      return <LeaveManagementView />
    case 'training':
      return <TrainingView />
    case 'shift-exchange':
      return <ShiftExchangeView />
    case 'recruitment':
      return <RecruitmentView />
    case 'documents':
      return <EmployeeDocumentsView />
    case 'grievances':
      return <GrievancesView />
    case 'org-chart':
      return <OrgChartView />
    case 'payslip':
      return <PayslipView />
    default:
      return <HrDashboardView />
  }
}
