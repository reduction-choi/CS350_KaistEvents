"""
KAIST portal notice + KAIST (Dooray) mail fetcher used by the KAIST Events backend.

It reuses the SSO login helpers of connection.py (connect_KAIST) and logs in ONCE per run:
  1. KAIST SSO (ID/PW + external-mail OTP) via mail.kaist.ac.kr  -> Dooray session
  2. portal.kaist.ac.kr "SSO login" button reuses that SSO session -> portal session

Protocol (called by src/services/kaistCrawler.js):
  stdin : JSON request (email also accepts blockPatterns, attachmentDir, maxAttachmentBytes, backfillIds)
          {"sources": ["email", "portal"],
           "email":  {"knownIds": [...], "maxNew": 50},
           "portal": {"knownIds": [...], "maxNew": 50}}
  stdout: one line  "@@RESULT@@ {json}"   (ASCII-escaped JSON)
          {"ok": true, "results": {"email": {"items": [...], "scanned": n, "reachedKnown": bool},
                                   "portal": {...}},
           "errors": {"portal": "message"}}
  stderr: progress logs (never mail subjects or bodies)

Only NEW items are fetched: listing stops at the first already-known id, so the number of
items depends on how many arrived since the previous run (capped by maxNew).
Credentials come from environment variables (KAIST_ID, KAIST_PASSWORD, OTP_EMAIL,
OTP_EMAIL_PASSWORD), exactly as connection.py reads them.

Python 3.8 compatible.
"""

import json
import os
import re
import sys
import traceback
import uuid

REAL_STDOUT = sys.stdout
sys.stdout = sys.stderr  # connection.py prints progress; keep stdout for the result line only

import connection as c  # noqa: E402  (must come after the stdout redirect)
from playwright.sync_api import sync_playwright  # noqa: E402

PORTAL_BASE = "https://portal.kaist.ac.kr"
PORTAL_BOARD_URL = PORTAL_BASE + "/kaist/portal/board/ntc/0"  # "공지 모아보기"
PORTAL_LIST_API = PORTAL_BASE + "/wz/api/board/recents?menuNo=21&pageIndex={page}"  # 10 per page
PORTAL_DETAIL_URL = PORTAL_BASE + "/kaist/portal/board/ntc/{board}#{post}"
MAIL_LIST_PATH = (
    "/v2/wapi/mails?folderName=inbox&preview=true&size={size}&page={page}"
    "&order=-createdAt&view=timeline&excludeTotalCount=true"
)
MAIL_PAGE_SIZE = 20
MAX_PAGES = 40


def log(*args):
    print("[kaist_sync]", *args, file=sys.stderr)


# --------------------------------------------------------------------------- login
def login_mail(page, reader):
    c._sso_login(page)
    c._second_factor(page, reader)
    c._handle_device_page(page)
    page.wait_for_url(re.compile(r"dooray"), timeout=60000, wait_until="domcontentloaded")
    log("mail login ok")
    return re.match(r"https://[^/]+", page.url).group(0)


def login_portal(page, reader):
    page.goto(PORTAL_BOARD_URL, wait_until="domcontentloaded", timeout=90000)
    if "login.do" in page.url:
        page.click("#btn-sso-login")
        page.wait_for_url(re.compile(r"passni5|second|device|portal\.kaist\.ac\.kr/(?!common/login)"),
                          timeout=60000, wait_until="domcontentloaded")
        if "second" in page.url:
            c._second_factor(page, reader)
        c._handle_device_page(page)
        page.wait_for_url(re.compile(r"portal\.kaist\.ac\.kr/(?!common/login|passni5)"),
                          timeout=60000, wait_until="domcontentloaded")
    log("portal login ok")


# --------------------------------------------------------------------------- mail
def _blocked(users, patterns):
    """True if the sender or any recipient (name or address) contains a blocklist pattern."""
    if not patterns:
        return False
    people = [users.get("from")] + list(users.get("to") or []) + list(users.get("cc") or [])
    values = []
    for person in people:
        info = c._fmt_user(person) or {}
        values += [(info.get("name") or "").lower(), (info.get("email") or "").lower()]
    return any(p in v for p in patterns for v in values if v)


