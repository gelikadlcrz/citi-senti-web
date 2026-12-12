import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'

export function FeedbackCommentPreview({ current, original }: { current: string; original: string }) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<CSSProperties>({ visibility: 'hidden' })
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const id = useId()
  const edited = current !== original
  function cancelClose() { if (timer.current !== null) { clearTimeout(timer.current); timer.current = null } }
  function show() { cancelClose(); setOpen(true) }
  function leave() { cancelClose(); timer.current = setTimeout(() => { if (document.activeElement !== trigger.current) setOpen(false) }, 160) }
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current) }, [])
  useLayoutEffect(() => {
    if (!open) return
    function place() {
      const rect = trigger.current?.getBoundingClientRect()
      if (!rect) return
      if (rect.bottom < 0 || rect.top > window.innerHeight) { setOpen(false); return }
      const width = Math.min(420, window.innerWidth - 24)
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))
      const below = window.innerHeight - rect.bottom - 14, above = rect.top - 14
      const upward = below < 220 && above > below
      setPosition({ width, left, maxHeight: Math.max(60, Math.min(360, upward ? above : below)), ...(upward ? { bottom: window.innerHeight - rect.top + 5 } : { top: rect.bottom + 5 }) })
    }
    place(); window.addEventListener('resize', place); window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open])
  useEffect(() => {
    if (!open) return
    function outside(e: PointerEvent) { const target = e.target as Node; if (!trigger.current?.contains(target) && !popup.current?.contains(target)) setOpen(false) }
    function escape(e: globalThis.KeyboardEvent) { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [open])
  return <>
    <button type="button" ref={trigger} className="ct-comment-preview" aria-describedby={open ? id : undefined} onMouseEnter={show} onMouseLeave={leave} onFocus={show} onBlur={() => { cancelClose(); setOpen(false) }} onClick={show}>{current || 'No comment available'}</button>
    {open && createPortal(<div id={id} ref={popup} role="tooltip" className="ct-comment-tooltip" style={position} onMouseEnter={cancelClose} onMouseLeave={leave}>
      {edited && <strong>Current comment</strong>}<p>{current || 'No comment available'}</p>{edited && <><strong>Original comment</strong><p>{original}</p></>}
    </div>, document.body)}
  </>
}
