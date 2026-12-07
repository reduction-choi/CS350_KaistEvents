"""
KAIST 메일(Dooray) 접속 모듈.

흐름
  1. mail.kaist.ac.kr -> KAIST SSO 로 리다이렉트, "ID/PW 로그인" 탭에서 로그인
  2. 2차 인증 수단으로 "외부 메일" 선택 후 인증번호 발송
  3. 외부 메일(IMAP: 네이버/Gmail, 주소 도메인으로 자동 판별)에서 방금 도착한 인증번호를 읽음
  4. 인증번호를 SSO 에 입력해 2차 인증 통과
  5. Dooray 메일함에서 메일 목록을 읽어 저장

자격 증명은 전부 .env 에서 읽는다 (하드코딩 금지).
  KAIST_ID, KAIST_PASSWORD
  OTP_EMAIL, OTP_EMAIL_PASSWORD   KAIST SSO 에 등록된 외부 메일 주소와 IMAP 비밀번호
                                  (예: xxx@naver.com / xxx@gmail.com, 둘 다 '앱 비밀번호' 권장)
  * 하위 호환: OTP_EMAIL 이 없으면 NAVER_ID / NAVER_PASSWORD 를 사용
선택 항목
  OTP_IMAP_HOST             지원 목록에 없는 도메인일 때 직접 지정할 IMAP 서버 (포트 993)
  KAIST_OTP_SENDER_KEYWORD  인증메일 발신자/제목 필터 (기본 "kaist")
  KAIST_HEADLESS            "1" 이면 브라우저 창을 띄우지 않음 (기본 "0")

Python 3.8 호환.
"""

import email
import email.message
import html as html_lib
import imaplib
import json
import os
import re
import time
from email.header import decode_header
from pathlib import Path
from typing import Any, Dict, List, Optional

try:
    from dotenv import load_dotenv
except ImportError:  # on servers the variables come from the environment, not a .env file
    def load_dotenv(*_args, **_kwargs):
        return False
from playwright.sync_api import Page, TimeoutError as PWTimeout, sync_playwright

# backend/.env 를 실행 위치와 무관하게 로드
BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BACKEND_DIR / ".env")

# ---------------------------------------------------------------------------
# 자격 증명 (환경 변수에서만 읽음)
# ---------------------------------------------------------------------------
KAIST_ID = os.getenv("KAIST_ID")
KAIST_PASSWORD = os.getenv("KAIST_PASSWORD")

# 인증번호를 받을 외부 메일 (없으면 예전 NAVER_* 변수 사용)
_otp_email_env = os.getenv("OTP_EMAIL")
OTP_EMAIL = _otp_email_env or os.getenv("NAVER_ID")
OTP_EMAIL_PASSWORD = os.getenv("OTP_EMAIL_PASSWORD") if _otp_email_env else os.getenv("NAVER_PASSWORD")
# NAVER_ID 에 '@naver.com' 없이 아이디만 넣은 경우 보정
if OTP_EMAIL and "@" not in OTP_EMAIL and not _otp_email_env:
    OTP_EMAIL += "@naver.com"
OTP_IMAP_HOST = os.getenv("OTP_IMAP_HOST")

OTP_SENDER_KEYWORD = os.getenv("KAIST_OTP_SENDER_KEYWORD", "kaist").lower()
# 인증번호/로그인 알림을 보내는 KAIST SSO 발신 주소 (이 주소의 새 메일을 읽음 처리)
KAIST_SSO_SENDER = os.getenv("KAIST_SSO_SENDER", "ssoadmin@kaist.ac.kr")
LOGIN_ALERT_KEYWORDS = ("새로운 환경", "로그인 알림")
HEADLESS = os.getenv("KAIST_HEADLESS", "0") == "1"

# ---------------------------------------------------------------------------
# 상수
# ---------------------------------------------------------------------------
KAIST_MAIL_URL = "https://mail.kaist.ac.kr"
IMAP_PORT = 993

