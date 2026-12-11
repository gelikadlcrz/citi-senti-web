import { adminRequest } from './adminAuth'

export type AdminAccount = {
  user_id: number
  username: string
  full_name: string
  is_active: boolean
  created_at: string
}
export type AccountInput = { full_name: string; username: string; password: string }
export type AccountsPage = { accounts: AdminAccount[]; has_more: boolean }
export const ACCOUNT_PAGE_SIZE = 25

export async function getAccounts(offset: number, signal?: AbortSignal): Promise<AccountsPage> {
  return (await adminRequest(`/accounts?offset=${offset}`, { signal })).json()
}

export async function createAccount(input: AccountInput): Promise<AdminAccount> {
  return (await adminRequest('/accounts', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  })).json()
}
