#!/usr/bin/env node
/* ─────────────────────────────────────────────────────────────────────────────
 * SEVEN BORDER RULES — PROJECT-WIDE QUANTITATIVE AUDIT
 * =====================================================
 * Run: node scripts/border-audit.cjs        (or: bun scripts/border-audit.cjs)
 * Exit: 0 = PASS (no violations) · 1 = FAIL (violations printed)
 *
 * The rules (established in commits 0edf60b + 6133720, enforced here):
 *   R1 SPACE       groups separate by space (24px), never by divider lines
 *   R2 SURFACE     cards/groups separate by surface (bg over page), not outline
 *   R3 ONE DIVIDER per level — a container stroke over divide-y is a double
 *                  boundary; the Card primitive is borderless
 *   R4 6–8%        line strength: --border token (light 0.922/0.985 = 6.4%,
 *                  dark 8% white); row lines border-border/80; no raw
 *                  white/black/palette line colors without a state cue
 *   R5 INSET       row dividers start exactly at the text label, past the
 *                  leading element — every distinct inset was hand-verified
 *                  against its row's geometry (leading + gap + row padding);
 *                  icon-less rows keep full-width separators
 *   R6 TABLES      horizontal row lines only — zero vertical column borders,
 *                  no per-cell shadows (they draw vertical seams). State
 *                  accent bars on rows (border-l-4 amber) are R7 signals,
 *                  not column lines.
 *   R7 STATE       border is a signal, not decoration: state/selection
 *                  borders stay and MUST render (a color without width is
 *                  dead post-borderless Card); dead hover:border-* classes go
 *   +1 INPUTS      input outlines kept, ≥3:1 against the card surface
 *                  (WCAG contrast computed on linear sRGB luminance)
 *
 * VERIFIED INSET GEOMETRY TABLE (R5) — ml-N = label x-position of its rows:
 *    ml-5  = 20px  size-3 icon + gap-2 (RoomDetailDrawer guest rows);
 *                  h-3.5 icon + gap-1.5 (NewReservationPage dt rows)
 *    ml-6  = 24px  size-4 icon + gap-2 (SystemConfig action rows)
 *    ml-7  = 28px  size-4 icon + gap-3 (NepalStandardsTab InfoRow)
 *    ml-10 = 40px  px-3 + checkbox size-4 + gap-3 (TaskBoard checklist);
 *                  px-4 + h-4 icon + gap-2 (Campaigns segments)
 *    ml-11 = 44px  size-8 icon + gap-3 (SettingsModule, SettingsDialog,
 *                  Dashboard reservations, Inspection checklist);
 *                  px-3 + h-6 icon + gap-2 (Loyalty activity)
 *    ml-12 = 48px  size-9 icon + gap-3 (Profile InfoRow);
 *                  px-3 + h-7 badge + gap-2 (Loyalty leaderboard)
 *    ml-14 = 56px  px-3 + size-8 + gap-3 (POS Settings configs)
 *    ml-16 = 64px  px-4 + size-9 + gap-3 (TaxConfig rows)
 *    ml-18 = 72px  p-4 + size-10 avatar + gap-4 (StaffDirectory rows)
 *    ml-20 = 80px  px-4 + h-2 dot + gap-3 + h-8 icon + gap-3 (Profile notifs)
 * A separator with an inset NOT in its file's verified map (or in a file with
 * no map) is flagged — adding a separator requires computing its row's label
 * position and registering it here.
 *
 * Scanned: every .tsx under src/components + src/app (className string
 * literals; ternary/cn chains resolved through the enclosing className
 * expression with per-line conditionality) + globals.css tokens + the ui/
 * primitives (asserted as the wiring). Excluded: src/components/ui/** (the
 * primitives themselves — asserted separately), *.backup, print-only
 * components (BillPrint — thermal receipt medium, monochrome ink by design).
 *
 * Allowed by design (counted, not flagged):
 *   - state borders: any palette border-color paired WITH a width, including
 *     conditional ones (isSelected && 'border-amber-400 …') — border is state
 *   - Button variant="outline": the primitive supplies the border width, so
 *     hover:border-* on an outline Button is alive
 *   - border-2 + border-transparent hover-reveal slots (FinancialReports)
 *   - spinner arcs (animate-spin rounded-full border-2 border-white …)
 *   - status config triads (bg-X / text-X / border-X of one family)
 *   - sticky-column separators in calendar grids (border-r + sticky):
 *     the boundary between a frozen label column and the scrollable grid is
 *     structural, not a table column line
 *   - event/status accent markers (border-l-4, border-l-[3px] …)
 *   - dialog action-bar border-top in globals.css: content/footer LEVEL
 *     boundary drawn once with the --border token
 *   - Card className template literals with interpolation (${config.border}):
 *     config-driven state colors, resolved by the R4 config-triad allowance
 * ────────────────────────────────────────────────────────────────────────── */