# 메일 주소 도메인 -> IMAP 서버 설정
IMAP_PROVIDERS = {
    "naver": {
        "domains": ("naver.com",),
        "host": "imap.naver.com",
        "spam_folders": ("Junk",),  # \Junk 플래그로 못 찾을 때의 기본 이름
        "help": [
            "네이버 메일 > 환경설정 > POP3/IMAP 설정 에서 'IMAP/SMTP 사용'을 켰는지",
            "2단계 인증 사용 중이면 비밀번호 대신 '애플리케이션 비밀번호'를 넣었는지",
            "해외 로그인 차단 / 새 기기 로그인 차단 설정이 걸려 있지 않은지",
        ],
    },
    "gmail": {
        "domains": ("gmail.com", "googlemail.com"),
        "host": "imap.gmail.com",
        "spam_folders": ("[Gmail]/Spam",),
        "help": [
            "Google 계정 > 보안 에서 2단계 인증을 켠 뒤 '앱 비밀번호'(16자리)를 만들어 넣었는지 "
            "(일반 Google 비밀번호로는 IMAP 로그인이 안 됨)",
            "Gmail 설정 > 전달 및 POP/IMAP 에서 IMAP 사용이 켜져 있는지",
            "OTP_EMAIL 에 '@gmail.com' 까지 포함한 전체 주소를 넣었는지",
        ],
    },
}


def resolve_imap_account(address: Optional[str] = None, password: Optional[str] = None) -> Dict[str, Any]:
    """
    메일 주소의 도메인을 보고 IMAP 접속 정보를 결정한다.
    Returns: {"provider", "email", "password", "host", "port", "spam_folders", "help"}
    """
    address = (address or OTP_EMAIL or "").strip()
    password = password if password is not None else OTP_EMAIL_PASSWORD
    if "@" not in address:
        raise ValueError(
            "OTP_EMAIL 에 도메인을 포함한 전체 메일 주소를 넣어 주세요 (예: abc@naver.com, abc@gmail.com). "
            "현재 값: {!r}".format(address)
        )
    domain = address.rsplit("@", 1)[1].lower()

    for name, cfg in IMAP_PROVIDERS.items():
        if domain in cfg["domains"]:
            return {"provider": name, "email": address, "password": password,
                    "host": cfg["host"], "port": IMAP_PORT,
                    "spam_folders": cfg["spam_folders"], "help": cfg["help"]}

    if OTP_IMAP_HOST:
        return {"provider": "custom", "email": address, "password": password,
                "host": OTP_IMAP_HOST, "port": IMAP_PORT, "spam_folders": (),
                "help": ["{} 의 IMAP 사용 설정과 비밀번호를 확인하세요.".format(OTP_IMAP_HOST)]}

    supported = ", ".join(d for cfg in IMAP_PROVIDERS.values() for d in cfg["domains"])
    raise ValueError(
        "지원하지 않는 메일 도메인입니다: @{} (지원: {}). "
        "다른 메일을 쓰려면 .env 에 OTP_IMAP_HOST 를 지정하세요.".format(domain, supported)
    )


DEBUG_DIR = BACKEND_DIR / "kaist_debug"

# headless 크로미움 기본 UA 로 접속하면 SSO 가 HTTP2 오류로 끊어 버리므로 일반 UA 사용
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

# 2차 인증 페이지 후보 셀렉터 (실제 페이지 구조가 다르면 여기만 고치면 됨)
EMAIL_METHOD_SELECTORS = [
    "input#email",
    "input[value='email' i]",
    "label:has-text('외부')",
    "label:has-text('이메일')",
    "a:has-text('이메일')",
    "li:has-text('이메일')",
]
SEND_BUTTON_SELECTORS = [
    "a:has-text('인증번호 발송')",
    "button:has-text('인증번호 발송')",
    "a:has-text('인증번호 전송')",
    "button:has-text('인증번호 전송')",
    "a:has-text('발송')",
    "button:has-text('발송')",
    "a:has-text('전송')",
    "button:has-text('전송')",
]
OTP_INPUT_SELECTORS = [
    "#crtfc_no",
    "input[name='crtfc_no']",
    "input[id*='crtfc' i]",
    "input[name*='auth' i][type='text']",
]
OTP_SUBMIT_SELECTORS = [
    "a:has-text('확인'):not(:has-text('발송'))",
    "button:has-text('확인'):not(:has-text('발송'))",
    "a:has-text('인증'):not(:has-text('발송')):not(:has-text('전송'))",
    "button:has-text('인증'):not(:has-text('발송')):not(:has-text('전송'))",
    "a.btn_login",
]


# ===========================================================================
# 공통 유틸
# ===========================================================================
def _require_env() -> None:
    missing = [
        name
        for name, value in (
            ("KAIST_ID", KAIST_ID),
            ("KAIST_PASSWORD", KAIST_PASSWORD),
            ("OTP_EMAIL (또는 NAVER_ID)", OTP_EMAIL),
            ("OTP_EMAIL_PASSWORD (또는 NAVER_PASSWORD)", OTP_EMAIL_PASSWORD),
        )
        if not value
    ]
    if missing:
        raise ValueError(".env 에 다음 값이 없습니다: " + ", ".join(missing))
    resolve_imap_account()  # 도메인 미지원이면 브라우저를 띄우기 전에 바로 실패


