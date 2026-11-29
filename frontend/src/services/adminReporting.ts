export type Sentiment = 'positive' | 'neutral' | 'negative'
export type Range = '7d' | '30d' | '90d' | '12m' | 'all'
export type FeedbackOrigin = 'citizen_submission' | 'research_corpus'
export const sourceNames: Record<FeedbackOrigin, string> = { citizen_submission: 'Citizen Submissions', research_corpus: 'Research Corpus' }
export type Filters = { topic: string; initiative: string; language: string; range: Range; aspect: string; sentiment: string }
export const initialFilters: Filters = { topic: '', initiative: '', language: '', range: 'all', aspect: '', sentiment: '' }
export const ranges: Record<Range, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', '12m': 'Last 12 months', all: 'All time' }
export type Counts = Record<Sentiment, number>
export type Aspect = Counts & { code: string; name: string; count: number }
export type Summary = { eligible_submissions: number; analyzed_submissions: number; aspect_assignments: number; multi_aspect_submissions: number }
export type Recent = { reference_code: string; topic: string; status: string; submitted_at: string }
export type Month = Counts & { month: string; eligible_submissions: number; analyzed_submissions: number; aspect_assignments: number }
export type SourceCount = { source: FeedbackOrigin; count: number }
export type Report = { summary: Summary; sources: SourceCount[]; aspects: Aspect[]; monthly: Month[]; generated_at: string }
export type Overview = { summary: Summary; sources: SourceCount[]; aspects: Aspect[]; review: { pending: number; flagged: number; hidden: number }; recent: Recent[]; topics: { name: string; count: number }[] }
export type Options = { topics: { id: number; name: string }[]; initiatives: { topic_id: number | null; name: string }[]; languages: string[]; aspects: { code: string; name: string }[]; record_export_enabled: boolean }
const base = '/api/v1/admin'
export class AdminRequestError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status } }
async function request(path: string, init?: RequestInit) {
  const res = await fetch(base + path, { ...init, credentials: 'same-origin', cache: 'no-store' })
  if (!res.ok) {
    if (res.status === 401 && path !== '/session') window.dispatchEvent(new Event('citi-admin-expired'))
    const body = await res.json().catch(() => null)
    throw new AdminRequestError(res.status, typeof body?.detail === 'string' ? body.detail : `Request failed (${res.status}).`)
  }
  return res
}
async function json<T>(path: string, signal?: AbortSignal): Promise<T> { return (await request(path, { signal })).json() as Promise<T> }
function query(f: Filters) { return new URLSearchParams({ ...(f.topic ? { topic_id: f.topic } : {}), initiative: f.initiative, language: f.language, range: f.range, aspect: f.aspect, sentiment: f.sentiment }) }
export const getSession = (signal?: AbortSignal) => json<{ user_id: number; full_name: string }>('/session', signal)
export const logout = () => request('/logout', { method: 'POST' })
export const getOverview = (signal?: AbortSignal) => json<Overview>('/overview', signal)
export const getOptions = (signal?: AbortSignal) => json<Options>('/insights/filters', signal)
export const getReport = (f: Filters, signal?: AbortSignal) => json<Report>('/insights?' + query(f), signal)
export async function downloadReport(f: Filters, kind: 'aggregated' | 'records') {
  const params = query(f); params.set('kind', kind)
  const blob = await (await request('/insights/export?' + params)).blob()
  const url = URL.createObjectURL(blob); const a = document.createElement('a')
  a.href = url; a.download = `citi-senti-feedback-${kind}.csv`; document.body.append(a); a.click(); a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
