'use client'

import { useState, useMemo } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  FileText, Upload, Download, AlertTriangle, Clock, Plus,
  Search, Filter, FolderOpen, CalendarDays, Trash2, Eye,
  File, ShieldCheck, Award, CreditCard, StickyNote,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'

// ── Types ────────────────────────────────────────────────────
interface StaffDoc {
  id: string
  employeeId: string
  employeeName: string
  name: string
  category: string
  fileUrl: string | null
  fileType: string | null
  fileSize: number | null
  expiryDate: string | null
  uploadedBy: string
  createdAt: string
}

const categoryConfig: Record<string, { icon: React.ReactNode; color: string }> = {
  contract: { icon: <CreditCard className="size-4 text-sky-600" />, color: 'bg-sky-100 text-sky-800' },
  id: { icon: <ShieldCheck className="size-4 text-emerald-600" />, color: 'bg-emerald-100 text-emerald-800' },
  certificate: { icon: <Award className="size-4 text-amber-600" />, color: 'bg-amber-100 text-amber-800' },
  policy: { icon: <StickyNote className="size-4 text-violet-600" />, color: 'bg-violet-100 text-violet-800' },
  other: { icon: <File className="size-4 text-muted-foreground" />, color: 'bg-muted text-foreground' },
}

// Mock data
const mockDocuments: StaffDoc[] = [
  { id: '1', employeeId: '1', employeeName: 'Rajesh Sharma', name: 'Employment Contract 2023', category: 'contract', fileUrl: '/docs/contract-rajesh.pdf', fileType: 'application/pdf', fileSize: 245000, expiryDate: '2026-01-14', uploadedBy: 'HR', createdAt: '2023-01-15T10:00:00Z' },
  { id: '2', employeeId: '1', employeeName: 'Rajesh Sharma', name: 'Citizenship Certificate', category: 'id', fileUrl: '/docs/cit-rajesh.pdf', fileType: 'application/pdf', fileSize: 180000, expiryDate: null, uploadedBy: 'HR', createdAt: '2023-01-15T10:05:00Z' },
  { id: '3', employeeId: '2', employeeName: 'Priya Thapa', name: 'Employment Contract 2023', category: 'contract', fileUrl: '/docs/contract-priya.pdf', fileType: 'application/pdf', fileSize: 240000, expiryDate: '2026-03-19', uploadedBy: 'HR', createdAt: '2023-03-20T09:00:00Z' },
  { id: '4', employeeId: '3', employeeName: 'Anil Karki', name: 'Food Handler Certificate', category: 'certificate', fileUrl: '/docs/fhc-anil.pdf', fileType: 'application/pdf', fileSize: 95000, expiryDate: '2026-12-10', uploadedBy: 'F&B Manager', createdAt: '2024-06-01T14:00:00Z' },
  { id: '5', employeeId: '4', employeeName: 'Sita Magar', name: 'Visa Document', category: 'id', fileUrl: '/docs/visa-sita.pdf', fileType: 'application/pdf', fileSize: 320000, expiryDate: '2026-09-30', uploadedBy: 'HR', createdAt: '2024-01-05T11:00:00Z' },
  { id: '6', employeeId: '5', employeeName: 'Bikash Rai', name: 'Employment Contract 2023', category: 'contract', fileUrl: '/docs/contract-bikash.pdf', fileType: 'application/pdf', fileSize: 238000, expiryDate: '2026-09-11', uploadedBy: 'HR', createdAt: '2023-09-12T08:00:00Z' },
  { id: '7', employeeId: '6', employeeName: 'Nisha Lama', name: 'Spa Therapist License', category: 'certificate', fileUrl: '/docs/license-nisha.pdf', fileType: 'application/pdf', fileSize: 120000, expiryDate: '2027-02-28', uploadedBy: 'Spa Manager', createdAt: '2024-02-28T16:00:00Z' },
  { id: '8', employeeId: '10', employeeName: 'Sunil Basnet', name: 'HR Policy Acknowledgment', category: 'policy', fileUrl: '/docs/policy-ack-sunil.pdf', fileType: 'application/pdf', fileSize: 55000, expiryDate: null, uploadedBy: 'HR', createdAt: '2022-04-20T10:00:00Z' },
]