def _dump_debug(page: Page, tag: str) -> None:
    """실패 지점의 스크린샷/HTML 을 kaist_debug/ 에 저장 (비밀번호 필드는 이미 비워진 상태)."""
    try:
        DEBUG_DIR.mkdir(exist_ok=True)
        stamp = time.strftime("%H%M%S")
        page.screenshot(path=str(DEBUG_DIR / "{}_{}.png".format(stamp, tag)), full_page=True)
        (DEBUG_DIR / "{}_{}.html".format(stamp, tag)).write_text(page.content(), encoding="utf-8")
        print("[debug] {} 저장됨 (URL: {})".format(tag, page.url))
    except Exception as e:  # 디버그 저장 실패가 본 흐름을 막으면 안 됨
        print("[debug] 저장 실패:", e)


def _first_visible(page: Page, selectors: List[str], timeout_ms: int = 0):
    """후보 셀렉터 중 화면에 보이는 첫 요소를 반환. timeout 동안 반복 시도."""
    deadline = time.time() + timeout_ms / 1000.0
    while True:
        for sel in selectors:
            loc = page.locator(sel)
            try:
                for i in range(loc.count()):
                    el = loc.nth(i)
                    if el.is_visible():
                        return el
            except Exception:
                continue
        if time.time() >= deadline:
            return None
        page.wait_for_timeout(300)


def _decode_mime(value: Optional[str]) -> str:
    if not value:
        return ""
    out = []
    for part, enc in decode_header(value):
        if isinstance(part, bytes):
            out.append(part.decode(enc or "utf-8", errors="replace"))
        else:
            out.append(part)
    return "".join(out)


def _extract_text(msg: email.message.Message) -> str:
    chunks = []
    for part in msg.walk():
        if part.get_content_maintype() == "multipart":
            continue
        if part.get_content_disposition() == "attachment":
            continue
        ctype = part.get_content_type()
        if ctype not in ("text/plain", "text/html"):
            continue
        payload = part.get_payload(decode=True)
        if not payload:
            continue
        text = payload.decode(part.get_content_charset() or "utf-8", errors="replace")
        if ctype == "text/html":
            text = re.sub(r"(?is)<(script|style).*?</\1>", " ", text)
            text = html_lib.unescape(re.sub(r"<[^>]+>", " ", text))
        chunks.append(text)
    return re.sub(r"\s+", " ", "\n".join(chunks))


def _find_otp(text: str) -> Optional[str]:
    # "인증번호 : 123456" 처럼 키워드 근처 숫자를 우선
    m = re.search(r"(?:인증\s*번호|인증\s*코드|verification\s*code|code)[^0-9]{0,40}(\d{4,8})", text, re.I)
    if m:
        return m.group(1)
    m = re.search(r"(?<!\d)\d{6}(?!\d)", text)
    return m.group(0) if m else None


# ===========================================================================
# 외부 메일 IMAP: 인증번호 수신 (네이버 / Gmail / OTP_IMAP_HOST)
# ===========================================================================
def _imap_quote(folder: str) -> str:
    return folder if folder.upper() == "INBOX" else '"{}"'.format(folder)


