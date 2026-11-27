
from pathlib import Path
from playwright.sync_api import sync_playwright


def debug_KAIST():
    output_dir = Path("kaist_debug")
    output_dir.mkdir(exist_ok=True)

    target_url = "https://sso.kaist.ac.kr/auth/kaist/user/login/view"

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=False,
            slow_mo=300
        )

        context = browser.new_context(
            viewport={"width": 1366, "height": 900}
        )

        page = context.new_page()

        # 1. 브라우저 콘솔 오류 수집
        page.on(
            "console",
            lambda msg: print(
                f"[CONSOLE] {msg.type}: {msg.text}"
            )
        )

        page.on(
            "pageerror",
            lambda error: print(
                f"[PAGE ERROR] {error}"
            )
        )

        # 2. 실패한 네트워크 요청 수집
        page.on(
            "requestfailed",
            lambda request: print(
                f"[REQUEST FAILED] {request.method} "
                f"{request.url} "
                f"Error: {request.failure}"
            )
        )

        # 3. HTTP 응답 수집
        page.on(
            "response",
            lambda response: print(
                f"[RESPONSE] {response.status} "
                f"{response.request.method} "
                f"{response.url}"
                if response.status >= 400
                else None
            )
        )

        print("\n========== [1] PAGE NAVIGATION ==========")

        try:
            response = page.goto(
                target_url,
                wait_until="domcontentloaded",
                timeout=30000
            )

            page.wait_for_timeout(3000)

            print("Requested URL:", target_url)
            print(
                "HTTP Status:",
                response.status if response else None
            )
            print("Final URL:", page.url)
            print("Page Title:", page.title())

        except Exception as error:
            print("[NAVIGATION ERROR]", repr(error))

        print("\n========== [2] PAGE CONTENT ==========")

        try:
            print("BODY TEXT:")
            print(page.locator("body").inner_text())

            print("\nBODY HTML:")
            print(page.locator("body").inner_html())

        except Exception as error:
            print("[CONTENT ERROR]", repr(error))

        print("\n========== [3] INPUT ELEMENTS ==========")

        try:
            inputs = page.locator("input")
            print("Input count:", inputs.count())

            for i in range(inputs.count()):
                element = inputs.nth(i)

                info = element.evaluate("""
                    el => {
                        const s = getComputedStyle(el);
                        const r = el.getBoundingClientRect();

                        return {
                            id: el.id,
                            name: el.name,
                            type: el.type,
                            className: el.className,
                            placeholder: el.placeholder,
                            visible: (
                                s.display !== 'none' &&
                                s.visibility !== 'hidden' &&
                                r.width > 0 &&
                                r.height > 0
                            ),
                            display: s.display,
                            visibility: s.visibility,
                            width: r.width,
                            height: r.height,
                            outerHTML: el.outerHTML
                        };
                    }
                """)

                print(f"\nInput #{i}:")
                for key, value in info.items():
                    print(f"  {key}: {value}")

        except Exception as error:
            print("[INPUT ERROR]", repr(error))

        print("\n========== [4] LOGIN ELEMENTS ==========")

        for selector in [
            "#login_id",
            ".input_id",
            "#login_pw",
            ".input_pwd",
            "#email",
            "#crtfc_no"
        ]:
            locator = page.locator(selector)

            print(f"\nSelector: {selector}")
            print("Count:", locator.count())

            for i in range(locator.count()):
                element = locator.nth(i)

                print(
                    f"  Element {i}: "
                    f"visible={element.is_visible()}, "
                    f"enabled={element.is_enabled()}"
                )

                print(
                    "  HTML:",
                    element.evaluate("el => el.outerHTML")
                )

        print("\n========== [5] COOKIES ==========")

        cookies = context.cookies()

        for cookie in cookies:
            print({
                "name": cookie["name"],
                "domain": cookie["domain"],
                "path": cookie["path"],
                "secure": cookie["secure"],
                "httpOnly": cookie["httpOnly"]
            })

        print("\n========== [6] SCREENSHOT ==========")

        screenshot_path = output_dir / "login_page.png"

        page.screenshot(
            path=str(screenshot_path),
            full_page=True
        )

        print("Screenshot:", screenshot_path.resolve())

        print("\n========== [7] FINAL STATUS ==========")
        print("URL:", page.url)
        print("TITLE:", page.title())

        print("\nBrowser will remain open.")
        input("Press Enter to close the browser...")

        browser.close()


# ===========================================================================
# 외부 메일 IMAP 점검 (네이버 / Gmail, OTP_EMAIL 도메인으로 자동 판별)
#   python src/debug.py imap                 # 연결/로그인/폴더/최근 메일 점검
#   python src/debug.py imap --watch 180     # 180초 동안 새 메일을 기다리며 인증번호 추출 테스트
#   python src/debug.py sso                  # 기존 SSO 로그인 페이지 점검
# ===========================================================================
import argparse
import base64
import email
import imaplib
import re
import sys
import time

import connection as conn  # 같은 src/ 폴더 (.env 로드, 파서 함수 재사용)


