import { ManageFeedback } from './ManageFeedback'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useAnalysisFlow } from '../components/AnalysisFlowContext'
import { IconifyIcon } from '../components/IconifyIcon'
import { COMMENT_LIMIT } from '../services/analysis'
import { getAspectName, sentimentLabels, truncationNotice } from '../services/analysisResults'
import { getShareFeedbackOptions, submitShareFeedback } from '../services/shareFeedback'
import type { ShareFeedbackOptions, ShareFeedbackResult } from '../services/shareFeedback'
import './ShareFeedbackPage.css'

function ShareModal({ title, children, onCancel, confirmation = false }: { title: string; children: ReactNode; onCancel?: () => void; confirmation?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) element.showModal()
    return () => { if (element?.open) element.close() }
  }, [])
  return <dialog ref={dialog} className={`share-modal ${confirmation ? 'share-modal-confirmation' : ''}`} aria-labelledby="share-modal-title" onCancel={event => { event.preventDefault(); onCancel?.() }}>
    <div className="share-modal-body">
      <div className="share-modal-emblem" aria-hidden="true"><svg viewBox="0 0 48 48" width="48" height="48"><path fill="#155735" d={confirmation ? 'M24 0a24 24 0 1 0 0 48 24 24 0 0 0 0-48' : 'M24 1 45 11v12c0 12-9 20-21 25C12 43 3 35 3 23V11Z'}/><path d="m14 24 7 7 13-15" fill="none" stroke="#cbdad1" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round"/></svg></div>
      <h2 id="share-modal-title">{title}</h2>
      {children}
    </div>
  </dialog>
}

function CredentialRow({ label, value, privateCode = false }: { label: string; value: string; privateCode?: boolean }) {
  const [copyStatus, setCopyStatus] = useState('')
  async function copy() {
    try { await navigator.clipboard.writeText(value); setCopyStatus('Copied') }
    catch { setCopyStatus('Copy unavailable. Select the code and copy manually.') }
  }
  return <div className={`share-credential ${privateCode ? 'share-credential-private' : ''}`}>
    <div><span>{label}</span><strong>{value}</strong><small role="status">{copyStatus}</small></div>
    <button type="button" aria-label={`Copy ${privateCode ? 'private access code' : 'submission reference'}`} onClick={() => { void copy() }}><svg viewBox="0 0 32 32" width="32" height="32" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><rect x="12" y="3" width="17" height="18" rx="3"/><rect x="3" y="12" width="17" height="17" rx="3" fill={privateCode ? '#f2eee3' : '#dbe4de'}/></svg></button>
  </div>
}

