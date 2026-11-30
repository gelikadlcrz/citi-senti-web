import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { IconifyIcon } from '../components/IconifyIcon'
import { aspects } from '../data/aspects'
import { mockFeedbackQueue, policyTopics } from '../data/mockFeedbackQueue'
import type { Feedback, ReviewStatus } from '../data/mockFeedbackQueue'

const PAGE_SIZE = 7
const reviewLabels: Record<ReviewStatus, string> = {
  pending_review: 'Pending', approved: 'Approved', flagged: 'Flagged', hidden: 'Hidden',
}
const processingLabels = { pending: 'Pending', processing: 'Processing', completed: 'Completed', failed: 'Failed' }
const emptyFilters = { search: '', status: '', processing: '', topic: '', aspect: '', sentiment: '', from: '', to: '' }
type FilterKey = keyof typeof emptyFilters
const aspectNames = new Map(aspects.map(a => [a.code, a.name]))
const dateFormat = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' })
const dayFormat = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Manila' })
const formatDay = (iso: string) => {
  const parts = dayFormat.formatToParts(new Date(iso))
  return ['year', 'month', 'day'].map(type => parts.find(p => p.type === type)?.value).join('-')
}
const formatDate = (iso: string) => dateFormat.format(new Date(iso))
const processingLabel = (record: Feedback) => record.comment_revision > 1 && (record.analysis_status === 'pending' || record.analysis_status === 'processing') ? 'Reanalysis' : processingLabels[record.analysis_status]
const currentPredictions = (record: Feedback) => record.analysis_status === 'completed' ? record.predictions : []

// Short display labels only; filters and records keep their canonical values.
const topicLabels: Record<string, string> = {
  'Public Utilities and Services': 'Public Services',
  'Traffic and Transportation': 'Transportation',
  'Environment and Waste Management': 'Environment',
  'Public Safety and Security': 'Public Safety',
}
const aspectLabels: Record<string, string> = {
  A01: 'Benefits and Impact', A02: 'Implementation and Enforcement',
  A03: 'Cost, Fees and Penalties', A04: 'Accessibility', A05: 'Fairness and Inclusivity',
  A06: 'Rules and Provisions', A07: 'Responsiveness', A08: 'Public Safety',
  A09: 'Environmental Impact', A10: 'Traffic and Transportation', A11: 'Other',
}
const topicLabel = (topic: string) => topicLabels[topic] || topic || 'General feedback'

function FilterMenu({ label, children, active = false }: { label: string; children: ReactNode; active?: boolean }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  return <div className="fq-filter-menu" ref={root} onKeyDown={event => {
    if (event.key === 'Escape' && open) { setOpen(false); trigger.current?.focus() }
  }}>
    <button ref={trigger} type="button" className={`fq-filter-trigger${active ? ' fq-filter-active' : ''}`} aria-expanded={open} onClick={() => setOpen(v => !v)}>
      <span>{label}</span><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
    </button>
    {open && <div className="fq-filter-popover">{children}<button className="fq-popover-done" type="button" onClick={() => { setOpen(false); trigger.current?.focus() }}>Done</button></div>}
  </div>
}

function ReviewBadge({ status }: { status: ReviewStatus }) {
  return <span className={`fq-badge fq-review-${status}`}>{reviewLabels[status]}</span>
}

