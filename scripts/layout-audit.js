// Mobile layout audit: detects text overlap, horizontal overflow,
// and dialog/footer elements outside the visible viewport.
// Usage: pass as eval string; returns JSON string report.
(() => {
  const vw = window.innerWidth, vh = window.innerHeight;
  const issues = [];
  const isVisible = (el) => {
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const txt = (el) => (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40);

  // effectively visible: has box AND not clipped out by any scroll ancestor
  const effectiveVisible = (el) => {
    if (!isVisible(el)) return false;
    const r = el.getBoundingClientRect();
    let p = el.parentElement;
    while (p && p !== document.body) {
      const s = getComputedStyle(p);
      if ((/(auto|scroll|hidden|clip)/.test(s.overflowY) || /(auto|scroll|hidden|clip)/.test(s.overflowX))) {
        const pr = p.getBoundingClientRect();
        // allow tolerance for sticky/border; require real intersection with the scroller box
        if (r.bottom < pr.top + 2 || r.top > pr.bottom - 2 || r.right < pr.left + 2 || r.left > pr.right - 2) return false;
      }
      p = p.parentElement;
    }
    return true;
  };

  // 1) Dialog containers beyond visual viewport
  document.querySelectorAll('[data-slot="dialog-content"],[data-slot="alert-dialog-content"],[data-slot="sheet-content"]').forEach(d => {
    if (!isVisible(d)) return;
    const r = d.getBoundingClientRect();
    if (r.bottom > vh + 2 || r.top < -2) issues.push({type:'dialog-viewport', el:'DIALOG', txt:txt(d), rect:`t${Math.round(r.top)} b${Math.round(r.bottom)} vh${vh}`});
  });

  // 2) Horizontal overflow: visible leaf-ish elements poking past viewport edge
  const all = [...document.querySelectorAll('body *')].filter(effectiveVisible);
  const seen = new Set();
  all.forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    if (r.right > vw + 3 || r.left < -3) {
      // skip elements inside horizontally scrollable ancestors (intentional scroll)
      let p = el.parentElement, scrollable = false;
      while (p && p !== document.body) {
        const s = getComputedStyle(p);
        if (/(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth + 4) { scrollable = true; break; }
        p = p.parentElement;
      }
      if (!scrollable) {
        const key = 'H:' + txt(el) + Math.round(r.right);
        if (!seen.has(key)) { seen.add(key); issues.push({type:'h-overflow', tag:el.tagName, txt:txt(el), rect:`l${Math.round(r.left)} r${Math.round(r.right)} vw${vw}`}); }
      }
    }
  });

  // 3) Text overlap: visible leaf text elements intersecting each other
  const leaves = all.filter(el => {
    if (el.children.length > 0) return false;
    const t = (el.innerText || '').trim();
    if (!t) return false;
    const s = getComputedStyle(el);
    return s.position !== 'fixed';
  });
  // elements under an intentional overlay layer (sticky/fixed with z-index)
  // are DESIGNED to cover content — skip pairs separated by such a layer
  const overlayZ = (el) => {
    let p = el;
    while (p && p !== document.body) {
      const s = getComputedStyle(p);
      if ((s.position === 'sticky' || s.position === 'fixed') && s.zIndex !== 'auto' && +s.zIndex > 0) return +s.zIndex;
      p = p.parentElement;
    }
    return 0;
  };
  for (let i = 0; i < leaves.length; i++) {
    for (let j = i + 1; j < leaves.length; j++) {
      const a = leaves[i], b = leaves[j];
      if (a.contains(b) || b.contains(a)) continue;
      const za = overlayZ(a), zb = overlayZ(b);
      if (za !== zb) continue; // different stacking layers — intentional overlay
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (ox > 6 && oy > 6) {
        // skip if one is a badge/chip overlaying on purpose (absolute/relative same parent)
        const sa = getComputedStyle(a), sb = getComputedStyle(b);
        const bothStatic = sa.position === 'static' && sb.position === 'static';
        const areaA = ra.width * ra.height, areaB = rb.width * rb.height;
        const minArea = Math.min(areaA, areaB);
        const interArea = ox * oy;
        if (interArea / minArea > 0.25 && (bothStatic || sa.zIndex !== 'auto' || sb.zIndex !== 'auto')) {
          const key = 'O:' + txt(a) + '|' + txt(b);
          if (!seen.has(key)) { seen.add(key); issues.push({type:'text-overlap', a:txt(a), b:txt(b), rect:`ox${Math.round(ox)} oy${Math.round(oy)}`}); }
        }
      }
    }
  }

  // 4) Interactive elements (buttons/links/inputs) outside vertical viewport & not in a scrollable chain
  const docScrolls = document.documentElement.scrollHeight > document.documentElement.clientHeight + 4;
  const interactive = [...document.querySelectorAll('button, a[href], input, select, textarea, [role="button"]')].filter(effectiveVisible);
  interactive.forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.bottom > vh + 4 || r.top < -4) {
      // is it inside something that can scroll to it?
      let p = el.parentElement, canScroll = docScrolls;
      while (p && p !== document.body && !canScroll) {
        const s = getComputedStyle(p);
        if (/(auto|scroll)/.test(s.overflowY) && p.scrollHeight > p.clientHeight + 4) { canScroll = true; break; }
        p = p.parentElement;
      }
      if (!canScroll) issues.push({type:'interactive-offscreen', tag:el.tagName, txt:txt(el) || el.getAttribute('aria-label') || '', rect:`t${Math.round(r.top)} b${Math.round(r.bottom)} vh${vh}`});
    }
  });

  // dedupe & cap
  const out = issues.slice(0, 40);
  return JSON.stringify({vw, vh, count: issues.length, issues: out}, null, 1);
})()