export function ShareFeedbackPage() {
  const [activeTab, setActiveTab] = useState<'submit' | 'manage'>('submit')
  const { contributionDraft, setContributionDraft } = useAnalysisFlow()
  const [comment, setComment] = useState(() => contributionDraft?.comment ?? '')
  const [analysis, setAnalysis] = useState(() => contributionDraft)
  const [topic, setTopic] = useState('')
  const [policy, setPolicy] = useState('')
  const [language, setLanguage] = useState('')
  const [consent, setConsent] = useState(false)
  const [notice, setNotice] = useState(false)
  const [noticeConsent, setNoticeConsent] = useState(false)
  const [options, setOptions] = useState<ShareFeedbackOptions | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState<ShareFeedbackResult | null>(null)
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  const count = Array.from(comment).length
  useEffect(() => {
    if (contributionDraft !== null) {
      setContributionDraft(null)
    }
  }, [contributionDraft, setContributionDraft])
  useEffect(() => {
    const controller = new AbortController()
    getShareFeedbackOptions(controller.signal).then(setOptions).catch((e: unknown) => {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Unable to load options.')
    })
    return () => { controller.abort(); request.current?.abort() }
  }, [])
  function reset() {
    setComment(''); setAnalysis(null); setTopic(''); setPolicy(''); setLanguage(''); setConsent(false); setSuccess(null); setError(''); setNotice(false); setNoticeConsent(false)
  }
  const canSubmit = consent && !!options && !!comment.trim() && count <= COMMENT_LIMIT && !busy && !success
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSubmit || request.current) return
    void submitAcceptedFeedback()
  }
  function openNotice() {
    setNoticeConsent(consent)
    setNotice(true)
  }
  function closeNotice() { setNotice(false); setNoticeConsent(false) }
  function acceptNotice() {
    if (!noticeConsent) return
    setConsent(true); closeNotice()
  }
  async function submitAcceptedFeedback() {
    if (request.current || !canSubmit || !consent) return
    const controller = new AbortController()
    request.current = controller; setBusy(true); setError(''); setSuccess(null)
    try {
      const handoff = analysis && analysis.comment === comment ? analysis : null
      if (handoff && !handoff.share_signature) throw new Error('Analysis verification is unavailable. Please analyze your comment again.')
      const transferred = handoff ? {
        analysis: { comment: handoff.comment, predictions: handoff.predictions, model_version: handoff.model_version, mode: handoff.mode, truncation: handoff.truncation },
        analysis_signature: handoff.share_signature,
      } : {}
      const result = await submitShareFeedback({ ...transferred, comment, topic_id: topic ? Number(topic) : null, policy_reference: policy, language: language || null, consent: true }, controller.signal)
      if (!controller.signal.aborted) setSuccess(result)
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Submission could not be confirmed.')
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  return <section className="share-feedback">
<header className="share-intro">
  <h1>
    {activeTab === 'manage'
      ? 'Manage My Feedback'
      : 'Share Feedback'}
  </h1>
  <p>
    {activeTab === 'manage'
      ? 'Use the reference number and private access code from your confirmation.'
      : 'You can contribute without creating an account.'}
  </p>
</header>
<div
  className={`panel share-panel ${
    activeTab === 'manage' ? 'share-panel-manage' : ''
  }`}>
  <div className="share-left">
        <div className="share-tabs" role="group" aria-label="Feedback mode">
        <button
type="button"
          aria-pressed={activeTab === 'submit'}
          onClick={() => setActiveTab('submit')}
        >
          Submit Feedback
        </button>

        <button
          type="button"
          aria-pressed={activeTab === 'manage'}
          disabled={busy}
          onClick={() => setActiveTab('manage')}
        >
          Manage my Feedback
        </button>
      </div>
        {activeTab === 'submit' ? (
        <form onSubmit={submit} aria-busy={busy}>
          <fieldset disabled={busy || success !== null}>
            <label htmlFor="share-topic">Policy / Public Issue-topic (Optional)</label>
            <select id="share-topic" value={topic} onChange={e => { setTopic(e.target.value); setSuccess(null) }}><option value="">Select a topic</option>{options?.topics.map(t => <option key={t.topic_id} value={t.topic_id}>{t.topic_name}</option>)}</select>
            <label htmlFor="share-policy">Specific policy, ordinance, program, or service (optional)</label>
            <input id="share-policy" maxLength={255} value={policy} onChange={e => { setPolicy(e.target.value); setSuccess(null) }} placeholder="e.g., transport terminal operations" />
            <label htmlFor="share-language">Self-reported language (optional)</label>
            <select id="share-language" value={language} onChange={e => { setLanguage(e.target.value); setSuccess(null) }}><option value="">Select a language</option>{options?.languages.map(l => <option key={l}>{l}</option>)}</select>
            <label htmlFor="share-comment">Your Feedback</label>
            <div className="share-textarea"><textarea id="share-comment" required value={comment} aria-describedby="share-count" onChange={e => { setComment(Array.from(e.target.value).slice(0, COMMENT_LIMIT).join('')); setAnalysis(null); setSuccess(null) }} placeholder="Enter a comment about a Baguio City policy, program, or service..."/><span id="share-count">{count.toLocaleString('en-US')} / 1,000</span></div>
            {!analysis && <p role="status">Feedback will be analyzed by the configured live ACD and ACSA models on submission.</p>}
            {analysis && <section aria-label="Transferred analysis results">
              <p role="status">Existing analysis will be saved with this feedback ({analysis.predictions.length} detected aspects). Editing the comment will require a new analysis on submission.</p>
              <p>Model version: {analysis.model_version}</p>
              {analysis.predictions.length > 0 ? <ul>{analysis.predictions.map(prediction => <li key={prediction.aspect_code}>{getAspectName(prediction.aspect_code)} — {sentimentLabels[prediction.sentiment]}</li>)}</ul> : <p>No supported aspects detected.</p>}
              {truncationNotice(analysis) && <p>{truncationNotice(analysis)}</p>}
            </section>}
            <div className="share-consent share-review-consent">
              <input id="share-review-consent" type="checkbox" checked={consent} aria-labelledby="share-review-copy" onChange={event => { if (event.target.checked) openNotice(); else setConsent(false) }}/>
              <div id="share-review-copy"><label htmlFor="share-review-consent">I have read the </label><button type="button" className="share-link" onClick={openNotice}>Privacy Notice</button><label htmlFor="share-review-consent"> and consent to the collection, storage, and processing of this feedback.</label></div>
            </div>
            <div className="share-actions"><button type="button" onClick={reset}>Cancel</button><button type="submit" disabled={!canSubmit}><IconifyIcon icon="lucide:send" size={18}/>{busy ? 'Submitting…' : 'Submit Feedback'}</button></div>
          </fieldset>
                    {error && <p role="alert">{error}</p>}
        </form>
        ) : (
          <ManageFeedback />
        )}
      </div>
    {activeTab === 'submit' && (
  <aside className="share-aside">
  <article><h3><IconifyIcon icon="lucide:shield" size={25}/>Before you submit</h3><p>Contributed comments are stored for authorized review. Public Insights is intended to show aggregated results only.</p></article>
        <article><h3><IconifyIcon icon="lucide:lock" size={25}/>Manage without an account</h3><p>Successful submissions receive a reference number and a private access code. Keep both safe.</p></article>
        <article><h3><IconifyIcon icon="lucide:info" size={25}/>Important distinction</h3><p>A temporary analysis is not a saved contribution. Only feedback submitted with explicit consent enters the review workflow.</p></article>
      </aside>)}
    </div>
    {notice && <ShareModal title="Privacy Notice & Consent" onCancel={closeNotice}>
      <p className="share-modal-lead">Please review how your feedback will be collected, processed, and stored before submission.</p>
      <div className="share-privacy-block"><h3>What we collect</h3><ul><li>Your submitted feedback text (up to 1,000 characters).</li><li>Optional policy topic and specific ordinance, program, or service information.</li><li>Optional self-reported language (English, Tagalog, Ilocano, Mixed, or Unspecified).</li><li>Your consent confirmation and relevant submission records.</li></ul></div>
      <div className="share-privacy-block"><h3>How Your Feedback Is Used</h3><ul><li>To identify policy-related aspects and classify their corresponding sentiments using CITI-Senti’s Glot500-m model.</li><li>To support academic research on multilingual citizen feedback and local governance.</li><li>To generate aggregated statistics and insights from eligible, approved submissions.</li></ul></div>
      <div className="share-privacy-block"><h3>Privacy and Data Protection</h3><ul><li>Individual feedback comments are not publicly displayed.</li><li>Only authorized administrators can access submitted feedback records.</li><li>Public Insights displays aggregated statistics rather than individual comments.</li><li>Your feedback is stored only after you voluntarily submit it with your consent.</li></ul></div>
      <div className="share-privacy-block"><h3>Important Reminders</h3><ul><li>Feedback analysis and permanent submission are separate actions.</li><li>Automated sentiment predictions may contain errors and do not represent official government findings.</li><li>CITI-Senti is an academic research platform and is not affiliated with the City Government of Baguio.</li><li>Keep your private access code confidential, as it cannot be recovered if lost.</li></ul></div>
      <div className="share-modal-consent"><input id="share-modal-consent" type="checkbox" checked={noticeConsent} onChange={event => setNoticeConsent(event.target.checked)}/><label htmlFor="share-modal-consent">I have read and understood the Privacy Notice and voluntarily consent to the collection, storage, and processing of my feedback for the purposes described above.</label></div>
      <div className="share-modal-actions"><button type="button" onClick={closeNotice}>Go back</button><button type="button" className="share-primary" disabled={!noticeConsent} onClick={acceptNotice}>I accept</button></div>
      <p className="share-modal-note">Accepting records your consent on this form. Feedback is stored only when you select Submit Feedback.</p>
    </ShareModal>}
    {success && <ShareModal title="Feedback Submitted" confirmation>
      <p className="share-modal-lead">Your contribution has been saved and is awaiting review.</p>
      <CredentialRow label="Submission Reference" value={success.reference_code}/>
      <CredentialRow label="Private Access Code · Shown Once" value={success.access_code} privateCode/>
      <div className="share-credential-warning"><svg viewBox="0 0 32 32" width="32" height="32" fill="none" stroke="#b89440" strokeWidth="2.3" aria-hidden="true"><path d="M16 3 30 28H2Z"/><path d="M16 11v8m0 3v2"/></svg><p>Keep both values in a secure place. The access code cannot be retrieved if lost and should never be shared.</p></div>
      <p className="share-modal-analysis" role="status">{success.analysis_status === 'completed' ? 'Analysis completed.' : success.analysis_status === 'failed' ? 'Analysis could not be completed. Your feedback is saved; do not submit it again.' : 'Analysis could not be confirmed as complete. Your feedback is saved; do not submit it again.'}</p>
      <button type="button" className="share-primary share-acknowledge" onClick={reset}><svg viewBox="0 0 24 24" width="27" height="27" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="m3 12 6 6L21 5"/></svg>I have saved my credentials</button>
    </ShareModal>}
  </section>
}
