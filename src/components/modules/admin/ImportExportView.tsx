'use client'

import { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Progress } from '@/components/ui/progress'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Upload, Download, FileSpreadsheet, Clock, CheckCircle, AlertTriangle,
  XCircle, ArrowRight, FileJson, RefreshCw, Search,
} from 'lucide-react'
import { toast } from 'sonner'
import { SuccessDialog } from '@/components/shared/states'

const IMPORT_HISTORY = [
  { id: '1', type: 'Guests', format: 'CSV', records: 150, status: 'success', time: '2 hours ago', by: 'admin@meridian.com' },
  { id: '2', type: 'Rooms', format: 'JSON', records: 45, status: 'partial', time: '1 day ago', by: 'admin@meridian.com' },
  { id: '3', type: 'Reservations', format: 'CSV', records: 200, status: 'success', time: '2 days ago', by: 'manager@meridian.com' },
  { id: '4', type: 'Financial', format: 'CSV', records: 500, status: 'failed', time: '5 days ago', by: 'admin@meridian.com' },
]

const EXPORT_TYPES = [
  { id: 'rooms', name: 'Rooms & Room Types', icon: '🛏️', count: '~45 records' },
  { id: 'guests', name: 'Guest Profiles', icon: '👤', count: '~500 records' },
  { id: 'reservations', name: 'Reservations', icon: '📅', count: '~200 records' },
  { id: 'financials', name: 'Financial Data', icon: '💰', count: '~1000 records' },
  { id: 'inventory', name: 'Inventory Items', icon: '📦', count: '~300 records' },
  { id: 'employees', name: 'Staff / Employees', icon: '👥', count: '~50 records' },
]