class ImapOtpReader:
    """
    인증번호 발송 '전에' open() 해서 폴더별 기준 UID 를 기록해 두고,
    발송 후 wait_for_otp() 로 그보다 새로운 메일만 확인한다.
    (Date 헤더 비교 방식은 서버 시계 차이 때문에 신뢰할 수 없음)

    account 는 resolve_imap_account() 의 반환값. 생략하면 .env 의 OTP_EMAIL 로 결정.
    """

    def __init__(self, account: Optional[Dict[str, Any]] = None):
        self.account = account or resolve_imap_account()
        self.imap = None  # type: Optional[imaplib.IMAP4_SSL]
        self.baselines = {}  # type: Dict[str, int]   폴더명 -> 기준 UID

    @property
    def label(self) -> str:
        return "{} ({})".format(self.account["provider"], self.account["host"])

    def open(self) -> None:
        acc = self.account
        self.imap = imaplib.IMAP4_SSL(acc["host"], acc["port"])
        try:
            self.imap.login(acc["email"], acc["password"])
        except imaplib.IMAP4.error as e:
            raise RuntimeError(
                "{} IMAP 로그인 실패 ({}). 확인할 것:\n  - ".format(self.label, e)
                + "\n  - ".join(acc["help"])
            ) from e

        # INBOX 는 필수, 스팸함은 있으면 같이 감시
        folders = ["INBOX"] + self._junk_folders()
        for folder in folders:
            status, _ = self.imap.select(_imap_quote(folder), readonly=True)
            if status != "OK":
                if folder == "INBOX":
                    raise RuntimeError("{} INBOX 를 열 수 없습니다.".format(self.label))
                continue
            self.baselines[folder] = self._max_uid()

    def _junk_folders(self) -> List[str]:
        """
        스팸함 찾기. Gmail 은 계정 언어에 따라 이름이 달라서('[Gmail]/스팸' 등)
        LIST 응답의 Junk 플래그(RFC 6154)로 찾고, 없으면 설정된 기본 이름 사용.
        """
        found = []
        try:
            status, lines = self.imap.list()
            for line in lines if status == "OK" else []:
                text = line.decode("utf-8", errors="replace")
                if "\\Junk" in text or "\\Spam" in text:
                    m = re.search(r'"([^"]+)"\s*$', text) or re.search(r"(\S+)\s*$", text)
                    if m:
                        found.append(m.group(1))
        except Exception:
            pass
        for name in self.account["spam_folders"]:
            if name not in found:
                found.append(name)
        return found

    def _max_uid(self) -> int:
        status, data = self.imap.uid("search", None, "ALL")
        if status != "OK" or not data or not data[0]:
            return 0
        return int(data[0].split()[-1])

    def _new_uids(self, baseline: int) -> List[int]:
        # "N:*" 는 새 메일이 없어도 마지막 메일 1개를 돌려주므로 직접 필터링
        status, data = self.imap.uid("search", None, "UID {}:*".format(baseline + 1))
        if status != "OK" or not data or not data[0]:
            return []
        return sorted(u for u in map(int, data[0].split()) if u > baseline)

    def _otp_from_uid(self, uid: int) -> Optional[str]:
        status, msg_data = self.imap.uid("fetch", str(uid), "(BODY.PEEK[])")
        if status != "OK":
            return None
        raw = next((item[1] for item in msg_data if isinstance(item, tuple)), None)
        if not raw:
            return None
        msg = email.message_from_bytes(raw)
        sender = _decode_mime(msg.get("From", ""))
        subject = _decode_mime(msg.get("Subject", ""))
        if OTP_SENDER_KEYWORD not in (sender + " " + subject).lower():
            return None
        return _find_otp(subject + " " + _extract_text(msg))

    def wait_for_otp(self, timeout: int = 120, poll_interval: float = 3.0) -> str:
        deadline = time.time() + timeout
        checked = set()
        print("[info] {} 감시 시작, 기준 UID = {}".format(self.label, self.baselines))
        while time.time() < deadline:
            for folder, baseline in self.baselines.items():
                # 일부 서버(네이버)는 NOOP 만으로 새 메일이 반영되지 않아 매번 폴더를 다시 연다
                # (읽음 처리를 위해 쓰기 모드로 열지만, BODY.PEEK 로 읽기 때문에 열람만으로는 읽음이 되지 않음)
                status, _ = self.imap.select(_imap_quote(folder))
                if status != "OK":
                    continue
                # 가장 최근 메일부터 확인 (재발송된 경우 최신 번호가 유효)
                for uid in reversed(self._new_uids(baseline)):
                    if (folder, uid) in checked:
                        continue
                    checked.add((folder, uid))
                    otp = self._otp_from_uid(uid)
                    print("[info] 새 메일 {} UID {} -> 인증번호 {}".format(folder, uid, "찾음" if otp else "없음"))
                    if otp:
                        self._mark_seen(uid)
                        return otp
            time.sleep(poll_interval)
        raise TimeoutError(
            "{}초 안에 KAIST 인증번호 메일을 찾지 못했습니다 ({}, 감시 폴더: {}). "
            "KAIST SSO 에 등록된 외부 메일이 OTP_EMAIL 과 같은지, "
            "KAIST_OTP_SENDER_KEYWORD 가 맞는지 확인하세요.".format(
                timeout, self.account["email"], ", ".join(self.baselines))
        )

    # ---- 읽음 처리 ---------------------------------------------------------
    def _mark_seen(self, uid: int) -> None:
        """현재 선택된 폴더의 메일 1통을 읽음 처리 (실패해도 로그인 흐름은 계속)."""
        try:
            status, _ = self.imap.uid("store", str(uid), "+FLAGS", "(\\Seen)")
            if status != "OK":
                print("[warn] UID {} 읽음 처리 실패".format(uid))
        except Exception as e:
            print("[warn] UID {} 읽음 처리 실패: {}".format(uid, e))

    def _reconnect_if_needed(self) -> None:
        """메일 저장 등으로 오래 쉬는 동안 서버가 연결을 끊었으면 다시 로그인 (기준 UID 는 유지)."""
        try:
            self.imap.noop()
        except Exception:
            acc = self.account
            self.imap = imaplib.IMAP4_SSL(acc["host"], acc["port"])
            self.imap.login(acc["email"], acc["password"])

    def mark_sso_notices_read(self, wait_for_login_alert: int = 30, poll_interval: float = 3.0) -> int:
        """
        로그인 과정에서 KAIST SSO(KAIST_SSO_SENDER)가 보낸 새 메일
        (인증번호, '새로운 환경 로그인 알림' 등)을 모두 읽음 처리한다.
        로그인 알림은 로그인 직후 조금 늦게 오므로, 아직 없으면 최대 wait_for_login_alert 초 기다린다.
        Returns: 읽음 처리한 메일 수
        """
        if self.imap is None:  # 2차 인증 없이 로그인된 경우 IMAP 을 연 적이 없음
            return 0
        self._reconnect_if_needed()

        marked = set()
        alert_seen = False
        deadline = time.time() + wait_for_login_alert
        while True:
            for folder, baseline in self.baselines.items():
                status, _ = self.imap.select(_imap_quote(folder))
                if status != "OK":
                    continue
                status, data = self.imap.uid(
                    "search", None, 'UID {}:* FROM "{}"'.format(baseline + 1, KAIST_SSO_SENDER))
                uids = [int(u) for u in (data[0].split() if status == "OK" and data and data[0] else [])
                        if int(u) > baseline]
                for uid in uids:
                    if (folder, uid) in marked:
                        continue
                    subject = self._subject_of(uid)
                    if any(k in subject for k in LOGIN_ALERT_KEYWORDS):
                        alert_seen = True
                    self._mark_seen(uid)
                    marked.add((folder, uid))
                    print("[info] 읽음 처리: {} UID {} '{}'".format(folder, uid, subject))
            if alert_seen or time.time() >= deadline:
                break
            time.sleep(poll_interval)

        if not alert_seen:
            print("[info] {}초 안에 로그인 알림 메일이 오지 않았습니다 (이미 등록된 환경이면 정상).".format(
                wait_for_login_alert))
        return len(marked)

    def _subject_of(self, uid: int) -> str:
        status, data = self.imap.uid("fetch", str(uid), "(BODY.PEEK[HEADER.FIELDS (SUBJECT)])")
        raw = next((item[1] for item in data if isinstance(item, tuple)), b"") if status == "OK" else b""
        return _decode_mime(email.message_from_bytes(raw).get("Subject", "")).strip()

    def close(self) -> None:
        if self.imap is None:
            return
        try:
            self.imap.logout()
        except Exception:
            pass
        self.imap = None