function formatFileSize(bytes: number | null): string {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function isExpiringSoon(dateStr: string | null): boolean {
  if (!dateStr) return false
  const expiry = new Date(dateStr)
  const now = new Date()
  const diff = (expiry.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
  return diff >= 0 && diff <= 30
}

function isExpired(dateStr: string | null): boolean {
  if (!dateStr) return false
  return new Date(dateStr) < new Date()
}

export function StaffDocumentsView() {
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [showUpload, setShowUpload] = useState(false)
  const [activeTab, setActiveTab] = useState('all')

  const filtered = useMemo(() => {
    return mockDocuments.filter((doc) => {
      const matchesSearch = search === '' ||
        doc.name.toLowerCase().includes(search.toLowerCase()) ||
        doc.employeeName.toLowerCase().includes(search.toLowerCase())
      const matchesCat = categoryFilter === 'all' || doc.category === categoryFilter
      if (activeTab === 'expiring') return matchesSearch && matchesCat && isExpiringSoon(doc.expiryDate)
      if (activeTab === 'expired') return matchesSearch && matchesCat && isExpired(doc.expiryDate)
      return matchesSearch && matchesCat
    })
  }, [search, categoryFilter, activeTab])

  const expiringCount = mockDocuments.filter((d) => isExpiringSoon(d.expiryDate)).length
  const expiredCount = mockDocuments.filter((d) => isExpired(d.expiryDate)).length

  // Category stats
  const categoryStats = useMemo(() => {
    const map = new Map<string, number>()
    mockDocuments.forEach((d) => map.set(d.category, (map.get(d.category) ?? 0) + 1))
    return Array.from(map.entries())
  }, [])

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Staff Documents</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage staff documents, contracts &amp; certifications
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm">
            <Download className="size-4 mr-2" />
            Export
          </Button>
          <Button size="sm" className="bg-sky-600 hover:bg-sky-700" onClick={() => setShowUpload(true)}>
            <Upload className="size-4 mr-2" />
            Upload Document
          </Button>
        </div>
      </div>

      {/* Expiry Alerts */}
      {(expiringCount > 0 || expiredCount > 0) && (
        <Card className={cn('border', expiredCount > 0 ? 'border-rose-200 bg-rose-50/50' : 'border-amber-200 bg-amber-50/50')}>
          <CardContent className="p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className={cn('size-5 mt-0.5', expiredCount > 0 ? 'text-rose-600' : 'text-amber-600')} />
              <div>
                {expiredCount > 0 && (
                  <p className="text-sm font-semibold text-rose-800">{expiredCount} document(s) have expired</p>
                )}
                {expiringCount > 0 && (
                  <p className="text-sm font-semibold text-amber-800">{expiringCount} document(s) expiring within 30 days</p>
                )}
                <p className="text-xs text-muted-foreground mt-1">Review and update these documents promptly</p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input placeholder="Search documents or employees..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
        </div>
        <Select value={categoryFilter} onValueChange={setCategoryFilter}>
          <SelectTrigger className="w-full sm:w-44">
            <Filter className="size-4 mr-2" />
            <SelectValue placeholder="Category" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Categories</SelectItem>
            <SelectItem value="contract">Contract</SelectItem>
            <SelectItem value="id">ID / Identity</SelectItem>
            <SelectItem value="certificate">Certificate</SelectItem>
            <SelectItem value="policy">Policy</SelectItem>
            <SelectItem value="other">Other</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Category Quick Stats */}
      <div className="flex flex-wrap gap-2">
        {categoryStats.map(([cat, count]) => {
          const config = categoryConfig[cat] ?? categoryConfig.other
          return (
            <Button key={cat} variant="outline" size="sm" className={cn('text-xs', categoryFilter === cat && 'ring-2 ring-sky-400')} onClick={() => setCategoryFilter(categoryFilter === cat ? 'all' : cat)}>
              {config.icon}
              <span className="ml-1.5 capitalize">{cat}</span>
              <Badge variant="secondary" className="ml-1.5 text-xs">{count}</Badge>
            </Button>
          )
        })}
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="all">All ({mockDocuments.length})</TabsTrigger>
          <TabsTrigger value="expiring">Expiring Soon ({expiringCount})</TabsTrigger>
          <TabsTrigger value="expired">Expired ({expiredCount})</TabsTrigger>
        </TabsList>

        <TabsContent value={activeTab} className="mt-4">
          <Card>
            <CardContent className="p-0">
              <ScrollArea className="max-h-96">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Document</TableHead>
                      <TableHead className="hidden sm:table-cell">Employee</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead className="hidden md:table-cell">Size</TableHead>
                      <TableHead>Expiry</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((doc) => {
                      const config = categoryConfig[doc.category] ?? categoryConfig.other
                      const expired = isExpired(doc.expiryDate)
                      const expiring = isExpiringSoon(doc.expiryDate)
                      return (
                        <TableRow key={doc.id}>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <FileText className="size-4 text-muted-foreground shrink-0" />
                              <span className="text-sm font-medium truncate max-w-[150px]">{doc.name}</span>
                            </div>
                          </TableCell>
                          <TableCell className="hidden sm:table-cell text-sm">{doc.employeeName}</TableCell>
                          <TableCell>
                            <Badge className={cn('text-xs', config.color)}>
                              {doc.category.charAt(0).toUpperCase() + doc.category.slice(1)}
                            </Badge>
                          </TableCell>
                          <TableCell className="hidden md:table-cell text-sm text-muted-foreground">
                            {formatFileSize(doc.fileSize)}
                          </TableCell>
                          <TableCell>
                            {doc.expiryDate ? (
                              <span className={cn(
                                'text-sm',
                                expired ? 'text-rose-600 font-semibold' : expiring ? 'text-amber-600 font-medium' : 'text-muted-foreground'
                              )}>
                                {new Date(doc.expiryDate).toLocaleDateString()}
                              </span>
                            ) : (
                              <span className="text-muted-foreground text-sm">No expiry</span>
                            )}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1">
                              <Button variant="ghost" size="icon" className="size-7">
                                <Download className="size-3" />
                              </Button>
                              <Button variant="ghost" size="icon" className="size-7">
                                <Eye className="size-3" />
                              </Button>
                              <Button variant="ghost" size="icon" className="size-7 text-rose-600">
                                <Trash2 className="size-3" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Upload Dialog */}
      <Dialog open={showUpload} onOpenChange={setShowUpload}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Upload Document</DialogTitle>
            <DialogDescription>Upload a document for a staff member</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">Employee</label>
              <Input placeholder="Search employee..." />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Document Name</label>
              <Input placeholder="e.g., Employment Contract" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-sm font-medium">Category</label>
                <Select defaultValue="contract">
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="contract">Contract</SelectItem>
                    <SelectItem value="id">ID / Identity</SelectItem>
                    <SelectItem value="certificate">Certificate</SelectItem>
                    <SelectItem value="policy">Policy</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium">Expiry Date</label>
                <Input type="date" />
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">File</label>
              <div className="border-2 border-dashed rounded-lg p-6 text-center hover:border-sky-400 transition-colors cursor-pointer">
                <Upload className="size-8 text-muted-foreground mx-auto mb-2" />
                <p className="text-sm text-muted-foreground">Click to upload or drag and drop</p>
                <p className="text-xs text-muted-foreground mt-1">PDF, JPG, PNG up to 10MB</p>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowUpload(false)}>Cancel</Button>
            <Button className="bg-sky-600 hover:bg-sky-700" onClick={() => { setShowUpload(false); toast.success('Document uploaded') }}>Upload</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
