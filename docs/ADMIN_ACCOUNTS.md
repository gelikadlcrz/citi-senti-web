# Administrator authentication and accounts

CITI-Senti uses its existing PostgreSQL `public.admin_users` table for administrator identities. Citizens do not register or obtain administrator privileges. Account creation is available only to signed-in, active administrators. All administrators currently share the same permissions; there is no separate super-admin role.

## Local setup

Use the existing development Supabase database and `backend/.env`. Do not point testing at production. The existing migrations already create `admin_users`; no additional migration is required for this feature.

From `backend/`, with the project's virtual environment active:

```bash
python -m pip install -r requirements-admin.txt
fastapi dev app/main.py
```

If no administrator exists yet, provision the first account in the development database using the existing guarded CLI script (in a separate terminal):

```bash
python scripts/create_reporting_admin.py
```

The script requires `APP_ENV=development`, distinct `DEV_PROJECT_REF` and `PROD_PROJECT_REF`, and the SSL-enabled development Session pooler `DATABASE_URL`. It prompts for the project reference and password. Do not put passwords in environment variables, seed data, or commits. For the integrated analysis features, install the existing model requirements separately as documented.

From `frontend/`:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Open the frontend URL printed by Vite (normally `http://localhost:5173/admin/login`). Vite proxies `/api` to FastAPI at port 8000. Use a single origin for the browser-facing frontend/API; in production, preserve the public Host header when reverse proxying `/api` and use HTTPS with `APP_ENV=production` so session cookies are Secure.

## Account workflow

1. Sign in with an existing administrator account.
2. Select **Administrator Accounts** in the administrator sidebar.
3. Enter the new person's full name, username, password and confirmation. Usernames are case-sensitive, 3–100 characters, and permit ASCII letters, digits, periods, underscores and hyphens. Full names are 1–200 characters after trimming. Passwords are 12–256 characters, not trimmed, and cannot be all whitespace or contain NUL.
4. Select **Create account**. The new account is active immediately. The existing administrator stays signed in, and the list refreshes to its first page. Passwords are not returned by the API or shown in the list; communicate credentials securely to the intended administrator.
5. To verify, sign out and log in with the new credentials, or use a separate browser profile.

Account listing is read-only, paginated in groups of 25, newest user ID first, and includes full name, username, active status, and creation date (Asia/Manila). Account editing, password reset, deactivation controls and a creation audit trail are outside this feature. The existing exact-case uniqueness constraint is retained; existing CLI-created usernames remain compatible with login, even if they do not meet the new creation form's rules.

## API

All endpoints use the existing `/api/v1/admin` prefix and no-store responses. The cookie is HttpOnly, SameSite=Strict and scoped to that API prefix. Session IDs are opaque random tokens with an eight-hour lifetime; logout revokes them.

| Method | Path | Behavior |
|---|---|---|
| POST | `/login` | Verify username/password; set session cookie; 401 invalid credentials, 429 excessive attempts |
| GET | `/session` | Return active administrator's ID, username and full name; 401 without an active session |
| POST | `/logout` | Revoke session and clear cookie |
| GET | `/accounts?offset=0` | Return `{accounts, has_more}`; requires active session |
| POST | `/accounts` | Create an active administrator; returns public account metadata and 201 |

Account creation accepts JSON with `username`, `full_name`, and `password`. Confirmation is a client-side safeguard, not sent to the API. Server-side validation rejects malformed or unexpected fields (422). Duplicate usernames return 409 using PostgreSQL's unique constraint; passwords are hashed with Argon2 before insertion. Cross-origin mutations are rejected (403); missing/expired or inactive sessions return 401. A missing/unavailable database returns 503. Existing bcrypt hashes remain accepted for login. The account write transaction checks that the creator is active. Account creation is independent of the feedback moderation write flag.

## Verification

From `backend/` with dependencies installed:

```bash
python -m unittest discover -s tests -p 'test_admin_accounts.py' -v
python -m unittest discover -s tests -p 'test_admin_*.py' -v
```

From `frontend/`:

```bash
pnpm lint
pnpm build
```

Manual development checks: confirm anonymous users cannot open `/admin/accounts` or call its API; valid login works; invalid login displays an error; password visibility controls work; mismatched passwords are rejected; duplicate usernames show an error; the newly created account appears in the list and can sign in; logout revokes access; refresh retains a valid session; test narrow viewport layout and keyboard navigation. Also confirm feedback moderation and reports still work under the same session.

## Deployment limitations

The repository's existing login sessions and rate limiter remain in process memory. Run a single API worker for the current prototype; server restart invalidates all sessions. Before a multi-worker/public production deployment, move sessions and rate limiting to shared storage, add account lifecycle/audit controls and review proxy configuration, HTTPS and access policies. Do not expose `admin_users` directly through a public database client.
