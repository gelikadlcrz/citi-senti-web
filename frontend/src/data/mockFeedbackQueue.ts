import type { Sentiment } from '../services/adminReporting'

export type ReviewStatus = 'pending_review' | 'approved' | 'flagged' | 'hidden'
export type ProcessingStatus = 'pending' | 'processing' | 'completed' | 'failed'
export type Prediction = { aspect_code: string; sentiment_label: Sentiment | null }
export type Review = { action: string; administrator: string; created_at: string }
export type Feedback = {
  reference_code: string
  original_comment: string
  current_comment: string
  comment_revision: number
  topic: string
  citizen_policy_reference: string
  standardized_policy_name: string
  self_reported_language: string
  submitted_at: string
  edited_at: string | null
  analysis_status: ProcessingStatus
  analysis_error: string | null
  moderation_status: ReviewStatus
  predictions: Prediction[]
  reviews: Review[]
}

// Match the seeded policy topics, while keeping mock data independent of the API.
export const policyTopics = [
  'Traffic and Transportation', 'Environment and Waste Management',
  'Public Safety and Security', 'Health and Sanitation',
  'Education and Youth Development', 'Tourism, Culture and Heritage',
  'Business, Trade and Livelihood', 'Urban Planning, Housing and Land Use',
  'Infrastructure and Public Works', 'Social Welfare and Community Development',
  'Governance and Public Administration', 'Disaster Risk Reduction and Management',
  'Public Utilities and Services', 'Taxes, Revenue and Public Finance', 'Other Policy Issues',
]

type Sample = Pick<Feedback, 'reference_code' | 'topic' | 'original_comment' | 'moderation_status' | 'predictions'> & Partial<Feedback>
const samples: Sample[] = [
  { reference_code: 'FB-1042', topic: policyTopics[12], original_comment: 'Matagal ang pila sa terminal, pero mas maayos na ang traffic management ngayon. Sana mas mabilis din ang pagresponde sa reklamo.', moderation_status: 'pending_review', self_reported_language: 'Code-Switched', citizen_policy_reference: 'Terminal services', predictions: [{aspect_code: 'A04', sentiment_label: 'negative'}, {aspect_code: 'A10', sentiment_label: 'positive'}, {aspect_code: 'A07', sentiment_label: 'negative'}] },
  { reference_code: 'FB-1041', topic: policyTopics[0], original_comment: 'The new loading zones make commuting easier.', moderation_status: 'approved', citizen_policy_reference: 'Loading zones', predictions: [{aspect_code: 'A04', sentiment_label: 'positive'}, {aspect_code: 'A10', sentiment_label: 'positive'}] },
  { reference_code: 'FB-1040', topic: policyTopics[1], original_comment: 'Hindi nasusunod ang schedule ng garbage collection.', moderation_status: 'flagged', self_reported_language: 'Code-Switched', predictions: [{aspect_code: 'A02', sentiment_label: 'negative'}] },
  { reference_code: 'FB-1039', topic: policyTopics[2], original_comment: 'The streetlights near the crossing are not working.', moderation_status: 'hidden', predictions: [{aspect_code: 'A08', sentiment_label: 'negative'}] },
  { reference_code: 'FB-1038', topic: policyTopics[0], original_comment: 'The parking rules need clarification.', moderation_status: 'pending_review', analysis_status: 'failed', analysis_error: 'Mock inference request timed out. No current predictions are available.', predictions: [] },
  { reference_code: 'FB-1037', topic: policyTopics[1], original_comment: 'The waste segregation campaign is helpful.', moderation_status: 'approved', predictions: [{aspect_code: 'A09', sentiment_label: 'positive'}] },
  { reference_code: 'FB-1036', topic: policyTopics[12], original_comment: 'The service takes a long time.', current_comment: 'The service is faster now, but the online form is confusing.', comment_revision: 2, edited_at: '2026-11-30T05:00:00Z', moderation_status: 'pending_review', analysis_status: 'pending', predictions: [] },
  { reference_code: 'FB-1035', topic: '', original_comment: 'Ania ti oras ti serbisyo?', self_reported_language: 'Ilocano', moderation_status: 'pending_review', predictions: [{aspect_code: 'A04', sentiment_label: 'neutral'}] },
  { reference_code: 'FB-1034', topic: policyTopics[3], original_comment: 'The health center has improved its waiting area.', moderation_status: 'approved', predictions: [{aspect_code: 'A04', sentiment_label: 'positive'}] },
  { reference_code: 'FB-1033', topic: policyTopics[8], original_comment: 'The sidewalk repair is ongoing.', moderation_status: 'pending_review', analysis_status: 'processing', predictions: [] },
  { reference_code: 'FB-1032', topic: policyTopics[10], original_comment: 'Please publish clearer instructions for residents.', moderation_status: 'pending_review', predictions: [{aspect_code: 'A07', sentiment_label: 'negative'}] },
  { reference_code: 'FB-1031', topic: policyTopics[4], original_comment: 'Thank you.', moderation_status: 'pending_review', predictions: [] },
]

// Illustrative comments and predictions only; not actual citizen records or model output.
export const mockFeedbackQueue: Feedback[] = samples.map((sample, index) => ({
  current_comment: sample.original_comment,
  comment_revision: 1,
  citizen_policy_reference: '',
  standardized_policy_name: '',
  self_reported_language: 'English',
  submitted_at: new Date(Date.UTC(2026, 10, 30 - index, 2)).toISOString(),
  edited_at: null,
  analysis_status: 'completed',
  analysis_error: null,
  reviews: sample.moderation_status === 'pending_review' ? [] : [{
    action: sample.moderation_status === 'approved' ? 'Approved' : sample.moderation_status === 'flagged' ? 'Flagged' : 'Hidden',
    administrator: 'Demo administrator',
    created_at: new Date(Date.UTC(2026, 10, 30 - index, 4)).toISOString(),
  }],
  ...sample,
}))
