import { useEffect, useRef, useState } from 'react'
import { aspects } from '../data/aspects'
import { comparisonSentiments, periodFor, type ComparisonFilters, type ComparisonReport } from '../data/mockPolicyComparison'

type Props = { filters: ComparisonFilters; report: ComparisonReport; onClose: () => void }
type Cell = string | number
function csvCell(value: Cell) {
  const text = String(value)
  // Guard text cells from spreadsheet formula interpretation.
  return '"' + (/^[=+\-@\t\r]/.test(text) ? "'" + text : text).replaceAll('"','""') + '"'
}
function makeCsv(report: ComparisonReport, filters: ComparisonFilters, kind: 'aggregated' | 'records') {
  const common = ['Synthetic UI preview',periodFor(filters.period).detail,filters.aspect||'All',filters.sentiment||'All',filters.language||'All']
  const metadata = ['data_source','reporting_period','aspect_filter','sentiment_filter','language_filter']
  const rows: Cell[][] = []
  if(kind==='records') {
    rows.push([...metadata,'reference','policy_topic','submission_date','self_reported_language','aspect_code','sentiment'])
    for(const p of report) for(const r of p.records) for(const a of r.predictions) rows.push([...common,r.reference,r.topic,r.date,r.language,a.code,a.sentiment])
  } else {
    rows.push([...metadata,'row_type','policy_topic','month','aspect_code','aspect_name','eligible_submissions','aspect_assignments','multi_aspect_submissions','aspect_submission_count','aspect_share_pct','positive','neutral','negative','valid_predictions','positive_pct','neutral_pct','negative_pct'])
    const percentages = (s: number[]) => {const total=s.reduce((a,b)=>a+b,0);return s.map(n=>total?(100*n/total).toFixed(2):'')}
    for(const p of report) {
      const sentiments = comparisonSentiments.map(s=>p.records.flatMap(r=>r.predictions).filter(a=>a.sentiment===s).length)
      rows.push([...common,'policy_summary',p.name,'','','',p.count,p.assignments,p.multi,'','',...sentiments,sentiments.reduce((a,b)=>a+b,0),...percentages(sentiments)])
      for(const a of p.aspects) if(!filters.aspect||a.code===filters.aspect) rows.push([...common,'aspect',p.name,'',a.code,a.name,p.count,'','',a.count,p.count?(100*a.count/p.count).toFixed(2):'',...a.sentiments,a.count,...percentages(a.sentiments)])
      for(const m of p.monthly) rows.push([...common,'monthly',p.name,`2026-${String(m.month).padStart(2,'0')}`,'','',m.count,m.sentiments.reduce((a,b)=>a+b,0),'','','',...m.sentiments,m.sentiments.reduce((a,b)=>a+b,0),...percentages(m.sentiments)])
    }
  }
  return rows.map(row=>row.map(csvCell).join(',')).join('\r\n')
}
export function ComparisonExportDialog({filters,report,onClose}: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [kind,setKind] = useState<'aggregated'|'records'>('aggregated')
  const [error,setError] = useState('')
  useEffect(()=>{const node=dialog.current;node?.showModal();return ()=>node?.close()},[])
  const values = [
    ['Policy topics',report.map(p=>p.name).join(', ')],
    ['Reporting period',periodFor(filters.period).detail],
    ['Aspect category',filters.aspect ? `${filters.aspect} · ${aspects.find(a=>a.code===filters.aspect)?.name||''}` : 'All 11 aspects'],
    ['Sentiment',filters.sentiment||'Positive, Neutral, Negative'],
    ['Language',filters.language||'All languages'],
  ]
  function download() {
    try {
      const url=URL.createObjectURL(new Blob(['\uFEFF',makeCsv(report,filters,kind)],{type:'text/csv;charset=utf-8;'}))
      const link=document.createElement('a');link.href=url;link.download=`citi-senti-demo-comparison-${kind}.csv`;document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);onClose()
    } catch {setError('Unable to prepare the CSV file. Please try again.')}
  }
  return <dialog ref={dialog} className="ct-export" aria-labelledby="ct-export-title" onCancel={e=>{e.preventDefault();onClose()}}>
    <div className="ct-export-icon" aria-hidden="true">?</div>
    <h2 id="ct-export-title">Export comparison &amp; trend</h2>
    <p className="ct-export-intro">Review the current selections before downloading a CSV file.</p>
    <fieldset><legend>Export Content</legend><div className="ct-export-choices">
      <label className={kind==='aggregated'?'ct-choice-selected':''}><input type="radio" name="ct-export-kind" checked={kind==='aggregated'} onChange={()=>setKind('aggregated')}/><span><strong>Aggregated results</strong><small>Counts, percentages, and trends</small></span></label>
      <label className={kind==='records'?'ct-choice-selected':''}><input type="radio" name="ct-export-kind" checked={kind==='records'} onChange={()=>setKind('records')}/><span><strong>Authorized feedback records</strong><small>Demo metadata and predictions only</small></span></label>
    </div></fieldset>
    <section className="ct-export-section"><h3>Active Filters</h3><dl>{values.map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl></section>
    <section className="ct-export-section"><h3>CSV includes</h3><div className="ct-export-includes">{(kind==='aggregated'?['Unique eligible submission counts','Aspect-category assignments and codes','Sentiment counts and percentages','Monthly trends and sample sizes']:['Synthetic submission reference and date','Policy topic and self-reported language','Detected aspect category codes','Sentiment predictions']).map(x=><span key={x}><i aria-hidden="true">✓</i>{x}</span>)}</div></section>
    <p className="ct-export-demo">Preview only — all exported rows are synthetic; no real citizen records or credentials are included.</p>
    {error&&<p role="alert">{error}</p>}
    <div className="ct-export-actions"><button type="button" className="ct-button" onClick={onClose}>Go back</button><button type="button" className="ct-button ct-primary" onClick={download}><svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m4 12 5 5L20 6"/></svg> Download CSV</button></div>
  </dialog>
}