# ===========================================================================
# 단계별 브라우저 동작
# ===========================================================================
def _sso_login(page: Page) -> None:
    """1단계: KAIST SSO ID/PW 로그인."""
    page.goto(KAIST_MAIL_URL, wait_until="domcontentloaded", timeout=60000)
    page.wait_for_selector("a[href='#loginTab02']", timeout=30000)

    # 기본 탭이 '간편 로그인'이라 #login_id 가 숨겨져 있음 -> ID/PW 탭으로 전환
    page.click("a[href='#loginTab02']")
    page.wait_for_selector("#login_id", state="visible", timeout=10000)

    page.fill("#login_id", KAIST_ID)
    page.fill("#login_pwd", KAIST_PASSWORD)

    # Enter 대신 버튼 클릭 (Enter 는 li.on 탭 기준으로 함수가 갈려서 위험)
    page.click("#loginTab02 a.btn_login")

    # 결과: 2차 인증 페이지 / 바로 SAML 리다이렉트 / 오류 메시지
    try:
        page.wait_for_url(re.compile(r"second|saml|dooray|device"), timeout=20000, wait_until="domcontentloaded")
    except PWTimeout:
        msg = page.locator("#resultMsg").inner_text().strip()
        _dump_debug(page, "login_failed")
        raise RuntimeError("KAIST SSO 로그인 실패: " + (msg or "알 수 없는 응답 (kaist_debug/ 확인)"))


