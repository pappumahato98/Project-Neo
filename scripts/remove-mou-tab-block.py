#!/usr/bin/env python3
"""Remove the retired Contract (MOU) tab block from PurchaseSheetView.tsx.

Deletes everything from the '── Contract (MOU) TAB ──' comment up to (but not
including) the '── Purchase Items ──' comment that followed it, leaving the
preceding contractField definition intact with a single blank line between
it and the Purchase Items block.
"""
from pathlib import Path

F = Path('/home/z/my-project/src/components/modules/inventory/PurchaseSheetView.tsx')
src = F.read_text(encoding='utf-8')

START = '    /* ── Contract (MOU) TAB —'
END = '    /* ── Purchase Items — full width card with the Total Amount box and'

i = src.index(START)
j = src.index(END)
assert i < j, 'markers out of order'

removed = src[i:j]
# sanity checks — we must be cutting exactly the mouTab block
assert 'const mouTab = (' in removed
assert "vendorContracts = (contractsData?.contracts ?? [])" in removed
assert removed.count('const ') >= 3
assert removed.rstrip().endswith(')'), 'block must end with the closing paren of mouTab'

new = src[:i] + src[j:]
F.write_text(new, encoding='utf-8')
print(f'removed {removed.count(chr(10))} lines ({len(removed)} chars)')
print('--- context around the seam ---')
k = new.index(END)
print(new[k - 260:k + 90])
