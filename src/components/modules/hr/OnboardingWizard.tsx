'use client'

import { useState, useMemo, useCallback } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { apiFetch } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog'
import {
  User, Briefcase, DollarSign, FileCheck,
  ChevronRight, ChevronLeft, Check, Loader2, Plus,
} from 'lucide-react'
import { formatNPR, cn } from '@/lib/utils'
import { usePropertyStore } from '@/lib/store'

// ─── Constants ──────────────────────────────────────────────────────────

const TOTAL_STEPS = 4

const STEP_CONFIG = [
  { label: 'Personal Info', icon: User },
  { label: 'Job Details', icon: Briefcase },
  { label: 'Compensation', icon: DollarSign },
  { label: 'Documents & Review', icon: FileCheck },
] as const

const GENDERS = ['Male', 'Female', 'Non-Binary', 'Prefer Not to Say'] as const

const ID_TYPES = [
  'Citizenship', 'Passport', 'PAN Card', 'Voter ID', 'Driving License',
  'Aadhaar Card', 'Other',
] as const

const DEPARTMENTS = [
  'Front Desk', 'Housekeeping', 'Food & Beverage', 'Kitchen',
  'Engineering', 'Security', 'Spa & Wellness', 'Events & Banquet',
  'Finance & Accounting', 'Human Resources', 'Sales & Marketing',
  'Revenue Management', 'IT', 'Administration',
] as const

const EMPLOYMENT_TYPES = [
  { value: 'full-time', label: 'Full-time' },
  { value: 'part-time', label: 'Part-time' },
  { value: 'contract', label: 'Contract' },
  { value: 'intern', label: 'Intern' },
] as const

const PAY_FREQUENCIES = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'bi-weekly', label: 'Bi-weekly' },
] as const

const NATIONALITIES = [
  'Nepali', 'Indian', 'Chinese', 'American', 'British', 'Japanese',
  'South Korean', 'German', 'French', 'Australian', 'Canadian',
  'Singaporean', 'Malaysian', 'Thai', 'Sri Lankan', 'Bangladeshi',
  'Pakistani', 'Emirati', 'Saudi', 'Dutch', 'Italian', 'Spanish',
  'Brazilian', 'Russian', 'Other',
] as const

const WORK_LOCATIONS = [
  'Main Building', 'Annex Building', 'Spa Wing', 'Pool Area',
  'Restaurant - Main', 'Restaurant - Rooftop', 'Banquet Hall',
  'Kitchen - Main', 'Kitchen - Prep', 'Front Office', 'Back Office',
] as const

const DOCUMENT_CHECKLIST = [
  { key: 'idProof', label: 'ID Proof' },
  { key: 'addressProof', label: 'Address Proof' },
  { key: 'educationCerts', label: 'Education Certificates' },
  { key: 'experienceLetters', label: 'Experience Letters' },
  { key: 'medicalCert', label: 'Medical Certificate' },
  { key: 'bankStatement', label: 'Bank Statement' },
] as const

// ─── Types ──────────────────────────────────────────────────────────────

interface PersonalInfo {
  firstName: string
  lastName: string
  email: string
  phone: string
  dateOfBirth: string
  gender: string
  address: string
  nationality: string
  idType: string
  idNumber: string
}

interface JobDetails {
  department: string
  position: string
  employmentType: string
  startDate: string
  probationPeriod: string
  reportsTo: string
  workLocation: string
}

interface Compensation {
  baseSalary: string
  payFrequency: string
  bankName: string
  bankAccountNumber: string
  pfNumber: string
  hra: string
  da: string
  transport: string
  medical: string
}

interface DocumentChecklist {
  idProof: boolean
  addressProof: boolean
  educationCerts: boolean
  experienceLetters: boolean
  medicalCert: boolean
  bankStatement: boolean
}

interface OnboardingForm {
  personal: PersonalInfo
  job: JobDetails
  compensation: Compensation
  documents: DocumentChecklist
}

// ─── Step Indicator ─────────────────────────────────────────────────────

