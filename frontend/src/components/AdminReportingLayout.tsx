import { useEffect, useState } from 'react'
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router'
import { IconifyIcon } from './IconifyIcon'
import { AdminRequestError, getSession, logout } from '../services/adminAuth'
import './AdminReporting.css'
import { SessionSkeleton, ActionLoading } from './AdminSkeleton'

const links = [
  { to: '/admin/dashboard', title: 'Overview', icon: 'lucide:message-square-text' },
  { to: '/admin/feedback', title: 'Feedback Management', icon: 'lucide:send' },
  { to: '/admin/insights', title: 'Policy Insights & Reports', icon: 'lucide:chart-no-axes-column-increasing' },
  { to: '/admin/accounts', title: 'Administrator Accounts', icon: 'lucide:users' },
] as const
export function AdminReportingLayout() {
  const [user, setUser] = useState<{ full_name: string } | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'unauthorized' | 'error'>('loading')
  const [retry, setRetry] = useState(0)
  const [collapsed, setCollapsed] = useState(false)
  const [error, setError] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const navigate = useNavigate(); const { pathname } = useLocation()
  useEffect(() => {
    const controller = new AbortController()
    getSession(controller.signal).then(u => { if (!controller.signal.aborted) { setUser(u); setState('ready') } }).catch(e => { if (!controller.signal.aborted) setState(e instanceof AdminRequestError && e.status === 401 ? 'unauthorized' : 'error') })
    const expired = () => { setUser(null); setState('unauthorized') }
    window.addEventListener('citi-admin-expired', expired)
    return () => { controller.abort(); window.removeEventListener('citi-admin-expired', expired) }
  }, [retry])
  if (state === 'unauthorized') return <Navigate to="/admin/login" replace />
  if (state === 'loading') return <SessionSkeleton/>
  if (state !== 'ready') return <main className="ar-session"><p>Unable to verify your session.</p><button onClick={() => { setState('loading'); setRetry(n => n + 1) }}>Retry</button> <NavLink to="/admin/login">Return to login</NavLink></main>
  const insights = pathname.startsWith('/admin/insights'); const feedback = pathname.startsWith('/admin/feedback'); const accounts = pathname.startsWith('/admin/accounts')
  async function signOut() { if (signingOut) return; setSigningOut(true); setError(''); try { await logout(); setUser(null); navigate('/admin/login', { replace: true }) } catch { setError('Logout failed. Please retry.') } finally { setSigningOut(false) } }
  return <div className={`ar-shell${collapsed ? ' ar-collapsed' : ''}`}>
    <aside className="ar-sidebar" aria-label="Administrator navigation">
      <div className="ar-brand"><NavLink to="/admin/dashboard"><img src="/citi-senti-mark.svg" alt=""/><span><strong>CITI-Senti</strong><small>Administrator Portal</small></span></NavLink><button aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed} onClick={() => setCollapsed(v => !v)}><IconifyIcon icon={collapsed ? 'lucide:panel-left-open' : 'lucide:panel-left-close'} size={23}/></button></div>
      <nav>{links.map(l => <NavLink key={l.to} to={l.to} title={l.title} className={({ isActive }) => isActive ? 'ar-active' : ''}><IconifyIcon icon={l.icon} size={22}/><span>{l.title}</span></NavLink>)}</nav>
      <div className="ar-side-bottom"><div title={user?.full_name}><IconifyIcon icon="lucide:users" size={22}/><span>{user?.full_name || 'Administrator'}</span></div><button onClick={signOut} disabled={signingOut} title="Log out" aria-busy={signingOut}><IconifyIcon icon="lucide:arrow-left" size={22}/><span>{signingOut ? <ActionLoading message="Logging out…"/> : "Log Out"}</span></button>{error && <p role="alert">{error}</p>}</div>
    </aside>
    <div className="ar-workspace"><header className="ar-topbar"><h2>{insights ? 'Policy Insights and Reports' : feedback ? 'Feedback Management' : accounts ? 'Administrator Accounts' : 'Dashboard Overview'}</h2><p>{insights ? 'Investigate aspect frequency, sentiment trends, and policy-level patterns.' : feedback ? 'Review records, moderate submissions, and preserve original feedback.' : accounts ? 'Create authorized administrator accounts and review account status.' : 'Feedback volume, aspect classifications, and records requiring review.'}</p></header><main className="ar-main"><Outlet /></main></div>
  </div>
}
