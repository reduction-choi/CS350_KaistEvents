# Setup (`backend/.env`)

[← README](../README.md)

## Creating `backend/.env`

All settings go in `backend/.env` (it is not committed to git). Copy the example file and fill it in.

```powershell
cd backend
copy .env.example .env
```

You need **two DB lines and two mail lines**.

```ini
# DB (Supabase)
DATABASE_URL=postgresql://postgres.<project-ref>@aws-1-<region>.pooler.supabase.com:5432/postgres
DATABASE_PASSWORD=<DB password>

# Sender mail account
SMTP_USER=<sender account>@gmail.com
SMTP_PASSWORD=<16-character Google app password>
```

### Finding the DB values (Supabase)

1. In the Supabase dashboard, select the project → **Connect** button at the top
2. Copy the connection string on the **Session pooler** tab (it looks like `postgresql://postgres.<project-ref>:[YOUR-PASSWORD]@aws-…pooler.supabase.com:5432/postgres`)
3. Remove the `:[YOUR-PASSWORD]` part and put the rest in `DATABASE_URL`; put the DB password in `DATABASE_PASSWORD`.
   - You can view or reset the password under **Project Settings → Database**. Special characters can be entered as they are (they are encoded automatically).
   - You can also put the password inside the URL (`postgres.<ref>:password@…`); special characters then need URL encoding.

Notes:
- `https://<ref>.supabase.co` is the REST API address and cannot be used for the DB connection.
- **Direct connection** (`db.<ref>.supabase.co`) is IPv6-only and fails on most networks. Use the Session pooler (port 5432).
- Tables are created automatically when the backend starts (existing data is kept). Every table has RLS enabled, so the Supabase REST API (anon key) cannot read any data. **Do not add RLS policies in Supabase** (password hashes and other data could be exposed).

### Creating the mail values (Gmail)

1. Prepare a Gmail account for sending (a dedicated service account is recommended)
2. Google Account → Security → turn on **2-Step Verification**
3. Create an app password at https://myaccount.google.com/apppasswords → put the 16 characters in `SMTP_PASSWORD` (spaces are fine)
4. Check it:
   ```powershell
   cd backend
   npm run mail:test -- yourid@kaist.ac.kr
   ```
   If you see `Accepted by the mail server`, check your KAIST inbox (or spam folder).

- A normal Gmail password is rejected (an app password is required). A personal Gmail account can send about 500 messages a day.
- The server address is set automatically for `gmail.com` and `naver.com`. For other services, add `SMTP_HOST` (and `SMTP_PORT` if needed, default 465).
- If `SMTP_USER`/`SMTP_PASSWORD` are empty, mail is not actually sent and collects in a **development mailbox**. With the backend in development mode, view it at `http://localhost:5173/api/dev/outbox?to=email`.

### Other settings (optional)

| Variable | Default | Description |
|---|---|---|
| `NODE_ENV` | production if unset | `development` for local runs (see "Run" in the README) |
| `PORT` | `4000` | Backend port |
| `APP_BASE_URL` | `http://localhost:5173` | Base address for links in emails (set to the real address when deployed) |
| `FRONTEND_ORIGIN` | `APP_BASE_URL` | Allowed CORS origin |
| `MAIL_FROM` | `KAIST Events <SMTP_USER>` | Sender display name |
| `SMTP_URL` | – | A URL instead of `SMTP_USER`/`SMTP_PASSWORD` (`smtps://user:pass@host:465`) |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_PASSWORD` / `DB_NAME` | – | Separate values instead of `DATABASE_URL` |
| `FORCE_HTTPS` | on in production | `false` turns off the HTTPS redirect |
| `LIFECYCLE_INTERVAL_MS` / `EMAIL_INTERVAL_MS` | `30000` / `10000` | Scheduler intervals |
| `KAIST_ID` / `KAIST_PASSWORD` / `OTP_EMAIL` / `OTP_EMAIL_PASSWORD` | – | Accounts for collecting KAIST portal notices and email (see [KAIST_SYNC.md](KAIST_SYNC.md)) |
| `KAIST_SYNC_SCHEDULE` | `on` in production | Automatic collection every day at 00:00 KST (`on`/`off`) |
| `KAIST_SYNC_FIRST_RUN_MAX` / `KAIST_SYNC_MAX_PER_RUN` | `50` / `200` | Maximum items on the first run / on each later run |
| `KAIST_ATTACHMENT_MAX_BYTES` / `EVENT_ATTACHMENT_MAX_BYTES` | `10485760` (10 MB) | Maximum size per email attachment / per event attachment |
| `KAIST_PYTHON` | `python` on Windows, `python3` elsewhere | Python used to run the crawler |
| frontend `VITE_API_BASE_URL` | `/api` | API path the frontend calls |
| `TRANSLATION_URL` | – | Optional LibreTranslate-compatible `/translate` endpoint for event title and description |
| `TRANSLATION_API_KEY` | – | Optional API key for the configured translation provider |

Precedence: environment variables set in the terminal > `backend/.env` > defaults in `backend/src/config.js`.
