import { AdminSelect } from '../components/AdminSelect'
import { CompareTrends } from '../components/CompareTrendsPreview'
import { useEffect, useState } from 'react'
import { AspectSentiments, Frequency, Stats } from '../components/AdminReportWidgets'
import { AdminReportDialog } from '../components/AdminReportDialog'
import { ReportSkeleton } from '../components/AdminSkeleton'
import { PolicyExportDialog } from '../components/PolicyExportDialog'
import { getOptions, getReport, initialFilters, ranges } from '../services/adminReporting'
import type { Filters, Options, Range, Report } from '../services/adminReporting'

export function AdminPolicyInsightsPage() {
  const [view, setView] = useState<'policy' | 'compare'>('policy')
  return view === 'compare' ? <CompareTrends onPolicy={() => setView('policy')}/> : <PolicyAnalysis onCompare={() => setView('compare')}/>
}

function PolicyAnalysis({ onCompare }: { onCompare: () => void }) {
  const [filters, setFilters] = useState<Filters>(initialFilters)
  const [options, setOptions] = useState<Options | null>(null)
  const [result, setResult] = useState<Report | null>(null)
  const [error, setError] = useState('')
  const [optionsError, setOptionsError] = useState('')
  const [retry, setRetry] = useState(0)
  const [loading, setLoading] = useState(true)
  const [dialog, setDialog] = useState<'frequency' | 'sentiments' | 'export' | null>(null)
  useEffect(() => {
    const c = new AbortController()
    getOptions(c.signal).then(o => { if (!c.signal.aborted) setOptions(o) }).catch(e => { if (!c.signal.aborted) setOptionsError(e.message) })
    return () => c.abort()
  }, [retry])
  useEffect(() => {
    const c = new AbortController()
    getReport(filters, c.signal).then(r => { if (!c.signal.aborted) { setResult(r); setLoading(false) } }).catch(e => { if (!c.signal.aborted) { setError(e.message); setLoading(false) } })
    return () => c.abort()
  }, [filters, retry])
  function change<K extends keyof Filters>(key: K, value: Filters[K]) {
    if (filters[key] === value) return
    setLoading(true); setError(''); setResult(null)
    setFilters(f => ({ ...f, [key]: value, ...(key === 'topic' ? { initiative: '' } : {}) }))
  }
  function retryAll() { setLoading(true); setError(''); setOptionsError(''); setRetry(n => n + 1) }
  const selectedTopic = options?.topics.find(t => String(t.id) === filters.topic)?.name || 'all policy topics'
  const initiatives = [...new Set((options?.initiatives || []).filter(i => !filters.topic || String(i.topic_id) === filters.topic).map(i => i.name))]
  const close = () => setDialog(null)
  return <section className="ar-report-page ar-policy-page">
    <div className="ar-heading"><div><h1>Policy analysis</h1><p>Select a policy topic or reliably associated initiative to explore available submissions.</p></div><div className="ar-heading-actions"><button className="ar-button ar-header-action" disabled={!result || loading || !options} onClick={() => setDialog('export')}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg> Export CSV</button></div></div>
    <div className="ar-tabs" role="group" aria-label="Report view"><button aria-pressed={true}>Policy Analysis</button><button aria-pressed={false} onClick={onCompare}>Compare &amp; Trends</button></div>
    <div className="ar-filters">
      <label><span>Policy Topic</span><AdminSelect label="Policy Topic" value={filters.topic} disabled={!options} onChange={value => change('topic', value)}><option value="">All policy topics</option>{options?.topics.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</AdminSelect></label>
      <label><span>Initiative</span><AdminSelect label="Initiative" value={filters.initiative} disabled={!options} onChange={value => change('initiative', value)}><option value="">All Initiatives</option>{initiatives.map(i => <option key={i}>{i}</option>)}</AdminSelect></label>
      <label><span>Language</span><AdminSelect label="Language" value={filters.language} disabled={!options} onChange={value => change('language', value)}><option value="">All languages</option>{options?.languages.map(l => <option key={l}>{l}</option>)}</AdminSelect></label>
      <label><span>Date Range</span><AdminSelect label="Date Range" value={filters.range} onChange={value => change('range', value as Range)}>{Object.entries(ranges).map(([v,l]) => <option key={v} value={v}>{l}</option>)}</AdminSelect></label>
    </div>
    {optionsError && <p className="ar-error" role="alert">{optionsError} <button onClick={retryAll}>Retry</button></p>}
    {error ? <p className="ar-error" role="alert">{error} <button onClick={retryAll}>Retry</button></p> : loading || !result ? <ReportSkeleton message="Loading policy analysis…"/> : <>
      <Stats items={[{value:result.summary.eligible_submissions,label:'Eligible submissions'},{value:result.summary.aspect_assignments,label:'Aspect assignments'},{value:result.summary.multi_aspect_submissions,label:'Multi-aspect submissions'},{value:result.summary.analyzed_submissions,label:'Analyzed submissions'}]}/>
      <div className="ar-grid ar-report-charts">
        <section className="ar-panel">
          <div className="ar-chart-heading">
            <div><h2>Frequently Discussed Aspects</h2><p className="ar-subtitle">Detected assignments within {selectedTopic}</p></div>
            <ChartExpand label="Expand aspect frequencies" onClick={() => setDialog('frequency')}/>
          </div>
          <Frequency aspects={result.aspects}/>
        </section>
        <section className="ar-panel">
          <div className="ar-chart-heading">
            <div><h2>Sentiment Distribution</h2><p className="ar-subtitle">Percent of valid predictions in each category</p></div>
            <ChartExpand label="Expand sentiment distribution" onClick={() => setDialog('sentiments')}/>
          </div>
          <AspectSentiments aspects={result.aspects}/>
        </section>
      </div>
      {!result.summary.eligible_submissions && <p className="ar-report-footer">No feedback records match the active filters.</p>}
    </>}
    {dialog === 'frequency' && result && <AdminReportDialog title="Frequently Discussed Aspects" onClose={close} chart>
      <p className="ar-subtitle">Aspect assignments within {selectedTopic}, using the active filters.</p>
      <Frequency aspects={result.aspects} all/>
    </AdminReportDialog>}
    {dialog === 'sentiments' && result && <AdminReportDialog title="Sentiment Distribution" onClose={close} chart>
      <p className="ar-subtitle">Percent of valid predictions in each category, using the active filters.</p>
      <AspectSentiments aspects={result.aspects} all/>
    </AdminReportDialog>}
    {dialog === 'export' && options && <PolicyExportDialog filters={filters} options={options} onClose={close}/>}
  </section>
}

function ChartExpand({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="ar-chart-link" title={label} aria-label={label} aria-haspopup="dialog" onClick={onClick}>
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M15 3h6v6M21 3l-7 7M9 21H3v-6M3 21l7-7"/></svg>
  </button>
}