def _download_files(context, base, files, opts):
    """Downloads attachments into opts["attachmentDir"]; files over the size cap keep metadata only."""
    out_dir = opts.get("attachmentDir")
    max_bytes = int(opts.get("maxAttachmentBytes") or 10 * 1024 * 1024)
    result = []
    for index, f in enumerate(files):
        info = {"index": index, "name": f.get("name"), "size": f.get("size"), "mimeType": f.get("mimeType")}
        result.append(info)
        url = f.get("downloadUrl")
        if not out_dir:
            continue
        if f.get("deleted") or not url:
            info["skipped"] = "unavailable"
            continue
        if f.get("size") and int(f["size"]) > max_bytes:
            info["skipped"] = "too_large"
            continue
        try:
            resp = context.request.get(url if url.startswith("http") else base + url, timeout=120000)
            if not resp.ok:
                raise RuntimeError("HTTP {}".format(resp.status))
            data = resp.body()
            if len(data) > max_bytes:
                info["skipped"] = "too_large"
                continue
            path = os.path.join(out_dir, uuid.uuid4().hex)
            with open(path, "wb") as fh:
                fh.write(data)
            info["file"] = path
            info["size"] = len(data)
        except Exception as e:
            info["skipped"] = "download_failed"
            log("attachment download failed:", type(e).__name__)
    return result


def _mail_content(context, base, mail_id):
    return c._api_get(context, base + c.MAIL_DETAIL_PATH.format(id=mail_id))["content"]


def _mail_record(context, base, summary, opts):
    mail_id = summary["id"]
    try:
        content = _mail_content(context, base, mail_id)
    except Exception as e:  # keep at least the summary
        log("mail detail failed:", type(e).__name__)
        content = summary
    users = content.get("users") or {}
    # blocklisted (personal) mail: nothing but the id leaves this process
    if _blocked(users, opts.get("blockPatterns") or []):
        return {"id": mail_id, "blocked": True}
    body = content.get("body") or {}
    raw = body.get("content") or ""
    is_html = "html" in (body.get("mimeType") or "html")
    return {
        "id": mail_id,
        "subject": content.get("subject"),
        "from": c._fmt_user(users.get("from")),
        "to": [c._fmt_user(u) for u in users.get("to") or []],
        "cc": [c._fmt_user(u) for u in users.get("cc") or []],
        "sentAt": (content.get("mail") or summary.get("mailSummary") or {}).get("sentAt"),
        "receivedAt": content.get("createdAt") or summary.get("createdAt"),
        "body_text": c._html_to_text(raw) if is_html else raw,
        "body_html": raw if is_html else None,
        "attachments": _download_files(context, base, content.get("fileList") or [], opts),
    }


def backfill_attachments(page, base, opts):
    """Downloads attachments of already-stored mails (ids chosen by the backend)."""
    context = page.context
    out = {}
    for mail_id in opts.get("backfillIds") or []:
        try:
            content = _mail_content(context, base, mail_id)
            out[mail_id] = _download_files(context, base, content.get("fileList") or [], opts)
        except Exception as e:
            log("backfill failed:", type(e).__name__)
            out[mail_id] = None
    return out


def fetch_mails(page, base, known_ids, max_new, opts):
    context = page.context
    known = set(known_ids or [])
    items, scanned, reached = [], 0, False
    for page_no in range(MAX_PAGES):
        listing = c._api_get(context, base + MAIL_LIST_PATH.format(size=MAIL_PAGE_SIZE, page=page_no))
        rows = listing.get("contents") or []
        if not rows:
            break
        for summary in rows:
            scanned += 1
            if summary.get("id") in known:
                reached = True
                break
            items.append(_mail_record(context, base, summary, opts))
            if len(items) >= max_new:
                break
        if reached or len(items) >= max_new:
            break
    log("mail: scanned", scanned, "new", len(items), "reachedKnown", reached)
    return {"items": items, "scanned": scanned, "reachedKnown": reached}


