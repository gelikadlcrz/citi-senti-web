import { useEffect, useId, useRef, type ReactNode } from 'react'

/** Native modal: keeps secondary report details off the main dashboard. */
export function AdminReportDialog({ title, onClose, children, chart = false }: { title: string; onClose: () => void; children: ReactNode; chart?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog ref={ref} className={chart ? "ar-report-dialog ar-chart-dialog" : "ar-report-dialog"} aria-labelledby={titleId} onCancel={e => { e.preventDefault(); onClose() }}>
    <header className="ar-dialog-heading"><h2 id={titleId}>{title}</h2><button className="ar-chart-link ar-dialog-close" type="button" onClick={onClose} aria-label="Close dialog" title="Close dialog"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header>
    <div className="ar-dialog-body">{children}</div>
  </dialog>
}

export function AdminLoading({ message = 'Loading…' }: { message?: string }) {
  return <div className="ar-loading" role="status" aria-live="polite"><span className="ar-spinner" aria-hidden="true"/><span>{message}</span></div>
}