def _second_factor(page: Page, otp_reader: ImapOtpReader) -> None:
    """2~4단계: 외부 메일로 인증번호 발송 -> IMAP 으로 읽기 -> 입력."""
    if "second" not in page.url:
        print("[info] 2차 인증 페이지가 나오지 않아 건너뜀:", page.url)
        return

    page.wait_for_load_state("domcontentloaded")

    method = _first_visible(page, EMAIL_METHOD_SELECTORS, timeout_ms=10000)
    if method is None:
        _dump_debug(page, "no_email_method")
        raise RuntimeError("2차 인증 페이지에서 '외부 메일' 선택지를 찾지 못했습니다. kaist_debug/ 확인 후 EMAIL_METHOD_SELECTORS 수정.")

    # 발송 '직전'에 IMAP 기준점을 잡아야 이전 인증메일을 잘못 읽지 않음
    otp_reader.open()

    method.click()
    page.wait_for_timeout(800)

    # 발송 버튼이 따로 있으면 누름 (선택만으로 발송되는 구조면 버튼이 없음)
    send_btn = _first_visible(page, SEND_BUTTON_SELECTORS, timeout_ms=3000)
    if send_btn is not None:
        send_btn.click()

    otp_input = _first_visible(page, OTP_INPUT_SELECTORS, timeout_ms=15000)
    if otp_input is None:
        _dump_debug(page, "no_otp_input")
        raise RuntimeError("인증번호 입력창을 찾지 못했습니다. kaist_debug/ 확인 후 OTP_INPUT_SELECTORS 수정.")

    print("[info] {} 에서 인증번호 대기 중...".format(otp_reader.account["email"]))
    otp = otp_reader.wait_for_otp()
    print("[info] 인증번호 수신 완료")

    otp_input.fill(otp)
    submit = _first_visible(page, OTP_SUBMIT_SELECTORS, timeout_ms=3000)
    if submit is not None:
        submit.click()
    else:
        otp_input.press("Enter")

    # 인증 통과 후에는 (a) 바로 Dooray 로 넘어가거나 (b) '새로운 환경 기기 등록' 화면이 뜬다.
    # 기기 등록 화면은 URL 로 구분이 안 되므로 '등록' 버튼 존재 여부로 판단.
    deadline = time.time() + 30
    while time.time() < deadline:
        if DONE_URL_RE.search(page.url) or _device_register_button(page) is not None:
            return
        page.wait_for_timeout(500)
    _dump_debug(page, "otp_rejected")
    raise RuntimeError("2차 인증 실패 (인증번호 불일치 또는 시간 초과). kaist_debug/ 확인.")


DONE_URL_RE = re.compile(r"dooray|saml")
# 새로운 환경 로그인 시 나오는 기기 등록 화면의 버튼
DEVICE_REGISTER_SELECTOR = "a[href='javascript:setDevice();']"   # "등록"
DEVICE_SKIP_SELECTOR = "a[href='javascript:nextProc();']"        # "등록 안함"


def _device_register_button(page: Page):
    loc = page.locator(DEVICE_REGISTER_SELECTOR)
    try:
        return loc.first if loc.count() > 0 and loc.first.is_visible() else None
    except Exception:  # 페이지 이동 중이면 DOM 접근이 실패할 수 있음
        return None


def _handle_device_page(page: Page) -> None:
    """
    '새로운 환경에서 로그인' 기기 등록 화면이 떠 있으면 '등록'을 누른다. 없으면 아무것도 안 함.
    setDevice() 는 /auth/kaist/user/device/ajaxRegist 호출 후 /auth/kaist/user/device/login 으로 이동한다.
    """
    if "device" in page.url:
        # 로그인 직후 /device/view 로 바로 온 경우 렌더링을 잠깐 기다림
        try:
            page.wait_for_selector(DEVICE_REGISTER_SELECTOR, state="visible", timeout=5000)
        except PWTimeout:
            pass

    btn = _device_register_button(page)
    if btn is None:
        return

    print("[info] 새로운 환경 기기 등록 화면 감지 -> '등록' 클릭")
    btn.click()
    try:
        page.wait_for_url(DONE_URL_RE, timeout=30000, wait_until="domcontentloaded")
        return
    except PWTimeout:
        pass

    # 등록 ajax 가 실패하면 setDevice() 가 페이지를 이동시키지 않으므로 '등록 안함'으로 진행
    skip = page.locator(DEVICE_SKIP_SELECTOR)
    if skip.count() > 0 and skip.first.is_visible():
        print("[warn] 기기 등록이 완료되지 않아 '등록 안함'으로 진행")
        skip.first.click()
        page.wait_for_url(DONE_URL_RE, timeout=30000, wait_until="domcontentloaded")
    else:
        _dump_debug(page, "device_register_failed")
        raise RuntimeError("기기 등록 후 메일로 이동하지 못했습니다. kaist_debug/ 확인.")


