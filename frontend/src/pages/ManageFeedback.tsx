import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { IconifyIcon } from '../components/IconifyIcon'
import { lookupFeedback, mutateFeedback } from '../services/manageFeedback.ts'
import type { ManagedFeedback, EditInput } from '../services/manageFeedback.ts'
import { getShareFeedbackOptions } from '../services/shareFeedback'
import type { ShareFeedbackOptions } from '../services/shareFeedback'
import './ManageFeedback.css'

const formatDate = (value: string | null) => value ? new Intl.DateTimeFormat('en-PH', { dateStyle: 'long', timeZone: 'Asia/Manila' }).format(new Date(value)) : 'Not yet edited'

export function ManageFeedback() {
  const [reference, setReference] = useState('')
  const [accessCode, setAccessCode] = useState('')
  const [showAccessCode, setShowAccessCode] = useState(false)
  const [feedback, setFeedback] = useState<ManagedFeedback | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [modal, setModal] = useState<'edit' | 'delete' | null>(null)
  const [notice, setNotice] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => { request.current?.abort() }, [])

  function clearResult() { setFeedback(null); setError(''); setNotice(''); setModal(null) }
  function closeFeedback() {
    clearResult(); setReference(''); setAccessCode(''); setShowAccessCode(false)
  }
  async function handleLookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (request.current || !reference.trim() || !accessCode.trim()) return
    const controller = new AbortController()
    request.current = controller
    clearResult(); setBusy(true); setShowAccessCode(false)
    try {
      const result = await lookupFeedback(reference, accessCode, controller.signal)
      if (!controller.signal.aborted) setFeedback(result)
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Unable to retrieve feedback.')
    } finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  async function handleMutation(input: EditInput | { confirmed: boolean }) {
    if (!feedback || !modal || request.current) return
    const action: 'update' | 'delete' =
      modal === 'edit' ? 'update' : 'delete'
    const controller = new AbortController()
    request.current = controller
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await mutateFeedback(action, feedback, accessCode, input, controller.signal)
      if (controller.signal.aborted) return
      setModal(null)
      if (action === 'delete') {
        closeFeedback(); setNotice('Your feedback has been permanently deleted.')
      } else {
        setFeedback(null)
        setNotice(result.analysis_status === 'failed' ? 'Changes saved. Analysis could not be completed.' : 'Changes saved. Your contribution is awaiting review.')
        try {
          const latest = await lookupFeedback(reference, accessCode, controller.signal)
          if (!controller.signal.aborted) setFeedback(latest)
        } catch {
          if (!controller.signal.aborted) setError('Changes saved. Verify credentials again to view your updated contribution.')
        }
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        setModal(null); setFeedback(null)
        setError(e instanceof Error ? e.message : 'Operation could not be confirmed. Verify again before retrying.')
      }
    } finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <section className="manage-feedback" aria-labelledby="manage-feedback-title">
    <h2 id="manage-feedback-title">Secure Access</h2>
    <form onSubmit={handleLookup} aria-busy={busy}>
      <fieldset disabled={busy} className="manage-credentials">
        <div><label htmlFor="manage-reference">Submission Reference</label>
          <input id="manage-reference" value={reference} maxLength={50} autoComplete="off" spellCheck={false} required placeholder="Enter your reference number" onChange={e => { setReference(e.target.value); clearResult() }}/></div>
        <div><label htmlFor="manage-access-code">Private Access Code</label>
          <div className="manage-password-field"><input id="manage-access-code" type={showAccessCode ? 'text' : 'password'} value={accessCode} maxLength={128} autoComplete="off" spellCheck={false} required placeholder="Enter your private access code" onChange={e => { setAccessCode(e.target.value); clearResult() }}/>
            <button type="button" className="manage-password-toggle" aria-label={showAccessCode ? 'Hide private access code' : 'Show private access code'} onClick={() => setShowAccessCode(v => !v)}><IconifyIcon icon={showAccessCode ? 'lucide:eye-off' : 'lucide:eye'} size={20}/></button></div></div>
        <div className="share-actions"><button type="submit" disabled={busy || !reference.trim() || !accessCode.trim()}><IconifyIcon icon="lucide:lock" size={18}/>{busy ? 'Verifying…' : 'Verify Credentials'}</button></div>
      </fieldset>
    </form>
    <div className={`manage-status ${error ? 'manage-status-error' : feedback ? 'manage-status-verified' : ''}`} role={error ? 'alert' : 'status'}>
      <IconifyIcon icon={error ? 'lucide:alert-triangle' : feedback ? 'lucide:check' : 'lucide:info'} size={20}/>
      {error || (busy ? 'Verifying your credentials…' : feedback ? 'Identity verified for this submission · manage your feedback.' : 'Identity unverified · enter both credentials to manage your feedback.')}
    </div>
    {notice && <p role="status" className="manage-status manage-status-verified">{notice}</p>}
    {feedback ? <div className="manage-contribution">
      <h2>Your Current Contribution</h2>
      <p className="manage-comment">{feedback.current_comment}</p>
      <dl className="manage-details">
        <div><dt>Policy Topic</dt><dd>{feedback.topic_name || 'Not specified'}</dd></div>
        <div><dt>Language</dt><dd>{feedback.self_reported_language || 'Not specified'}</dd></div>
        <div><dt>Last edited</dt><dd>{formatDate(feedback.edited_at)}</dd></div>
        <div><dt>Specific policy</dt><dd>{feedback.citizen_policy_reference || 'Not specified'}</dd></div>
        <div><dt>Analysis status</dt><dd>{feedback.analysis_status === 'failed' ? 'Analysis unavailable' : feedback.analysis_status}</dd></div>
        <div><dt>Review status</dt><dd>{feedback.moderation_status === 'pending_review' ? 'Pending Review' : feedback.moderation_status}</dd></div>
      </dl>
      <div className="manage-footer">
        <p className="manage-note">Edits trigger renewed review; text changes also trigger NLP reanalysis.</p>
        <div className="share-actions">
          <button type="button" disabled={busy} onClick={closeFeedback}>Close submission</button>
          <button type="button" disabled={busy} onClick={() => setModal('edit')}>
            <IconifyIcon icon="lucide:pencil" size={17}/>Edit
          </button>
          <button className="manage-danger" type="button" disabled={busy} onClick={() => setModal('delete')}>
            <IconifyIcon icon="lucide:trash-2" size={18}/>Delete
          </button>
        </div>
      </div>
      {modal && <ManageDialog key={modal} mode={modal} feedback={feedback} busy={busy} onCancel={() => setModal(null)} onConfirm={handleMutation}/>}
    </div> : <p className="manage-note">Keep both credentials confidential. Lost private access codes cannot be recovered.</p>}
  </section>
}

