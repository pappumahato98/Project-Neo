'use client'

import { useNavigationStore } from '@/lib/store'
import { AdminDashboardView } from './AdminDashboardView'
import { UserManagementView } from './UserManagementView'
import { RolesPermissionsView } from './RolesPermissionsView'
import { AuditLogView } from './AuditLogView'
import { SystemConfigView } from './SystemConfigView'
import { SecurityView } from './SecurityView'
import { BackupRestoreView } from './BackupRestoreView'
import { EmailManagementView } from './EmailManagementView'
import { DatabaseManagementView } from './DatabaseManagementView'
import { ImportExportView } from './ImportExportView'
import { DataManagementView } from './DataManagementView'
import { FeatureFlagsView } from './FeatureFlagsView'
import { DisplaySettingsView } from './DisplaySettingsView'
import { ApiKeysView } from './ApiKeysView'
import { SecretsManagementView } from './SecretsManagementView'
import { IntegrationsView } from './IntegrationsView'
import { MicroservicesView } from './MicroservicesView'
import { SystemHealthView } from './SystemHealthView'
import { CacheManagementView } from './CacheManagementView'
import { SystemLogsView } from './SystemLogsView'
import { LicenseManagementView } from './LicenseManagementView'

export default function AdminModule() {
  const { activeSubModule } = useNavigationStore()

  switch (activeSubModule) {
    case 'admin-dashboard':
      return <AdminDashboardView />
    case 'user-management':
      return <UserManagementView />
    case 'roles-permissions':
      return <RolesPermissionsView />
    case 'audit-log':
      return <AuditLogView />
    case 'system-config':
      return <SystemConfigView />
    case 'security':
      return <SecurityView />
    case 'backup-restore':
      return <BackupRestoreView />
    case 'email-management':
      return <EmailManagementView />
    case 'database-management':
      return <DatabaseManagementView />
    case 'import-export':
      return <ImportExportView />
    case 'data-management':
      return <DataManagementView />
    case 'feature-flags':
      return <FeatureFlagsView />
    case 'display-settings':
      return <DisplaySettingsView />
    case 'api-keys':
      return <ApiKeysView />
    case 'secrets-management':
      return <SecretsManagementView />
    case 'integrations':
      return <IntegrationsView />
    case 'microservices':
      return <MicroservicesView />
    case 'system-health':
      return <SystemHealthView />
    case 'cache-management':
      return <CacheManagementView />
    case 'system-logs':
      return <SystemLogsView />
    case 'license-management':
      return <LicenseManagementView />
    default:
      return <AdminDashboardView />
  }
}