# ===========================================================================
# 5단계: 메일 읽기
# ===========================================================================
# Dooray 웹 클라이언트가 쓰는 내부 API (브라우저 로그인 세션 쿠키로 호출)
#   목록: GET /v2/wapi/mails?folderName=inbox&size=N&page=0&order=-createdAt ...
#   상세: GET /v2/wapi/mails/{id}   -> content.body.content(HTML), content.fileList[].downloadUrl
MAIL_DIR = BACKEND_DIR / "mail"
MAIL_LIST_PATH = (
    "/v2/wapi/mails?folderName=inbox&preview=true&size={size}&page=0"
    "&order=-createdAt&view=timeline&excludeTotalCount=true"
)
MAIL_DETAIL_PATH = "/v2/wapi/mails/{id}"


def _api_get(context, url: str) -> Dict[str, Any]:
    resp = context.request.get(url, timeout=30000)
    if not resp.ok:
        raise RuntimeError("Dooray API 오류 {} : {}".format(resp.status, url))
    data = resp.json()
    if not data.get("header", {}).get("isSuccessful", False):
        raise RuntimeError("Dooray API 실패: {}".format(data.get("header")))
    return data["result"]


def _fmt_user(u: Optional[Dict[str, Any]]) -> Optional[Dict[str, str]]:
    """{"type":..., "emailUser":{"name","emailAddress"}} -> {"name","email"}"""
    if not u:
        return None
    eu = u.get("emailUser") or u.get("member") or {}
    return {"name": eu.get("name") or "", "email": eu.get("emailAddress") or ""}


def _html_to_text(html: str) -> str:
    text = re.sub(r"(?is)<(script|style|head).*?</\1>", "", html)
    text = re.sub(r"(?i)<br\s*/?>|</(p|div|tr|li|h\d)>", "\n", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = html_lib.unescape(text).replace("\xa0", " ")
    text = re.sub(r"[ \t]+", " ", text)
    return re.sub(r"\n\s*\n+", "\n\n", text).strip()


def _safe_filename(name: str, fallback: str = "file") -> str:
    """Windows 에서 쓸 수 없는 문자 제거 + 길이 제한."""
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name or "").strip(" .")
    if not name:
        name = fallback
    if len(name) > 150:
        stem, dot, ext = name.rpartition(".")
        name = (stem[:140] + dot + ext) if dot and len(ext) <= 10 else name[:150]
    return name


def _download_attachments(context, base: str, mail_id: str, files: List[Dict[str, Any]],
                          out_dir: Path) -> List[Dict[str, Any]]:
    saved = []
    used_names = set()
    for i, f in enumerate(files):
        info = {
            "name": f.get("name"),
            "size": f.get("size"),
            "mimeType": f.get("mimeType"),
            "path": None,
            "error": None,
        }
        saved.append(info)

        url = f.get("downloadUrl")
        if f.get("deleted") or not url:
            info["error"] = "삭제되었거나 다운로드 URL 없음"
            continue

        name = _safe_filename(f.get("name"), "attachment_{}".format(i + 1))
        stem, dot, ext = name.rpartition(".")
        n = 1
        while name.lower() in used_names:  # 같은 메일 안의 동일 파일명
            n += 1
            name = "{}({}){}{}".format(stem or name, n, dot, ext) if dot else "{}({})".format(name, n)
        used_names.add(name.lower())

        out_dir.mkdir(parents=True, exist_ok=True)
        dest = out_dir / name
        try:
            if not (dest.exists() and f.get("size") and dest.stat().st_size == f["size"]):
                resp = context.request.get(url if url.startswith("http") else base + url, timeout=120000)
                if not resp.ok:
                    raise RuntimeError("HTTP {}".format(resp.status))
                dest.write_bytes(resp.body())
            info["path"] = dest.relative_to(MAIL_DIR).as_posix()
        except Exception as e:
            info["error"] = "다운로드 실패: {}".format(e)
            print("[warn] 첨부 다운로드 실패 (메일 {}): {} - {}".format(mail_id, f.get("name"), e))
    return saved


