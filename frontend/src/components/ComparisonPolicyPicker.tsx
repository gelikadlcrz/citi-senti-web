import { useEffect, useId, useRef, useState } from 'react'

type Topic = { id: number; name: string }
const MIN = 2
const MAX = 2
function CloseIcon({size}: {size:number}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>
}

export function ComparisonPolicyPicker({ options, selected, onApply, onClose }: { options: Topic[]; selected: number[]; onApply: (ids: number[]) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const hintId = useId()
  const [draft, setDraft] = useState(() => [...new Set(selected)].filter(id => options.some(t => t.id === id)).slice(0, MAX))
  const [search, setSearch] = useState('')
  const available = options.filter(t => t.name.toLowerCase().includes(search.trim().toLowerCase()))
  const valid = draft.length === MIN
  useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close() }, [])
  function toggle(id: number) {
    setDraft(old => old.includes(id) ? old.filter(x => x !== id) : old.length < MAX ? [...old, id] : old)
  }
  return <dialog className="ct-picker" ref={dialog} aria-labelledby={titleId} aria-describedby={hintId} onCancel={e => { e.preventDefault(); onClose() }}>
    <header className="ct-picker-header"><div><h2 id={titleId}>Choose policies to compare</h2><p id={hintId}>Select exactly two policy groups.</p></div><button className="ct-picker-close" type="button" aria-label="Close policy selector" onClick={onClose}><CloseIcon size={22}/></button></header>
    <div className="ct-picker-selection"><div className="ct-picker-meta"><strong>{draft.length} of {MAX} selected</strong><button type="button" className="ct-picker-link" onClick={() => setDraft([])} disabled={!draft.length}>Clear selection</button></div><div className="ct-picker-chips">{draft.map((id,i) => <button type="button" className="ct-picker-chip" key={id} onClick={() => toggle(id)} aria-label={`Remove ${options.find(t => t.id === id)?.name}`}><span className="ct-picker-letter">{String.fromCharCode(65+i)}</span><span>{options.find(t => t.id === id)?.name}</span><CloseIcon size={14}/></button>)}{!draft.length && <span className="ct-picker-muted">No groups selected yet.</span>}</div></div>
    <label className="ct-picker-search"><svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><input autoFocus type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search policy topics…" aria-label="Search policy topics"/></label>
    <div className="ct-picker-list" role="group" aria-label="Available policy topics">{available.map(t => { const checked = draft.includes(t.id); return <label key={t.id} className={`ct-picker-option${checked ? ' is-selected' : ''}`}><input type="checkbox" checked={checked} disabled={!checked && draft.length >= MAX} onChange={() => toggle(t.id)}/><span>{t.name}{t.id===0 && <small>Feedback without an assigned policy topic</small>}</span>{checked && <span className="ct-picker-letter" aria-hidden="true">{String.fromCharCode(65+draft.indexOf(t.id))}</span>}</label> })}{!available.length && <p className="ct-picker-muted">No policies match your search.</p>}</div>
    <footer className="ct-picker-footer"><p role="status">{draft.length < MIN ? `Select ${MIN-draft.length} more ${MIN-draft.length===1?'group':'groups'}.` : 'Ready to compare.'}</p><div><button type="button" className="ct-button" onClick={onClose}>Cancel</button><button type="button" className="ct-button ct-primary" disabled={!valid} onClick={() => onApply(draft)}>Apply comparison</button></div></footer>
  </dialog>
}
