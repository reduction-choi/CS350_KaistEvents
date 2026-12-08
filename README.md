# CS350_KaistEvents

KAIST 구성원을 위한 행사 게시·탐색·신청·이메일 알림 웹 서비스입니다. `Team2_SRS.pdf`(SRS v1.0)를 기준으로 구현했습니다.

| 구분 | 기술 |
|---|---|
| frontend | React 18 + TypeScript + Vite (영문 UI, 시간은 KST 표기) |
| backend | Node.js 20.12 이상 (ESM) + Express 5 |
| DB | PostgreSQL (Supabase) — 드라이버 `pg` |
| 이메일 | SMTP (Gmail 등). 미설정 시 개발용 가상 메일함 |
| 인증 | HttpOnly 쿠키 세션, 비밀번호 scrypt 해시 |

목차: [1. 처음 설정](#1-처음-설정) · [2. 실행](#2-실행) · [3. 계정 만들기](#3-계정-만들기) · [4. 테스트·빌드](#4-테스트빌드) · [5. 파일 구조](#5-파일-구조) · [6. 백엔드 API](#6-백엔드-api-요청-방식) · [7. 동작 메모](#7-주요-동작-메모-srs-대응) · [8. KAIST 포털·이메일 수집](#8-kaist-포털-공지이메일-수집) · [9. 기존 코드 정리](#9-기존-코드-정리-삭제-후보)

---

## 1. 처음 설정

### 1-1. 패키지 설치

```powershell
cd backend
npm install
cd ../frontend
npm install
```

### 1-2. `backend/.env` 만들기

설정값은 모두 `backend/.env`에 넣습니다(git에 올라가지 않음). 예시 파일을 복사해서 채우세요.

```powershell
cd backend
copy .env.example .env
```

필요한 값은 **DB 2줄 + 메일 2줄**입니다.

```ini
# DB (Supabase)
DATABASE_URL=postgresql://postgres.<project-ref>@aws-1-<region>.pooler.supabase.com:5432/postgres
DATABASE_PASSWORD=<DB 비밀번호>

# 메일 발신 계정
SMTP_USER=<보내는계정>@gmail.com
SMTP_PASSWORD=<Google 앱 비밀번호 16자리>
```

#### DB 값 찾는 법 (Supabase)

1. Supabase 대시보드에서 프로젝트 선택 → 상단 **Connect** 버튼
2. **Session pooler** 탭의 연결 문자열을 복사 (`postgresql://postgres.<project-ref>:[YOUR-PASSWORD]@aws-…pooler.supabase.com:5432/postgres` 형태)
3. `:[YOUR-PASSWORD]` 부분을 지운 나머지를 `DATABASE_URL`에, DB 비밀번호를 `DATABASE_PASSWORD`에 넣습니다.
   - 비밀번호는 **Project Settings → Database**에서 확인/재설정할 수 있습니다. 특수문자가 있어도 그대로 넣으면 됩니다(자동 인코딩).
   - 비밀번호를 URL 안에 직접 넣어도 됩니다(`postgres.<ref>:비밀번호@…`, 이때 특수문자는 URL 인코딩 필요).

주의:
- `https://<ref>.supabase.co`는 REST API 주소라 DB 연결에 쓸 수 없습니다.
- **Direct connection**(`db.<ref>.supabase.co`)은 IPv6 전용이라 대부분의 네트워크에서 연결되지 않습니다. Session pooler(포트 5432)를 쓰세요.
- 테이블은 백엔드 시작 시 자동 생성됩니다(기존 데이터 유지). 모든 테이블에 RLS가 켜져 있어 Supabase REST API(anon key)로는 데이터를 읽을 수 없습니다. **Supabase에서 RLS 정책을 추가하지 마세요**(비밀번호 해시 등이 노출될 수 있음).

#### 메일 값 만드는 법 (Gmail)

1. 발신용 Gmail 계정 준비 (서비스 전용 계정 권장)
2. Google 계정 → 보안 → **2단계 인증** 켜기
3. https://myaccount.google.com/apppasswords 에서 앱 비밀번호 생성 → 16자리를 `SMTP_PASSWORD`에 (공백 있어도 됨)
4. 확인:
   ```powershell
   cd backend
   npm run mail:test -- 본인아이디@kaist.ac.kr
   ```
   `Accepted by the mail server`가 나오면 KAIST 메일함(또는 스팸함)을 확인하세요.

- 일반 Gmail 비밀번호로는 로그인이 거부됩니다(앱 비밀번호 필수). 개인 Gmail은 하루 약 500통까지 발송 가능합니다.
- `gmail.com`·`naver.com`은 서버 주소가 자동 설정됩니다. 그 외 서비스는 `SMTP_HOST`(필요하면 `SMTP_PORT`, 기본 465)를 추가하세요.
- `SMTP_USER`/`SMTP_PASSWORD`를 비워 두면 메일은 실제로 나가지 않고 **가상 메일함**에 쌓입니다(개발용). 백엔드가 개발 모드일 때 `http://localhost:5173/api/dev/outbox?to=이메일`에서 내용을 볼 수 있습니다.

#### 그 밖의 설정 (선택)

| 변수 | 기본값 | 설명 |
|---|---|---|
| `NODE_ENV` | 없으면 production | 로컬 실행 시 `development` (아래 2장 참고) |
| `PORT` | `4000` | 백엔드 포트 |
| `APP_BASE_URL` | `http://localhost:5173` | 이메일 속 링크의 기준 주소 (배포 시 실제 주소로) |
| `FRONTEND_ORIGIN` | `APP_BASE_URL` | CORS 허용 origin |
| `MAIL_FROM` | `KAIST Events <SMTP_USER>` | 발신자 표시 |
| `SMTP_URL` | – | `SMTP_USER`/`SMTP_PASSWORD` 대신 URL로 지정 (`smtps://user:pass@host:465`) |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_PASSWORD` / `DB_NAME` | – | `DATABASE_URL` 대신 나눠서 지정 |
| `FORCE_HTTPS` | production에서 켜짐 | `false`면 HTTPS 리다이렉트 끔 |
| `LIFECYCLE_INTERVAL_MS` / `EMAIL_INTERVAL_MS` | `30000` / `10000` | 스케줄러 주기 |
| `KAIST_ID` / `KAIST_PASSWORD` / `OTP_EMAIL` / `OTP_EMAIL_PASSWORD` | – | KAIST 포털·이메일 수집용 계정 (8장 참고) |
| `KAIST_SYNC_SCHEDULE` | production에서 `on` | 매일 00:00 KST 자동 수집 (`on`/`off`) |
| `KAIST_SYNC_FIRST_RUN_MAX` / `KAIST_SYNC_MAX_PER_RUN` | `50` / `200` | 첫 수집 / 이후 1회 최대 건수 |
| `KAIST_ATTACHMENT_MAX_BYTES` / `EVENT_ATTACHMENT_MAX_BYTES` | `10485760` (10MB) | 이메일 첨부 / 행사 첨부 파일당 최대 크기 |
| `KAIST_PYTHON` | Windows `python`, 그 외 `python3` | 크롤러 실행 파이썬 |
| frontend `VITE_API_BASE_URL` | `/api` | 프런트가 호출할 API 경로 |

우선순위: 터미널에서 설정한 환경 변수 > `backend/.env` > `backend/src/config.js` 기본값.

---

## 2. 실행

터미널 2개를 엽니다.

**터미널 1 — 백엔드**
```powershell
cd backend
$env:NODE_ENV = 'development'
npm run dev
```
`KAIST Events backend listening on http://localhost:4000 (development)`와 `Email: sending via smtp.gmail.com …`이 보이면 정상입니다.

> `$env:NODE_ENV = 'development'`를 빼면 운영 모드(HTTPS 전용 쿠키)로 켜져 `http://localhost`에서 로그인이 되지 않습니다. 이 설정은 해당 터미널 창에서만 유지되므로 새 창마다 입력하세요.

**터미널 2 — 프런트엔드**
```powershell
cd frontend
npm run dev
```
브라우저에서 **http://localhost:5173** 접속. 끌 때는 각 터미널에서 `Ctrl + C`.

---

## 3. 계정 만들기

### Admin (처음 한 번)

Admin은 회원가입으로 얻을 수 없고 직접 만듭니다.

```powershell
cd backend
$env:ADMIN_EMAIL = '아이디@kaist.ac.kr'
$env:ADMIN_NAME = '관리자'
$env:ADMIN_PASSWORD = '10자 이상 비밀번호'
npm run create-admin
```

이미 가입한 계정이면 비밀번호는 그대로 두고 Admin 권한만 추가됩니다(`ADMIN_PASSWORD` 불필요).

### 일반 사용 흐름

1. 학생: **Create an account** → 이름 + `@kaist.ac.kr` 메일 → 메일로 받은 6자리 코드 → 비밀번호
2. Admin: **Admin → Organizations**에서 동아리/학과 생성
3. 학생: **Profile → Organizer access**에서 주최자 신청 → Admin: **Organizer requests**에서 승인
4. 주최자: **Organizer → + New event** → 작성 → **Publish**
5. 다른 학생: **Discover**에서 행사 신청
6. 탈퇴: **Profile → Delete account**

### 데모 데이터 (선택)

```powershell
cd backend
$env:NODE_ENV = 'development'
npm run seed
```
조직 2개, 행사 3개, 계정 4개(`admin@kaist.ac.kr`, `organizer@kaist.ac.kr`, `student1@kaist.ac.kr`, `student2@kaist.ac.kr`, 비밀번호 공통 `demo-password-1234`)가 생깁니다. **공용 비밀번호이므로 실제 사용 전에는 지우세요.**

---

## 4. 테스트·빌드

```powershell
cd backend
npm run build      # 문법 검사
npm test           # 기존 My Events 단위 테스트

# DB 통합 테스트 (SRS 6.3 인수 시나리오 AT-01~AT-20 등 34개)
$env:NODE_ENV = 'test'
$env:TEST_DATABASE_URL = 'postgresql://postgres:postgres@localhost:5432/ke_test'
npm test

cd ../frontend
npm run build      # 타입 검사 + 빌드
```

- 통합 테스트는 대상 DB의 테이블을 **모두 지우고 다시 만듭니다.** 그래서 `localhost` 주소만 허용하고, Supabase 주소는 거부합니다. 로컬 PostgreSQL이 필요합니다.
- 테스트는 `.env`의 SMTP 설정과 관계없이 실제 메일을 보내지 않습니다(항상 가상 메일함 사용).

---

## 5. 파일 구조

```
kaist-events/
├─ README.md
├─ backend/
│  ├─ .env.example                 # ★ .env 작성 예시 (DB, SMTP)
│  ├─ package.json                 # scripts: dev, start, db:init, seed, create-admin, mail:test, test, build
│  ├─ src/
│  │  ├─ config.js                 # 모든 설정 (DATABASE_URL, SMTP 등 — .env를 읽음)
│  │  ├─ server.js                 # 진입점: 테이블 생성 → API 시작 → 스케줄러 시작
│  │  ├─ app.js                    # Express 조립 (보안 헤더, CORS, CSRF, 세션, 라우터, 에러 처리)
│  │  ├─ db/
│  │  │  ├─ schema.sql             # PostgreSQL 스키마 (19개 테이블, 부분 유니크 인덱스, RLS)
│  │  │  └─ pool.js                # pg 풀(원격이면 TLS), `?`→`$n` 변환, 트랜잭션, migrate()
│  │  ├─ lib/                      # clock, errors, time(KST·취소 마감), validate, passwords(scrypt), images, log
│  │  ├─ middleware/auth.js        # 세션(30분 유휴/24시간), requireAuth/Admin/FreshAuth, CSRF
│  │  ├─ routes/
│  │  │  ├─ authRoutes.js          # /api/auth/*
│  │  │  ├─ studentRoutes.js       # 탐색·신청·My Events·친구·이미지·주최자 신청
│  │  │  └─ hostRoutes.js          # /api/organizer/*, /api/admin/*
│  │  ├─ services/
│  │  │  ├─ authService.js         # 가입 코드, 로그인 제한, 비밀번호 재설정/변경, 재인증
│  │  │  ├─ accountService.js      # 내 프로필, 이미지, 계정 정지, 계정 탈퇴, 공지
│  │  │  ├─ socialService.js       # 검색, 프로필, 친구 요청, 차단, 친구 활동
│  │  │  ├─ discoveryService.js    # 탐색 피드·필터, 행사 상세(삭제 tombstone 포함)
│  │  │  ├─ enrollmentService.js   # 원자적 신청/대기열/취소/FIFO 승격, 일정 겹침
│  │  │  ├─ hostEventService.js    # 초안·게시·수정(리비전/변경 메일)·질문·취소·삭제·참가자
│  │  │  ├─ organizationService.js # 조직, 주최자 신청·승인, 배정 정지/복구/해제
│  │  │  ├─ emailService.js        # 메일 큐, 리마인더, 발송 워커(재시도 1/5/15분), SMTP/가상 메일함
│  │  │  ├─ lifecycleService.js    # 마감→Registration Closed, 종료→Completed, 정리, 스케줄러
│  │  │  ├─ auditService.js        # 감사 기록/검색
│  │  │  ├─ eventCommon.js         # 상수, 상태 계산, 직렬화
│  │  │  └─ myEventsDbAdapter.js   # 기존 myEventsService를 DB 데이터로 재사용
│  │  ├─ scripts/                  # initDb, createAdmin, seedDemo, sendTestMail
│  │  ├─ myEventsService.js        # (기존) My Events 로직 — 새 백엔드가 재사용
│  │  ├─ myEventsStore.js, index.js           # (기존) 메모리 기반 구 서버 — 9장 참고
│  │  ├─ kaist_sync.py             # KAIST 포털 공지 + 이메일 수집 (connection.py의 SSO 로그인 재사용)
│  │  ├─ connection.py             # (기존) KAIST SSO 로그인 + Dooray 메일 함수
│  │  └─ debug.py                  # (기존) 크롤러 디버깅 도구
│  └─ test/
│     ├─ api.test.js               # PostgreSQL 통합 테스트 (로컬 DB 전용)
│     └─ myEvents.test.js          # (기존) My Events 단위 테스트
└─ frontend/
   ├─ vite.config.ts               # /api → http://localhost:4000 프록시
   └─ src/
      ├─ App.tsx                   # 라우팅
      ├─ api/client.ts, endpoints.ts  # fetch 래퍼(쿠키, CSRF 헤더, 에러) / 모든 API 호출 함수
      ├─ auth/SessionContext.tsx   # 로그인 사용자 상태
      ├─ components/               # Layout(내비), RequireAuth, ui(입력칸/확인창/페이지네이션/재인증)
      ├─ lib/format.ts, labels.ts  # KST 포맷, 화면 라벨
      ├─ types/api.ts              # API 타입
      └─ pages/
         ├─ auth/                  # LoginPage, SignupPage(3단계 + 데이터 이용 고지), RecoveryPage
         ├─ DiscoverPage.tsx       # 탐색 + 필터(URL에 유지)
         ├─ EventDetailPage.tsx    # 상세, 신청/대기, 일정 겹침 확인, 취소
         ├─ MyEventsPage.tsx       # Upcoming/Past/Cancelled, 공개 설정, 취소
         ├─ FriendsPage.tsx, UserProfilePage.tsx, ProfilePage.tsx(탈퇴 포함), HelpPage.tsx
         ├─ organizer/             # OrganizerDashboard, EventEditorPage(Admin 공용), ParticipantsPage
         └─ admin/AdminPage.tsx    # 조직/신청/배정/사용자/행사/공지/메일/감사
```

### 화면 경로

| 경로 | 권한 | 내용 |
|---|---|---|
| `/login`, `/signup`, `/recover` | 비로그인 | 로그인, 회원가입, 비밀번호 재설정 |
| `/discover` | 학생 | 행사 탐색, 필터 |
| `/events/:id` | 학생 | 상세, 신청/대기, 취소, 친구 참석자 |
| `/my-events`, `/my-events/:enrollmentId` | 학생 | 내 신청 이력, 공개 설정, 취소 |
| `/friends`, `/users/:id` | 학생 | 친구, 다른 사람 프로필 |
| `/profile`, `/help` | 학생 | 내 프로필·비밀번호·주최자 신청·탈퇴, 도움말 |
| `/notices`, `/notices/:id` | 학생 | KAIST 포털 공지·이메일 (전체/포털/이메일 탭, 내 키워드 필터) |
| `/organizer`, `/organizer/events/new`, `/organizer/events/:id/edit`, `/organizer/events/:id/participants` | 주최자 | 대시보드, 에디터, 참가자 목록 |
| `/admin/:section` | Admin | organizations, applications, assignments, users, events, announcements, email, audit |

---

## 6. 백엔드 API 요청 방식

### 6-1. 공통 규칙

- **Base URL**: `/api` (개발 시 `http://localhost:5173/api` → Vite가 `http://localhost:4000/api`로 전달)
- **본문**: `Content-Type: application/json` (UTF-8). 이미지 업로드만 `multipart/form-data`.
- **인증**: 로그인/가입 완료 시 `ke_sid` HttpOnly 쿠키가 설정됩니다. `fetch`는 `credentials: 'same-origin'`(다른 origin이면 `'include'`). 세션은 30분 미사용 또는 로그인 24시간 후 만료.
- **CSRF**: `GET` 외의 모든 요청에 `X-Requested-With: KAISTEvents` 헤더 필수 (없으면 `403 CSRF_REJECTED`).
- **시간**: ISO-8601 UTC 문자열(`2026-10-20T07:00:00.000Z`). 날짜 필터(`from`, `to`)만 KST 날짜 `YYYY-MM-DD`.
- **ID**: UUID 문자열.
- **페이지네이션**: `?page=1`부터. 응답 `{ items, page, pageSize, total, totalPages }` (행사 20개, 사용자/참가자 50개).
- **캐시**: 모든 `/api` 응답은 `Cache-Control: no-store, private`.

에러 형식:

```json
{ "message": "사람이 읽을 메시지", "code": "VALIDATION_ERROR", "fieldErrors": { "title": "Title must be 1 to 160 characters." } }
```

| HTTP | 대표 code | 의미 |
|---|---|---|
| 400 | `VALIDATION_ERROR` | 입력 오류 (`fieldErrors`에 필드별 메시지) |
| 401 | `UNAUTHENTICATED`, `INVALID_CREDENTIALS` | 로그인 필요 / 이메일·비밀번호 불일치 (계정 존재 여부는 숨김) |
| 403 | `FORBIDDEN`, `ACCOUNT_SUSPENDED`, `ASSIGNMENT_SUSPENDED`, `ORGANIZATION_INACTIVE`, `REAUTH_REQUIRED`, `CSRF_REJECTED` | 권한 없음 / 정지 / 비밀번호 재확인 필요 |
| 404 | `NOT_FOUND` | 없음 또는 접근 불가 (권한 없는 데이터는 존재 여부도 숨김) |
| 409 | 아래 참조 | 상태 충돌 |
| 429 | `RATE_LIMITED` | 코드 재요청 60초 간격·시간당 5회, 로그인 15분 내 5회 실패 시 잠금 (`retryAfterSeconds`) |
| 503 | `SERVICE_UNAVAILABLE` | DB 등 장애 (부분 저장 없음, 재시도 가능) |

주요 409 code: `CONFLICT_ACK_REQUIRED`(Registered·Waitlisted 행사와 일정 겹침, `conflicts[].status` 포함), `CUTOFF_ACK_REQUIRED`(취소 마감 후 신청 확인 필요), `CUTOFF_PASSED`, `REGISTRATION_CLOSED`, `STALE_REVISION`(`currentRevision` 포함), `FORM_LOCKED`, `READ_ONLY`, `EVENT_STARTED`, `VACANCY_CONFLICT`, `APPLICATION_PENDING`, `ALREADY_FRIENDS`.

열거형 값:
- 카테고리 `ACADEMIC, CAREER, CLUB, SPORTS, CULTURE, SOCIAL, SEMINAR, WORKSHOP, COMPETITION, OTHER`
- 언어 `ENGLISH, KOREAN, ENGLISH_KOREAN, OTHER`(+`languageLabel`) / 방식 `IN_PERSON, ONLINE, HYBRID`
- 행사 상태 `DRAFT, PUBLISHED, REGISTRATION_CLOSED, COMPLETED, CANCELLED` / 가용성 `OPEN, FULL, REGISTRATION_CLOSED, COMPLETED, CANCELLED`
- 신청 상태 `REGISTERED, WAITLISTED, STUDENT_CANCELLED, EVENT_CANCELLED` / 공개 범위 `PRIVATE, PUBLIC`

curl 예시:

```bash
# 로그인 (쿠키 저장)
curl -c ck.txt -H "X-Requested-With: KAISTEvents" -H "Content-Type: application/json" \
     -d '{"email":"student1@kaist.ac.kr","password":"demo-password-1234"}' http://localhost:4000/api/auth/login
# 탐색
curl -b ck.txt "http://localhost:4000/api/events?language=ENGLISH,KOREAN&freeOnly=true"
# 신청
curl -b ck.txt -H "X-Requested-With: KAISTEvents" -H "Content-Type: application/json" \
     -d '{"visibility":"PUBLIC","answers":{}}' http://localhost:4000/api/events/<eventId>/registrations
```

### 6-2. 인증·계정 (`/api/auth`)

가입·로그인·복구는 로그인 없이 호출합니다.

| Method | Path | Body | 응답 / 비고 |
|---|---|---|---|
| POST | `/auth/signup/request-code` | `{ name, email }` | `{ email, expiresAt, resendAfterSeconds }` — `@kaist.ac.kr`만, 코드 10분 유효 |
| POST | `/auth/signup/verify-code` | `{ email, code }` | `{ valid, name, expiresAt }` — 확인만(소비 안 함), 5회 틀리면 무효 |
| POST | `/auth/signup/complete` | `{ email, code, password, consent: true, name? }` | `201 { user: Me }` + 쿠키. 비밀번호 10~128자 |
| POST | `/auth/login` | `{ email, password }` | `{ user: Me }` + 쿠키. 정지 계정은 `403 ACCOUNT_SUSPENDED` |
| POST | `/auth/logout` | – | `{ ok: true }` |
| POST | `/auth/recovery/request-code` | `{ email }` | 항상 같은 안내 메시지 |
| POST | `/auth/recovery/reset` | `{ email, code, password }` | 모든 세션 종료 |
| GET | `/auth/me` | – | `Me` |
| PATCH | `/auth/me` | `{ name?, bio?, departmentId?, defaultVisibility?, pictureImageId? }` | `Me` (이메일·권한 변경 불가) |
| DELETE | `/auth/me` | `{ password, confirm: true }` | 계정 탈퇴 (익명화, 종료 전 행사 신청 취소 → 대기자 승격, 같은 이메일 재가입 가능, 마지막 Admin은 `403`) |
| POST | `/auth/password` | `{ currentPassword, newPassword }` | 다른 세션 종료 |
| POST | `/auth/reauth` | `{ password }` | Admin 민감 작업용 10분 재인증 |

`Me` = `{ id, email, name, bio, pictureUrl, pictureImageId, department, defaultVisibility, status, isAdmin, organizerAssignments: [{ id, status, organization: { id, name, type, active } }], createdAt }`

### 6-3. 탐색·행사 상세·신청 (로그인 필요)

| Method | Path | Query / Body | 응답 / 비고 |
|---|---|---|---|
| GET | `/meta` | – | 카테고리/언어/방식 목록 |
| GET | `/organizations` · `/departments` | – | 활성 조직 / 활성 학과 |
| GET | `/events` | `q, from, to, category, language, organizationId, departmentId, location, freeOnly, page` | `Paged<EventCard>`. 콤마로 다중 선택(필터 안은 OR, 필터끼리는 AND), 시작 시각순 |
| GET | `/events/:eventId` | – | `EventDetail` (질문, `myEnrollment`, `friendsAttending`, `cancellationCutoff`, `registerAction`). 삭제된 행사는 `{ deleted: true, title, organization, startAt, endAt }` |
| POST | `/events/:eventId/registrations` | `{ answers: { questionId: value }, visibility, acknowledgeConflicts?, acknowledgeCutoff? }` | 새로 생성 `201`, 이미 있으면 `200 { created: false }`. 좌석 없으면 자동 `WAITLISTED` |
| POST | `/enrollments/:enrollmentId/cancel` | – | `{ enrollment, promoted }` — 행사 당일 00:00 KST 전까지만 |
| GET | `/events/:eventId/attachments/:attachmentId` | – | 행사 첨부파일 다운로드 (행사를 볼 수 있는 사람만, 초안은 주최자·Admin만) |
| POST | `/images` | multipart `file` (JPEG/PNG, 5MiB·4096px 이하) | `201 { id, url }` |
| GET | `/images/:imageId` | – | 이미지 파일 |

신청 흐름: 먼저 POST → `409 CONFLICT_ACK_REQUIRED` 또는 `409 CUTOFF_ACK_REQUIRED`가 오면 사용자에게 확인받고 해당 `acknowledge…: true`로 다시 POST.

### 6-4. My Events (로그인 필요)

| Method | Path | 비고 |
|---|---|---|
| GET | `/my-events?tab=upcoming\|past\|cancelled&page=` | 각 항목에 `eventId`, `canCancel`, `cancelBlockedReason` 포함 |
| GET | `/my-events/:enrollmentId` | 본인 기록만, 답변 포함 |
| PATCH | `/my-events/:enrollmentId/visibility` | `{ visibility: 'PRIVATE' \| 'PUBLIC' }` (종료 전 활성 신청만) |
| GET | `/history/enrollments/:enrollmentId` | 취소/삭제된 행사 이력 (본인·Admin·현 주최자) |

### 6-5. 친구·프로필·차단 (로그인 필요)

| Method | Path | Body | 비고 |
|---|---|---|---|
| GET | `/users/search?q=&page=` | – | 이름 부분 일치 |
| GET | `/users/:userId` | – | 프로필 (친구면 공개 예정 신청 포함, 차단·정지면 404) |
| GET | `/friends` · `/friends/activity` | – | 내 친구 / 친구의 공개 예정 신청 |
| DELETE | `/friends/:userId` | – | 친구 끊기 |
| GET | `/friend-requests` | – | `{ incoming, outgoing }` |
| POST | `/friend-requests` | `{ userId }` | `{ status: 'SENT' \| 'ALREADY_SENT' \| 'RECIPROCAL_PENDING', request }` |
| POST | `/friend-requests/:id/accept` · `/reject` · `/withdraw` | – | 수락·거절은 받은 사람, 철회는 보낸 사람만 |
| GET · POST · DELETE | `/blocks` · `/blocks/:userId` | POST `{ userId }` | 차단 시 친구·요청 양방향 삭제, 해제해도 친구는 복구 안 됨 |

### 6-6. 주최자 신청 (학생)

| Method | Path | Body |
|---|---|---|
| GET | `/organizer-applications/mine` | – |
| POST | `/organizer-applications` | `{ organizationId, justification (1~2000자), evidenceUrl? (https) }` |
| POST | `/organizer-applications/:id/withdraw` | – |

### 6-7. 주최자 (`/api/organizer`, 활성 배정 필요 — 다른 조직 행사는 404)

| Method | Path | Body / Query | 비고 |
|---|---|---|---|
| GET | `/organizer/assignments` | – | 내 배정 목록 |
| GET | `/organizer/events?organizationId=` | – | 조직 행사 목록 |
| POST | `/organizer/events` | `{ organizationId, title, …필드 }` | 초안 생성 (제목만 필수) |
| GET | `/organizer/events/:id` | – | `EditorEvent` (revision, formLocked, questions, 인원 수) |
| PATCH | `/organizer/events/:id` | `{ revision, …바꿀 필드 }` | revision 불일치 시 `409 STALE_REVISION`. 게시 후 중요 필드 변경 시 참가자에게 메일 |
| PUT | `/organizer/events/:id/questions` | `{ questions: [{ id?, label, type, required, options? }] }` | 최대 10개, 첫 신청 이후 `409 FORM_LOCKED` |
| POST | `/organizer/events/:id/publish` | `{ revision }` | 전체 검증 후 게시 |
| POST | `/organizer/events/:id/cancel` | `{ reason, confirm: true }` | 모든 신청 `EVENT_CANCELLED` + 메일 |
| DELETE | `/organizer/events/:id` | `{ confirm: true }` | 초안만 삭제 가능 |
| POST | `/organizer/events/:id/attachments` | multipart `file` | `201` 첨부 목록. 행사당 5개, 파일당 10MB(`EVENT_ATTACHMENT_MAX_BYTES`), PDF·이미지·오피스·HWP·TXT·CSV·ZIP. 완료·취소된 행사는 불가 |
| DELETE | `/organizer/events/:id/attachments/:attachmentId` | – | 첨부 삭제 (Admin은 `/admin/events/...` 같은 경로) |
| GET | `/organizer/events/:id/participants?status=REGISTERED\|WAITLISTED\|CANCELLED&page=` | – | 이름·이메일·시간·공개 범위·답변 (읽기 전용) |

행사 필드: `title, description, category, tags, language, languageLabel, mode, venue, meetingUrl, capacity(1~10000) 또는 unlimited: true, startAt, endAt, registrationDeadline, contactEmail, contactText, imageId, imageAlt`

게시할 때 필수: `title, description, category, language(OTHER면 languageLabel), mode, venue(대면·하이브리드), capacity 또는 unlimited, startAt, endAt`.
선택: `imageId·imageAlt`(없으면 기본 배너, alt 비우면 "Event image for <제목>"), `meetingUrl`(나중에 추가 가능, 추가 시 참가자에게 메일), `contactEmail`(비우면 조직 연락처 사용), `registrationDeadline`(비우면 행사 시작 시각), `tags, contactText`. 입력한 값은 형식 검사를 그대로 받습니다.
미팅 URL은 Registered 학생과 담당 주최자·Admin에게만 보입니다. 학생용 상세 응답의 `meetingUrlStatus`는 `AVAILABLE | REGISTERED_ONLY | NOT_SET | null(대면)`이고, 목록·친구 활동의 `location`에는 URL 대신 `Online`만 들어갑니다.

### 6-8. Admin (`/api/admin`, Admin 계정 필요)

🔒 = 최근 10분 안에 `/auth/reauth`로 비밀번호 재확인 필요 (없으면 `403 REAUTH_REQUIRED`)

| Method | Path | Body |
|---|---|---|
| GET · POST | `/admin/organizations` | POST `{ name, type: 'DEPARTMENT' \| 'CLUB', contactEmail, description?, affiliationId? }` |
| PATCH | `/admin/organizations/:id` | 위 필드 일부 |
| POST | `/admin/organizations/:id/deactivate` · `/reactivate` | `{ reason? }` |
| GET | `/admin/applications?status=PENDING` | – |
| POST | `/admin/applications/:id/approve` · `/reject` | `{ reason }` (거절 시 필수) |
| GET | `/admin/assignments` | – |
| POST | `/admin/assignments/:id/suspend` · `/restore` · `/revoke`🔒 | `{ reason }` |
| GET | `/admin/users?q=&page=` | – |
| POST | `/admin/users/:id/suspend`🔒 · `/restore` | `{ reason, confirm: true }` |
| GET | `/admin/events?q=&state=&includeDeleted=&page=` | – |
| GET · PATCH | `/admin/events/:id` | 주최자 PATCH와 동일 |
| PUT | `/admin/events/:id/questions` | 주최자와 동일 |
| POST | `/admin/events/:id/cancel` | `{ reason, confirm: true }` |
| POST | `/admin/events/:id/delete`🔒 | `{ reason, confirm: true }` (기록은 남기는 소프트 삭제) |
| GET | `/admin/events/:id/participants` | 주최자와 동일 |
| GET | `/admin/announcements` | – |
| POST | `/admin/announcements/preview` | `{ subject (160자 이하), body (5000자 이하) }` → `{ recipientCount, … }` |
| POST | `/admin/announcements`🔒 | `{ subject, body, confirm: true, requestKey }` (같은 requestKey 재전송 시 중복 발송 없음) |
| GET | `/admin/email-jobs?status=&page=` | – |
| POST | `/admin/email-jobs/:id/retry` | – (실패·미만료 건만) |
| GET | `/admin/audit?actor=&action=&target=&from=&to=&page=` | – (읽기 전용) |

### 6-9. 기타

| Method | Path | 비고 |
|---|---|---|
| GET | `/api/health` | `{ ok: true }` (로그인 불필요) |
| GET | `/api/dev/outbox?to=` | 개발 모드 + SMTP 미설정일 때 가상 메일함 내용 |

### 6-10. KAIST 포털 공지·이메일 피드

학생 (로그인 필요):

| Method | Path | Query / Body | 비고 |
|---|---|---|---|
| GET | `/kaist-feed` | `source=PORTAL\|EMAIL, q, all=true, page` | 최신순 20개. 내 키워드 필터 적용 (`all=true`면 무시). `filtersApplied` 포함 |
| GET | `/kaist-feed/:id` | – | 상세 (이메일 본문 `bodyHtml`/`bodyText`, 첨부 `{ id, name, size, downloadable, reason }`) |
| GET | `/kaist-feed/:id/attachments/:attachmentId` | – | 이메일 첨부파일 다운로드 |
| GET · PUT | `/kaist-feed/preferences` | `{ includeKeywords: [], excludeKeywords: [] }` | 화이트리스트 / 블랙리스트 (각 30개, 50자 이하) |

Admin:

| Method | Path | Body | 비고 |
|---|---|---|---|
| GET | `/admin/kaist-sync` | – | 설정 여부, 다음 자동 실행 시각, 실행 중 여부, 최근 실행 20건 |
| POST | `/admin/kaist-sync/email` · `/portal` · `/all` | – | `202` — 백그라운드 실행. 실행 중이면 `409 SYNC_RUNNING` |
| GET · POST | `/admin/email-blocklist` | POST `{ pattern, note? }` | 추가 시 이미 저장된 해당 발신자 메일도 삭제 |
| DELETE | `/admin/email-blocklist/:id` | – | |
| DELETE | `/admin/kaist-feed/:id` | – | 항목 삭제 (다시 수집되지 않음) |

---

## 7. 주요 동작 메모 (SRS 대응)

- **좌석 배정**: 신청·취소·정원 변경 시 행사 행을 잠그고(`SELECT … FOR UPDATE`) 처리 → 마지막 1석에 50명이 동시에 신청해도 1명만 Registered.
- **중복 방지**: 이메일, 조직명(대소문자 무시), 조직당 주최자 1명(정지 포함), 학생·행사당 활성 신청 1개, 수신자·트리거당 메일 1건을 DB 유니크 인덱스로 보장.
- **취소 마감**: 행사 시작일 00:00 KST 전까지만 학생 취소 가능. 마감 이후 신청은 확인 체크 필요.
- **대기열 승격**: 신청 마감 후에도 행사 시작 전까지 먼저 온 순서로 승격, 정지 계정은 건너뛰고 복구 시 순서 유지.
- **이메일**: 변경과 같은 트랜잭션에서 큐에 저장 → 10초마다 발송, 실패 시 약 1·5·15분 후 재시도. 리마인더(24시간/1시간 전)는 시작 시간이 바뀌면 다시 계산.
- **스케줄러**: 30초마다 마감 → Registration Closed, 종료 → Completed, 오래된 데이터 정리. 요청 처리 때도 같은 시간 규칙을 직접 확인.
- **계정 탈퇴**: 행을 지우지 않고 익명화(이름·이메일·프로필·비밀번호·답변·친구 삭제). 지난 참가 기록은 "Deleted user"로 남아 주최자 통계 유지(REQ-DATA-06/10).
- **운영 시 직접 설정할 것**: 일일 백업(Supabase 백업 기능 또는 `pg_dump`), HTTPS 인증서(리버스 프록시).

---

## 8. KAIST 포털 공지·이메일 수집

### 동작
- **수집 대상**: KAIST 포털 "공지 모아보기"(https://portal.kaist.ac.kr/kaist/portal/board/ntc/0)의 공지 제목·게시판·작성 부서·링크, KAIST 메일(Dooray) 받은편지함의 메일(제목, 발신자, 받은 시각, 본문, 첨부 이름·크기).
- **방식**: `backend/src/kaist_sync.py`가 기존 `connection.py`의 SSO 로그인(외부 메일 2차 인증 포함)으로 **한 번 로그인**한 뒤 메일 API와 포털 공지 API를 호출합니다. 포털은 같은 SSO 세션으로 추가 인증 없이 들어갑니다.
- **새 항목만**: 이미 저장한 항목이 나오면 멈추므로, 가져오는 개수는 직전 수집 이후 새로 온 개수입니다(첫 수집은 최근 50건, 이후 1회 최대 200건).
- **언제**: Admin → **KAIST sync**의 `Update KAIST Email` / `Update KAIST Portal` 버튼(즉시, 백그라운드 1~2분), 그리고 **매일 00:00 KST** 자동. 서버가 00시에 잠들어 있었다면(Render 무료 플랜) 깨어나는 즉시 그날 수집을 합니다. 한 번에 하나의 수집만 실행됩니다.
- **저장하지 않는 메일(블랙리스트)**: 발신자 또는 수신자(이름·주소)에 패턴이 포함된 메일은 저장하지 않고 ID만 기록합니다. 크롤링 계정 본인 주소(`KAIST_ID@kaist.ac.kr`)는 항상 차단되며, 나머지는 Admin 화면에서 추가·삭제합니다.
- **첨부파일**: 메일 첨부파일도 내려받아 DB에 저장하고, 메일 상세 화면에서 다운로드할 수 있습니다(파일당 10MB, `KAIST_ATTACHMENT_MAX_BYTES`). 더 큰 파일은 이름만 남습니다. 이 기능 전에 저장된 메일의 첨부는 다음 수집 때마다 20통씩 소급해 받습니다.
- **개인정보**: 블랙리스트 확인은 크롤러 안에서 먼저 하므로, 차단된 메일은 본문·첨부가 서버로 넘어오지 않습니다(ID만 기록). 수신자 목록은 저장하지 않고 인원수만 저장합니다. 이메일 HTML은 스크립트가 실행되지 않는 sandbox iframe으로 보여 줍니다. 첨부 다운로드는 항상 `application/octet-stream` + `attachment`로 내려보내 브라우저에서 실행되지 않습니다.
- **사용자 화면**: 상단 **KAIST Notices** 탭(전체·포털·이메일). KAIST Events 자체 행사(Discover)와 분리되어 있고, 각자 포함·제외 키워드로 필터링할 수 있습니다.

### 설정
`backend/.env`(로컬) 또는 Render 환경 변수에 기존 크롤러와 같은 이름으로 넣습니다.

```ini
KAIST_ID=<KAIST 아이디>
KAIST_PASSWORD=<KAIST 비밀번호>
OTP_EMAIL=<SSO 2차 인증용 외부 메일 (naver.com / gmail.com)>
OTP_EMAIL_PASSWORD=<그 메일의 IMAP 앱 비밀번호>
```

- 로컬 실행에는 Python 3.8+와 `pip install -r backend/requirements.txt`, `python -m playwright install chromium`이 필요합니다. 로컬 개발 서버는 자동 수집이 꺼져 있습니다(`KAIST_SYNC_SCHEDULE=on`으로 켬). 버튼으로 수동 수집은 가능합니다.
- 수집할 때마다 KAIST SSO 로그인과 2차 인증이 일어나므로 OTP 메일함에 인증번호·로그인 알림 메일이 옵니다(크롤러가 읽음 처리).

### Render 배포 (Docker 필요)
Render의 기본 Node 환경에는 Python·Chromium이 없어 크롤러가 실행되지 않습니다. `backend/Dockerfile`로 배포하세요.

| 항목 | 값 |
|---|---|
| Runtime / Language | **Docker** |
| Root Directory | `backend` |
| Dockerfile Path | `./Dockerfile` |
| Health Check Path | `/api/health` |

- 기존 Node 서비스의 런타임을 바꿀 수 없으면 Docker 런타임으로 새 Web Service를 만들고 같은 환경 변수를 옮기세요(`NODE_VERSION`은 불필요).
- Render 무료 인스턴스(512MB)는 Chromium 실행에 빠듯해 메모리 부족으로 재시작될 수 있습니다. 실행 기록에 "Interrupted (server restarted)"가 반복되면 상위 인스턴스가 필요합니다.
#### Docker 없이 (Render 기본 Node 환경)
빌드할 때 Python 패키지와 Chromium을 프로젝트 폴더 안(`backend/.pydeps`, `backend/.pw-browsers`)에 설치합니다. 크롤러는 이 두 폴더를 자동으로 찾습니다.

| 항목 | 값 |
|---|---|
| Root Directory | `backend` |
| Build Command | `pip install -r requirements.txt --target .pydeps && PYTHONPATH=.pydeps PLAYWRIGHT_BROWSERS_PATH=$PWD/.pw-browsers python3 -m playwright install chromium && npm ci` |
| Start Command | `npm start` |
| 환경 변수 | `PYTHON_VERSION=3.12.8` (Python 3.14에서는 playwright 1.48이 쓰는 greenlet 설치가 실패) |

- 실패 시 실행 기록의 Error 끝에 `[python=…; …/.pydeps found|missing; …/.pw-browsers found|missing]`가 표시됩니다. `missing`이면 빌드 명령이 그 폴더를 만들지 못한 것입니다.

- KAIST SSO가 해외 서버(Render 리전)에서의 로그인을 막는다면 수집이 실패하며, 실행 기록의 Error 칸에 이유가 표시됩니다.

---

## 9. 기존 코드 정리 (삭제 후보)

새 앱에서 쓰지 않는 기존 파일들입니다. 요청에 따라 지우지 않고 남겨 두었습니다.

| 파일 | 이유 |
|---|---|
| `backend/kaist_debug/`, `backend/mail/` | 예전 크롤러가 남긴 디버그 화면과 메일 저장본(개인 메일 포함). 새 수집 기능은 DB에 저장하므로 필요 없음 (git에는 올라가지 않음) |
| `backend/src/index.js`, `myEventsStore.js` | 메모리 기반 구 서버(`npm run legacy:start`). `test/myEvents.test.js`가 사용하므로 함께 정리. `myEventsService.js`가 `myEventsStore.js`의 `isActiveEnrollment`를 쓰므로 그 함수는 옮겨야 함 |
| `frontend/src/context/AuthContext.tsx`, `components/Header.tsx`, `components/ProtectedRoute.tsx` | `auth/SessionContext`, `components/Layout`, `RequireAuth`로 대체 |
| `frontend/src/pages/loginpage.tsx`, `registerpage.tsx`, `eventpage.tsx`, `adminpage.tsx` | `pages/auth/*`, `DiscoverPage`, `admin/AdminPage`로 대체 |
| `frontend/src/services/authService.ts`, `eventService.ts`, `adminService.ts`, `apiClient.ts`, `config.ts` | mock·Bearer 토큰 방식 — `api/client.ts`, `api/endpoints.ts`로 대체 |
| `frontend/src/types/index.ts` | My Events 타입은 아직 사용 중이라 **유지**. 나머지 타입만 정리 가능 |
| `frontend/.env.example`의 `VITE_USE_MOCK` | 사용 안 함 |
| `frontend/tsconfig.tsbuildinfo` | 빌드 산출물 — `.gitignore`에 추가 권장 |

이전 README(메모리 기반 My Events 구 서버의 실행 방법, 샘플 사용자 전환, 수동 접근성 체크리스트)는 git 기록(커밋 `6072a01`)에서 볼 수 있습니다.

