'use client'

import { useEffect } from 'react'

/**
 * VirtualKeyboardDetector — marks `<html data-kb-open>` while the phone /
 * tablet on-screen keyboard is up, project-wide.
 *
 * WHY: with the keyboard open, a pinned dialog footer (Cancel / Save) can
 * eat a third of the little viewport left above the keyboard and the form
 * fields get squeezed behind it (user report: "footer visible, content
 * hidden while typing"). globals.css reacts to [data-kb-open]: the whole
 * dialog scrolls as ONE piece and the footer rides at the END of the
 * flow — hidden while typing, reached by scrolling to the bottom, and
 * pinned back the moment the keyboard closes.
 *
 * Detection (touch devices only — desktops never set the attribute, the
 * pinned footer stays while a field is focused):
 *   · focus  — a text-editable element gains focus → keyboard is up
 *   · recall — window.visualViewport has grown back to (near) the tallest
 *     height seen → keyboard went away even though the input kept focus
 *     (Android back-button dismiss). Keyboards take 150px+; collapsing
 *     URL bars only ~60px, so the 120px threshold never confuses them.
 *   · heal   — when the focused editable is REMOVED from the DOM (route
 *     change, dialog close) no focusout fires; a MutationObserver clears
 *     the stuck state.
 * The attribute clears on blur, on non-editable focus, and on viewport
 * recovery — and re-arms the next time an editable is focused.
 */

// ONE selector list: the input chain must stay a single compound selector
// (a stray comma would turn `:not(...)` into a standalone selector that
// matches every element). Only text-entry inputs open a keyboard —
// buttons/checkboxes/ranges/pickers do not.
const TEXT_INPUT_SELECTOR =
  'input:not([type="button"]):not([type="checkbox"]):not([type="color"]):not([type="file"]):not([type="image"]):not([type="radio"]):not([type="range"]):not([type="reset"]):not([type="submit"]), textarea'

function editableAncestor(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof HTMLElement)) return null
  if (target.isContentEditable) return target
  return target.closest<HTMLElement>(TEXT_INPUT_SELECTOR)
}

function canShowVirtualKeyboard(): boolean {
  // No hover + coarse pointer = phone / tablet — the only devices whose
  // on-screen keyboard steals dialog space. Evaluated per event so the
  // state always follows the live media query.
  return window.matchMedia('(hover: none) and (pointer: coarse)').matches
}

export function VirtualKeyboardDetector() {
  useEffect(() => {
    const html = document.documentElement
    const vv =
      typeof window.visualViewport === 'undefined'
        ? null
        : window.visualViewport

    let kbOpen = false
    let editableFocused = false
    // The focused editable element — watched for removal from the DOM.
    let focusedEditable: HTMLElement | null = null
    // Keyboard demonstrably down (viewport back to full height) while the
    // input kept focus — cleared on the next editable focusin.
    let keyboardRecalled = false
    // Tallest visual viewport seen — resize events only fire BELOW it
    // while a keyboard (or a collapsing URL bar) is up.
    let fullHeight = vv ? vv.height : window.innerHeight

    const sync = () => {
      const open =
        editableFocused && !keyboardRecalled && canShowVirtualKeyboard()
      if (open === kbOpen) return
      kbOpen = open
      if (open) html.setAttribute('data-kb-open', '')
      else html.removeAttribute('data-kb-open')
    }

    const onFocusIn = (event: FocusEvent) => {
      focusedEditable = editableAncestor(event.target)
      editableFocused = focusedEditable !== null
      if (editableFocused) keyboardRecalled = false
      sync()
    }

    const onFocusOut = () => {
      // focusout fires before the next focusin — read the NEW active
      // element a tick later so input → input moves never flicker.
      window.setTimeout(() => {
        focusedEditable = editableAncestor(document.activeElement)
        editableFocused = focusedEditable !== null
        sync()
      }, 0)
    }

    const onViewportResize = () => {
      if (!vv) return
      if (vv.height >= fullHeight - 120) {
        // Viewport recovered — keyboard is down. Re-baseline the max.
        fullHeight = Math.max(fullHeight, vv.height)
        keyboardRecalled = true
      } else {
        // Viewport is (still) smaller than full — a keyboard is up.
        keyboardRecalled = false
      }
      sync()
    }

    // Self-healing: removing the focused element from the DOM fires no
    // focus events (spec moves focus to <body> silently), so a plain
    // focusout listener would leave the attribute stuck after route
    // changes / dialog closes. Re-check on every mutation batch.
    const observer = new MutationObserver(() => {
      if (focusedEditable && !focusedEditable.isConnected) {
        focusedEditable = null
        editableFocused = false
        sync()
      }
    })

    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('focusout', onFocusOut)
    vv?.addEventListener('resize', onViewportResize)
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    })

    return () => {
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('focusout', onFocusOut)
      vv?.removeEventListener('resize', onViewportResize)
      observer.disconnect()
      html.removeAttribute('data-kb-open')
    }
  }, [])

  return null
}
