import { Children, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, CSSProperties, KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'

type Option = { value: string; label: string; disabled: boolean }
type OptionProps = { value?: string | number; children?: ReactNode; disabled?: boolean }
function textOf(node: ReactNode): string {
  return Children.toArray(node).map(child => typeof child === 'string' || typeof child === 'number' ? String(child) : isValidElement<{children?:ReactNode}>(child) ? textOf(child.props.children) : '').join('')
}

// A select-only combobox. Existing option declarations supply labels and values;
// the browser's native select menu is never rendered.
export function AdminSelect({ id, label, value, onChange, disabled = false, children, triggerClassName = '', renderValue }: {
  id?: string; label: string; value: string | number; onChange: (value: string) => void; disabled?: boolean; children: ReactNode; triggerClassName?: string; renderValue?: (label: string) => ReactNode
}) {
  const options: Option[] = Children.toArray(children).flatMap(child => {
    if (!isValidElement<OptionProps>(child) || child.type !== 'option') return []
    const name = textOf(child.props.children)
    return [{ value: String(child.props.value ?? name), label: name, disabled: !!child.props.disabled }]
  })
  const selected = options.findIndex(o => o.value === String(value))
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [position, setPosition] = useState<CSSProperties>({ visibility: 'hidden' })
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const listId = useId()
  const typeahead = useRef({ text: '', time: 0 })
  const first = options.findIndex(o => !o.disabled)
  const last = options.findLastIndex(o => !o.disabled)
  const visible = open && !disabled && options.length > 0

  function show(index = selected >= 0 ? selected : first) {
    if (disabled || first < 0) return
    setPosition({ visibility: 'hidden' }); setActive(index); setOpen(true)
  }
  function choose(index: number) {
    const option = options[index]
    if (!option || option.disabled) return
    setOpen(false); onChange(option.value); trigger.current?.focus()
  }
  function move(direction: number) {
    let next = active
    for (let i = 0; i < options.length; i++) {
      next = (next + direction + options.length) % options.length
      if (!options[next].disabled) { setActive(next); return }
    }
  }
  function keyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const key = event.key
    if (key === 'Tab') { setOpen(false); return }
    if (key === 'Escape' && visible) { event.preventDefault(); event.stopPropagation(); setOpen(false); return }
    if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
      event.preventDefault()
      if (!visible) show(key === 'Home' ? first : key === 'End' ? last : undefined)
      else if (key === 'Home') setActive(first)
      else if (key === 'End') setActive(last)
      else move(key === 'ArrowDown' ? 1 : -1)
      return
    }
    if (key === 'Enter' || key === ' ') { event.preventDefault(); if (visible) choose(active); else show(); return }
    if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now()
      const prefix = (now - typeahead.current.time < 650 ? typeahead.current.text : '') + key.toLowerCase()
      typeahead.current = { text: prefix, time: now }
      const index = options.findIndex(o => !o.disabled && o.label.toLowerCase().startsWith(prefix))
      if (index >= 0) { event.preventDefault(); if (visible) setActive(index); else show(index) }
    }
  }
  useLayoutEffect(() => {
    if (!visible) return
    function place() {
      const rect = trigger.current?.getBoundingClientRect()
      if (!rect) return
      if (rect.bottom < 0 || rect.top > window.innerHeight) { setOpen(false); return }
      const width = Math.min(Math.max(rect.width, 260), 420, window.innerWidth - 24)
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))
      const below = window.innerHeight - rect.bottom - 14, above = rect.top - 14
      const upward = below < 230 && above > below
      setPosition({ left, width, maxHeight: Math.max(60, Math.min(300, upward ? above : below)), ...(upward ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }) })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [visible])
  useEffect(() => {
    if (!visible) return
    const outside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!trigger.current?.contains(target) && !popup.current?.contains(target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [visible])
  useEffect(() => {
    if (!visible || active < 0) return
    const el = popup.current?.children[active] as HTMLElement | undefined
    const list = popup.current
    if (!el || !list) return
    if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop
    else if (el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = el.offsetTop + el.offsetHeight - list.clientHeight
  }, [visible, active])
  return <>
    <button id={id} type="button" ref={trigger} className={`ad-select-trigger${triggerClassName ? ` ${triggerClassName}` : ''}`} role="combobox" aria-label={`${label}: ${options[selected]?.label ?? 'Select an option'}`} aria-haspopup="listbox" aria-expanded={visible} aria-controls={visible ? listId : undefined} aria-activedescendant={visible && active >= 0 ? `${listId}-${active}` : undefined} disabled={disabled || first < 0} onKeyDown={keyDown} onBlur={event => { if (event.relatedTarget) setOpen(false) }} onClick={() => { if (visible) setOpen(false); else show() }}>
      {renderValue ? renderValue(options[selected]?.label ?? 'Select an option') : <span className="ad-select-value">{options[selected]?.label ?? 'Select an option'}</span>}<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6"/></svg>
    </button>
    {visible && createPortal(<div id={listId} ref={popup} className="ad-select-popup" data-admin-select-popup role="listbox" aria-label={label} style={position} onPointerDown={e => { if (e.pointerType === 'mouse') e.preventDefault() }}>
      {options.map((option, index) => <div key={option.value} id={`${listId}-${index}`} role="option" aria-selected={option.value === String(value)} aria-disabled={option.disabled || undefined} className={`ad-select-option${index === active ? ' is-active' : ''}${option.value === String(value) ? ' is-selected' : ''}`} onMouseMove={() => { if (!option.disabled) setActive(index) }} onClick={() => choose(index)}><span>{option.label}</span>{option.value === String(value) && <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4L19 6"/></svg>}</div>)}
    </div>, document.body)}
  </>
}
