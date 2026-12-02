# Vercel 배포 가이드

AI 배차 시뮬레이션에서 Groq 요청이 한도 초과(HTTP 429)일 때 Gemini를 사용하려면 Vercel 환경 변수에 서버 전용 `GEMINI_API_KEY`를 추가하고 다시 배포합니다. 기본 선호 모델은 `gemini-3.6-flash`이며 `GEMINI_MODEL`로 바꿀 수 있습니다. 해당 모델이 한도 초과(429)·미지원(404)·서버 오류·시간 초과면 `gemini-2.5-flash` → `gemini-2.0-flash` → `gemini-2.0-flash-lite` → `gemini-1.5-flash` 순으로 자동 이어 시도합니다. Gemini에는 배차 후보 생성에 필요한 거래처·지역·좌표·적재 정보가 전송됩니다. Gemini 키가 없거나 하위 모델까지 모두 실패하면 오류를 안내합니다. Gemini의 사용 한도와 요금제, 회사 데이터 처리 조건은 계정에서 확인하세요.

경로 비교(시뮬)는 Next 서버에서 카카오 자동차 길찾기 API를 호출합니다.  
Python 솔버(`solver/`, `ROUTE_SOLVER_URL`)는 배포에 필요 없습니다.  
일상 **배차 관리** 홈에서는 지도 화면을 쓰지 않습니다. 예전 `/map` 주소는 홈으로 리다이렉트됩니다.

---

## 0. 전제

- GitHub(또는 Git)에 코드가 올라가 있을 것
- DB는 **Neon(Postgres)** 등 Postgres URL
- (시뮬·경로 비교를 쓸 때만) 카카오 REST 키

로컬 `.env` 예시:

```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST/DB?sslmode=require&pgbouncer=true"
# 운영 공개 URL이면 아래 두 줄로 사이트 비밀번호 게이트를 켭니다. 비우면 로컬처럼 열림.
# APP_ACCESS_PASSWORD=...
# APP_SESSION_SECRET=긴무작위문자열
NEXT_PUBLIC_KAKAO_MAP_KEY=...   # 시뮬용(선택)
KAKAO_REST_API_KEY=...          # 시뮬 경로·주소(선택)
```

---

## 1. DB: Neon Postgres

서버리스라 SQLite 파일(`file:./dev.db`)은 쓸 수 없습니다. **Neon(Postgres)** 을 권장합니다.

### 1-1. Neon 만들기

1. https://neon.tech 가입
2. Create Project
3. Connection string 복사 (pooler면 `pgbouncer=true` 권장)

### 1-2. Prisma

저장소 `prisma/schema.prisma` 는 `provider = "postgresql"` 입니다.

```bash
# .env 의 DATABASE_URL 을 Neon URL 로 바꾼 뒤
npx prisma db push
npx tsx prisma/seed.ts
```

Vercel 빌드(`npm run build`)는 `prisma generate` + `db push` + `next build` 만 실행합니다.  
`seed` 는 마스터를 지우고 다시 넣으므로 **최초 1회만** 로컬/Neon에서 수동 실행하세요.

---

## 2. Vercel 프로젝트 연결

1. https://vercel.com 로그인
2. **Add New → Project** → GitHub 저장소 선택
3. Framework: Next.js (자동 감지)
4. Root Directory: 저장소 루트
5. Build Command: `npm run build` (기본)
6. Install Command: `npm install`

---

## 3. 환경 변수 (Vercel → Project → Settings → Environment Variables)

| Name | 값 | 환경 |
|------|-----|------|
| `DATABASE_URL` | Neon Postgres URL | Production, Preview |
| `APP_ACCESS_PASSWORD` | 사이트 공유 비밀번호 (운영 권장) | Production, Preview |
| `APP_SESSION_SECRET` | 세션 서명용 긴 무작위 문자열 | Production, Preview |
| `NEXT_PUBLIC_KAKAO_MAP_KEY` | 카카오 **JavaScript** 키 (시뮬 선택) | Production, Preview |
| `KAKAO_REST_API_KEY` | 카카오 **REST** 키 (시뮬 선택) | Production, Preview |

넣지 않는 것:

- `ROUTE_SOLVER_URL` (더 이상 사용 안 함)
- `DATABASE_URL=file:./dev.db` (Vercel에서 금지)

`APP_ACCESS_PASSWORD`를 비우면 접근 게이트가 꺼집니다(로컬 개발용). Production에는 비밀번호와 `APP_SESSION_SECRET`을 함께 넣는 것을 권장합니다.

저장 후 **Redeploy**.

---

## 4. 카카오 플랫폼 설정 (시뮬·경로 비교용)

카카오 디벨로퍼스 → 앱 → 플랫폼:

1. **Web** 사이트 도메인에 Vercel 도메인 추가  
   예: `https://your-app.vercel.app`
2. JavaScript 키 사용 시 도메인 제한이 있으면 동일 등록
3. REST 키로 길찾기·주소검색 호출 (서버)

일상 배차 보드만 쓰면 카카오 키 없이도 홈·등록·확정은 동작합니다.

---

## 5. 배포 확인 체크리스트

1. 홈 `/` 로드, 일정 보이는지
2. **+ 새 납품 등록**으로 공급 계획 또는 납품예상 엑셀 등록 → 카드·추천 확인
3. **확정·완료** 탭에서 합차·배차 확정
4. (운영) `/login` 후 비밀번호 없이 다른 기기에서 막히는지

문제 시:

| 증상 | 확인 |
|------|------|
| Prisma / DB 오류 | `DATABASE_URL`, `provider = postgresql`, `db push` |
| 로그인 반복 | `APP_ACCESS_PASSWORD`·`APP_SESSION_SECRET` 둘 다 설정했는지 |
| 시뮬 경로 폴백 | `KAKAO_REST_API_KEY`, 내비 길찾기 쿼터 |
| 빌드 실패 | Vercel 빌드 로그의 `prisma generate` |

---

## 6. 로컬 개발

```bash
npm install
npx prisma db push
npx tsx prisma/seed.ts
npm run dev
```

`npm run solver:dev` 는 실행하지 않아도 됩니다.

---

## 7. 이후 할 일 (배포 후)

- Production 접근 비밀번호·세션 시크릿 설정
- 현장 규칙(강제 합차·요금표 등) 확정 후 반영 여부 판단