'use strict'

const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const SCAN_ROOTS = ['src/components', 'src/app']
const EXCLUDE_DIRS = [path.join('src', 'components', 'ui')]
const EXCLUDE_FILES = ['BillPrint.tsx']
const EXCLUDE_SUFFIX = ['.backup']

// R5 — per-file verified insets (see the geometry table above)
const VERIFIED_INSETS = {
  'src/components/modules/settings/SettingsModule.tsx': [11],
  'src/components/modules/settings/NepalStandardsTab.tsx': [7],
  'src/components/shared/SettingsDialog.tsx': [11],
  'src/components/modules/dashboard/DashboardModule.tsx': [11],
  'src/components/modules/front-desk/NewReservationPage.tsx': [5, 11],
  'src/components/modules/housekeeping/InspectionView.tsx': [11],
  'src/components/modules/housekeeping/TaskBoardView.tsx': [10],
  'src/components/modules/profile/ProfileModule.tsx': [12, 20],
  'src/components/modules/pos/SettingsView.tsx': [14],
  'src/components/modules/pos/TaxConfigView.tsx': [16],
  'src/components/modules/admin/SystemConfigView.tsx': [6],
  'src/components/modules/crm/LoyaltyView.tsx': [11, 12],
  'src/components/modules/crm/CampaignsView.tsx': [10],
  'src/components/modules/staff/StaffDirectoryView.tsx': [18],
  'src/components/modules/rooms/RoomDetailDrawer.tsx': [5],
}

// ── palette classification ───────────────────────────────────────────────────
const STATE_FAMILIES = [
  'rose', 'red', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal', 'cyan',
  'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'orange',
  'primary', 'secondary', 'destructive', 'accent',
]
const RAW_FAMILIES = ['zinc', 'gray', 'slate', 'neutral', 'stone', 'white', 'black']
const TOKEN_FAMILIES = ['border', 'input', 'ring', 'background', 'foreground', 'card', 'popover', 'muted']

const stripModifiers = (s) => s.replace(/\b(active|after|any|checked|dark|disabled|focus|focus-visible|first|group-hover|hover|last|md|lg|sm|xl|2xl|print|read-only|required|target|visited):/g, '')

function classNamesIn(str) {
  return stripModifiers(str).split(/[\s"']+/).filter(Boolean)
}

// border-amber-200/50 → amber · border-l-emerald-400 → emerald · border-border/80 → border
const familyOf = (tok) => tok.replace(/^border-[xytrbl]-/, '').replace(/^border-/, '').split('/')[0].split('-')[0]

const isWidthToken = (tok) =>
  /^border(-(\[[^\]]+\]|[0-9]+))?$/.test(tok) ||
  /^border-[xytrbl](-(\[[^\]]+\]|[0-9]+))?$/.test(tok)
