'use client'

import { useNavigationStore } from '@/lib/store'
import { StaffDashboardView } from './StaffDashboardView'
import { StaffDirectoryView } from './StaffDirectoryView'
import { StaffSchedulingView } from './StaffSchedulingView'
import { StaffAttendanceView } from './StaffAttendanceView'
import { StaffShiftsView } from './StaffShiftsView'
import { StaffCommunicationView } from './StaffCommunicationView'
import { StaffDocumentsView } from './StaffDocumentsView'
import { StaffPerformanceView } from './StaffPerformanceView'

export default function StaffModule() {
  const { activeSubModule } = useNavigationStore()

  switch (activeSubModule) {
    case 'staff-dashboard':
      return <StaffDashboardView />
    case 'staff-directory':
      return <StaffDirectoryView />
    case 'staff-scheduling':
      return <StaffSchedulingView />
    case 'staff-attendance':
      return <StaffAttendanceView />
    case 'staff-shifts':
      return <StaffShiftsView />
    case 'staff-communication':
      return <StaffCommunicationView />
    case 'staff-documents':
      return <StaffDocumentsView />
    case 'staff-performance':
      return <StaffPerformanceView />
    default:
      return <StaffDashboardView />
  }
}
