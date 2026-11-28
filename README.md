# CS350_KaistEvents

## My Events 개발 실행

이 저장소는 React/TypeScript(Vite) 프런트엔드와 Express 백엔드를 사용합니다. 실제 로그인이나 DB는 연결되어 있지 않습니다. My Events의 개인 데이터 API는 서버 발급 개발/테스트 샘플 사용자 토큰만 허용하며, 실제 인증이 없는 운영 모드에서는 접근을 거부합니다.

필요 환경: Node.js 18 이상, npm.

### 개발 서버 실행 (Windows PowerShell)

각 명령은 별도의 터미널에서 실행합니다. 백엔드는 환경이 명시되지 않으면 운영 모드로 동작하므로 `NODE_ENV`를 반드시 지정해야 합니다.

```powershell
cd C:\CS350\CS350_KaistEvents\backend
npm ci
$env:NODE_ENV = 'development'
npm run dev
```

```powershell
cd C:\CS350\CS350_KaistEvents\frontend
npm ci
npm run dev
```

프런트엔드는 Vite 기본 주소 `http://localhost:5173`, 백엔드는 `http://localhost:4000`을 사용합니다. 프런트엔드의 `/api` 요청은 Vite가 백엔드로 전달합니다. 기존 `frontend/.env.example`처럼 `VITE_USE_MOCK=true`로 실행합니다.

### 개발 샘플 사용자 전환

`/login`에서 서버가 제공하는 Sample user를 선택하고 **Continue as sample user**를 누릅니다. 로그아웃하면 다시 선택할 수 있습니다. 샘플에는 일반 학생, ADMIN, 여러 단체를 맡은 학생, 다른 단체의 주최자, 정지된 주최자 배정, 정지 계정이 있습니다. 정지 계정 선택은 거부되며, ACTIVE 주최자 배정의 범위만 기록 조회 권한에 사용됩니다.

사용자 전환 API와 샘플 사용자 목록은 `NODE_ENV=development` 또는 `NODE_ENV=test`일 때만 활성화됩니다. `NODE_ENV`가 없거나 다른 값이면 운영 모드로 취급하며, 테스트 사용자 전환 값이 헤더·쿠키·Bearer 토큰에 있어도 개인 데이터 API는 인증 오류로 거부합니다. 이 샘플 전환은 로그인 기능이 아닙니다.

### 테스트 및 빌드

```powershell
cd C:\CS350\CS350_KaistEvents\backend
$env:NODE_ENV = 'test'
npm test
npm run build
```

```powershell
cd C:\CS350\CS350_KaistEvents\frontend
npm run build
```

백엔드 테스트는 분류/정렬/동률/페이지네이션, 서버 endAt 경계와 공개 설정, 정지 사용자를 포함한 대기 순번, 소유권 및 역할별 이력 권한, 삭제 tombstone, 완료 스냅샷, KST 취소 마감, production의 사용자 전환 차단과 데이터 제약을 확인합니다.

### 저장소 제한

현재 샘플 저장소는 백엔드의 별도 `backend/src/myEventsStore.js` 모듈에 있는 메모리 저장소입니다. 서버를 재시작하면 샘플 데이터와 공개 설정 변경 등이 초기화됩니다. 영속 DB, 실제 로그인, 이벤트 신청/취소, 친구 기능은 구현하지 않았습니다. 완료 스냅샷은 서버 시작 시 확인하고 60초 간격으로 다시 확인합니다.

### 수동 UI/접근성 확인 체크리스트

- [x] 브라우저 폭 360px, 768px, 1440px에서 페이지 가로 스크롤이 없는지 확인
- [ ] 키보드만으로 탭 전환, 목록/상세 이동, 공개 설정 저장이 가능한지와 포커스 표시 확인
- [ ] 200% 확대에서 내용과 조작 요소가 겹치거나 잘리지 않는지 확인
- [x] 일반 텍스트 색상 조합의 명암비 계산값이 4.5:1 이상인지 확인 (측정값 5.71:1 이상)
- [ ] 로딩/오류/재시도, 저장 중 중복 제출 방지 및 실패 후 선택값 유지 확인
- [ ] KST 표시(연도 4자리 포함), 취소 마감 자정 안내, 삭제 tombstone, 취소 이벤트 읽기 전용 확인