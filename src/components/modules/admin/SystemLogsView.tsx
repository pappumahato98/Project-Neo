'use client'

import { useState, useEffect, useRef } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Terminal, Filter, Search, Download, ArrowDown, Pause, Play,
  AlertTriangle, AlertCircle, Info, Bug, Clock,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { NoResultsState } from '@/components/shared/states'

type LogLevel = 'ERROR' | 'WARN' | 'INFO' | 'DEBUG'

interface LogEntry {
  timestamp: string; level: LogLevel; module: string; message: string; stackTrace?: string
}

const LEVEL_COLORS: Record<LogLevel, { text: string; bg: string; icon: typeof Info }> = {
  ERROR: { text: 'text-red-600', bg: 'bg-red-100 dark:bg-red-900/30', icon: AlertCircle },
  WARN: { text: 'text-amber-600', bg: 'bg-amber-100 dark:bg-amber-900/30', icon: AlertTriangle },
  INFO: { text: 'text-sky-600', bg: 'bg-sky-100 dark:bg-sky-900/30', icon: Info },
  DEBUG: { text: 'text-slate-500', bg: 'bg-slate-100 dark:bg-slate-900/30', icon: Bug },
}

const MODULES = ['System', 'Auth', 'API', 'Database', 'Cache', 'FrontDesk', 'POS', 'Housekeeping', 'Accounting', 'HR']

// Generate simulated log entries
function generateLogEntry(): LogEntry {
  const levels: LogLevel[] = ['INFO', 'INFO', 'INFO', 'WARN', 'ERROR', 'DEBUG', 'DEBUG']
  const messages: Record<LogLevel, string[]> = {
    ERROR: ['Database connection timeout', 'Failed to process payment', 'Authentication service unavailable', 'Cache invalidation failed'],
    WARN: ['Slow query detected (>500ms)', 'API rate limit approaching', 'Memory usage above 80%', 'Stale cache entry served'],
    INFO: ['Request processed successfully', 'User login successful', 'Reservation created', 'Cache entry refreshed', 'Backup completed', 'Session token refreshed'],
    DEBUG: ['SQL query executed', 'Cache hit', 'Request headers parsed', 'Response serialized'],
  }
  const level = levels[Math.floor(Math.random() * levels.length)]
  const mod = MODULES[Math.floor(Math.random() * MODULES.length)]
  const msg = messages[level][Math.floor(Math.random() * messages[level].length)]
  return { timestamp: new Date().toISOString(), level, module: mod, message: msg, stackTrace: level === 'ERROR' ? 'at processRequest (server.ts:142)\nat handleRoute (router.ts:89)\nat execute (handler.ts:55)' : undefined }
}

const INITIAL_LOGS: LogEntry[] = Array.from({ length: 50 }, () => generateLogEntry())

