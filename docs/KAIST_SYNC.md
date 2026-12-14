# Collecting KAIST portal notices and email

[← README](../README.md)

## How it works
- **What is collected**: from the KAIST portal "All notices" board (https://portal.kaist.ac.kr/kaist/portal/board/ntc/0), each notice's title, board, posting department and link; from the KAIST mail (Dooray) inbox, each message's subject, sender, received time, body and attachment names and sizes.
- **Method**: `backend/src/kaist_sync.py` **logs in once** with the SSO login from the original `connection.py` (including the second factor through an external mailbox), then calls the mail API and the portal notice API. The portal accepts the same SSO session without another login.
- **New items only**: collection stops at the first item already stored, so each run fetches only what arrived since the last run (the first run takes the latest 50, later runs at most 200).
- **When**: the `Update KAIST Email` / `Update KAIST Portal` buttons under Admin → **KAIST sync** (immediately, 1–2 minutes in the background), and automatically **every day at 00:00 KST**. If the server was asleep at midnight (Render free plan), it collects that day's items as soon as it wakes. Only one collection runs at a time.
- **Mail that is never stored (blocklist)**: mail whose sender or any recipient (name or address) contains a pattern is not stored; only its ID is recorded. The crawling account's own address (`KAIST_ID@kaist.ac.kr`) is always blocked; Admins add and remove other patterns on the Admin screen.
- **Attachments**: mail attachments are downloaded too, stored in the DB and downloadable from the mail detail screen (10 MB per file, `KAIST_ATTACHMENT_MAX_BYTES`). Larger files keep only their name. Attachments of mail stored before this feature are fetched retroactively, 20 messages per collection.
- **Privacy**: the blocklist is checked inside the crawler first, so the body and attachments of blocked mail never reach the server (only the ID is recorded). Recipient lists are not stored, only their count. Email HTML is shown in a sandboxed iframe where scripts do not run. Attachments are always sent as `application/octet-stream` + `attachment`, so they never run in the browser.
- **User screen**: the **KAIST Notices** tab at the top (All, Portal, Email). It is separate from KAIST Events' own events (Discover), and each user can filter it with include and exclude keywords.

## Settings
Put these in `backend/.env` (local) or the Render environment variables, using the same names as the original crawler.

```ini
KAIST_ID=<KAIST ID>
KAIST_PASSWORD=<KAIST password>
OTP_EMAIL=<external mailbox for the SSO second factor (naver.com / gmail.com)>
OTP_EMAIL_PASSWORD=<IMAP app password for that mailbox>
```

- Running locally needs Python 3.8+, `pip install -r backend/requirements.txt` and `python -m playwright install chromium`. Automatic collection is off on a local development server (turn it on with `KAIST_SYNC_SCHEDULE=on`); manual collection from the buttons still works.
- Every collection performs a KAIST SSO login and second-factor check, so verification codes and login notices arrive in the OTP mailbox (the crawler marks them as read).

## Render deployment (Docker required)
Render's default Node environment has no Python or Chromium, so the crawler cannot run there. Deploy with `backend/Dockerfile`.

| Item | Value |
|---|---|
| Runtime / Language | **Docker** |
| Root Directory | `backend` |
| Dockerfile Path | `./Dockerfile` |
| Health Check Path | `/api/health` |

- If an existing Node service's runtime cannot be changed, create a new Web Service with the Docker runtime and move the same environment variables (`NODE_VERSION` is not needed).
- A free Render instance (512 MB) is tight for Chromium and may restart when it runs out of memory. If the run history keeps showing "Interrupted (server restarted)", a larger instance is needed.

### Without Docker (Render's default Node environment)
The build installs the Python packages and Chromium inside the project folder (`backend/.pydeps`, `backend/.pw-browsers`). The crawler finds both folders automatically.

| Item | Value |
|---|---|
| Root Directory | `backend` |
| Build Command | `pip install -r requirements.txt --target .pydeps && PYTHONPATH=.pydeps PLAYWRIGHT_BROWSERS_PATH=$PWD/.pw-browsers python3 -m playwright install chromium && npm ci` |
| Start Command | `npm start` |
| Environment variable | `PYTHON_VERSION=3.12.8` (with Python 3.14, installing greenlet for playwright 1.48 fails) |

- On failure, the end of the run history's Error shows `[python=…; …/.pydeps found|missing; …/.pw-browsers found|missing]`. `missing` means the build command did not create that folder.
- If KAIST SSO blocks logins from servers abroad (the Render region), collection fails and the run history's Error column shows why.