function StepIndicatorBar({
  currentStep,
  completedSteps,
}: {
  currentStep: number
  completedSteps: Set<number>
}) {
  return (
    <div className="flex items-center justify-between w-full max-w-2xl mx-auto px-2">
      {STEP_CONFIG.map((step, idx) => {
        const stepNum = idx + 1
        const isCompleted = completedSteps.has(stepNum) || currentStep > stepNum
        const isCurrent = currentStep === stepNum
        const isUpcoming = stepNum > currentStep
        const Icon = step.icon

        return (
          <div key={stepNum} className="flex items-center flex-1 last:flex-none">
            <div className="flex flex-col items-center gap-1.5">
              <div
                className={cn(
                  'relative w-10 h-10 rounded-xl flex items-center justify-center transition-all duration-300',
                  isCurrent && 'bg-pink-500 text-white shadow-lg shadow-pink-500/25 ring-4 ring-pink-500/15',
                  isCompleted && !isCurrent && 'bg-emerald-500 text-white',
                  isUpcoming && 'bg-muted text-muted-foreground border-2 border-dashed border-muted-foreground/30',
                )}
              >
                {isCompleted && !isCurrent ? (
                  <Check className="w-5 h-5" strokeWidth={3} />
                ) : (
                  <Icon className="w-5 h-5" />
                )}
                <span
                  className={cn(
                    'absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center border-2 border-background',
                    isCurrent && 'bg-pink-500 text-white',
                    isCompleted && !isCurrent && 'bg-emerald-500 text-white',
                    isUpcoming && 'bg-muted text-muted-foreground',
                  )}
                >
                  {isCompleted && !isCurrent ? (
                    <Check className="w-3 h-3" strokeWidth={3} />
                  ) : (
                    stepNum
                  )}
                </span>
              </div>
              <span
                className={cn(
                  'text-[11px] font-semibold leading-tight',
                  isCurrent && 'text-pink-600 dark:text-pink-400',
                  isCompleted && !isCurrent && 'text-emerald-600 dark:text-emerald-400',
                  isUpcoming && 'text-muted-foreground',
                )}
              >
                {step.label}
              </span>
            </div>
            {idx < STEP_CONFIG.length - 1 && (
              <div className="flex-1 mx-2 mt-[-8px]">
                <div className="h-0.5 rounded-full transition-colors duration-500 relative">
                  <div className="absolute inset-0 bg-border rounded-full" />
                  <div
                    className={cn(
                      'absolute inset-y-0 left-0 rounded-full transition-all duration-500',
                      isCompleted ? 'w-full bg-emerald-500' : isCurrent ? 'w-1/2 bg-pink-500' : 'w-0 bg-transparent',
                    )}
                  />
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ─── Validation ─────────────────────────────────────────────────────────

function validateStep(step: number, form: OnboardingForm): string | null {
  switch (step) {
    case 1: {
      const p = form.personal
      if (!p.firstName.trim()) return 'First name is required'
      if (!p.lastName.trim()) return 'Last name is required'
      if (!p.email.trim()) return 'Email is required'
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) return 'Invalid email format'
      if (!p.phone.trim()) return 'Phone number is required'
      if (!p.gender) return 'Gender is required'
      if (!p.nationality) return 'Nationality is required'
      if (!p.idType) return 'ID type is required'
      if (!p.idNumber.trim()) return 'ID number is required'
      return null
    }
    case 2: {
      const j = form.job
      if (!j.department) return 'Department is required'
      if (!j.position.trim()) return 'Position is required'
      if (!j.employmentType) return 'Employment type is required'
      if (!j.startDate) return 'Start date is required'
      if (!j.workLocation) return 'Work location is required'
      return null
    }
    case 3: {
      const c = form.compensation
      if (!c.baseSalary || Number(c.baseSalary) <= 0) return 'Base salary is required'
      if (!c.payFrequency) return 'Pay frequency is required'
      if (!c.bankName.trim()) return 'Bank name is required'
      if (!c.bankAccountNumber.trim()) return 'Bank account number is required'
      return null
    }
    case 4:
      return null
    default:
      return null
  }
}

// ─── Step 1: Personal Info ──────────────────────────────────────────────

function PersonalInfoStep({
  data,
  onChange,
}: {
  data: PersonalInfo
  onChange: <K extends keyof PersonalInfo>(key: K, value: PersonalInfo[K]) => void
}) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-medium flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-pink-100 dark:bg-pink-900/40 flex items-center justify-center">
            <User className="w-3.5 h-3.5 text-pink-600 dark:text-pink-400" />
          </div>
          Personal Information
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label className="text-xs">First Name <span className="text-red-500">*</span></Label>
            <Input
              value={data.firstName}
              onChange={(e) => onChange('firstName', e.target.value)}
              placeholder="Enter first name"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Last Name <span className="text-red-500">*</span></Label>
            <Input
              value={data.lastName}
              onChange={(e) => onChange('lastName', e.target.value)}
              placeholder="Enter last name"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Email <span className="text-red-500">*</span></Label>
            <Input
              type="email"
              value={data.email}
              onChange={(e) => onChange('email', e.target.value)}
              placeholder="employee@hotel.com"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Phone <span className="text-red-500">*</span></Label>
            <Input
              type="tel"
              value={data.phone}
              onChange={(e) => onChange('phone', e.target.value)}
              placeholder="+977-9800000000"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Date of Birth</Label>
            <Input
              type="date"
              value={data.dateOfBirth}
              onChange={(e) => onChange('dateOfBirth', e.target.value)}
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Gender <span className="text-red-500">*</span></Label>
            <Select value={data.gender} onValueChange={(v) => onChange('gender', v)}>
              <SelectTrigger className="h-8 text-sm">
                <SelectValue placeholder="Select gender" />
              </SelectTrigger>
              <SelectContent>
                {GENDERS.map((g) => (
                  <SelectItem key={g} value={g}>{g}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-xs">Address</Label>
            <Input
              value={data.address}
              onChange={(e) => onChange('address', e.target.value)}
              placeholder="Street, City, State"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Nationality <span className="text-red-500">*</span></Label>
            <Select value={data.nationality} onValueChange={(v) => onChange('nationality', v)}>
              <SelectTrigger className="h-8 text-sm">
                <SelectValue placeholder="Select nationality" />
              </SelectTrigger>
              <SelectContent>
                {NATIONALITIES.map((n) => (
                  <SelectItem key={n} value={n}>{n}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">ID Type <span className="text-red-500">*</span></Label>
            <Select value={data.idType} onValueChange={(v) => onChange('idType', v)}>
              <SelectTrigger className="h-8 text-sm">
                <SelectValue placeholder="Select ID type" />
              </SelectTrigger>
              <SelectContent>
                {ID_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>{t}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">ID Number <span className="text-red-500">*</span></Label>
            <Input
              value={data.idNumber}
              onChange={(e) => onChange('idNumber', e.target.value)}
              placeholder="Enter ID number"
              className="h-8 text-sm"
            />
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Step 2: Job Details ────────────────────────────────────────────────

function JobDetailsStep({
  data,
  onChange,
}: {
  data: JobDetails
  onChange: <K extends keyof JobDetails>(key: K, value: JobDetails[K]) => void
}) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-medium flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-pink-100 dark:bg-pink-900/40 flex items-center justify-center">
            <Briefcase className="w-3.5 h-3.5 text-pink-600 dark:text-pink-400" />
          </div>
          Job Details
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Department <span className="text-red-500">*</span></Label>
            <Select value={data.department} onValueChange={(v) => onChange('department', v)}>
              <SelectTrigger className="h-8 text-sm">
                <SelectValue placeholder="Select department" />
              </SelectTrigger>
              <SelectContent>
                {DEPARTMENTS.map((d) => (
                  <SelectItem key={d} value={d}>{d}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Position <span className="text-red-500">*</span></Label>
            <Input
              value={data.position}
              onChange={(e) => onChange('position', e.target.value)}
              placeholder="e.g. Front Desk Agent"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Employment Type <span className="text-red-500">*</span></Label>
            <Select value={data.employmentType} onValueChange={(v) => onChange('employmentType', v)}>
              <SelectTrigger className="h-8 text-sm">
                <SelectValue placeholder="Select type" />
              </SelectTrigger>
              <SelectContent>
                {EMPLOYMENT_TYPES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Start Date <span className="text-red-500">*</span></Label>
            <Input
              type="date"
              value={data.startDate}
              onChange={(e) => onChange('startDate', e.target.value)}
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Probation Period (months)</Label>
            <Input
              type="number"
              min="0"
              max="24"
              value={data.probationPeriod}
              onChange={(e) => onChange('probationPeriod', e.target.value)}
              placeholder="6"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Reports To</Label>
            <Input
              value={data.reportsTo}
              onChange={(e) => onChange('reportsTo', e.target.value)}
              placeholder="Search employee name..."
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label className="text-xs">Work Location <span className="text-red-500">*</span></Label>
            <Select value={data.workLocation} onValueChange={(v) => onChange('workLocation', v)}>
              <SelectTrigger className="h-8 text-sm">
                <SelectValue placeholder="Select work location" />
              </SelectTrigger>
              <SelectContent>
                {WORK_LOCATIONS.map((l) => (
                  <SelectItem key={l} value={l}>{l}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Step 3: Compensation ───────────────────────────────────────────────

function CompensationStep({
  data,
  onChange,
  totalCompensation,
}: {
  data: Compensation
  onChange: <K extends keyof Compensation>(key: K, value: Compensation[K]) => void
  totalCompensation: number
}) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-medium flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-pink-100 dark:bg-pink-900/40 flex items-center justify-center">
            <DollarSign className="w-3.5 h-3.5 text-pink-600 dark:text-pink-400" />
          </div>
          Compensation & Banking
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Base Salary (NPR) <span className="text-red-500">*</span></Label>
            <Input
              type="number"
              min="0"
              value={data.baseSalary}
              onChange={(e) => onChange('baseSalary', e.target.value)}
              placeholder="0"
              className="h-8 text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Pay Frequency <span className="text-red-500">*</span></Label>
            <Select value={data.payFrequency} onValueChange={(v) => onChange('payFrequency', v)}>
              <SelectTrigger className="h-8 text-sm">
                <SelectValue placeholder="Select frequency" />
              </SelectTrigger>
              <SelectContent>
                {PAY_FREQUENCIES.map((f) => (
                  <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <Separator />

        <div className="space-y-3">
          <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Bank Details</Label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label className="text-xs">Bank Name <span className="text-red-500">*</span></Label>
              <Input
                value={data.bankName}
                onChange={(e) => onChange('bankName', e.target.value)}
                placeholder="e.g. Nepal Bank Ltd."
                className="h-8 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Bank Account Number <span className="text-red-500">*</span></Label>
              <Input
                value={data.bankAccountNumber}
                onChange={(e) => onChange('bankAccountNumber', e.target.value)}
                placeholder="Enter account number"
                className="h-8 text-sm"
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">PF Number</Label>
              <Input
                value={data.pfNumber}
                onChange={(e) => onChange('pfNumber', e.target.value)}
                placeholder="Provident Fund number (optional)"
                className="h-8 text-sm"
              />
            </div>
          </div>
        </div>

        <Separator />

        <div className="space-y-3">
          <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Allowances (NPR/month)</Label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label className="text-xs">HRA (House Rent Allowance)</Label>
              <Input
                type="number"
                min="0"
                value={data.hra}
                onChange={(e) => onChange('hra', e.target.value)}
                placeholder="0"
                className="h-8 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">DA (Dearness Allowance)</Label>
              <Input
                type="number"
                min="0"
                value={data.da}
                onChange={(e) => onChange('da', e.target.value)}
                placeholder="0"
                className="h-8 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Transport Allowance</Label>
              <Input
                type="number"
                min="0"
                value={data.transport}
                onChange={(e) => onChange('transport', e.target.value)}
                placeholder="0"
                className="h-8 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Medical Allowance</Label>
              <Input
                type="number"
                min="0"
                value={data.medical}
                onChange={(e) => onChange('medical', e.target.value)}
                placeholder="0"
                className="h-8 text-sm"
              />
            </div>
          </div>
        </div>

        <Separator />

        {/* Total Compensation */}
        <div className="flex items-center justify-between p-3 rounded-lg bg-pink-50 dark:bg-pink-900/20 border border-pink-200 dark:border-pink-800">
          <span className="text-xs font-semibold text-pink-700 dark:text-pink-300">Total Annual Compensation</span>
          <span className="text-lg font-bold text-pink-600 dark:text-pink-400">
            {formatNPR(totalCompensation)}
          </span>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Step 4: Documents & Review ─────────────────────────────────────────

function DocumentsReviewStep({
  documents,
  onDocumentChange,
  form,
  totalCompensation,
}: {
  documents: DocumentChecklist
  onDocumentChange: (key: keyof DocumentChecklist, checked: boolean) => void
  form: OnboardingForm
  totalCompensation: number
}) {
  const employmentTypeLabel = EMPLOYMENT_TYPES.find((t) => t.value === form.job.employmentType)?.label || form.job.employmentType
  const payFrequencyLabel = PAY_FREQUENCIES.find((f) => f.value === form.compensation.payFrequency)?.label || form.compensation.payFrequency

  return (
    <div className="space-y-4">
      {/* Document Checklist */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-pink-100 dark:bg-pink-900/40 flex items-center justify-center">
              <FileCheck className="w-3.5 h-3.5 text-pink-600 dark:text-pink-400" />
            </div>
            Document Checklist
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {DOCUMENT_CHECKLIST.map((doc) => (
              <label
                key={doc.key}
                className={cn(
                  'flex items-center gap-3 p-3 rounded-lg border transition-colors cursor-pointer',
                  documents[doc.key as keyof DocumentChecklist]
                    ? 'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800'
                    : 'bg-background border-border hover:border-pink-300 dark:hover:border-pink-700',
                )}
              >
                <Checkbox
                  checked={documents[doc.key as keyof DocumentChecklist]}
                  onCheckedChange={(checked) =>
                    onDocumentChange(doc.key as keyof DocumentChecklist, checked === true)
                  }
                />
                <span className="text-sm">{doc.label}</span>
                {documents[doc.key as keyof DocumentChecklist] && (
                  <Badge variant="secondary" className="ml-auto text-[10px] bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 border-0">
                    Received
                  </Badge>
                )}
              </label>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Review Section */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium">Review & Submit</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Personal Info Review */}
          <div>
            <div className="flex items-center gap-2 mb-2">
              <User className="w-3.5 h-3.5 text-pink-500" />
              <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Personal Information</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1.5 text-sm">
              <ReviewField label="Name" value={`${form.personal.firstName} ${form.personal.lastName}`} />
              <ReviewField label="Email" value={form.personal.email} />
              <ReviewField label="Phone" value={form.personal.phone} />
              <ReviewField label="DOB" value={form.personal.dateOfBirth || '—'} />
              <ReviewField label="Gender" value={form.personal.gender || '—'} />
              <ReviewField label="Nationality" value={form.personal.nationality || '—'} />
              <ReviewField label="ID Type" value={form.personal.idType || '—'} />
              <ReviewField label="ID Number" value={form.personal.idNumber || '—'} />
              <ReviewField label="Address" value={form.personal.address || '—'} />
            </div>
          </div>

          <Separator />

          {/* Job Details Review */}
          <div>
            <div className="flex items-center gap-2 mb-2">
              <Briefcase className="w-3.5 h-3.5 text-pink-500" />
              <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Job Details</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1.5 text-sm">
              <ReviewField label="Department" value={form.job.department || '—'} />
              <ReviewField label="Position" value={form.job.position} />
              <ReviewField label="Employment Type" value={employmentTypeLabel || '—'} />
              <ReviewField label="Start Date" value={form.job.startDate || '—'} />
              <ReviewField label="Probation" value={form.job.probationPeriod ? `${form.job.probationPeriod} months` : '—'} />
              <ReviewField label="Reports To" value={form.job.reportsTo || '—'} />
              <ReviewField label="Work Location" value={form.job.workLocation || '—'} />
            </div>
          </div>

          <Separator />

          {/* Compensation Review */}
          <div>
            <div className="flex items-center gap-2 mb-2">
              <DollarSign className="w-3.5 h-3.5 text-pink-500" />
              <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Compensation</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1.5 text-sm">
              <ReviewField label="Base Salary" value={formatNPR(Number(form.compensation.baseSalary) || 0)} />
              <ReviewField label="Pay Frequency" value={payFrequencyLabel || '—'} />
              <ReviewField label="HRA" value={formatNPR(Number(form.compensation.hra) || 0)} />
              <ReviewField label="DA" value={formatNPR(Number(form.compensation.da) || 0)} />
              <ReviewField label="Transport" value={formatNPR(Number(form.compensation.transport) || 0)} />
              <ReviewField label="Medical" value={formatNPR(Number(form.compensation.medical) || 0)} />
              <ReviewField label="Bank" value={form.compensation.bankName || '—'} />
              <ReviewField label="Account No." value={form.compensation.bankAccountNumber || '—'} />
              <ReviewField label="PF Number" value={form.compensation.pfNumber || '—'} />
            </div>
            <div className="mt-3 p-3 rounded-lg bg-pink-50 dark:bg-pink-900/20 border border-pink-200 dark:border-pink-800 flex items-center justify-between">
              <span className="text-xs font-semibold text-pink-700 dark:text-pink-300">Total Annual Compensation</span>
              <span className="text-lg font-bold text-pink-600 dark:text-pink-400">{formatNPR(totalCompensation)}</span>
            </div>
          </div>

          <Separator />

          {/* Documents Review */}
          <div>
            <div className="flex items-center gap-2 mb-2">
              <FileCheck className="w-3.5 h-3.5 text-pink-500" />
              <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Documents Submitted</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {DOCUMENT_CHECKLIST.map((doc) => {
                const received = documents[doc.key as keyof DocumentChecklist]
                return (
                  <Badge
                    key={doc.key}
                    variant={received ? 'default' : 'outline'}
                    className={cn(
                      'text-xs',
                      received
                        ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 border-0'
                        : 'text-muted-foreground',
                    )}
                  >
                    {received && <Check className="w-3 h-3 mr-1" />}
                    {doc.label}
                  </Badge>
                )
              })}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function ReviewField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span className="text-xs text-muted-foreground">{label}</span>
      <p className="font-medium truncate" title={value}>{value}</p>
    </div>
  )
}

// ─── Main Wizard ────────────────────────────────────────────────────────

interface OnboardingWizardProps {
  onComplete?: () => void
  onCancel?: () => void
}

const initialForm: OnboardingForm = {
  personal: {
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    dateOfBirth: '',
    gender: '',
    address: '',
    nationality: '',
    idType: '',
    idNumber: '',
  },
  job: {
    department: '',
    position: '',
    employmentType: '',
    startDate: '',
    probationPeriod: '6',
    reportsTo: '',
    workLocation: '',
  },
  compensation: {
    baseSalary: '',
    payFrequency: 'monthly',
    bankName: '',
    bankAccountNumber: '',
    pfNumber: '',
    hra: '',
    da: '',
    transport: '',
    medical: '',
  },
  documents: {
    idProof: false,
    addressProof: false,
    educationCerts: false,
    experienceLetters: false,
    medicalCert: false,
    bankStatement: false,
  },
}

export function OnboardingWizard({ onComplete, onCancel }: OnboardingWizardProps) {
  const activeProperty = usePropertyStore(s => s.activeProperty)
  const pid = activeProperty?.id
  const [currentStep, setCurrentStep] = useState(1)
  const [completedSteps, setCompletedSteps] = useState<Set<number>>(new Set())
  const [validationError, setValidationError] = useState<string | null>(null)
  const [form, setForm] = useState<OnboardingForm>(initialForm)
  const [showSuccessDialog, setShowSuccessDialog] = useState(false)

  const queryClient = useQueryClient()

  // ─── Total Compensation ─────────────────────────────────────

  const totalCompensation = useMemo(() => {
    const base = Number(form.compensation.baseSalary) || 0
    const hra = Number(form.compensation.hra) || 0
    const da = Number(form.compensation.da) || 0
    const transport = Number(form.compensation.transport) || 0
    const medical = Number(form.compensation.medical) || 0
    const monthlyTotal = base + hra + da + transport + medical
    // Annual = monthly * 12
    return monthlyTotal * 12
  }, [form.compensation])

  // ─── Form updaters ──────────────────────────────────────────

  const updatePersonal = useCallback(<K extends keyof PersonalInfo>(key: K, value: PersonalInfo[K]) => {
    setForm((prev) => ({ ...prev, personal: { ...prev.personal, [key]: value } }))
    setValidationError(null)
  }, [])

  const updateJob = useCallback(<K extends keyof JobDetails>(key: K, value: JobDetails[K]) => {
    setForm((prev) => ({ ...prev, job: { ...prev.job, [key]: value } }))
    setValidationError(null)
  }, [])

  const updateCompensation = useCallback(<K extends keyof Compensation>(key: K, value: Compensation[K]) => {
    setForm((prev) => ({ ...prev, compensation: { ...prev.compensation, [key]: value } }))
    setValidationError(null)
  }, [])

  const updateDocument = useCallback((key: keyof DocumentChecklist, checked: boolean) => {
    setForm((prev) => ({ ...prev, documents: { ...prev.documents, [key]: checked } }))
  }, [])

  // ─── Navigation ─────────────────────────────────────────────

  const handleNext = useCallback(() => {
    const error = validateStep(currentStep, form)
    if (error) {
      setValidationError(error)
      toast.error(error)
      return
    }
    setValidationError(null)
    setCompletedSteps((prev) => new Set(prev).add(currentStep))
    setCurrentStep((prev) => Math.min(prev + 1, TOTAL_STEPS))
  }, [currentStep, form])

  const handleBack = useCallback(() => {
    setValidationError(null)
    setCurrentStep((prev) => Math.max(prev - 1, 1))
  }, [])

  // ─── Submit mutation ────────────────────────────────────────

  const submitMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        firstName: form.personal.firstName,
        lastName: form.personal.lastName,
        email: form.personal.email,
        phone: form.personal.phone,
        dateOfBirth: form.personal.dateOfBirth || null,
        gender: form.personal.gender,
        address: form.personal.address || null,
        nationality: form.personal.nationality,
        idType: form.personal.idType,
        idNumber: form.personal.idNumber,
        department: form.job.department,
        position: form.job.position,
        employmentType: form.job.employmentType,
        startDate: form.job.startDate,
        probationPeriod: Number(form.job.probationPeriod) || 0,
        reportsTo: form.job.reportsTo || null,
        workLocation: form.job.workLocation,
        baseSalary: Number(form.compensation.baseSalary) || 0,
        payFrequency: form.compensation.payFrequency,
        bankName: form.compensation.bankName,
        bankAccountNumber: form.compensation.bankAccountNumber,
        pfNumber: form.compensation.pfNumber || null,
        allowances: {
          hra: Number(form.compensation.hra) || 0,
          da: Number(form.compensation.da) || 0,
          transport: Number(form.compensation.transport) || 0,
          medical: Number(form.compensation.medical) || 0,
        },
        totalCompensation,
        documents: form.documents,
      }
      return apiFetch('/api/employees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    },
    onSuccess: () => {
      toast.success('Employee onboarded successfully!')
      queryClient.invalidateQueries({ queryKey: ['employees', pid] })
      setShowSuccessDialog(true)
    },
    onError: (error: Error) => {
      toast.error(error.message || 'Failed to onboard employee')
    },
  })

  const handleSubmit = useCallback(() => {
    const error = validateStep(currentStep, form)
    if (error) {
      setValidationError(error)
      toast.error(error)
      return
    }
    submitMutation.mutate()
  }, [currentStep, form, submitMutation])

  const handleDialogClose = useCallback(() => {
    setShowSuccessDialog(false)
    if (onComplete) onComplete()
  }, [onComplete])

  // ─── Render ─────────────────────────────────────────────────

  return (
    <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4 md:p-6 overflow-y-auto">
      {/* Step Indicator */}
      <Card className="shrink-0">
        <CardContent className="py-4">
          <StepIndicatorBar currentStep={currentStep} completedSteps={completedSteps} />
        </CardContent>
      </Card>

      {/* Validation Error Banner */}
      {validationError && (
        <div className="shrink-0 px-4 py-2 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
          {validationError}
        </div>
      )}

      {/* Step Content — shrink-0: in the scrolling wizard column a
          shrinkable child gets SQUEEZED when a step is taller than the
          viewport, and its fields end up UNDER the sticky nav bar
          below. Natural height keeps the whole step reachable by
          scrolling (the sticky bar unpins at the flow end). */}
      <div className="shrink-0">
        {currentStep === 1 && (
          <PersonalInfoStep data={form.personal} onChange={updatePersonal} />
        )}
        {currentStep === 2 && (
          <JobDetailsStep data={form.job} onChange={updateJob} />
        )}
        {currentStep === 3 && (
          <CompensationStep
            data={form.compensation}
            onChange={updateCompensation}
            totalCompensation={totalCompensation}
          />
        )}
        {currentStep === 4 && (
          <DocumentsReviewStep
            documents={form.documents}
            onDocumentChange={updateDocument}
            form={form}
            totalCompensation={totalCompensation}
          />
        )}
      </div>

      {/* Navigation Footer */}
      <div className="shrink-0 sticky bottom-0 z-10 border-t bg-card/95 backdrop-blur-sm p-3 shadow-[0_-1px_3px_rgba(0,0,0,0.05)]">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <div>
            {currentStep > 1 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleBack}
                className="h-7 text-xs gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Back
              </Button>
            ) : onCancel ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onCancel}
                className="h-7 text-xs text-muted-foreground"
              >
                Cancel
              </Button>
            ) : null}
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground font-medium hidden sm:inline">
              Step {currentStep} of {TOTAL_STEPS}
            </span>

            {currentStep < TOTAL_STEPS && (
              <Button
                type="button"
                size="sm"
                onClick={handleNext}
                className="h-7 text-xs gap-1 bg-pink-500 hover:bg-pink-600 text-white"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </Button>
            )}

            {currentStep === TOTAL_STEPS && (
              <Button
                type="button"
                size="sm"
                onClick={handleSubmit}
                disabled={submitMutation.isPending}
                className="h-7 text-xs gap-1 bg-emerald-500 hover:bg-emerald-600 text-white"
              >
                {submitMutation.isPending ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Submitting...
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Submit Onboarding
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Success Dialog */}
      <Dialog open={showSuccessDialog} onOpenChange={setShowSuccessDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-full bg-emerald-100 dark:bg-emerald-900/40 flex items-center justify-center">
                <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              Employee Onboarded
            </DialogTitle>
            <DialogDescription className="sr-only">Employee onboarding completed successfully</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">
                {form.personal.firstName} {form.personal.lastName}
              </span>{' '}
              has been successfully onboarded to the {form.job.department} department as {form.job.position}.
            </p>
            <div className="flex items-center justify-between p-3 rounded-lg bg-muted">
              <span className="text-xs text-muted-foreground">Employee ID will be assigned</span>
              <Badge variant="secondary" className="text-xs bg-pink-100 dark:bg-pink-900/40 text-pink-700 dark:text-pink-300 border-0">
                Pending
              </Badge>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={handleDialogClose}
            >
              Close
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-7 text-xs gap-1 bg-pink-500 hover:bg-pink-600 text-white"
              onClick={() => {
                setShowSuccessDialog(false)
                setForm(initialForm)
                setCurrentStep(1)
                setCompletedSteps(new Set())
                setValidationError(null)
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              Onboard Another
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
