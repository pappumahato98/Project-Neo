/**
 * One-shot codemod: "Right keyboard in every field" (user request).
 *
 * Walks every JSX `<Input>` / `<input>` / `<Textarea>` / `<textarea>` under
 * src/ (excluding the shadcn primitives in src/components/ui/) and, when the
 * element has a static `type` attribute but no `inputMode`, injects the
 * matching virtual-keyboard hint right after the tag name:
 *
 *   type="number" → inputMode="numeric"  (money-shaped ids/names → "decimal")
 *   type="email"  → inputMode="email"
 *   type="tel"    → inputMode="tel"
 *   type="url"    → inputMode="url"
 *
 * Elements with spread attributes or an existing inputMode are skipped.
 * Idempotent — safe to re-run.
 *
 * Usage: bun scripts/add-input-modes.mts
 */
import fs from 'node:fs'
import path from 'node:path'
import { parse } from '@babel/parser'

const ROOT = path.resolve(import.meta.dir, '..')
const SRC = path.join(ROOT, 'src')
const UI_DIR = path.join(SRC, 'components', 'ui')

const MONEY_RE =
  /(price|amount|rate|vat|tax|salary|cost|discount|total|balance|deposit|fee|budget|advance|pay|spend|revenue|money|amt|due|fine|bonus|allowance|commission|tip)/

const INPUT_TAGS = new Set(['Input', 'input', 'Textarea', 'textarea', 'Search'])

const MODE_FOR_TYPE: Record<string, string> = {
  number: 'numeric',
  email: 'email',
  tel: 'tel',
  url: 'url',
}

type Edit = { pos: number; text: string }

function collectFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (full === UI_DIR) continue // shadcn primitives — already styled
      collectFiles(full, out)
    } else if (/\.(tsx|ts|jsx|js)$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

function getStaticAttr(el: any, name: string): string | null {
  for (const attr of el.openingElement.attributes) {
    if (
      attr.type === 'JSXAttribute' &&
      attr.name?.name === name &&
      attr.value?.type === 'StringLiteral'
    ) {
      return attr.value.value
    }
  }
  return null
}

function walk(node: any, edits: Edit[], code: string, rel: string) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) walk(child, edits, code, rel)
    return
  }

  if (node.type === 'JSXElement') {
    const tag = node.openingElement.name
    const tagName = tag.type === 'JSXIdentifier' ? tag.name : null

    if (tagName && INPUT_TAGS.has(tagName)) {
      const attrs = node.openingElement.attributes
      const hasSpread = attrs.some((a: any) => a.type === 'JSXSpreadAttribute')
      const hasInputMode = attrs.some(
        (a: any) => a.type === 'JSXAttribute' && a.name?.name === 'inputMode',
      )
      const type = getStaticAttr(node, 'type')

      if (!hasSpread && !hasInputMode && type && MODE_FOR_TYPE[type]) {
        let mode = MODE_FOR_TYPE[type]
        if (type === 'number') {
          // money-shaped fields get the decimal keyboard
          const id = getStaticAttr(node, 'id') ?? ''
          const name = getStaticAttr(node, 'name') ?? ''
          const placeholder = getStaticAttr(node, 'placeholder') ?? ''
          const ariaLabel = getStaticAttr(node, 'aria-label') ?? ''
          const haystack = `${id} ${name} ${placeholder} ${ariaLabel}`.toLowerCase()
          if (MONEY_RE.test(haystack)) mode = 'decimal'
        }
        // insert right after the tag name — always a valid attribute position
        edits.push({ pos: node.openingElement.name.end, text: ` inputMode="${mode}"` })
      }
    }
  }

  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'range' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments') continue
    const child = (node as any)[key]
    if (child && typeof child === 'object') walk(child, edits, code, rel)
  }
}

const files = collectFiles(SRC)
let filesChanged = 0
let totalEdits = 0
const summary: string[] = []

for (const file of files) {
  const code = fs.readFileSync(file, 'utf8')
  let ast
  try {
    ast = parse(code, {
      sourceType: 'module',
      plugins: ['jsx', 'typescript', 'decorators-legacy'],
      errorRecovery: false,
    })
  } catch {
    summary.push(`SKIP (parse error): ${path.relative(ROOT, file)}`)
    continue
  }

  const edits: Edit[] = []
  walk(ast.program, edits, code, path.relative(ROOT, file))
  if (edits.length === 0) continue

  // apply from the end of the file backwards so positions stay valid
  edits.sort((a, b) => b.pos - a.pos)
  let out = code
  for (const edit of edits) out = out.slice(0, edit.pos) + edit.text + out.slice(edit.pos)

  fs.writeFileSync(file, out)
  filesChanged++
  totalEdits += edits.length
  const modes = edits.map((e) => e.text.trim()).reduce<Record<string, number>>((acc, t) => {
    acc[t] = (acc[t] ?? 0) + 1
    return acc
  }, {})
  summary.push(`${path.relative(ROOT, file)}: ${JSON.stringify(modes)}`)
}

console.log(`✅ ${totalEdits} inputMode attributes injected into ${filesChanged} files`)
for (const line of summary) console.log(`  ${line}`)
