#!/usr/bin/env python3
"""
Convert every native <Input type="date" ... /> in the project to the
modern typeable calendar field <AdDateField ... /> (click-to-open
popup + manual typing, DD-MM-YYYY display, same ISO value contract).

- value / className / disabled / placeholder / id / aria-label pass through
- onChange={(e) => ... e.target.value ...} becomes onChange={(v) => ... v ...}
- min / max / required / name / title are dropped (logged)
- imports { AdDateField } from '@/components/shared/miti-date-picker'
  are added when missing

Files that need manual attention are printed at the end.
"""
import os
import re
import sys

ROOT = '/home/z/my-project/src'
IMPORT_STMT = "import { AdDateField } from '@/components/shared/miti-date-picker'"

manual_notes = []
converted = 0
files_touched = 0


def find_tag_end(text: str, start: int) -> int:
    """Return index just past the self-closing '/>' of a JSX tag that
    begins at `start` (must point at '<'). Tracks strings and braces."""
    i = start
    n = len(text)
    depth = 0
    quote = None
    while i < n:
        c = text[i]
        if quote:
            if c == '\\':
                i += 2
                continue
            if c == quote:
                quote = None
            i += 1
            continue
        if c in ('"', "'"):
            quote = c
            i += 1
            continue
        if c == '{':
            depth += 1
        elif c == '}':
            depth -= 1
        elif c == '/' and i + 1 < n and text[i + 1] == '>' and depth == 0:
            return i + 2
        i += 1
    return -1


def split_props(body: str):
    """Split the inside of a JSX tag on top-level whitespace boundaries."""
    props = []
    buf = []
    depth = 0
    quote = None
    for c in body:
        if quote:
            buf.append(c)
            if c != '\\':
                quote = None if c == quote else quote
            continue
        if c in ('"', "'"):
            quote = c
            buf.append(c)
            continue
        if c == '{':
            depth += 1
        elif c == '}':
            depth -= 1
        if c.isspace() and depth == 0:
            if buf:
                props.append(''.join(buf))
                buf = []
            continue
        buf.append(c)
    if buf:
        props.append(''.join(buf))
    return props


def parse_prop(prop: str):
    m = re.match(r'^([\w-]+)(?:=(.*))?$', prop, re.S)
    if not m:
        return None, None
    return m.group(1), m.group(2)


def transform_onchange(expr: str):
    """'(e) => setX(e.target.value)' -> '(v) => setX(v)'"""
    expr = expr.strip()
    # strip surrounding braces
    if expr.startswith('{') and expr.endswith('}'):
        inner = expr[1:-1].strip()
    else:
        inner = expr
    m = re.match(r'^\(\s*([A-Za-z_$][\w$]*)\s*(?::[^)]*)?\)\s*=>\s*(.*)$', inner, re.S)
    if not m:
        m2 = re.match(r'^([A-Za-z_$][\w$]*)\s*=>\s*(.*)$', inner, re.S)
        if not m2:
            return None
        param, body = m2.group(1), m2.group(2)
    else:
        param, body = m.group(1), m.group(2)
    uses = re.findall(re.escape(param) + r'\.', body)
    if not uses:
        return None  # handler doesn't use the event at all? manual
    # every use must be e.target.value
    if any(u != f'{param}.target.value'[: len(u)] and False for u in []):
        pass
    bad = [u for u in uses if not body.count(f'{param}.target.value')]
    # safer: replace all e.target.value then check no other e. remains
    new_body = body.replace(f'{param}.target.value', '__V__')
    if re.search(re.escape(param) + r'\.', new_body):
        return None  # handler uses more than e.target.value
    new_body = new_body.replace('__V__', 'v')
    return f'{{(v) => {new_body.strip()}}}'


for dirpath, _dirs, files in os.walk(ROOT):
    for fn in files:
        if not fn.endswith('.tsx'):
            continue
        path = os.path.join(dirpath, fn)
        with open(path, 'r', encoding='utf-8') as f:
            src = f.read()
        if 'type="date"' not in src:
            continue

        out = []
        pos = 0
        changed = False
        while True:
            idx = src.find('<Input', pos)
            if idx == -1:
                out.append(src[pos:])
                break
            # make sure it is exactly <Input (not <InputXxx)
            after = src[idx + 6: idx + 7]
            if after and (after.isalnum() or after in '_-'):
                out.append(src[pos:idx + 6])
                pos = idx + 6
                continue
            end = find_tag_end(src, idx)
            if end == -1:
                out.append(src[pos:])
                break
            tag = src[idx:end]
            inner = tag[len('<Input'):-2].strip()
            if 'type="date"' not in inner and "type='date'" not in inner:
                out.append(src[pos:end])
                pos = end
                continue

            props = split_props(inner)
            kept = []
            dropped = []
            onchange = None
            value = None
            for p in props:
                name, val = parse_prop(p)
                if name is None:
                    dropped.append(('unparsed', p))
                    continue
                if name == 'type':
                    continue
                if name == 'value':
                    value = val
                    kept.append(p)
                elif name == 'onChange':
                    onchange = val
                elif name in ('className', 'disabled', 'placeholder', 'id', 'aria-label'):
                    kept.append(p)
                elif name in ('min', 'max', 'required', 'name', 'title', 'size', 'autoFocus'):
                    dropped.append((name, p))
                else:
                    dropped.append((name, p))

            if value is None or onchange is None:
                manual_notes.append(f'{path}: NEEDS MANUAL — value/onChange missing in: {tag[:120]}')
                out.append(src[pos:end])
                pos = end
                continue

            new_oc = transform_onchange(onchange)
            if new_oc is None:
                manual_notes.append(f'{path}: NEEDS MANUAL — complex onChange: {onchange[:120]}')
                out.append(src[pos:end])
                pos = end
                continue

            if dropped:
                manual_notes.append(f'{path}: dropped {", ".join(n for n, _ in dropped)} from date input')

            new_tag = '<AdDateField\n' + ''.join(
                f'  {p}\n' for p in kept
            ) + f'  onChange={new_oc}\n/>'
            out.append(src[pos:idx])
            out.append(new_tag)
            pos = end
            changed = True
            converted += 1

        if not changed:
            continue
        new_src = ''.join(out)
        # add the import after the last @/ import (or after 'use client')
        if 'AdDateField' in new_src and IMPORT_STMT not in new_src:
            imports = list(re.finditer(r"^import .*?from '@/[^\n]*'\n", new_src, re.M))
            if imports:
                insert_at = imports[-1].end()
            else:
                m = re.search(r"^['\"]use client['\"]\n", new_src, re.M)
                insert_at = (m.end() + 1) if m else 0
            new_src = new_src[:insert_at] + IMPORT_STMT + '\n' + new_src[insert_at:]
        with open(path, 'w', encoding='utf-8') as f:
            f.write(new_src)
        files_touched += 1

print(f'converted {converted} date inputs in {files_touched} files')
if manual_notes:
    print('\n--- manual notes ---')
    for note in manual_notes:
        print(note)