const isExplicitNone = (tok) => tok === 'border-0' || tok === 'border-none' || tok === 'border-transparent'
const isStateColorToken = (tok) => /^border-[a-z][a-z0-9/-]*$/.test(tok) && STATE_FAMILIES.includes(familyOf(tok))
const isRawColorToken = (tok) => /^border-[a-z][a-z0-9/-]*$/.test(tok) && RAW_FAMILIES.includes(familyOf(tok))
const isTokenColorToken = (tok) => /^border-[a-z][a-z0-9/-]*$/.test(tok) && TOKEN_FAMILIES.includes(familyOf(tok))

function classifyString(str) {
  const toks = classNamesIn(str)
  return {
    width: toks.some(isWidthToken) && !toks.every((t) => isExplicitNone(t)),
    explicitNone: toks.some(isExplicitNone),
    stateColors: toks.filter(isStateColorToken),
    rawColors: toks.filter(isRawColorToken),
    tokenColors: toks.filter(isTokenColorToken),
    divide: toks.filter((t) => /^divide-(x|y)$/.test(t)),
    vertical: toks.filter((t) => /^border-[lrx](-(\[[^\]]+\]|[0-9]+))?$/.test(t) || t === 'divide-x'),
    sticky: /\bsticky\b/.test(str),
    hoverBorder: /hover:border-/.test(str),
    toks,
  }
}

// conditionality of a string literal: does the LINE PREFIX (before the string
// starts) carry a ternary/&& — utility-class colons (hover:…) inside the
// string itself must not count
function lineConditional(lines, lineNo, text) {
  const lineText = lines[lineNo - 1] || ''
  const idx = lineText.indexOf(text.slice(0, 24))
  const prefix = idx >= 0 ? lineText.slice(0, idx) : lineText
  return /&&|\?|:\s*$/.test(prefix) || /\?\s*$/.test(prefix)
}

// ── file collection ─────────────────────────────────────────────────────────
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '.git') continue
      walk(p, out)
    } else if (e.name.endsWith('.tsx') && !EXCLUDE_SUFFIX.some((s) => e.name.endsWith(s)) && !EXCLUDE_FILES.includes(e.name)) {
      out.push(p)
    }
  }
  return out
}

const files = []
for (const root of SCAN_ROOTS) {
  const abs = path.join(ROOT, root)
  if (!fs.existsSync(abs)) continue
  for (const f of walk(abs)) {
    const rel = path.relative(ROOT, f)
    if (EXCLUDE_DIRS.some((d) => rel.startsWith(d + path.sep))) continue
    files.push(f)
  }
}