function FeedbackDetails({ record, onModerate, onPolicyUpdate }: {
  record: Feedback
  onModerate: (status: ReviewStatus) => void
  onPolicyUpdate: (policy: string) => void
}) {
  const [policy, setPolicy] = useState(record.standardized_policy_name)
  const lastReview = record.reviews.at(-1)
  const predictions = currentPredictions(record)
  const edited = record.edited_at !== null || record.current_comment !== record.original_comment

  return (
    <section className="ar-panel fq-details" aria-labelledby="fq-detail-heading">
      <div className="fq-panel-heading">
        <h2 id="fq-detail-heading">{record.reference_code}</h2>
        <ReviewBadge status={record.moderation_status} />
      </div>
      <div className="fq-detail-body">
        <div className="fq-field">
          <h3>Original Comment</h3>
          <p className="fq-comment">{record.original_comment}</p>
        </div>
        {edited && <div className="fq-field">
          <h3>Current comment <span className="fq-badge fq-edited">Edited</span></h3>
          <p className="fq-comment">{record.current_comment}</p>
          {record.edited_at && <p className="fq-muted">Last edited: {formatDate(record.edited_at)}</p>}
          {record.moderation_status === 'pending_review' && <p className="fq-muted">Renewed review required.</p>}
        </div>}
        <div className="fq-field">
          <h3>Submitted policy / language</h3>
          <p title={record.topic}>{topicLabel(record.topic)} · {record.self_reported_language === 'Code-Switched' ? 'Mixed / Code-switched' : record.self_reported_language || 'Not specified'}</p>
          <details className="fq-policy">
            <summary>Policy details & association</summary>
            <div className="fq-policy-info">
              <p>Submitted: {formatDate(record.submitted_at)}</p>
              <p>Citizen topic: {record.topic || 'Not specified'}</p>
              <p>Citizen reference: {record.citizen_policy_reference || 'Not specified'}</p>
              <p>Standardized policy: {record.standardized_policy_name || 'Not assigned'}</p>
            </div>
            <form onSubmit={event => { event.preventDefault(); onPolicyUpdate(policy.trim()) }}>
              <label htmlFor="fq-policy-name">Standardized policy name</label>
              <input id="fq-policy-name" value={policy} onChange={event => setPolicy(event.target.value)} maxLength={255} placeholder="Enter verified policy or initiative" />
              <p className="fq-muted">The citizen's original reference and comment are preserved.</p>
              <button className="ar-button" disabled={policy.trim() === record.standardized_policy_name} type="submit">Save association</button>
            </form>
          </details>
        </div>
        <div className="fq-field">
          <h3>Detected Aspects <span className="fq-sr-only">(automated predictions)</span></h3>
          {predictions.length > 0 ? <div className="fq-predictions">{predictions.map(p => <div key={p.aspect_code}>
            <span className="fq-aspect" title={aspectNames.get(p.aspect_code)}>{p.aspect_code} · {aspectLabels[p.aspect_code] || aspectNames.get(p.aspect_code) || p.aspect_code}</span>
            <span className={`fq-badge fq-sentiment-${p.sentiment_label || 'unknown'}`}>{p.sentiment_label || 'Unavailable'}</span>
          </div>)}</div> : <p className="fq-muted">{record.analysis_status === 'completed' ? 'No aspects detected.' : 'No current predictions available.'}</p>}
        </div>
        <div className="fq-meta">
          <div><span>Processing</span><strong className={`fq-processing-${record.analysis_status}`}>{processingLabel(record)}</strong></div>
          {record.analysis_status === 'failed' && <p className="ar-error" role="note">{record.analysis_error || 'Analysis failed.'}</p>}
          <div><span>Last review</span><span>{lastReview ? `${lastReview.action} · ${formatDate(lastReview.created_at)}` : 'Not reviewed'}</span></div>
          {lastReview && <div><span>Administrator</span><span>{lastReview.administrator}</span></div>}
        </div>
        <div className="fq-actions">
          <button className="ar-button ar-primary" onClick={() => onModerate('approved')} disabled={record.moderation_status === 'approved'}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 12 5 5L20 6"/></svg> Approve Feedback</button>
          <div>
            <button className="ar-button" onClick={() => onModerate('flagged')} disabled={record.moderation_status === 'flagged'}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 2 21h20L12 3Z"/><path d="M12 9v5m0 3h.01"/></svg> Flag</button>
            <button className="ar-button fq-hide" onClick={() => onModerate('hidden')} disabled={record.moderation_status === 'hidden'}><IconifyIcon icon="lucide:shield" size={17} /> Hide</button>
          </div>
          {record.analysis_status !== 'completed' && <p className="fq-muted">Moderation and processing are independent. Approval alone does not make unfinished analyses eligible for public insights.</p>}
        </div>
      </div>
    </section>
  )
}

