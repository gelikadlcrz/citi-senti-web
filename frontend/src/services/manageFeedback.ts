export type ManagedFeedback = {
  reference_code: string
  current_comment: string
  comment_revision: number
  topic_id: number | null
  topic_name: string | null
  citizen_policy_reference: string | null
  self_reported_language: string | null
  submitted_at: string
  edited_at: string | null
  analysis_status: 'pending' | 'processing' | 'completed' | 'failed'
  moderation_status: 'pending_review' | 'approved' | 'flagged' | 'hidden'
}

export async function lookupFeedback(reference: string, accessCode: string, signal: AbortSignal): Promise<ManagedFeedback> {
  const res = await fetch('/api/v1/manage-feedback/lookup', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reference_code: reference.trim(), access_code: accessCode }),
    signal, cache: 'no-store',
  })
  if (res.status === 401) throw new Error('Invalid reference number or private access code. Please check your credentials and try again.')
  if (res.status === 429) throw new Error('Too many attempts. Please wait a minute before trying again.')
  if (res.status === 422) throw new Error('Please check your feedback credentials.')
  if (!res.ok) throw new Error('Feedback retrieval is currently unavailable. Please try again later.')
  const data: ManagedFeedback = await res.json()
  const nullableString = (value: unknown) => value === null || typeof value === 'string'
  if (!data || typeof data.reference_code !== 'string' || typeof data.current_comment !== 'string' ||
      !Number.isSafeInteger(data.comment_revision) || data.comment_revision < 1 ||
      !(data.topic_id === null || Number.isSafeInteger(data.topic_id)) ||
      ![data.topic_name, data.citizen_policy_reference, data.self_reported_language, data.edited_at].every(nullableString) ||
      typeof data.submitted_at !== 'string' || !Number.isFinite(Date.parse(data.submitted_at)) ||
      (data.edited_at !== null && !Number.isFinite(Date.parse(data.edited_at))) ||
      !['pending', 'processing', 'completed', 'failed'].includes(data.analysis_status) ||
      !['pending_review', 'approved', 'flagged', 'hidden'].includes(data.moderation_status)) {
    throw new Error('Unable to read feedback. Please try again later.')
  }
  return data
}

export type EditInput = { comment: string; topic_id: number | null; policy_reference: string; language: string | null; consent: boolean }
export async function mutateFeedback(action: 'update' | 'delete', feedback: ManagedFeedback, accessCode: string, input: EditInput | { confirmed: boolean }, signal: AbortSignal) {
  const res = await fetch(`/api/v1/manage-feedback/${action}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', signal,
    body: JSON.stringify({ ...input, reference_code: feedback.reference_code, access_code: accessCode, expected_revision: feedback.comment_revision, expected_edited_at: feedback.edited_at }),
  })
  if (res.status === 401) throw new Error('Invalid credentials. Verify again.')
  if (res.status === 409) throw new Error('Feedback changed. Verify again before making changes.')
  if (res.status === 422) throw new Error('Check your changes, consent and selected policy topic.')
  if (res.status === 429) throw new Error('Too many attempts. Wait a minute and verify again.')
  if (!res.ok) throw new Error('Operation could not be confirmed. Verify again before retrying.')
  const data = await res.json()
  if (action === 'delete' ? data.deleted !== true : data.saved !== true) throw new Error('Operation could not be confirmed. Verify again before retrying.')
  return data as { deleted?: true; saved?: true; analysis_status?: string }
}
