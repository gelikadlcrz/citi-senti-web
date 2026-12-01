import { AdminRequestError } from './adminReporting'
import type { FeedbackOrigin, Sentiment } from './adminReporting'

export type ReviewStatus = 'pending_review' | 'approved' | 'flagged' | 'hidden'
export type ProcessingStatus = 'pending' | 'processing' | 'completed' | 'failed'
export type FeedbackSummary = {
  submission_id: number
  reference_code: string
  source: FeedbackOrigin
  topic_id: number | null
  topic: string
  submitted_at: string
  edited_at: string | null
  comment_revision: number
  analysis_status: ProcessingStatus
  moderation_status: ReviewStatus
}
export type Feedback = FeedbackSummary & {
  submitted_topic_id: number | null
  submitted_topic: string
  admin_topic_id: number | null
  original_comment: string
  current_comment: string
  citizen_policy_reference: string
  standardized_policy_name: string
  self_reported_language: string
  analyzed_at: string | null
  model_version: string | null
  analysis_error: string | null
  predictions: { aspect_code: string; sentiment_label: Sentiment | null }[]
  reviews: { review_id: number; action_type: string; action: string; administrator: string; created_at: string; previous_value: string | null; new_value: string | null; review_note: string | null }[]
}
export type FeedbackPage = { items: FeedbackSummary[]; total: number; page: number; page_size: number; writes_enabled: boolean }
export type FeedbackOptions = { topics: { id: number; name: string; is_active: boolean }[]; aspects: { code: string; name: string }[]; writes_enabled: boolean }
export type FeedbackFilters = { search: string; status: string; processing: string; topic: string; aspect: string; sentiment: string; from: string; to: string; source: string }
export const initialFeedbackFilters: FeedbackFilters = { search: '', status: '', processing: '', topic: '', aspect: '', sentiment: '', from: '', to: '', source: '' }

const base = '/api/v1/admin/feedback'
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(base + path, { ...init, credentials: 'same-origin', cache: 'no-store' })
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event('citi-admin-expired'))
    const body = await res.json().catch(() => null)
    throw new AdminRequestError(res.status, typeof body?.detail === 'string' ? body.detail : `Feedback request failed (${res.status}).`)
  }
  return res.json() as Promise<T>
}
export function feedbackQuery(filters: FeedbackFilters, page: number, pageSize: number) {
  const q = new URLSearchParams({ page: String(page), page_size: String(pageSize) })
  for (const key of ['search', 'status', 'processing', 'aspect', 'sentiment', 'from', 'to', 'source'] as const) {
    const value = filters[key].trim()
    if (value) q.set(key, value)
  }
  if (filters.topic === '__unspecified') q.set('unspecified_topic', 'true')
  else if (filters.topic) q.set('topic_id', filters.topic)
  return q.toString()
}
export const getFeedbackPage = (query: string, signal?: AbortSignal) => request<FeedbackPage>('?' + query, { signal })
export const getFeedbackOptions = (signal?: AbortSignal) => request<FeedbackOptions>('/filters', { signal })
export const getFeedbackDetail = (id: number, signal?: AbortSignal) => request<Feedback>('/' + id, { signal })
const expectedState = (record: Feedback) => ({ expected_revision: record.comment_revision, expected_edited_at: record.edited_at, expected_moderation_status: record.moderation_status })
const patch = (path: string, body: object) => request<Feedback>(path, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
export const moderateFeedback = (record: Feedback, action: 'approve' | 'flag' | 'hide') => patch(`/${record.submission_id}/moderation`, { ...expectedState(record), action })
export const saveFeedbackPolicy = (record: Feedback, policy: string, topic: number | null) => patch(`/${record.submission_id}/policy`, { ...expectedState(record), standardized_policy_name: policy, expected_policy_name: record.standardized_policy_name, admin_topic_id: topic, expected_admin_topic_id: record.admin_topic_id, expected_submitted_topic_id: record.submitted_topic_id })
