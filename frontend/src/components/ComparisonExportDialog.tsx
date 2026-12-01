import { useEffect, useRef, useState } from 'react'
import { aspects } from '../data/aspects'
import { downloadComparison, periodFor, type ComparisonFilters, type ComparisonReport } from '../services/adminComparison'

type Props = { filters: ComparisonFilters; report: ComparisonReport; recordExportEnabled: boolean; onClose: () => void }
export function ComparisonExportDialog({filters,report,recordExportEnabled,onClose}: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [kind,setKind] = useState<'aggregated'|'records'>('aggregated')
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  useEffect(()=>{const node=dialog.current;node?.showModal();return ()=>node?.close()},[])
  const values = [
    ['Policy topics',report.map(p=>p.name).join(', ')],
    ['Reporting period',periodFor(filters.period).detail],
    ['Aspect category',filters.aspect ? `${filters.aspect} · ${aspects.find(a=>a.code===filters.aspect)?.name||''}` : 'All 11 aspects'],
    ['Sentiment',filters.sentiment?filters.sentiment[0].toUpperCase()+filters.sentiment.slice(1):'Positive, Neutral, Negative'],
    ['Language',filters.language||'All languages'],
  ]
  async function download() {
    if(busy || (kind==='records'&&!recordExportEnabled))return
    setBusy(true);setError('')
    try {await downloadComparison(report.map(p=>p.id),filters,kind);onClose()}
    catch(e){setError(e instanceof Error?e.message:'Unable to download CSV. Please try again.')}
    finally{setBusy(false)}
  }
  return <dialog ref={dialog} className="ct-export" aria-labelledby="ct-export-title" onCancel={e=>{e.preventDefault();if(!busy)onClose()}}>
    <div className="ct-export-icon" aria-hidden="true">?</div>
    <h2 id="ct-export-title">Export comparison &amp; trend</h2>
    <p className="ct-export-intro">Review the current selections before downloading a CSV file.</p>
    <fieldset disabled={busy}><legend>Export Content</legend><div className="ct-export-choices">
      <label className={kind==='aggregated'?'ct-choice-selected':''}><input type="radio" name="ct-export-kind" checked={kind==='aggregated'} onChange={()=>setKind('aggregated')}/><span><strong>Aggregated results</strong><small>Counts, percentages, and trends</small></span></label>
      <label className={kind==='records'?'ct-choice-selected':''}><input type="radio" name="ct-export-kind" checked={kind==='records'} disabled={!recordExportEnabled} onChange={()=>setKind('records')}/><span><strong>Authorized feedback records</strong><small>{recordExportEnabled?'Metadata and predictions only':'Disabled by server policy'}</small></span></label>
    </div></fieldset>
    <section className="ct-export-section"><h3>Active Filters</h3><dl>{values.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl></section>
    <section className="ct-export-section"><h3>CSV includes</h3><div className="ct-export-includes">{(kind==='aggregated'?['Unique eligible submission counts','Aspect-category assignments and codes','Sentiment counts and percentages','Monthly trends and sample sizes']:['Submission reference and date','Policy topic and self-reported language','Detected aspect category codes','Sentiment predictions']).map(x=><span key={x}><i aria-hidden="true">✓</i>{x}</span>)}</div></section>
    <p className="ct-export-demo">Exports use the latest eligible database records at download time. Record export is permission-controlled; comment text and access credentials are excluded.</p>
    {error&&<p role="alert">{error}</p>}
    <div className="ct-export-actions"><button type="button" className="ct-button" onClick={onClose} disabled={busy}>Go back</button><button type="button" className="ct-button ct-primary" onClick={download} disabled={busy}><svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m4 12 5 5L20 6"/></svg> {busy?'Downloading…':'Download CSV'}</button></div>
  </dialog>
}