const stringsOf = (src) => {
  const out = []
  const re = /(['"])((?:\\.|(?!\1)[^\\\n])*)\1/g
  let m
  while ((m = re.exec(src)) !== null) {
    const text = m[2]
    if (text.length < 6) continue
    if (!/(border|divide|Separator|sticky)/.test(text)) continue
    out.push({ index: m.index, line: src.slice(0, m.index).split('\n').length, text })
  }
  return out
}

const fileData = files.map((f) => {
  const src = fs.readFileSync(f, 'utf8')
  return { file: f, rel: path.relative(ROOT, f), src, lines: src.split('\n'), strings: stringsOf(src) }
})

const V = []
const M = {}
const push = (rule, rel, line, detail) => V.push({ rule, where: `${rel}:${line}`, detail })

// ════════════════════════════════════════════════════════════════════════════
// PRIMITIVES — the wiring (comments stripped so rule text in code notes
// cannot satisfy or trip an assertion)
// ════════════════════════════════════════════════════════════════════════════
const read = (p) => {
  const abs = path.join(ROOT, p)
  return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null
}
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')

const primitives = []
const assertPrim = (name, ok, detail) => {
  primitives.push({ name, ok: !!ok })
  if (!ok) V.push({ rule: 'PRIM', where: name, detail })
}

const cardSrc = stripComments(read('src/components/ui/card.tsx') || '')
const cardBase = (cardSrc.match(/"bg-card[^"]*"/) || [''])[0]
assertPrim('ui/card.tsx — Card borderless (no border width in base classes)', !/border/.test(cardBase), 'Card base classes must not contain a border width')
assertPrim('ui/card.tsx — surface + shadow separation', /shadow-sm/.test(cardSrc), 'Card must separate by surface (shadow-sm)')

const tableSrc = stripComments(read('src/components/ui/table.tsx') || '')
assertPrim('ui/table.tsx — TableRow horizontal line only (border-b border-border/80)', /border-b border-border\/80/.test(tableSrc) && !/border-[lrx]/.test(tableSrc), 'TableRow must draw border-b border-border/80 and no vertical lines')
assertPrim('ui/table.tsx — border-separate hairline rendering', /border-separate border-spacing-0/.test(tableSrc), 'Table must use border-separate border-spacing-0')
// Scoped to the TableHead component block: per-CELL shadows bleed sideways
// across the border-separate cell boundaries and draw vertical seams. The
// Table wrapper's scroll-affordance edge overlays (container-level inset
// shadows, not per-cell) are allowed by design.
const tableHeadSrc = (tableSrc.match(/function TableHead\b[\s\S]*?\n\}/) || [''])[0]
assertPrim('ui/table.tsx — TableHead shadow removed (no vertical seams)', tableHeadSrc.length > 0 && !/shadow/.test(tableHeadSrc), 'TableHead must not carry a shadow (per-cell shadows draw vertical seams)')

const inputSrc = stripComments(read('src/components/ui/input.tsx') || '')
assertPrim('ui/input.tsx — border-input outline kept', /border-input/.test(inputSrc), 'Input must keep border-input')
assertPrim('ui/input.tsx — focus-visible ring', /focus-visible:ring/.test(inputSrc), 'Input must keep focus-visible ring')

const buttonSrc = stripComments(read('src/components/ui/button.tsx') || '')
assertPrim('ui/button.tsx — outline variant supplies the border width', /outline:[^}]*\bborder\b/.test(buttonSrc), 'Button outline variant must carry a border width')

const globals = read('src/app/globals.css') || ''
const footerBorders = (globals.match(/border-top:\s*1px solid var\(--border\)/g) || []).length
assertPrim('globals.css — dialog action-bar top rules use var(--border)', footerBorders >= 3, `expected >=3 token border-top rules, found ${footerBorders}`)

// ════════════════════════════════════════════════════════════════════════════
// R4 + INPUTS — colorimetry from the actual tokens (linear sRGB luminance)
// ════════════════════════════════════════════════════════════════════════════
function parseOkLch(tok) {
  const m = tok.match(/oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.%]+))?\s*\)/)
  if (!m) return null
  let a = m[4] === undefined ? 1 : m[4]
  if (typeof a === 'string' && a.endsWith('%')) a = parseFloat(a) / 100
  return { L: parseFloat(m[1]), C: parseFloat(m[2]), H: parseFloat(m[3]), a: parseFloat(a) }
}
function oklchToLinear({ L, C, H }) {
  const h = (H * Math.PI) / 180
  const a = C, b = C * Math.tan(h)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}