def _save_mails(page: Page, limit: int, save_dir: Path) -> List[Dict[str, Any]]:
    """
    5단계: 받은편지함 최신 limit 통의 제목/본문/첨부를 save_dir 에 저장.
      save_dir/mails.json                         메일 목록 (최신순)
      save_dir/attachments/<메일 id>/<파일명>      첨부파일
    """
    context = page.context
    base = re.match(r"https://[^/]+", page.url).group(0)

    listing = _api_get(context, base + MAIL_LIST_PATH.format(size=limit))
    summaries = listing.get("contents", [])[:limit]
    print("[info] 받은편지함 메일 {}통 저장 시작".format(len(summaries)))

    mails = []
    for idx, summary in enumerate(summaries, 1):
        mail_id = summary["id"]
        try:
            content = _api_get(context, base + MAIL_DETAIL_PATH.format(id=mail_id))["content"]
        except Exception as e:
            print("[warn] 메일 상세 조회 실패 ({}): {}".format(mail_id, e))
            content = summary  # 목록 정보만이라도 저장

        users = content.get("users") or {}
        body = content.get("body") or {}
        body_raw = body.get("content") or ""
        is_html = "html" in (body.get("mimeType") or "html")
        files = content.get("fileList") or []

        mails.append({
            "id": mail_id,
            "subject": content.get("subject"),
            "from": _fmt_user(users.get("from")),
            "to": [_fmt_user(u) for u in users.get("to") or []],
            "cc": [_fmt_user(u) for u in users.get("cc") or []],
            "sentAt": (content.get("mail") or summary.get("mailSummary") or {}).get("sentAt"),
            "receivedAt": content.get("createdAt"),
            "body_text": _html_to_text(body_raw) if is_html else body_raw,
            "body_html": body_raw if is_html else None,
            "attachments": _download_attachments(
                context, base, mail_id, files, save_dir / "attachments" / mail_id
            ),
        })
        print("[info] ({}/{}) {} | 첨부 {}개".format(idx, len(summaries), content.get("subject"), len(files)))

    save_dir.mkdir(parents=True, exist_ok=True)
    out = save_dir / "mails.json"
    out.write_text(
        json.dumps(
            {"savedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "count": len(mails), "mails": mails},
            ensure_ascii=False, indent=2,
        ),
        encoding="utf-8",
    )
    print("[info] 저장 완료:", out)
    return mails

# ===========================================================================
# 진입점
# ===========================================================================
def connect_KAIST(limit: int = 30, keep_open: bool = False, save_dir: Path = MAIL_DIR):
    """
    KAIST 메일에 로그인(2차 인증 포함)하고 받은편지함 최신 limit 통을 save_dir 에 저장한다.
      save_dir/mails.json                     제목, 발신/수신자, 날짜, 본문(text/html), 첨부 정보
      save_dir/attachments/<메일 id>/<파일명>  첨부파일

    Args:
        limit: 저장할 메일 수 (최신순)
        keep_open: True 면 브라우저를 닫지 않고 (mails, session) 을 반환.
                   session = {"playwright", "browser", "context", "page"} 이며
                   사용 후 close_session(session) 을 호출해야 한다.
        save_dir: 저장 폴더 (기본 backend/mail)

    Returns:
        keep_open=False: List[dict]  (mails.json 의 mails 와 동일)
        keep_open=True : (List[dict], session)
    """
    _require_env()

    playwright = sync_playwright().start()
    browser = playwright.chromium.launch(headless=HEADLESS)
    context = browser.new_context(
        user_agent=USER_AGENT,
        locale="ko-KR",
        viewport={"width": 1366, "height": 900},
    )
    page = context.new_page()
    # SSO 가 alert() 로 메시지를 띄우면 자동 확인 (안 그러면 흐름이 멈춤)
    page.on("dialog", lambda d: (print("[alert]", d.message), d.accept()))

    session = {"playwright": playwright, "browser": browser, "context": context, "page": page}
    otp_reader = ImapOtpReader()

    try:
        _sso_login(page)                     # 1
        _second_factor(page, otp_reader)     # 2, 3, 4
        _handle_device_page(page)
        page.wait_for_url(re.compile(r"dooray"), timeout=60000, wait_until="domcontentloaded")
        print("[info] Dooray 로그인 완료:", page.url)
        mails = _save_mails(page, limit, Path(save_dir))  # 5
        # 외부 메일함에 쌓이는 인증번호/로그인 알림 메일 읽음 처리 (실패해도 결과에는 영향 없음)
        try:
            otp_reader.mark_sso_notices_read()
        except Exception as e:
            print("[warn] SSO 알림 메일 읽음 처리 실패:", e)
    except Exception:
        close_session(session)
        raise
    finally:
        otp_reader.close()

    if keep_open:
        return mails, session
    close_session(session)
    return mails


def close_session(session: Dict[str, Any]) -> None:
    for key in ("browser", "playwright"):
        obj = session.get(key)
        if obj is None:
            continue
        try:
            obj.close() if key == "browser" else obj.stop()
        except Exception:
            pass


if __name__ == "__main__":
    for i, m in enumerate(connect_KAIST(), 1):
        sender = m["from"] or {}
        print("[{}] {} | {} | {} | 첨부 {}개".format(
            i, m["receivedAt"], sender.get("name"), m["subject"], len(m["attachments"])))
