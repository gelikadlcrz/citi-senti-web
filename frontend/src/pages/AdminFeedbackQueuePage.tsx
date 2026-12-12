import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { FeedbackDetailSkeleton, InlineSkeleton, LoadingStatus, SkeletonRows, ActionLoading } from '../components/AdminSkeleton'
import { AdminSelect } from '../components/AdminSelect'
import { IconifyIcon } from '../components/IconifyIcon'
import { aspects } from '../data/aspects'
import { feedbackQuery, getFeedbackPage, getFeedbackOptions, getFeedbackDetail, moderateFeedback, saveFeedbackPolicy, initialFeedbackFilters } from '../services/adminFeedback'
import type { Feedback, FeedbackSummary, ReviewStatus, FeedbackOptions } from '../services/adminFeedback'
import { AdminRequestError } from '../services/adminReporting'

// Fetch a stable batch. The visible rows are determined by the card height,
// not by a fixed seven-row layout.
const PAGE_SIZE = 10
const reviewLabels: Record<ReviewStatus, string> = {
  pending_review: 'Pending', approved: 'Approved', flagged: 'Flagged', hidden: 'Hidden',
}
const processingLabels = { pending: 'Pending', processing: 'Processing', completed: 'Completed', failed: 'Failed' }
const emptyFilters = initialFeedbackFilters
type FilterKey = keyof typeof emptyFilters
const aspectNames = new Map(aspects.map(a => [a.code, a.name]))
const dateFormat = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' })
const formatDate = (iso: string) => dateFormat.format(new Date(iso))
const processingLabel = (record: FeedbackSummary) => record.comment_revision > 1 && (record.analysis_status === 'pending' || record.analysis_status === 'processing') ? 'Reanalysis' : processingLabels[record.analysis_status]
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
const topicLabel = (topic: string) => topicLabels[topic] || topic || 'Unassigned / General feedback'

function policyAuditLabel(value: string | null, topics: FeedbackOptions['topics']) {
  if (!value) return 'Not set'
  try {
    const item = JSON.parse(value)
    if (!item || typeof item !== 'object' || !('effective_topic_id' in item)) return value
    const id = item.effective_topic_id
    const topic = id === null ? 'Unassigned' : topics.find(t => t.id === id)?.name || `Topic #${id}`
    return `${topic}${item.admin_topic_id !== null ? ' (admin assigned)' : ' (submitted topic)'} · ${item.standardized_policy_name || 'No standardized initiative'}`
  } catch { return value } // Older audit rows contain plain text names.
}


function FilterMenu({ label, children, active = false }: { label: string; children: ReactNode; active?: boolean }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node) && !(event.target instanceof Element && event.target.closest('[data-admin-select-popup]'))) setOpen(false)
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