const relLum = (lin) => Math.min(1, Math.max(0, 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]))
const contrast = (fg, bg) => {
  const l1 = relLum(oklchToLinear(fg)), l2 = relLum(oklchToLinear(bg))
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}
function cssBlock(selectorRe) {
  const m = globals.match(selectorRe)
  if (!m) return ''
  const start = m.index + m[0].length
  let depth = 1, i = start
  while (depth > 0 && i < globals.length) {
    if (globals[i] === '{') depth++
    else if (globals[i] === '}') depth--
    i++
  }
  return globals.slice(start, i - 1)
}
const LIGHT_BLOCK = cssBlock(/:root\s*\{/)
const DARK_BLOCK = cssBlock(/(^|\n)\.dark\s*\{/)
const tokenFrom = (block, name) => {
  const m = block.match(new RegExp(`--${name}:\\s*([^;]+);`))
  return m ? parseOkLch(m[1].trim()) : null
}

const inputReport = []
for (const [mode, block] of [['light', LIGHT_BLOCK], ['dark', DARK_BLOCK]]) {
  const border = tokenFrom(block, 'border')
  const background = tokenFrom(block, 'background')
  const card = tokenFrom(block, 'card') || background
  const input = tokenFrom(block, 'input')

  if (mode === 'light' && border && background) {
    const tint = ((background.L - border.L) / background.L) * 100
    M.r4LightTint = tint.toFixed(1)
    if (tint < 5.5 || tint > 9) push('R4', 'globals.css :root', 0, `light --border step ${tint.toFixed(1)}% outside the 6–8% band`)
  }
  if (mode === 'dark' && border) {
    M.r4DarkAlpha = (border.a * 100).toFixed(0)
    if (border.a < 0.055 || border.a > 0.095) push('R4', 'globals.css .dark', 0, `dark --border alpha ${(border.a * 100).toFixed(0)}% outside the 6–8% band`)
    if (border.C > 0.001) push('R4', 'globals.css .dark', 0, 'dark --border must be pure white at an alpha (no chroma)')
  }
  if (input && card) {
    const ratio = contrast(input, card)
    inputReport.push(`${mode} ${ratio.toFixed(2)}:1`)
    if (ratio < 3) push('INPUTS', `globals.css ${mode}`, 0, `--input contrast ${ratio.toFixed(2)}:1 < 3:1 against --card`)
    if (input.a !== 1) push('INPUTS', `globals.css ${mode}`, 0, '--input must be solid (no alpha)')
  }
}
M.inputContrast = inputReport.join(' · ')

// ════════════════════════════════════════════════════════════════════════════
// className expression extraction (balanced braces — survives arrow props,
// multi-line cn() chains and template literals)
// ════════════════════════════════════════════════════════════════════════════
function extractClassAttrStrings(src, fromIndex) {
  const zone = src.slice(fromIndex, fromIndex + 1600)
  const cm = zone.match(/className\s*=\s*/)
  if (!cm) return null
  const rest = zone.slice(cm.index + cm[0].length)
  const out = []
  let interpolated = false
  if (rest[0] === '"') {
    out.push({ text: rest.slice(1, rest.indexOf('"', 1)) })
  } else if (rest[0] === '{') {
    let depth = 0, inStr = null, j = 0
    for (; j < rest.length; j++) {
      const ch = rest[j]
      if (inStr) { if (ch === inStr && rest[j - 1] !== '\\') inStr = null; continue }
      if (ch === '"' || ch === "'" || ch === '`') { inStr = ch; continue }
      if (ch === '$' && rest[j + 1] === '{') interpolated = true
      if (ch === '{' || ch === '(') depth++
      else if (ch === '}' || ch === ')') { depth--; if (depth === 0) break }
    }
    const expr = rest.slice(1, j)
    for (const s of expr.matchAll(/(['"])((?:\\.|(?!\1)[^\\\n])*)\1/g)) out.push({ text: s[2], index: fromIndex + cm.index + cm[0].length + 1 + s.index })
  }
  return { strings: out, interpolated }
}

const lineOfIndex = (src, index) => src.slice(0, index).split('\n').length

// ════════════════════════════════════════════════════════════════════════════
// Per-file usage scans
// ════════════════════════════════════════════════════════════════════════════
Object.assign(M, {
  cards: 0, cardState: 0, cardBorderless: 0, cardExplicitNone: 0, cardConditionalState: 0, cardConfigDriven: 0,
  r3Double: 0, r5Full: 0, r6StickyStructural: 0, r6StateAccent: 0,
  r1Space: 0, r2SurfaceRows: 0, deadHover: 0, deadCardState: 0,
  r4Token80: 0, r4RawLines: 0, r5InsetCensus: {},
})

for (const fd of fileData) {
  const { rel, src, lines, strings } = fd

  // ── R5: Separator insets vs the verified geometry map ──────────────────
  lines.forEach((text, i) => {
    const sep = text.match(/<Separator[^>]*className="([^"]*)"/)
    if (!sep) return
    const ml = sep[1].match(/ml-(\d+)/)
    if (!ml) { M.r5Full++; return }
    const v = parseInt(ml[1], 10)
    M.r5InsetCensus[v] = (M.r5InsetCensus[v] || 0) + 1
    const allowed = VERIFIED_INSETS[rel]
    if (!allowed) push('R5', rel, i + 1, `inset ml-${v} in a file with no verified geometry — compute the row's label position (leading + gap + padding) and register it in VERIFIED_INSETS`)
    else if (!allowed.includes(v)) push('R5', rel, i + 1, `inset ml-${v} not in this file's verified geometries {${allowed.join(', ')}} — the divider must start exactly at the text label`)
  })

  // ── R1: group separation metric ────────────────────────────────────────
  if (/(SettingsModule|SettingsDialog|NepalStandardsTab)/.test(rel)) {
    M.r1Space += (src.match(/space-y-6/g) || []).length
  }

  // ── R2 + R7: Card classification ────────────────────────────────────────
  const cardRe = /<Card\b/g
  let cm
  while ((cm = cardRe.exec(src)) !== null) {
    M.cards++
    const lineNo = lineOfIndex(src, cm.index)
    const attr = extractClassAttrStrings(src, cm.index)
    if (!attr || !attr.strings.length) { M.cardBorderless++; continue }
    if (attr.interpolated) { M.cardConfigDriven++; continue } // ${config.border} — config-driven state colors
    const tagged = attr.strings.map((s) => ({
      text: s.text,
      cond: lineConditional(lines, lineOfIndex(src, cm.index + (s.index ? s.index - cm.index : 0) || lineNo), s.text),
      c: classifyString(s.text),
    })).map((t, i) => ({ ...t, cond: t.cond || lineConditional(lines, lineNo + i, t.text) }))
    const anyWidth = tagged.some((t) => t.c.width)
    const allColors = tagged.flatMap((t) => t.c.stateColors)
    const explicitNone = tagged.some((t) => t.c.explicitNone)

    if (!anyWidth && allColors.length) {
      push('R7', rel, lineNo, `Card state border is DEAD (color ${allColors[0]} without a border width — invisible since Card went borderless)`)
      M.deadCardState++
      continue
    }
    if (anyWidth) {
      const stateAnywhere = allColors.length > 0 || explicitNone
      if (!stateAnywhere) {
        push('R2', rel, lineNo, 'Card carries an always-on decorative border — separate by surface; border is reserved for state')
        continue
      }
      M.cardState++
      if (!tagged.some((t) => t.c.width && !t.cond)) M.cardConditionalState++
    } else if (explicitNone) M.cardExplicitNone++
    else M.cardBorderless++
  }

  // ── R7: dead hover borders (resolved through the enclosing className) ──
  for (const s of strings) {
    if (!/hover:border-/.test(s.text)) continue
    const cls = classifyString(s.text)
    if (cls.width) continue
    // the enclosing className expression: the LAST className= before the string
    const cmIdx = src.slice(0, s.index).lastIndexOf('className')
    const attr = cmIdx >= 0 ? extractClassAttrStrings(src, cmIdx) : null
    let stringsIn = attr && attr.strings && attr.strings.length ? attr.strings : [{ text: s.text, index: s.index }]
    // Button outline: the primitive supplies the border width (button.tsx
    // outline variant carries `border`), so a hover:border on it is alive
    const btnTag = src.slice(Math.max(0, src.lastIndexOf('<Button', s.index)), s.index)
    if (/<Button\b/.test(btnTag) && /variant=("|'|`)outline\1/.test(btnTag)) continue
    let uncond = false, cond = false
    for (const o of stringsIn) {
      const oc = classifyString(o.text)
      if (!oc.width) continue
      const ln = o.index ? lineOfIndex(src, o.index) : s.line
      if (lineConditional(lines, ln, o.text)) cond = true
      else { uncond = true; break }
    }
    if (uncond) continue
    if (cond) { push('R7', rel, s.line, 'hover:border is DEAD in the default state (border width only exists in a conditional branch)'); M.deadHover++; continue }
    push('R7', rel, s.line, 'hover:border class is DEAD (no border width anywhere near it — post-borderless Card)')
    M.deadHover++
  }

  // ── R3: container stroke over divide (double boundary) ─────────────────
  const flat = strings.map((s) => ({ ...s, c: classifyString(s.text) }))
  for (const s of flat) {
    if (s.c.divide.length && s.c.width) {
      push('R3', rel, s.line, `container stroke over divide (${s.c.divide.join(',')} + border width in "${s.text.trim().slice(0, 60)}…") — one divider per level`)
      M.r3Double++
    }
  }

  // ── R4: raw line colors + token census ─────────────────────────────────
  for (const s of flat) {
    const lineText = lines[s.line - 1] || ''
    for (const t of s.c.toks) {
      if (t === 'border-border/80') M.r4Token80++
      if (t === 'border-border/50') push('R4', rel, s.line, 'border-border/50 row line is below the 6–8% band (use /80)')
    }
    if (/animate-spin/.test(s.text)) continue // spinner arc, not a divider line
    // cue window: the string's line ±2 (status config triads put bg/text/border
    // of one family on adjacent object lines — RoomBoard room-status configs)
    const cueText = lines.slice(Math.max(0, s.line - 3), s.line + 2).join('\n')
    for (const raw of s.c.rawColors) {
      const fam = familyOf(raw)
      const cue = s.c.toks.some((t) => new RegExp(`^(text|bg)-${fam}(-|$)`).test(t)) ||
        new RegExp(`(text|bg)-${fam}(-[0-9]|[^a-z0-9-])`).test(cueText)
      if (!cue) { push('R4', rel, s.line, `raw palette line color ${raw} (no state/text cue — decorative)`); M.r4RawLines++ }
    }
  }

  // ── R6: vertical lines in table elements (state accent bars allowed) ───
  const vertRe = /<(TableHead|TableCell|TableRow|th|td)\b([^>]*)>/g
  let vm
  while ((vm = vertRe.exec(src)) !== null) {
    const cls = classifyString(vm[2].replace(/className\s*=\s*\{?cn?\(?/, '').replace(/[)}"']+$/, ''))
    if (!cls.vertical.length) continue
    const accent = cls.vertical.every((v) => {
      const m = v.match(/^border-([lr])(-(\[[^\]]+\]|[0-9]+))?$/)
      if (!m) return false // divide-x / border-x — never an accent bar
      const colTok = cls.toks.find((t) => new RegExp(`^border-${m[1]}-[a-z]`).test(t))
      return colTok ? isStateColorToken(colTok) : false
    })
    if (accent) { M.r6StateAccent++; continue }
    const lineNo = lineOfIndex(src, vm.index)
    push('R6', rel, lineNo, `vertical border (${cls.vertical[0]}) on <${vm[1]}> — tables draw horizontal row lines only (state accent bars with a state color are allowed)`)
  }
  for (const s of flat) {
    if (s.c.sticky && s.c.vertical.length) M.r6StickyStructural++
  }

  // ── R2 surface census (bg-muted/40 surface rows, POS Settings pattern) ──
  M.r2SurfaceRows += (src.match(/bg-muted\/40/g) || []).length
}

// ── R1 violation: a divider drawn between sibling Cards
for (const fd of fileData) {
  const cardOpen = [...fd.src.matchAll(/<Card\b/g)].map((m) => lineOfIndex(fd.src, m.index))
  const seps = [...fd.src.matchAll(/<Separator(?![^>]*ml-)/g)].map((m) => lineOfIndex(fd.src, m.index))
  for (const s of seps) {
    const prev = cardOpen.filter((c) => c < s).pop()
    const next = cardOpen.find((c) => c > s)
    if (prev && next && next - s <= 6 && s - prev <= 6) push('R1', fd.rel, s, 'Separator drawn between sibling Cards — groups separate by space (24px), not lines')
  }
}

// ════════════════════════════════════════════════════════════════════════════
// REPORT
// ════════════════════════════════════════════════════════════════════════════
const totalStrings = fileData.reduce((n, f) => n + f.strings.length, 0)
const ruleNames = { R1: 'SPACE', R2: 'SURFACE', R3: 'ONE DIVIDER/LEVEL', R4: '6–8% TOKEN', R5: 'INSET', R6: 'TABLES H-ONLY', R7: 'STATE', INPUTS: 'INPUTS ≥3:1', PRIM: 'PRIMITIVES' }
const insetCensus = Object.entries(M.r5InsetCensus).sort((a, b) => a[0] - b[0]).map(([k, n]) => `ml-${k}×${n}`).join(' ')

console.log('SEVEN BORDER RULES — PROJECT-WIDE QUANTITATIVE AUDIT')
console.log('='.repeat(72))
console.log(`scanned ${fileData.length} module files (+ ${primitives.length} primitive assertions) · ${totalStrings} border/divide-bearing className strings`)
console.log('')
console.log(`R1 SPACE           settings group gaps by space (space-y-6): ${M.r1Space} · dividers between Cards: ${V.filter((v) => v.rule === 'R1').length}`)
console.log(`R2 SURFACE         Cards: ${M.cards} — borderless: ${M.cardBorderless} · state-bordered: ${M.cardState} (conditional: ${M.cardConditionalState}) · config-driven: ${M.cardConfigDriven} · bg-muted/40 surface rows: ${M.r2SurfaceRows}`)
console.log(`R3 ONE DIVIDER     double boundaries (stroke over divide): ${M.r3Double} · Card primitive borderless: asserted`)
console.log(`R4 6–8% TOKEN      light tint ${M.r4LightTint}% · dark alpha ${M.r4DarkAlpha}% white · border-border/80: ${M.r4Token80} · raw palette lines: ${M.r4RawLines}`)
console.log(`R5 INSET           ${insetCensus}· full-width (icon-less): ${M.r5Full}`)
console.log(`R6 TABLES          vertical column lines: ${V.filter((v) => v.rule === 'R6').length} · state accent bars: ${M.r6StateAccent} · structural sticky cols: ${M.r6StickyStructural}`)
console.log(`R7 STATE           dead Card state borders: ${M.deadCardState} · dead hover:border classes: ${M.deadHover}`)
console.log(`+1 INPUTS          --input vs --card contrast: ${M.inputContrast}`)
console.log('')

const primFail = primitives.filter((p) => !p.ok)
console.log(`primitives: ${primitives.length - primFail.length}/${primitives.length} asserted` + (primFail.length ? ' — FAILED: ' + primFail.map((p) => p.name).join(' | ') : ''))

if (V.length) {
  console.log('')
  console.log(`VIOLATIONS (${V.length}):`)
  let last = ''
  for (const v of V.sort((a, b) => a.rule.localeCompare(b.rule) || a.where.localeCompare(b.where))) {
    if (v.rule !== last) { console.log(`\n  [${v.rule} — ${ruleNames[v.rule]}]`); last = v.rule }
    console.log(`    ${v.where}  ${v.detail}`)
  }
  console.log('')
  console.log(`FAIL — ${V.length} violation(s) against the seven border rules`)
  process.exit(1)
}
console.log('')
console.log('PASS — all seven rules (+ inputs + primitives) hold project-wide')
process.exit(0)