# --------------------------------------------------------------------------- portal
def _portal_time(value):
    # "2026.12.07 18:19:13" (KST) -> "2026-12-07T18:19:13+09:00"
    m = re.match(r"(\d{4})\.(\d{2})\.(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?", value or "")
    if not m:
        return None
    y, mo, d, h, mi, s = m.groups()
    return "{}-{}-{}T{}:{}:{}+09:00".format(y, mo, d, h, mi, s or "00")


def fetch_portal(page, known_ids, max_new):
    context = page.context
    known = set(str(k) for k in known_ids or [])
    items, scanned, reached = [], 0, False
    for page_no in range(1, MAX_PAGES + 1):
        resp = context.request.get(PORTAL_LIST_API.format(page=page_no), timeout=60000)
        if not resp.ok:
            raise RuntimeError("portal list HTTP {}".format(resp.status))
        try:
            data = resp.json()
        except Exception:
            raise RuntimeError("portal list is not JSON (session expired?)")
        rows = data.get("data") or []
        if not rows:
            break
        for row in rows:
            scanned += 1
            post_id = str(row.get("pstNo"))
            pinned = row.get("ntcYn") == "Y"
            if post_id in known:
                if pinned:  # pinned notices stay on top; keep scanning past them
                    continue
                reached = True
                break
            items.append({
                "id": post_id,
                "boardNo": row.get("boardNo"),
                "boardName": row.get("boardNm"),
                "title": row.get("pstTtl"),
                "writer": row.get("pstWrtrNm"),
                "department": row.get("pstWrtrDeptNm"),
                "postedAt": _portal_time(row.get("regDt")),
                "pinned": pinned,
                "attachmentCount": row.get("atchFileCnt") or 0,
                "url": PORTAL_DETAIL_URL.format(board=row.get("boardNo"), post=post_id),
            })
            if len(items) >= max_new:
                break
        if reached or len(items) >= max_new:
            break
    log("portal: scanned", scanned, "new", len(items), "reachedKnown", reached)
    return {"items": items, "scanned": scanned, "reachedKnown": reached}


# --------------------------------------------------------------------------- main
def run(request):
    sources = [s for s in request.get("sources") or ["email", "portal"] if s in ("email", "portal")]
    c._require_env()
    result = {"ok": True, "results": {}, "errors": {}}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
        context = browser.new_context(user_agent=c.USER_AGENT, locale="ko-KR",
                                      viewport={"width": 1366, "height": 900})
        page = context.new_page()
        page.on("dialog", lambda d: d.accept())
        reader = c.ImapOtpReader()
        try:
            base = login_mail(page, reader)
            if "email" in sources:
                opts = request.get("email") or {}
                try:
                    data = fetch_mails(page, base, opts.get("knownIds"), int(opts.get("maxNew") or 50), opts)
                    data["attachmentsFor"] = backfill_attachments(page, base, opts)
                    result["results"]["email"] = data
                except Exception as e:
                    result["errors"]["email"] = "{}: {}".format(type(e).__name__, e)[:500]
            if "portal" in sources:
                opts = request.get("portal") or {}
                try:
                    login_portal(page, reader)
                    result["results"]["portal"] = fetch_portal(page, opts.get("knownIds"), int(opts.get("maxNew") or 50))
                except Exception as e:
                    result["errors"]["portal"] = "{}: {}".format(type(e).__name__, e)[:500]
        finally:
            try:
                reader.mark_sso_notices_read(wait_for_login_alert=15)
            except Exception as e:
                log("marking SSO notices read failed:", type(e).__name__)
            reader.close()
            browser.close()
    return result


def main():
    try:
        request = json.loads(sys.stdin.read() or "{}")
        result = run(request)
    except Exception as e:
        traceback.print_exc(file=sys.stderr)
        result = {"ok": False, "error": "{}: {}".format(type(e).__name__, e)[:500]}
    REAL_STDOUT.write("@@RESULT@@ " + json.dumps(result, ensure_ascii=True) + "\n")
    REAL_STDOUT.flush()


if __name__ == "__main__":
    main()