def _imap_utf7_decode(name: str) -> str:
    """IMAP 폴더명(modified UTF-7, 예: '&yBXQbA-')을 사람이 읽을 수 있게 변환."""
    def repl(m):
        chunk = m.group(1)
        if chunk == "":
            return "&"
        b64 = chunk.replace(",", "/")
        b64 += "=" * (-len(b64) % 4)
        return base64.b64decode(b64).decode("utf-16-be", errors="replace")
    return re.sub(r"&([^-]*)-", repl, name)


def _parse_folder(line: bytes):
    """LIST 응답 한 줄에서 (원본 폴더명, 표시용 이름) 추출."""
    text = line.decode("utf-8", errors="replace")
    m = re.search(r'"([^"]*)"\s*$', text) or re.search(r"(\S+)\s*$", text)
    raw = m.group(1) if m else text
    return raw, _imap_utf7_decode(raw)


def _summarize(imap: imaplib.IMAP4_SSL, uid: bytes) -> dict:
    """메일 1통을 읽음 표시 없이(BODY.PEEK) 가져와 요약."""
    status, data = imap.uid("fetch", uid, "(BODY.PEEK[])")
    raw = next((item[1] for item in data if isinstance(item, tuple)), None) if status == "OK" else None
    if not raw:
        return {"uid": uid.decode(), "error": "fetch 실패"}
    msg = email.message_from_bytes(raw)
    sender = conn._decode_mime(msg.get("From", ""))
    subject = conn._decode_mime(msg.get("Subject", ""))
    body = conn._extract_text(msg)
    return {
        "uid": uid.decode(),
        "date": msg.get("Date", ""),
        "from": sender,
        "subject": subject,
        "keyword_match": conn.OTP_SENDER_KEYWORD in (sender + " " + subject).lower(),
        "otp": conn._find_otp(subject + " " + body),
        "body_head": body[:200],
    }


def _print_mail(info: dict, show_body: bool = False) -> None:
    if "error" in info:
        print("    UID {}: {}".format(info["uid"], info["error"]))
        return
    print("    UID {uid} | {date}".format(**info))
    print("      From   : {}".format(info["from"]))
    print("      Subject: {}".format(info["subject"]))
    print("      키워드('{}') 일치: {} | 추출된 인증번호: {}".format(
        conn.OTP_SENDER_KEYWORD, "O" if info["keyword_match"] else "X", info["otp"] or "-"))
    if show_body:
        print("      본문 앞부분: {}".format(info["body_head"]))


def _ok(msg: str) -> None:
    print("[OK]   " + msg)


def _fail(msg: str) -> None:
    print("[FAIL] " + msg)