function FeedbackDetails({ record, topics, onModerate, onPolicyUpdate, canWrite, busy }: {
  record: Feedback
  topics: FeedbackOptions['topics']
  canWrite: boolean
  busy: boolean
  onModerate: (status: ReviewStatus) => void
  onPolicyUpdate: (policy: string, topic: number | null) => void
}) {
  const [policy, setPolicy] = useState(record.standardized_policy_name)
  const [topic, setTopic] = useState(record.admin_topic_id === null ? '' : String(record.admin_topic_id))
  const chosenTopic = topic === '' ? null : Number(topic)
  const associationChanged = policy.trim() !== record.standardized_policy_name || chosenTopic !== record.admin_topic_id
  const lastReview = record.reviews.filter(r => ['approve', 'flag', 'hide'].includes(r.action_type)).at(-1)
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
          <h3>Reporting policy / language</h3>
          <p title={record.topic}>{topicLabel(record.topic)} · {record.self_reported_language === 'Code-Switched' ? 'Mixed / Code-switched' : record.self_reported_language || 'Not specified'}</p>
          <section className="fq-policy fq-policy-open" aria-labelledby="fq-policy-heading">
            <h3 id="fq-policy-heading">Policy details &amp; association</h3>
            <div className="fq-policy-info">
              <p>Submitted: {formatDate(record.submitted_at)}</p>
              <p>Source: {record.source === 'research_corpus' ? 'Research corpus' : 'Citizen submission'}</p>
              <p>Submitted topic: {record.submitted_topic || 'Not specified'}</p>
              <p>Citizen reference: {record.citizen_policy_reference || 'Not specified'}</p>
              <p>Reporting topic: {record.topic || 'Unassigned / General feedback'}{record.admin_topic_id !== null && ' (administrator assigned)'}</p>
              <p>Standardized policy: {record.standardized_policy_name || 'Not assigned'}</p>
            </div>
            <form onSubmit={event => { event.preventDefault(); if (canWrite && !busy && associationChanged) onPolicyUpdate(policy.trim(), chosenTopic) }}>
              <label htmlFor="fq-admin-topic">Standardized reporting topic</label>
              <AdminSelect label="Standardized reporting topic" id="fq-admin-topic" value={topic} disabled={!canWrite || busy || !topics.length} onChange={value => setTopic(value)}>
                <option value="">Use submitted topic ({record.submitted_topic || 'Unassigned'})</option>
                {topics.filter(t => t.is_active || t.id === record.admin_topic_id).map(t => <option key={t.id} value={String(t.id)}>{t.name}{!t.is_active ? ' (inactive)' : ''}</option>)}
                {record.admin_topic_id !== null && !topics.some(t => t.id === record.admin_topic_id) && <option value={String(record.admin_topic_id)}>Current association</option>}
              </AdminSelect>
              <label htmlFor="fq-policy-name">Standardized policy name</label>
              <input id="fq-policy-name" disabled={!canWrite || busy} value={policy} onChange={event => setPolicy(event.target.value)} maxLength={255} placeholder="Enter verified policy or initiative" />
              <button className="ar-button" disabled={!canWrite || busy || !associationChanged} type="submit">Save association</button>
            </form>
          </section>
        </div>
        <div className="fq-field">
          <h3>Detected Aspects <span className="fq-sr-only">(automated predictions)</span></h3>
          {predictions.length > 0 ? <div className="fq-predictions">{predictions.map(p => <div key={p.aspect_code}>
            <span className="fq-aspect" title={aspectNames.get(p.aspect_code)}>{p.aspect_code} · {aspectLabels[p.aspect_code] || aspectNames.get(p.aspect_code) || p.aspect_code}</span>
            <span className={`fq-badge fq-sentiment-${p.sentiment_label || 'unknown'}`}>{p.sentiment_label ? p.sentiment_label[0].toUpperCase() + p.sentiment_label.slice(1) : 'Unavailable'}</span>
          </div>)}</div> : <p className="fq-muted">{record.analysis_status === 'completed' ? 'No aspects detected.' : 'No current predictions available.'}</p>}
        </div>
        <div className="fq-meta">
          <div><span>Processing</span><strong className={`fq-processing-${record.analysis_status}`}>{processingLabel(record)}</strong></div>
          {record.analysis_status === 'failed' && <p className="ar-error" role="note">{record.analysis_error || 'Analysis failed.'}</p>}
          <div><span>Last review</span><span>{lastReview ? `${lastReview.action} · ${formatDate(lastReview.created_at)}` : 'Not reviewed'}</span></div>
          {lastReview && <div><span>Administrator</span><span>{lastReview.administrator}</span></div>}
          {record.model_version && <div><span>Model version</span><span>{record.model_version}</span></div>}
          {record.reviews.length > 0 && <details className="fq-policy"><summary>Review history ({record.reviews.length})</summary><div className="fq-policy-info">{[...record.reviews].reverse().map(review => <p key={review.review_id}>{review.action} · {review.administrator} · {formatDate(review.created_at)}{review.review_note && ` — ${review.review_note}`}{review.action_type === 'policy_update' && <><br/><small>Before: {policyAuditLabel(review.previous_value, topics)}<br/>After: {policyAuditLabel(review.new_value, topics)}</small></>}</p>)}</div></details>}
        </div>
        <div className="fq-actions">
          {!canWrite && <p className="fq-muted">Read-only mode: feedback updates are disabled by the server.</p>}
          {busy && <p role="status" className="fq-muted"><ActionLoading message="Saving update…"/></p>}
          <button className="ar-button ar-primary" onClick={() => onModerate('approved')} disabled={!canWrite || busy || record.moderation_status === 'approved'}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 12 5 5L20 6"/></svg> Approve Feedback</button>
          <div>
            <button className="ar-button" onClick={() => onModerate('flagged')} disabled={!canWrite || busy || record.moderation_status === 'flagged'}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 2 21h20L12 3Z"/><path d="M12 9v5m0 3h.01"/></svg> Flag</button>
            <button className="ar-button fq-hide" onClick={() => onModerate('hidden')} disabled={!canWrite || busy || record.moderation_status === 'hidden'}><IconifyIcon icon="lucide:shield" size={17} /> Hide</button>
          </div>
          <p className="fq-muted">Only approved, completed feedback contributes to Public Insights. Flagging or hiding feedback removes it from public statistics. Individual comments are not published.</p>
          {record.source === 'research_corpus' && <p className="fq-muted">Approve research feedback only if it is authorized for public aggregate reporting.</p>}
          {record.analysis_status !== 'completed' && <p className="fq-muted">Approval alone does not make unfinished analyses eligible for Public Insights.</p>}
        </div>
      </div>
    </section>
  )
}

