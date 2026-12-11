import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { IconifyIcon } from '../components/IconifyIcon'
import { AdminRequestError } from '../services/adminAuth'
import { ACCOUNT_PAGE_SIZE, createAccount, getAccounts } from '../services/adminAccounts'
import type { AccountsPage } from '../services/adminAccounts'
import '../components/AdminForm.css'
import './AdminAccountsPage.css'

const schema = z.object({
  full_name: z.string().trim().min(1, 'Enter the full name.').max(200, 'Use at most 200 characters.').refine(v => !v.includes('\0'), 'Enter a valid name.'),
  username: z.string().trim().min(3, 'Use at least 3 characters.').max(100, 'Use at most 100 characters.').regex(/^[A-Za-z0-9_.-]+$/, 'Use letters, numbers, periods, underscores, or hyphens only.'),
  password: z.string().min(12, 'Use at least 12 characters.').max(256, 'Use at most 256 characters.').refine(v => v.trim().length > 0 && !v.includes('\0'), 'Enter a valid password.'),
  confirm_password: z.string().min(1, 'Confirm the password.'),
}).refine(v => v.password === v.confirm_password, { path: ['confirm_password'], message: 'Passwords do not match.' })
type FormValues = z.infer<typeof schema>
const empty: FormValues = { full_name: '', username: '', password: '', confirm_password: '' }
const formatDate = (value: string) => new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' }).format(new Date(value))