def debug_IMAP(count: int = 5, watch: int = 0) -> bool:
    """
    외부 메일(네이버/Gmail) IMAP 단계별 점검. 모두 통과하면 True, 중간에 실패하면 False 반환.
    메일함은 읽기 전용으로 열기 때문에 '읽음' 상태가 바뀌지 않는다.
    """
    # 1. 환경 변수 + 도메인 판별
    print("\n========== [1] .env / 메일 서버 판별 ==========")
    if not conn.OTP_EMAIL or not conn.OTP_EMAIL_PASSWORD:
        _fail("OTP_EMAIL / OTP_EMAIL_PASSWORD (또는 NAVER_ID / NAVER_PASSWORD) 가 .env 에 없습니다. ({})".format(
            conn.BACKEND_DIR / ".env"))
        return False
    try:
        acc = conn.resolve_imap_account()
    except ValueError as e:
        _fail(str(e))
        return False
    _ok("메일 = {} / 비밀번호 = (길이 {})".format(acc["email"], len(acc["password"])))
    _ok("도메인 판별 -> {} ({}:{})".format(acc["provider"], acc["host"], acc["port"]))
    print("       인증메일 필터 키워드: '{}' (KAIST_OTP_SENDER_KEYWORD)".format(conn.OTP_SENDER_KEYWORD))

    # 2. 서버 연결
    print("\n========== [2] 서버 연결 ==========")
    try:
        imap = imaplib.IMAP4_SSL(acc["host"], acc["port"])
    except Exception as e:
        _fail("{}:{} 연결 실패: {!r}".format(acc["host"], acc["port"], e))
        print("       방화벽/네트워크에서 993 포트가 막혀 있는지 확인하세요.")
        return False
    _ok("{}:{} 연결 성공".format(acc["host"], acc["port"]))

    try:
        # 3. 로그인
        print("\n========== [3] 로그인 ==========")
        try:
            imap.login(acc["email"], acc["password"])
        except imaplib.IMAP4.error as e:
            _fail("로그인 실패: {}".format(e))
            for tip in acc["help"]:
                print("       - " + tip)
            return False
        _ok("로그인 성공")

        # 4. 폴더 목록 + 폴더별 최근 키워드 일치 메일 (스팸함 등으로 갔는지 확인)
        print("\n========== [4] 폴더 목록 / 폴더별 키워드 일치 메일 ==========")
        status, folders = imap.list()
        if status != "OK":
            _fail("폴더 목록 조회 실패")
            return False
        for line in folders:
            raw, name = _parse_folder(line)
            st, _ = imap.select('"{}"'.format(raw), readonly=True)
            if st != "OK":
                print("    {:<20} (열 수 없음)".format(name))
                continue
            st, data = imap.uid("search", None, "ALL")
            uids = data[0].split() if st == "OK" and data and data[0] else []
            hits = [i for i in (_summarize(imap, u) for u in uids[-10:]) if i.get("keyword_match")]
            print("    {:<20} 메일 {}통, 최근 10통 중 키워드 일치 {}통".format(name, len(uids), len(hits)))
            for info in hits[-2:]:
                _print_mail(info)

        # 5. INBOX 최근 메일
        print("\n========== [5] INBOX 최근 {}통 ==========".format(count))
        st, _ = imap.select("INBOX", readonly=True)
        if st != "OK":
            _fail("INBOX 열기 실패")
            return False
        st, data = imap.uid("search", None, "ALL")
        uids = data[0].split() if st == "OK" and data and data[0] else []
        _ok("INBOX 열기 성공 (전체 {}통, 최신 UID {})".format(len(uids), uids[-1].decode() if uids else "-"))
        for uid in reversed(uids[-count:]):
            _print_mail(_summarize(imap, uid), show_body=True)

        # 6. 실시간 대기 (connection.py 의 ImapOtpReader 와 같은 방식)
        if watch > 0:
            print("\n========== [6] 새 메일 대기 ({}초) ==========".format(watch))
            print("지금 KAIST SSO 에서 '외부 메일'로 인증번호를 발송해 보세요.")
            baseline = int(uids[-1]) if uids else 0
            deadline = time.time() + watch
            seen = set()
            while time.time() < deadline:
                imap.select("INBOX", readonly=True)  # connection.py 와 동일하게 매번 다시 열어 새 메일 반영
                st, data = imap.uid("search", None, "UID {}:*".format(baseline + 1))
                new = [u for u in (data[0].split() if st == "OK" and data and data[0] else [])
                       if int(u) > baseline and u not in seen]
                for uid in new:
                    seen.add(uid)
                    info = _summarize(imap, uid)
                    print("\n  새 메일 도착:")
                    _print_mail(info, show_body=True)
                    if info.get("keyword_match") and info.get("otp"):
                        _ok("connect_KAIST() 가 이 메일에서 인증번호 {} 를 가져갈 수 있습니다.".format(info["otp"]))
                        return True
                time.sleep(3)
            _fail("{}초 동안 조건에 맞는 인증메일이 INBOX 에 오지 않았습니다.".format(watch))
            print("       위 [4]에서 다른 폴더(스팸 등)에 KAIST 메일이 있는지, From/Subject 에 키워드가 있는지 확인하세요.")
            return False

        print("\n[OK]   IMAP 점검 완료")
        return True
    finally:
        try:
            imap.logout()
        except Exception:
            pass


def mark_old_sso_mails_read() -> int:
    """
    지금까지 외부 메일함에 쌓인 '읽지 않은' KAIST SSO 메일(인증번호, 로그인 알림)을 한 번에 읽음 처리.
    INBOX 와 스팸함이 대상이며, 발신자가 KAIST_SSO_SENDER 인 메일만 건드린다.
    """
    reader = conn.ImapOtpReader()
    reader.open()  # 로그인 + 감시 폴더(INBOX, 스팸함) 결정
    total = 0
    try:
        for folder in reader.baselines:
            st, _ = reader.imap.select(conn._imap_quote(folder))
            if st != "OK":
                continue
            st, data = reader.imap.uid("search", None, 'UNSEEN FROM "{}"'.format(conn.KAIST_SSO_SENDER))
            uids = data[0].split() if st == "OK" and data and data[0] else []
            for uid in uids:
                reader._mark_seen(int(uid))
            print("    {:<20} 읽음 처리 {}통".format(folder, len(uids)))
            total += len(uids)
    finally:
        reader.close()
    _ok("{} 발신 메일 총 {}통 읽음 처리".format(conn.KAIST_SSO_SENDER, total))
    return total


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")  # Windows 콘솔 한글 깨짐 방지

    parser = argparse.ArgumentParser(description="KAIST 메일 연동 디버그 도구")
    parser.add_argument("target", nargs="?", default="imap", choices=["imap", "sso"])
    parser.add_argument("--count", type=int, default=5, help="INBOX 에서 보여줄 최근 메일 수")
    parser.add_argument("--watch", type=int, default=0, help="새 인증메일을 기다릴 시간(초)")
    parser.add_argument("--mark-sso-read", action="store_true",
                        help="쌓여 있는 읽지 않은 KAIST SSO 메일(인증번호/로그인 알림)을 모두 읽음 처리")
    args = parser.parse_args()

    if args.mark_sso_read:
        mark_old_sso_mails_read()
    elif args.target == "sso":
        debug_KAIST()
    else:
        sys.exit(0 if debug_IMAP(count=args.count, watch=args.watch) else 1)