export function ImportExportView() {
  const [importProgress, setImportProgress] = useState(0)
  const [conflictResolution, setConflictResolution] = useState('skip')
  const [isImporting, setIsImporting] = useState(false)
  const [exportFormat, setExportFormat] = useState('csv')
  const [importDone, setImportDone] = useState(false)

  const handleImport = () => {
    setIsImporting(true)
    setImportProgress(0)
    const interval = setInterval(() => {
      setImportProgress(p => {
        if (p >= 100) { clearInterval(interval); setIsImporting(false); setImportDone(true); return 100 }
        return p + 5
      })
    }, 200)
  }

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-100 dark:bg-emerald-900/30">
          <Upload className="size-5 text-emerald-600" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Import / Export</h1>
          <p className="text-sm text-muted-foreground">Transfer data in and out of the system</p>
        </div>
      </div>

      <Tabs defaultValue="import" className="space-y-4">
        <TabsList>
          <TabsTrigger value="import" className="gap-1.5"><Upload className="size-3.5" /> Import</TabsTrigger>
          <TabsTrigger value="export" className="gap-1.5"><Download className="size-3.5" /> Export</TabsTrigger>
          <TabsTrigger value="history" className="gap-1.5"><Clock className="size-3.5" /> History</TabsTrigger>
        </TabsList>

        {/* Import */}
        <TabsContent value="import" className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><Upload className="size-4 text-emerald-600" /> Upload Data</CardTitle>
                <CardDescription>Import data from CSV or JSON files</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label className="text-xs">Data Type</Label>
                  <Select defaultValue="guests">
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="guests">Guest Profiles</SelectItem>
                      <SelectItem value="rooms">Rooms</SelectItem>
                      <SelectItem value="reservations">Reservations</SelectItem>
                      <SelectItem value="financials">Financial Data</SelectItem>
                      <SelectItem value="inventory">Inventory</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">File Format</Label>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" className="gap-1.5"><FileSpreadsheet className="size-3.5" /> CSV</Button>
                    <Button variant="outline" size="sm" className="gap-1.5"><FileJson className="size-3.5" /> JSON</Button>
                  </div>
                </div>
                <div className="flex items-center justify-center rounded-lg border-2 border-dashed p-8">
                  <div className="text-center">
                    <Upload className="mx-auto size-8 text-muted-foreground" />
                    <p className="mt-2 text-sm text-muted-foreground">Drag & drop file here or click to browse</p>
                    <p className="mt-1 text-xs text-muted-foreground">Supports .csv and .json files up to 10MB</p>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">Conflict Resolution</Label>
                  <Select value={conflictResolution} onValueChange={setConflictResolution}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="skip">Skip duplicates</SelectItem>
                      <SelectItem value="overwrite">Overwrite existing</SelectItem>
                      <SelectItem value="merge">Merge data</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Button onClick={handleImport} disabled={isImporting} className="w-full bg-emerald-600 hover:bg-emerald-700">
                  {isImporting ? <RefreshCw className="mr-2 size-4 animate-spin" /> : <Upload className="mr-2 size-4" />}
                  Start Import
                </Button>
                {importProgress > 0 && (
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>{importProgress >= 100 ? 'Completed' : 'Importing...'}</span>
                      <span>{importProgress}%</span>
                    </div>
                    <Progress value={importProgress} className="h-2" />
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><Download className="size-4 text-sky-600" /> Import Templates</CardTitle>
                <CardDescription>Download templates for proper formatting</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {[
                  { name: 'Guest Import Template', format: 'CSV', fields: 12 },
                  { name: 'Room Import Template', format: 'CSV', fields: 8 },
                  { name: 'Reservation Import Template', format: 'CSV', fields: 15 },
                  { name: 'Inventory Import Template', format: 'CSV', fields: 10 },
                  { name: 'Chart of Accounts Template', format: 'CSV', fields: 6 },
                ].map((t) => (
                  <div key={t.name} className="flex items-center justify-between rounded-lg bg-muted/50 p-3">
                    <div className="flex items-center gap-2">
                      <FileSpreadsheet className="size-4 text-emerald-500" />
                      <div>
                        <p className="text-sm font-medium">{t.name}</p>
                        <p className="text-xs text-muted-foreground">{t.format} · {t.fields} fields</p>
                      </div>
                    </div>
                    <Button variant="ghost" size="sm" className="h-7 text-xs gap-1">
                      <Download className="size-3" /> Download
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* Export */}
        <TabsContent value="export">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base"><Download className="size-4 text-sky-600" /> Export Data</CardTitle>
              <CardDescription>Export system data in your preferred format</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label className="text-xs">Export Format</Label>
                <Select value={exportFormat} onValueChange={setExportFormat}>
                  <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="csv">CSV</SelectItem>
                    <SelectItem value="json">JSON</SelectItem>
                    <SelectItem value="xlsx">Excel (.xlsx)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {EXPORT_TYPES.map((t) => (
                  <div key={t.id} className="flex items-center gap-3 rounded-lg bg-muted/50 p-4">
                    <span className="text-2xl">{t.icon}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{t.name}</p>
                      <p className="text-xs text-muted-foreground">{t.count}</p>
                    </div>
                    <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={() => toast.success(`Exporting ${t.name} as ${exportFormat.toUpperCase()}...`)}>
                      <Download className="size-3" /> Export
                    </Button>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* History */}
        <TabsContent value="history">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base"><Clock className="size-4 text-violet-600" /> Import / Export History</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Type</TableHead>
                    <TableHead className="text-xs">Format</TableHead>
                    <TableHead className="text-xs text-right">Records</TableHead>
                    <TableHead className="text-xs">Status</TableHead>
                    <TableHead className="text-xs">Time</TableHead>
                    <TableHead className="text-xs">By</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {IMPORT_HISTORY.map((h) => (
                    <TableRow key={h.id}>
                      <TableCell className="text-sm font-medium">{h.type}</TableCell>
                      <TableCell className="text-xs"><Badge variant="outline" className="text-[10px]">{h.format}</Badge></TableCell>
                      <TableCell className="text-right text-xs">{h.records}</TableCell>
                      <TableCell className="text-xs">
                        <Badge
                          variant={h.status === 'success' ? 'default' : h.status === 'failed' ? 'destructive' : 'secondary'}
                          className="text-[10px] gap-1"
                        >
                          {h.status === 'success' && <CheckCircle className="size-3" />}
                          {h.status === 'partial' && <AlertTriangle className="size-3" />}
                          {h.status === 'failed' && <XCircle className="size-3" />}
                          {h.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{h.time}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{h.by}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* ── Import completed success confirmation ── */}
      <SuccessDialog
        open={importDone}
        onOpenChange={setImportDone}
        title="Import completed"
        description="Your file was imported and the records are now available."
        details={[
          { label: 'Conflict resolution', value: conflictResolution === 'skip' ? 'Skip duplicates' : conflictResolution === 'overwrite' ? 'Overwrite existing' : 'Merge data' },
        ]}
      />
    </div>
  )
}