export function SystemLogsView() {
  const [logs, setLogs] = useState<LogEntry[]>(INITIAL_LOGS)
  const [autoScroll, setAutoScroll] = useState(true)
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [levelFilter, setLevelFilter] = useState<LogLevel | 'ALL'>('ALL')
  const [moduleFilter, setModuleFilter] = useState<string>('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!autoRefresh) return
    const interval = setInterval(() => {
      setLogs(prev => [...prev.slice(-200), generateLogEntry()])
    }, 2000)
    return () => clearInterval(interval)
  }, [autoRefresh])

  useEffect(() => {
    if (autoScroll && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [logs, autoScroll])

  const filteredLogs = logs.filter(log => {
    if (levelFilter !== 'ALL' && log.level !== levelFilter) return false
    if (moduleFilter !== 'ALL' && log.module !== moduleFilter) return false
    if (searchQuery && !log.message.toLowerCase().includes(searchQuery.toLowerCase()) && !log.module.toLowerCase().includes(searchQuery.toLowerCase())) return false
    return true
  })

  const levelCounts = { ERROR: logs.filter(l => l.level === 'ERROR').length, WARN: logs.filter(l => l.level === 'WARN').length, INFO: logs.filter(l => l.level === 'INFO').length, DEBUG: logs.filter(l => l.level === 'DEBUG').length }

  const handleExport = () => {
    const content = filteredLogs.map(l => `[${l.timestamp}] [${l.level}] [${l.module}] ${l.message}${l.stackTrace ? '\n' + l.stackTrace : ''}`).join('\n')
    const blob = new Blob([content], { type: 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `system-logs-${new Date().toISOString().split('T')[0]}.txt`; a.click()
    URL.revokeObjectURL(url)
    toast.success('Logs exported')
  }

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-900/30">
            <Terminal className="size-5 text-slate-600" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">System Logs</h1>
            <p className="text-sm text-muted-foreground">Real-time application log viewer</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setAutoRefresh(!autoRefresh)}>
            {autoRefresh ? <Pause className="mr-1 size-3" /> : <Play className="mr-1 size-3" />}
            {autoRefresh ? 'Pause' : 'Live'}
          </Button>
          <Button variant="outline" size="sm" onClick={handleExport}>
            <Download className="mr-1 size-3" /> Export
          </Button>
        </div>
      </div>

      {/* Level Counts */}
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
        {(['ERROR', 'WARN', 'INFO', 'DEBUG'] as LogLevel[]).map(level => {
          const lc = LEVEL_COLORS[level]
          return (
            <Card key={level} className="cursor-pointer" onClick={() => setLevelFilter(levelFilter === level ? 'ALL' : level)}>
              <CardContent className={cn('p-3', levelFilter === level && 'ring-2 ring-offset-1', level === 'ERROR' && 'ring-red-400', level === 'WARN' && 'ring-amber-400', level === 'INFO' && 'ring-sky-400', level === 'DEBUG' && 'ring-slate-400')}>
                <div className="flex items-center gap-2">
                  <lc.icon className={cn('size-4', lc.text)} />
                  <div>
                    <p className="text-xs text-muted-foreground">{level}</p>
                    <p className={cn('text-lg font-bold', lc.text)}>{levelCounts[level]}</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          )
        })}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="Search logs..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)} className="pl-9" />
        </div>
        <Select value={levelFilter} onValueChange={v => setLevelFilter(v as LogLevel | 'ALL')}>
          <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Levels</SelectItem>
            <SelectItem value="ERROR">ERROR</SelectItem>
            <SelectItem value="WARN">WARN</SelectItem>
            <SelectItem value="INFO">INFO</SelectItem>
            <SelectItem value="DEBUG">DEBUG</SelectItem>
          </SelectContent>
        </Select>
        <Select value={moduleFilter} onValueChange={setModuleFilter}>
          <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All Modules</SelectItem>
            {MODULES.map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Switch checked={autoScroll} onCheckedChange={setAutoScroll} />
          Auto-scroll
        </div>
      </div>

      {/* Log Viewer */}
      <Card>
        <CardContent className="p-0">
          {filteredLogs.length === 0 ? (
            <NoResultsState
              query={searchQuery || undefined}
              searchLabel="logs"
              filterNote={[
                levelFilter !== 'ALL' ? `Level: ${levelFilter}` : null,
                moduleFilter !== 'ALL' ? `Module: ${moduleFilter}` : null,
              ].filter(Boolean).join(' · ') || undefined}
              onClear={() => {
                setSearchQuery('')
                setLevelFilter('ALL')
                setModuleFilter('ALL')
              }}
              className="p-8"
            />
          ) : (
            <div ref={scrollRef} className="max-h-[500px] overflow-y-auto bg-slate-950 rounded-lg">
              <div className="p-2 font-mono text-xs">
                {filteredLogs.map((log, i) => {
                  const lc = LEVEL_COLORS[log.level]
                  return (
                    <div key={i} className={cn('flex items-start gap-2 py-1 px-2 rounded hover:bg-slate-800/50', log.level === 'ERROR' && 'bg-red-950/30')}>
                      <span className="shrink-0 text-slate-500">{new Date(log.timestamp).toLocaleTimeString('en', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                      <Badge className={cn('shrink-0 text-[9px] h-4', lc.bg, lc.text, 'border-0')}>
                        {log.level.padEnd(5)}
                      </Badge>
                      <span className="shrink-0 text-slate-400">[{log.module}]</span>
                      <span className={cn('flex-1', lc.text)}>{log.message}</span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
