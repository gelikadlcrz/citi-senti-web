"""Provision an administrator only on the configured development Supabase project."""
from getpass import getpass
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict
from dotenv import dotenv_values
from pwdlib import PasswordHash


def main():
    cfg = dotenv_values(Path(__file__).resolve().parents[1] / '.env', interpolate=False)
    dev, prod, url = (cfg.get(k) for k in ('DEV_PROJECT_REF', 'PROD_PROJECT_REF', 'DATABASE_URL'))
    if cfg.get('APP_ENV') != 'development' or not dev or not prod or dev == prod or not url:
        raise SystemExit('Configure separate development and production refs and the development DATABASE_URL in backend/.env.')
    try:
        params = conninfo_to_dict(url)
    except psycopg.Error:
        raise SystemExit('Invalid database URL. Check backend/.env privately.') from None
    if (params.get('user') != f'postgres.{dev}' or not params.get('host', '').endswith('.pooler.supabase.com')
            or params.get('port') != '5432' or params.get('dbname') != 'postgres'
            or params.get('sslmode') not in ('require', 'verify-ca', 'verify-full')
            or 'hostaddr' in params or 'service' in params):
        raise SystemExit('Refusing: use the SSL-enabled development Session pooler URL.')
    print(f'Development project: {dev}')
    if input('Type the DEVELOPMENT project reference to confirm: ').strip() != dev:
        raise SystemExit('Cancelled.')
    username = input('Username: ').strip()
    name = input('Full name: ').strip()
    password = getpass('Password (at least 12 characters): ')
    if not username or len(username) > 100 or not name or len(name) > 200 or not 12 <= len(password) <= 256:
        raise SystemExit('Invalid username, name or password length.')
    if password != getpass('Confirm password: '):
        raise SystemExit('Passwords do not match.')
    try:
        with psycopg.connect(url, connect_timeout=10) as conn:
            row = conn.execute('INSERT INTO public.admin_users(username,full_name,password_hash) VALUES (%s,%s,%s) ON CONFLICT(username) DO NOTHING RETURNING user_id',
                               (username, name, PasswordHash.recommended().hash(password))).fetchone()
        print('Administrator created.' if row else 'Username already exists; no changes made.')
    except psycopg.Error:
        raise SystemExit('Could not create administrator. Check the development database and migrations.') from None


if __name__ == '__main__':
    main()
