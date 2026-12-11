export type AdminCredentials = { username: string; password: string }
export type AdminSession = { user_id: number; username: string; full_name: string }
export type SignInResult =
  | { ok: true }
  | { ok: false; reason: 'invalid-credentials' | 'rate-limited' | 'unavailable' }

const base = '/api/v1/admin'
export const ADMIN_LOGIN_ENDPOINT = `${base}/login`

export class AdminRequestError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function adminRequest(path: string, init?: RequestInit) {
  const res = await fetch(base + path, { ...init, credentials: 'same-origin', cache: 'no-store' })
  if (!res.ok) {
    if (res.status === 401 && path !== '/session' && path !== '/login') {
      window.dispatchEvent(new Event('citi-admin-expired'))
    }
    const body = await res.json().catch(() => null)
    throw new AdminRequestError(res.status, typeof body?.detail === 'string' ? body.detail : `Request failed (${res.status}).`)
  }
  return res
}

export async function getSession(signal?: AbortSignal): Promise<AdminSession> {
  return (await adminRequest('/session', { signal })).json()
}
export const logout = () => adminRequest('/logout', { method: 'POST' })

export async function signInAdmin(credentials: AdminCredentials): Promise<SignInResult> {
  try {
    await adminRequest('/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials),
    })
    return { ok: true }
  } catch (error) {
    if (error instanceof AdminRequestError && error.status === 401) return { ok: false, reason: 'invalid-credentials' }
    if (error instanceof AdminRequestError && error.status === 429) return { ok: false, reason: 'rate-limited' }
    return { ok: false, reason: 'unavailable' }
  }
}