export function AdminFeedbackQueuePage() {
  const [records, setRecords] = useState<Feedback[]>(mockFeedbackQueue)
  const [params, setParams] = useSearchParams()
  const status = params.get('status') || ''
  const [filters, setFilters] = useState(emptyFilters)
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState('FB-1042')
  const [message, setMessage] = useState('')
  const invalidDates = Boolean(filters.from && filters.to && filters.from > filters.to)
  const search = filters.search.trim().toLowerCase()
  const filtered = records.filter(record => {
    const predictions = currentPredictions(record)
    const searchable = [record.reference_code, record.original_comment, record.current_comment, record.topic, record.citizen_policy_reference, record.standardized_policy_name].join(' ').toLowerCase()
    const day = formatDay(record.submitted_at)
    return !invalidDates && (!search || searchable.includes(search)) &&
      (!status || !(status in reviewLabels) || record.moderation_status === status) &&
      (!filters.processing || (filters.processing === 'reanalysis' ? processingLabel(record) === 'Reanalysis' : record.analysis_status === filters.processing)) &&
      (!filters.topic || (filters.topic === '__unspecified' ? !record.topic : record.topic === filters.topic)) &&
      ((!filters.aspect && !filters.sentiment) || predictions.some(p => (!filters.aspect || p.aspect_code === filters.aspect) && (!filters.sentiment || p.sentiment_label === filters.sentiment))) &&
      (!filters.from || day >= filters.from) && (!filters.to || day <= filters.to)
  }).sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const selected = visible.find(record => record.reference_code === selectedId) || visible[0]

  function changeFilter(key: FilterKey, value: string) {
    if (key === 'status') {
      const next = new URLSearchParams(params)
      if (value) next.set('status', value); else next.delete('status')
      setParams(next, { replace: true })
    } else setFilters(prev => ({ ...prev, [key]: value }))
    setPage(1)
    setMessage('')
  }
  function resetFilters() {
    setFilters(emptyFilters)
    const next = new URLSearchParams(params)
    next.delete('status')
    setParams(next, { replace: true })
    setPage(1)
    setMessage('')
  }
  function moderate(record: Feedback, nextStatus: ReviewStatus) {
    if (record.moderation_status === nextStatus) return
    if (nextStatus === 'hidden' && !window.confirm(`Hide ${record.reference_code} from public insights?`)) return
    const created_at = new Date().toISOString()
    setRecords(prev => prev.map(r => r.reference_code === record.reference_code ? {
      ...r, moderation_status: nextStatus,
      reviews: [...r.reviews, { action: reviewLabels[nextStatus], administrator: 'Demo administrator', created_at }],
    } : r))
    setMessage(`${record.reference_code} marked ${reviewLabels[nextStatus].toLowerCase()} (demo only).`)
  }
  function updatePolicy(record: Feedback, policy: string) {
    const created_at = new Date().toISOString()
    setRecords(prev => prev.map(r => r.reference_code === record.reference_code ? {
      ...r, standardized_policy_name: policy,
      reviews: [...r.reviews, { action: 'Policy association updated', administrator: 'Demo administrator', created_at }],
    } : r))
    setMessage(`Policy association updated for ${record.reference_code} (demo only).`)
  }

  return (
    <div className="fq-page">
      <div className="ar-heading"><div><h1>Submission review queue</h1><p>Filter by review status, analysis status, policy, aspect, sentiment, and date.</p></div></div>
      <section className="fq-filters" aria-label="Feedback filters">
        <div className="fq-filter-main">
          <label className="fq-search"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><input type="search" aria-label="Search feedback" placeholder="Search feedback or policy reference..." value={filters.search} onChange={e => changeFilter('search', e.target.value)} /></label>
          <FilterMenu label={status in reviewLabels ? reviewLabels[status as ReviewStatus] : filters.processing ? 'Status: Filtered' : 'Status: All'} active={Boolean(status || filters.processing)}>
            <label>Review status<select value={status in reviewLabels ? status : ''} onChange={e => changeFilter('status', e.target.value)}><option value="">All review statuses</option>{Object.entries(reviewLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label>Processing status<select value={filters.processing} onChange={e => changeFilter('processing', e.target.value)}><option value="">All processing statuses</option>{Object.entries(processingLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}<option value="reanalysis">Reanalysis</option></select></label>
          </FilterMenu>
          <FilterMenu label={filters.topic ? (filters.topic === '__unspecified' ? 'General' : topicLabel(filters.topic)) : 'Policy Topic'} active={Boolean(filters.topic)}>
            <label>Policy topic<select value={filters.topic} onChange={e => changeFilter('topic', e.target.value)}><option value="">All policy topics</option><option value="__unspecified">General / Not sure</option>{policyTopics.map(topic => <option key={topic} value={topic}>{topic}</option>)}</select></label>
          </FilterMenu>
          <FilterMenu label={filters.aspect || (filters.sentiment ? 'Aspect / sentiment' : 'Aspect')} active={Boolean(filters.aspect || filters.sentiment)}>
            <label>Aspect category<select value={filters.aspect} onChange={e => changeFilter('aspect', e.target.value)}><option value="">All aspects</option>{aspects.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</select></label>
            <label>Sentiment<select value={filters.sentiment} onChange={e => changeFilter('sentiment', e.target.value)}><option value="">All sentiments</option><option value="positive">Positive</option><option value="neutral">Neutral</option><option value="negative">Negative</option></select></label>
          </FilterMenu>
          <FilterMenu label={filters.from || filters.to ? 'Date: Filtered' : 'Date range'} active={Boolean(filters.from || filters.to)}>
            <label>From<input type="date" value={filters.from} onChange={e => changeFilter('from', e.target.value)} /></label>
            <label>To<input type="date" value={filters.to} onChange={e => changeFilter('to', e.target.value)} /></label>
          </FilterMenu>
        </div>
        {(status || Object.values(filters).some(Boolean)) && <div className="fq-filter-summary"><span>Filters applied · {filtered.length.toLocaleString()} matching records</span><button className="fq-reset" type="button" onClick={resetFilters}>Reset filters</button></div>}
        {invalidDates && <p className="ar-error" role="alert">The start date must be on or before the end date.</p>}
      </section>
      {message && <p className="fq-message" role="status">{message}</p>}
      <div className="fq-grid">
        <section className="ar-panel fq-list" aria-labelledby="fq-list-heading">
          <div className="fq-panel-heading"><h2 id="fq-list-heading">All feedback</h2><span className="fq-count">{filtered.length.toLocaleString()} records</span></div>
          <div className="fq-table-wrap">
            <table className="fq-table">
              <thead><tr><th scope="col">Reference</th><th scope="col">Policy Topic</th><th scope="col">Review Status</th><th scope="col">Processing</th></tr></thead>
              <tbody>{visible.map(record => <tr key={record.reference_code} className={record.reference_code === selected?.reference_code ? 'fq-selected' : ''} onClick={() => { setSelectedId(record.reference_code); setMessage('') }}>
                <td><button className="fq-record-link" aria-pressed={record.reference_code === selected?.reference_code} onClick={() => { setSelectedId(record.reference_code); setMessage('') }}>{record.reference_code}</button>{record.edited_at && <small className="fq-muted fq-edited-label">Edited</small>}</td>
                <td title={record.topic}>{topicLabel(record.topic)}</td><td><ReviewBadge status={record.moderation_status}/></td><td><strong className={`fq-processing-${record.analysis_status}`}>{processingLabel(record)}</strong></td>
              </tr>)}</tbody>
            </table>
            {!visible.length && <p className="ar-empty">No feedback matches the selected filters.</p>}
          </div>
          <div className="fq-pagination"><span>Showing {visible.length ? (currentPage - 1) * PAGE_SIZE + 1 : 0}–{Math.min(currentPage * PAGE_SIZE, filtered.length)} of {filtered.length.toLocaleString()}</span><nav aria-label="Feedback pages"><button disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)} aria-label="Previous page">‹</button>{Array.from({ length: Math.min(5, pageCount) }, (_, i) => Math.max(1, Math.min(currentPage - 2, pageCount - 4)) + i).map(n => <button key={n} aria-current={n === currentPage ? 'page' : undefined} onClick={() => setPage(n)}>{n}</button>)}<button disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)} aria-label="Next page">›</button></nav></div>
        </section>
        {selected ? <FeedbackDetails key={selected.reference_code} record={selected} onModerate={next => moderate(selected, next)} onPolicyUpdate={policy => updatePolicy(selected, policy)} /> : <section className="ar-panel fq-details"><h2>Feedback details</h2><p className="ar-empty">No record to display. Try changing your filters.</p></section>}
      </div>
      <p className="fq-muted fq-disclaimer">UI preview only. All records and predictions are fictional. Changes are held in memory and reset when this page is reloaded.</p>
    </div>
  )
}