export function AdminAccountsPage() {
  const { register, handleSubmit, reset, setError, formState: { errors, isSubmitting } } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: empty })
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmation, setShowConfirmation] = useState(false)
  const [success, setSuccess] = useState('')
  const [formError, setFormError] = useState('')
  const [listError, setListError] = useState('')
  const [data, setData] = useState<AccountsPage | null>(null)
  const [offset, setOffset] = useState(0)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    getAccounts(offset, controller.signal)
      .then(result => { if (!controller.signal.aborted) { setData(result); setListError('') } })
      .catch(error => { if (!controller.signal.aborted) setListError(error instanceof AdminRequestError ? error.message : 'Unable to load accounts. Try again.') })
    return () => controller.abort()
  }, [offset, revision])

  const isLoading = !data && !listError

  function refresh(nextOffset = offset) {
    setData(null); setListError(''); setOffset(nextOffset); setRevision(v => v + 1)
  }

  async function submit(values: FormValues) {
    setSuccess(''); setFormError('')
    try {
      const account = await createAccount({ full_name: values.full_name, username: values.username, password: values.password })
      reset(empty); setShowPassword(false); setShowConfirmation(false)
      setSuccess(`Administrator ${account.username} was created successfully. They can now sign in.`)
      refresh(0)
    } catch (error) {
      if (error instanceof AdminRequestError && error.status === 409) {
        setError('username', { type: 'server', message: 'That username is already in use.' }, { shouldFocus: true })
      } else {
        setFormError(error instanceof AdminRequestError ? error.message : 'Unable to confirm account creation. Refresh the account list before retrying.')
      }
    }
  }

  return <div className="aa-page">
    <div className="ar-heading"><div><h1>Manage administrator accounts</h1><p>Create individual accounts for authorized CITI-Senti personnel.</p></div></div>
    <div className="ar-notice aa-notice"><IconifyIcon icon="lucide:shield-check" size={32}/><div><b>Restricted access</b><p>New administrators have the same access as existing administrators. Create accounts only for authorized personnel and share credentials privately.</p></div></div>
    <div className="aa-grid">
      <section className="ar-panel aa-create" aria-labelledby="aa-title">
        <h2 id="aa-title">Create an account</h2><p className="ar-subtitle">Enter the new administrator's details below.</p>
        <form className="aa-form" onSubmit={handleSubmit(submit)} noValidate>
          {success && <div className="aa-success" role="status"><IconifyIcon icon="lucide:circle-check" size={20}/><span>{success}</span></div>}
          {formError && <div className="ar-error" role="alert">{formError}</div>}
          <div className="admin-field"><label htmlFor="aa-name">Full name</label><input id="aa-name" autoComplete="off" maxLength={200} disabled={isSubmitting} aria-invalid={!!errors.full_name} aria-describedby={errors.full_name ? 'aa-name-error' : undefined} {...register('full_name')}/>{errors.full_name && <p id="aa-name-error" className="admin-field-error">{errors.full_name.message}</p>}</div>
          <div className="admin-field"><label htmlFor="aa-username">Username</label><input id="aa-username" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={100} disabled={isSubmitting} aria-invalid={!!errors.username} aria-describedby={`aa-username-hint${errors.username ? ' aa-username-error' : ''}`} {...register('username')}/><p className="aa-hint" id="aa-username-hint">3–100 characters; usernames are case-sensitive.</p>{errors.username && <p id="aa-username-error" className="admin-field-error">{errors.username.message}</p>}</div>
          <div className="admin-field"><label htmlFor="aa-password">Password</label><div className="admin-password-wrap"><input id="aa-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" maxLength={256} disabled={isSubmitting} aria-invalid={!!errors.password} aria-describedby={`aa-password-hint${errors.password ? ' aa-password-error' : ''}`} {...register('password')}/><button type="button" className="admin-password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword(v => !v)}><IconifyIcon icon={showPassword ? 'lucide:eye-off' : 'lucide:eye'} size={20}/></button></div><p className="aa-hint" id="aa-password-hint">At least 12 characters. Use a unique, strong password.</p>{errors.password && <p id="aa-password-error" className="admin-field-error">{errors.password.message}</p>}</div>
          <div className="admin-field"><label htmlFor="aa-confirm">Confirm password</label><div className="admin-password-wrap"><input id="aa-confirm" type={showConfirmation ? 'text' : 'password'} autoComplete="new-password" maxLength={256} disabled={isSubmitting} aria-invalid={!!errors.confirm_password} aria-describedby={errors.confirm_password ? 'aa-confirm-error' : undefined} {...register('confirm_password')}/><button type="button" className="admin-password-toggle" aria-label={showConfirmation ? 'Hide confirmation' : 'Show confirmation'} aria-pressed={showConfirmation} onClick={() => setShowConfirmation(v => !v)}><IconifyIcon icon={showConfirmation ? 'lucide:eye-off' : 'lucide:eye'} size={20}/></button></div>{errors.confirm_password && <p id="aa-confirm-error" className="admin-field-error">{errors.confirm_password.message}</p>}</div>
          <div className="aa-actions"><button type="button" className="ar-button" disabled={isSubmitting} onClick={() => { reset(empty); setSuccess(''); setFormError(''); setShowPassword(false); setShowConfirmation(false) }}>Clear</button><button type="submit" className="ar-button ar-primary" disabled={isSubmitting}><IconifyIcon icon="lucide:users" size={18}/>{isSubmitting ? 'Creating…' : 'Create account'}</button></div>
        </form>
      </section>
      <section className="ar-panel aa-list" aria-labelledby="aa-list-title">
        <div className="aa-list-heading">
          <div><h2 id="aa-list-title">Existing accounts</h2><p className="ar-subtitle">Administrator access and account status.</p></div>
          <button type="button" className="ar-button aa-refresh" disabled={isLoading} onClick={() => refresh()}>
            <IconifyIcon icon="lucide:refresh-cw" size={17}/> Refresh
          </button>
        </div>
        <span className="aa-sr-only" role="status">{isLoading ? 'Loading accounts…' : data ? 'Accounts loaded.' : ''}</span>
        {listError ? (
          <div className="ar-error" role="alert">
            {listError} <button type="button" className="ar-text-button" onClick={() => refresh()}>Retry</button>
          </div>
        ) : (
          <div aria-busy={isLoading}>
            <div className="ar-table-wrap">
              <table className="ar-table aa-table">
                <colgroup><col className="aa-col-name"/><col className="aa-col-status"/><col className="aa-col-date"/></colgroup>
                <thead><tr><th scope="col">Administrator</th><th scope="col">Status</th><th scope="col">Created</th></tr></thead>
                <tbody>
                  {isLoading ? (
                    Array.from({ length: 3 }, (_, i) => (
                      <tr key={`skeleton-${i}`} className="aa-skeleton-row" aria-hidden="true">
                        <td>
                          <span className="aa-skeleton aa-skeleton-name"/>
                          <span className="aa-skeleton aa-skeleton-username"/>
                        </td>
                        <td><span className="aa-skeleton aa-skeleton-status"/></td>
                        <td><span className="aa-skeleton aa-skeleton-date"/></td>
                      </tr>
                    ))
                  ) : data?.accounts.length ? (
                    data.accounts.map(account => (
                      <tr key={account.user_id}>
                        <td><strong>{account.full_name}</strong><span className="aa-username">{account.username}</span></td>
                        <td><span className={`ar-status${account.is_active ? ' ar-status-approved' : ''}`}>{account.is_active ? 'Active' : 'Inactive'}</span></td>
                        <td>{formatDate(account.created_at)}</td>
                      </tr>
                    ))
                  ) : (
                    <tr><td colSpan={3}><p className="ar-empty">No accounts on this page.</p></td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="aa-pagination">
              <span>Page {offset / ACCOUNT_PAGE_SIZE + 1}</span>
              <button type="button" className="ar-button" disabled={isLoading || offset === 0} onClick={() => refresh(Math.max(0, offset - ACCOUNT_PAGE_SIZE))}>Previous</button>
              <button type="button" className="ar-button" disabled={isLoading || !data?.has_more} onClick={() => refresh(offset + ACCOUNT_PAGE_SIZE)}>Next</button>
            </div>
          </div>
        )}
      </section>
    </div>
  </div>
}