function ManageDialog({ mode, feedback, busy, onCancel, onConfirm }: { mode: 'edit' | 'delete'; feedback: ManagedFeedback; busy: boolean; onCancel: () => void; onConfirm: (input: EditInput | { confirmed: boolean }) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [comment, setComment] = useState(feedback.current_comment)
  const [topic, setTopic] = useState(feedback.topic_id === null ? '' : String(feedback.topic_id))
  const [policy, setPolicy] = useState(feedback.citizen_policy_reference || '')
  const [language, setLanguage] = useState(feedback.self_reported_language || '')
  const [consent, setConsent] = useState(false)
  const [options, setOptions] = useState<ShareFeedbackOptions | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const el = dialog.current
    el?.showModal()
    const controller = new AbortController()
    if (mode === 'edit') getShareFeedbackOptions(controller.signal).then(data => { if (!controller.signal.aborted) setOptions(data) }).catch(() => { if (!controller.signal.aborted) setError('Unable to load policy options. Close and reopen this dialog.') })
    return () => { controller.abort(); el?.close() }
  }, [mode])
  const topicId = topic ? Number(topic) : null
  const changed = comment.trim() !== feedback.current_comment || topicId !== feedback.topic_id || policy.trim() !== (feedback.citizen_policy_reference || '') || (language || null) !== feedback.self_reported_language
  const count = Array.from(comment).length
  const canSave = !!options && changed && consent && !!comment.trim() && count <= 1000 && !busy
  return <dialog ref={dialog} className="share-modal manage-dialog" aria-labelledby="manage-dialog-title" onCancel={e => { e.preventDefault(); if (!busy) onCancel() }}>
    <div className="share-modal-body">
      <h2 id="manage-dialog-title">{mode === 'edit' ? 'Edit Feedback' : 'Delete Feedback?'}</h2>
      {mode === 'edit' ? <form onSubmit={e => { e.preventDefault(); if (canSave) onConfirm({ comment, topic_id: topicId, policy_reference: policy, language: language || null, consent: true }) }}>
        <p className="share-modal-lead">Your original comment will be retained. Changes will be reviewed again.</p>
        <fieldset disabled={busy} className="manage-edit-fields">
          <label htmlFor="edit-comment">Feedback</label><textarea id="edit-comment" rows={5} value={comment} onChange={e => setComment(e.target.value)} required/><p className="manage-note">{count}/1000 characters</p>
          <label htmlFor="edit-topic">Policy Topic</label><select id="edit-topic" value={topic} onChange={e => setTopic(e.target.value)}><option value="">Not specified</option>{feedback.topic_id !== null && !options?.topics.some(t => t.topic_id === feedback.topic_id) && <option value={feedback.topic_id}>{feedback.topic_name || 'Current topic'}</option>}{options?.topics.map(t => <option key={t.topic_id} value={t.topic_id}>{t.topic_name}</option>)}</select>
          <label htmlFor="edit-policy">Specific policy</label><input id="edit-policy" value={policy} maxLength={255} onChange={e => setPolicy(e.target.value)}/>
          <label htmlFor="edit-language">Language</label><select id="edit-language" value={language} onChange={e => setLanguage(e.target.value)}><option value="">Not specified</option>{options?.languages.map(l => <option key={l}>{l}</option>)}</select>
          <details className="share-privacy-block"><summary>Privacy Notice</summary><p>Your updated feedback and optional policy and language information are stored for academic research, NLP analysis and authorized review. Public insights contain aggregated statistics, not individual comments. Automated predictions may contain errors. Keep your access code private. CITI-Senti is not affiliated with the City Government of Baguio.</p></details>
          <div className="share-modal-consent"><input id="edit-consent" type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)}/><label htmlFor="edit-consent">I have read the Privacy Notice and consent to the storage and processing of my updated feedback.</label></div>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="share-modal-actions"><button type="button" disabled={busy} onClick={onCancel}>Cancel</button><button type="submit" className="share-primary" disabled={!canSave}>{busy ? 'Saving…' : 'Confirm Edit'}</button></div>
      </form> : <><p className="share-modal-lead">This permanently removes your feedback and its associated analysis and review records. This action cannot be undone.</p><div className="share-modal-actions"><button type="button" disabled={busy} onClick={onCancel}>Cancel</button><button type="button" className="manage-danger" disabled={busy} onClick={() => onConfirm({ confirmed: true })}>{busy ? 'Deleting…' : 'Confirm Delete'}</button></div></>}
    </div>
  </dialog>
}
