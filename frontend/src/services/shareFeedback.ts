import type { AnalysisResult } from './analysis'
export type PolicyTopic = { topic_id: number; topic_name: string }
export type ShareFeedbackOptions = { topics: PolicyTopic[]; languages: string[] }
export type ShareFeedbackInput = { comment: string; topic_id: number | null; policy_reference: string; language: string | null; consent: boolean; analysis?: Omit<AnalysisResult, 'share_signature'>; analysis_signature?: string }
export type ShareFeedbackResult = { saved: true; reference_code: string; access_code: string; analysis_status: 'completed' | 'failed' | 'unknown'; moderation_status: 'pending_review' }
const base = '/api/v1/share-feedback'
export async function getShareFeedbackOptions(signal: AbortSignal): Promise<ShareFeedbackOptions> {
  const res = await fetch(`${base}/options`, { signal, cache: 'no-store' })
  if (!res.ok) throw new Error('Unable to load policy topics. Please reload to retry.')
  const data = await res.json()
  if (!Array.isArray(data.topics) || !data.topics.every((t: PolicyTopic) => Number.isSafeInteger(t.topic_id) && typeof t.topic_name === 'string') || !Array.isArray(data.languages) || !data.languages.every((l: unknown) => typeof l === 'string')) throw new Error('Invalid feedback options.')
  return data
}
export async function submitShareFeedback(input: ShareFeedbackInput, signal: AbortSignal): Promise<ShareFeedbackResult> {
  const res = await fetch(`${base}/submit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal, cache: 'no-store' })
  if (res.status === 422) throw new Error(input.analysis ? 'Please check your selected options or analyze the comment again if the transferred result is no longer valid.' : 'Please check your feedback and selected options.')
  if (!res.ok) throw new Error('Submission could not be confirmed. Contact support before retrying to avoid duplicates.')
  const data = await res.json()
  if (data.saved !== true || typeof data.reference_code !== 'string' || !data.reference_code || typeof data.access_code !== 'string' || !data.access_code || !['completed', 'failed', 'unknown'].includes(data.analysis_status) || data.moderation_status !== 'pending_review') throw new Error('Submission could not be confirmed. Contact support before retrying.')
  return data
}