// Results are keyed to their request so changing filters or selection never shows
// a previous response under the new selection. Cleanup cancels obsolete reads.
function useRemote<T>(key: string | null, load: (signal: AbortSignal) => Promise<T>, delay = 0) {
  const [result, setResult] = useState<{ key: string; data?: T; error?: string } | null>(null)
  useEffect(() => {
    if (key === null) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      load(controller.signal).then(data => {
        if (!controller.signal.aborted) setResult({ key, data })
      }).catch(error => {
        if (!controller.signal.aborted) setResult({ key, error: error instanceof Error ? error.message : 'Unable to load feedback.' })
      })
    }, delay)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [key, load, delay])
  const current = key !== null && result?.key === key ? result : null
  return { data: current?.data, error: current?.error, loading: key !== null && !current }
}

export function AdminFeedbackQueuePage() {
  const [params, setParams] = useSearchParams()
  const requestedStatus = params.get('status') || ''
  const status = Object.prototype.hasOwnProperty.call(reviewLabels, requestedStatus) ? requestedStatus : ''
  const [filters, setFilters] = useState(emptyFilters)
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [message, setMessage] = useState('')
  const [actionError, setActionError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const mutationLock = useRef(false)
  const detailSlot = useRef<HTMLDivElement>(null)
  const tableViewport = useRef<HTMLDivElement>(null)
  const [listHeight, setListHeight] = useState(700)

  // Measure the natural height of the details card (not the grid row), so the
  // list can follow it without making either panel grow the other one.
  useEffect(() => {
    const element = detailSlot.current
    if (!element) return
    const measure = () => {
      const height = Math.max(440, Math.round(element.getBoundingClientRect().height))
      setListHeight(previous => previous === height ? previous : height)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const invalidDates = Boolean(filters.from && filters.to && filters.from > filters.to)
  const query = feedbackQuery({ ...filters, status }, page, PAGE_SIZE)
  useEffect(() => {
    // Filters and pagination start at the top; moderation refreshes do not
    // unnecessarily reset the current scroll position.
    tableViewport.current?.scrollTo({ top: 0 })
  }, [query])
  const loadOptions = useCallback((signal: AbortSignal) => getFeedbackOptions(signal), [])
  const options = useRemote(`options:${refresh}`, loadOptions)
  const loadList = useCallback((signal: AbortSignal) => getFeedbackPage(query, signal), [query])
  const list = useRemote(invalidDates ? null : `${query}:${refresh}`, loadList, 250)
  const total = list.data?.total ?? 0
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const currentPage = page
  const visible = list.data?.items ?? []
  const selected = visible.find(record => record.submission_id === selectedId) || visible[0]
  const id = selected?.submission_id
  const loadDetail = useCallback((signal: AbortSignal) => getFeedbackDetail(id!, signal), [id])
  const detail = useRemote(id === undefined ? null : `${query}:${id}:${refresh}`, loadDetail)
  const canWrite = list.data?.writes_enabled === true && options.data?.writes_enabled === true
  useEffect(() => { if (list.data && page > pageCount) setPage(pageCount) }, [list.data, page, pageCount])
  useEffect(() => { setPage(1) }, [status])

  function changeFilter(key: FilterKey, value: string) {
    if (key === 'status') {
      const next = new URLSearchParams(params)
      if (value) next.set('status', value); else next.delete('status')
      setParams(next, { replace: true })
    } else setFilters(prev => ({ ...prev, [key]: value }))
    setPage(1)
    setMessage(''); setActionError('')
  }
  function resetFilters() {
    setFilters(emptyFilters)
    const next = new URLSearchParams(params)
    next.delete('status')
    setParams(next, { replace: true })
    setPage(1)
    setMessage(''); setActionError('')
  }
  function reload() { setRefresh(n => n + 1) }
  async function mutate(operation: () => Promise<Feedback>, success: string) {
    if (!canWrite || mutationLock.current) return
    mutationLock.current = true
    setBusy(true); setMessage(''); setActionError('')
    try {
      await operation()
      setMessage(success)
    } catch (error) {
      setActionError(error instanceof AdminRequestError && error.status === 409
        ? 'This feedback changed since it was opened. The record will be refreshed; review the current version before trying again.'
        : error instanceof Error ? error.message : 'Update could not be confirmed. Reload and check the record before retrying.')
    } finally {
      reload(); setBusy(false); mutationLock.current = false
    }
  }
  function moderate(record: Feedback, nextStatus: ReviewStatus) {
    if (!canWrite || mutationLock.current || nextStatus === 'pending_review' || record.moderation_status === nextStatus) return
    const action = { approved: 'approve', flagged: 'flag', hidden: 'hide' } as const
    if (!window.confirm(`${reviewLabels[nextStatus]} ${record.reference_code}? This will update the stored feedback.`)) return
    void mutate(() => moderateFeedback(record, action[nextStatus]), `${record.reference_code} marked ${reviewLabels[nextStatus].toLowerCase()}.`)
  }
  function updatePolicy(record: Feedback, policy: string, topic: number | null) {
    if (!canWrite || mutationLock.current || (policy === record.standardized_policy_name && topic === record.admin_topic_id)) return
    if (!window.confirm(`Save the standardized policy association for ${record.reference_code}?`)) return
    void mutate(() => saveFeedbackPolicy(record, policy, topic), `Policy association updated for ${record.reference_code}.`)
  }

  return (
    <div className="fq-page">
      <div className="ar-heading"><div><h1>Submission review queue</h1><p>Filter by review status, analysis status, policy, aspect, sentiment, and date.</p></div></div>
      <section className="fq-filters" aria-label="Feedback filters">
        <div className="fq-filter-main">
          <label className="fq-search"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><input type="search" maxLength={200} aria-label="Search feedback" placeholder="Search feedback or policy reference..." value={filters.search} onChange={e => changeFilter('search', e.target.value)} /></label>
          <FilterMenu label={status ? reviewLabels[status as ReviewStatus] : filters.processing || filters.source ? 'Status: Filtered' : 'Status: All'} active={Boolean(status || filters.processing || filters.source)}>
            <label>Review status<AdminSelect label="Review status" value={status} onChange={value => changeFilter('status', value)}><option value="">All review statuses</option>{Object.entries(reviewLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</AdminSelect></label>
            <label>Processing status<AdminSelect label="Processing status" value={filters.processing} onChange={value => changeFilter('processing', value)}><option value="">All processing statuses</option>{Object.entries(processingLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}<option value="reanalysis">Reanalysis</option></AdminSelect></label>
            <label>Data source<AdminSelect label="Data source" value={filters.source} onChange={value => changeFilter('source', value)}><option value="">All sources</option><option value="citizen_submission">Citizen submissions</option><option value="research_corpus">Research corpus</option></AdminSelect></label>
          </FilterMenu>
          <FilterMenu label={filters.topic ? (filters.topic === '__unspecified' ? 'Unassigned' : topicLabel(options.data?.topics.find(t => String(t.id) === filters.topic)?.name || 'Selected topic')) : 'Policy Topic'} active={Boolean(filters.topic)}>
            <label>Policy topic<AdminSelect label="Policy topic" disabled={!options.data} value={filters.topic} onChange={value => changeFilter('topic', value)}><option value="">All policy topics</option><option value="__unspecified">Unassigned / General feedback</option>{options.data?.topics.map(topic => <option key={topic.id} value={String(topic.id)}>{topic.name}{!topic.is_active ? ' (inactive)' : ''}</option>)}</AdminSelect></label>
          </FilterMenu>
          <FilterMenu label={filters.aspect || (filters.sentiment ? 'Aspect / sentiment' : 'Aspect')} active={Boolean(filters.aspect || filters.sentiment)}>
            <label>Aspect category<AdminSelect label="Aspect category" disabled={!options.data} value={filters.aspect} onChange={value => changeFilter('aspect', value)}><option value="">All aspects</option>{(options.data?.aspects ?? []).map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</AdminSelect></label>
            <label>Sentiment<AdminSelect label="Sentiment" value={filters.sentiment} onChange={value => changeFilter('sentiment', value)}><option value="">All sentiments</option><option value="positive">Positive</option><option value="neutral">Neutral</option><option value="negative">Negative</option></AdminSelect></label>
          </FilterMenu>
          <FilterMenu label={filters.from || filters.to ? 'Date: Filtered' : 'Date range'} active={Boolean(filters.from || filters.to)}>
            <label>From<input type="date" value={filters.from} onChange={e => changeFilter('from', e.target.value)} /></label>
            <label>To<input type="date" value={filters.to} onChange={e => changeFilter('to', e.target.value)} /></label>
          </FilterMenu>
        </div>
        {(status || Object.values(filters).some(Boolean)) && <div className="fq-filter-summary"><span>Filters applied · {list.loading ? <InlineSkeleton message="Loading feedback count…" width={100}/> : list.error || invalidDates ? 'Unavailable' : `${total.toLocaleString()} matching records`}</span><button className="fq-reset" type="button" onClick={resetFilters}>Reset filters</button></div>}
        {invalidDates && <p className="ar-error" role="alert">The start date must be on or before the end date.</p>}
      </section>
      {options.error && <p className="ar-error" role="alert">Unable to load filter options: {options.error} <button className="ar-button" onClick={reload}>Retry</button></p>}
      {actionError && <p className="ar-error" role="alert">{actionError}</p>}
      {message && <p className="fq-message" role="status">{message}</p>}
      <div className="fq-grid">
        <section className="ar-panel fq-list" aria-labelledby="fq-list-heading" style={{ '--fq-list-height': `${listHeight}px` } as CSSProperties}>
          <div className="fq-panel-heading"><h2 id="fq-list-heading">All feedback</h2><span className="fq-count">{list.loading ? <InlineSkeleton message="Loading feedback count…" width={100}/> : list.error || invalidDates ? 'Unavailable' : `${total.toLocaleString()} records`}</span></div>
          <div className="fq-table-wrap" ref={tableViewport} aria-busy={list.loading} tabIndex={0} role="region" aria-label="Feedback records, scroll to view more">
            {list.loading && <LoadingStatus message="Loading feedback…"/>}
            <table className="fq-table">
              <thead><tr><th scope="col">Reference</th><th scope="col">Policy Topic</th><th scope="col">Review Status</th><th scope="col">Processing</th></tr></thead>
              <tbody>{list.loading ? <SkeletonRows rows={PAGE_SIZE}/> : visible.map(record => <tr key={record.submission_id} className={record.submission_id === selected?.submission_id ? 'fq-selected' : ''} onClick={() => { setSelectedId(record.submission_id); setMessage(''); setActionError('') }}>
                <td><button className="fq-record-link" title={record.reference_code} aria-pressed={record.submission_id === selected?.submission_id} onClick={() => { setSelectedId(record.submission_id); setMessage(''); setActionError('') }}>{record.reference_code}</button>{record.edited_at && <small className="fq-muted fq-edited-label">Edited</small>}</td>
                <td title={record.topic || topicLabel(record.topic)}><span className="fq-topic-preview">{topicLabel(record.topic)}</span></td><td><ReviewBadge status={record.moderation_status}/></td><td><strong className={`fq-processing-${record.analysis_status}`}>{processingLabel(record)}</strong></td>
              </tr>)}</tbody>
            </table>
            {list.loading ? null : list.error ? <div className="ar-error" role="alert">{list.error} <button className="ar-button" onClick={reload}>Retry</button></div> : invalidDates ? <p className="ar-empty">Choose a valid date range.</p> : !visible.length && <p className="ar-empty">No feedback matches the selected filters.</p>}
          </div>
          <div className="fq-pagination"><span>{list.data ? `Showing ${visible.length ? (currentPage - 1) * PAGE_SIZE + 1 : 0}–${visible.length ? (currentPage - 1) * PAGE_SIZE + visible.length : 0} of ${total.toLocaleString()}` : list.loading ? <InlineSkeleton message="Loading pagination…" width={125}/> : 'Records unavailable'}</span><nav aria-label="Feedback pages"><button disabled={!list.data || currentPage <= 1} onClick={() => setPage(currentPage - 1)} aria-label="Previous page">‹</button>{Array.from({ length: Math.min(5, pageCount) }, (_, i) => Math.max(1, Math.min(currentPage - 2, pageCount - 4)) + i).map(n => <button key={n} disabled={!list.data} aria-current={n === currentPage ? 'page' : undefined} onClick={() => setPage(n)}>{n}</button>)}<button disabled={!list.data || currentPage >= pageCount} onClick={() => setPage(currentPage + 1)} aria-label="Next page">›</button></nav></div>
        </section>
        <div className="fq-detail-slot" ref={detailSlot}>
        {detail.data ? <FeedbackDetails key={`${detail.data.submission_id}:${refresh}`} record={detail.data} topics={options.data?.topics ?? []} canWrite={canWrite} busy={busy} onModerate={next => moderate(detail.data!, next)} onPolicyUpdate={(policy, topic) => updatePolicy(detail.data!, policy, topic)} /> : list.loading || detail.loading ? <FeedbackDetailSkeleton/> : <section className="ar-panel fq-details"><h2>Feedback details</h2>{detail.error ? <div className="ar-error" role="alert">{detail.error} <button className="ar-button" onClick={reload}>Retry</button></div> : <p className="ar-empty" role="status">No record to display. Try changing your filters.</p>}</section>}
        </div>
      </div>
    </div>
  )
}
