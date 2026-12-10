# STUDING

수학 학습 앱 — 스플래시 / 로그인 / 홈(4탭) 프런트엔드와 **도형 렌더링 엔진**.
모바일 우선(390~430px), 따뜻한 크림 배경과 명확한 CTA를 사용합니다. 로그인·진도는 Supabase REST에 연결됩니다.

## 폰트

- **한글: SUITE** (`sun-typeface/SUITE` v2.0.4, CDN + 로컬 woff2 폴백)
- **영문: Fredoka** (`google/fonts` variable, CDN + 로컬 woff2 폴백)
- `<head>`에 CDN 링크 + `styles.css` 내 로컬 `@font-face` 병행 → 오프라인/차단 환경에서도 동일 렌더

## 구조

- `index.html` — 스플래시 → 로그인 → 홈(하단 탭 4개)
- `styles.css` — 디자인 시스템(공통 색·타이포), 모바일 폰 기준
- `app.js` — 화면/탭 전환, 로그인 검증, 멘티 관리, 과제 배정, 답안 입력·조회, 알림 설정 저장
- `assets/fonts/` — SUITE 300~800, Fredoka variable (로컬 woff2)
- `assets/characters/` — 노랑이·분홍이·주황이·초록이·파랑이 (전 캐릭터 사용)
- `assets/splash-chick.png` — 투명 배경 스플래시 캐릭터
- `assets/footer-logo.png` — 스플래시 하단 로고
- `pwa/` — 웹 앱 매니페스트, 오프라인 서비스 워커 로직, 설치 아이콘과 첫 실행 설치 안내 스타일
- `service-worker.js` — 전체 앱 경로를 제어하는 루트 범위 서비스 워커 부트스트랩

## 화면

| 화면 | 비고 |
|------|------|
| 스플래시 | 시작 버튼 없이 1초 뒤 로그인 화면으로 자동 이동 |
| 로그인 | 이름 2글자 + 생일(MMDD) 검증, 날짜 유효성·중복 요청 방지 |
| 홈 | 배정 과제가 없을 때 빈 상태와 답안 입력 진입 제공 |
| 과제 | 멘토가 배정한 과제만 표시; 문항별 1~5 답안 선택 지원 |
| 성적·내 정보 | 점수 미연동 상태 안내; 계정/알림 팝업과 멘토 관리센터 팝업 |

## v7 · UI 리프레시와 동작 신뢰성

- 모바일 우선 카드/여백 시스템, 일관된 버튼 변형, 포커스 표시·모션 감소 설정을 반영
- 임시 과제·고정 평균 점수 데이터를 제거하고, 배정 과제가 없을 때 명확한 빈 상태를 표시
- 성적 화면은 점수 데이터 미연동을 분명히 안내
- **답안 입력 흐름**: 홈의 답안 입력을 누르면 카메라 권한을 요청하고 QR 스캔 화면을 엽니다. 권한 거부나 인식 미지원 시 고유 코드를 직접 입력할 수 있으며, 배정된 과제 ID를 확인한 뒤에만 1~5 답안 시트를 엽니다.
- 과제 목록은 비어 있는 상태로 시작합니다. 답안 레코드는 과제 ID와 연결되며, 현재 UI 프로토타입 데이터는 브라우저 `localStorage`에 저장됩니다.
- **멘토 관리센터 팝업**: 멘티 관리, 과제 생성 UI 골격, 답안 확인을 제공합니다. 과제 입력 폼은 보존했으며 저장·QR 발급 버튼은 DB/API가 준비될 때까지 비활성화되어 있습니다.
- **내 정보 팝업**: 이름·생일·알림·로그아웃을 한 창에서 관리합니다.
- 계정의 `name,birth` 전역 유니크 제약 때문에 비활성 멘티를 새로 INSERT할 수 없는 문제는 기존 비활성 계정을 재활성화해 해결합니다. 같은 계정 ID를 유지해 진도 기록도 보존합니다.
- 멘티 비활성화 전 확인, 요청 시간 제한, 입력 유효성 검사, 모달의 Escape·포커스 순환을 적용했습니다.
- 상세 진단과 후속 로드맵은 [`UX_REVIEW.md`](UX_REVIEW.md) 참고

## 로그인 · 권한 · 저장 구조 (v5)

| 구분 | 저장 위치 | 내용 |
|------|-----------|------|
| **기기** (localStorage) | `studing_session_v1` | 로그인 세션 JSON **만** → 자동 로그인 |
| **서버** (Supabase REST) | `accounts` 테이블 | 계정 고유 id · 역할(멘토/멘티) · 권한 부여 |
| **서버** (Supabase REST) | `progress` 테이블 | 알림 설정 등 기존 학습 설정 |

- **멘토(관리자) 계정**: (서버에 시드)
- **멘티 로그인**: 멘토 관리센터에서 등록한 이름+생일 계정으로 로그인
- **로그인 화면**: `이름` 2글자와 유효한 `생일` 4자리(MMDD)를 입력 (예: 0315)
- **로그아웃**: 내 정보 팝업 안에서 확인 → **기기 세션만 삭제** (서버 계정·진도 유지)
- `progress.data` JSONB에는 알림 등 기존 학습 설정을 유지합니다. 과제·답안 동기화와 실제 채점·점수 API는 보안 정책을 정리한 뒤 연결해야 합니다.
- 프로젝트: Supabase `studing` (ap-northeast-2) — 클라이언트 publishable 키는 `app.js`의 `SERVER` 설정

## 답안·QR 데이터 기반

- QR 인식은 카메라 스캔 또는 코드 직접 입력을 지원합니다. QR에는 비순차 UUID `qr_token`을 담고, 답안은 내부 과제 UUID(`assignmentId`)에 연결합니다. 코드를 확인하기 전에는 답안 선택 UI를 열지 않습니다.
- `supabase/migrations/`에는 `assignments`(과제/QR 토큰), `assignment_answer_keys`(비공개 정답), `assignment_submissions`(학생 답안·채점 결과) 스키마가 정의되어 있습니다. 한 학생/과제 조합당 답안 레코드는 하나이며, 복합 외래 키가 답안이 배정된 학생에게만 속하도록 제한합니다.
- 마이그레이션은 RLS를 켜고 `anon`/`authenticated`의 테이블 권한을 차단하며 `service_role`만 서버에서 접근하도록 정의합니다. 정답 키는 학생 브라우저에 노출하지 않습니다. 이 로컬 마이그레이션 파일만으로 원격 DB에 적용된 것은 아닙니다.
- 현재 로그인은 이름+생일 기반 클라이언트 세션이고 QR 조회는 해당 계정의 현재 로컬 배정 목록과 대조합니다. 원격 DB 조회·답안 제출·채점은 아직 연결하지 않았습니다. 이를 위해선 Supabase Auth와 소유권을 검사하는 서버 함수/API를 먼저 배포해야 하며, 그 전에는 클라이언트에서 새 테이블에 접근하지 않습니다.

## 도형 렌더링 엔진 (GeomRender)

설계서(`수학-도형-렌더링-엔진-아키텍처-및-기술-스택-설계서.md`)의 API 계약(§4)을 따르는
**무상태 드롭인 렌더러** — 단일 파일을 넣기만 하면 어디서든 동작합니다.

```html
<script src="assets/geom-render.js"></script>
<div data-geom='{"spec":{"entities":[...],"constraints":[...],"annotations":[...]},
                 "output":{"theme":"korean_exam","width":320}}'></div>
```

```js
const res = GeomRender.render(payload);
// res.status    "success" | "error"
// res.content   "<svg ...>" 문자열
// res.metadata  { resolved_coordinates, overlap_score, warnings, render_ms }
```

- **제약 솔버**: length / angle / perpendicular / parallel / midpoint / collinear 등
  (Levenberg–Marquardt lite — 삼각형 SSS·SAS 등을 좌표로 자동 해석)
- **반박1 방어**: 삼각부등식 위배 등 불가능한 제약 → 부분 결과 + `warnings` (예: `"불가능한 기하 제약: 삼각부등식 위배 (3, 4, 10)"`)
- **라벨 배치**: 앵커 기반16방향 후보 평가(거리·내부·겹침 비용) — `overlap_score` 메타데이터
- **주석**: `label` / `length_label` / `angle_mark` / `right_angle` / `tick`(빗금)
- **테마**: `korean_exam`(흑백 규격) · `textbook`(파스텔 면채움)
- **함수**: `{"type":"function","expr":"x^2-2"}` 샘플링 + 점근선 분리, `axes` 좌표축
- **시맨틱 보존**: 라벨에 `data-semantic-id` / `data-latex` 속성 유지
- 데모: **`geom-demo.html`** (6종 예제 — 브라우저로 바로 열람)

> PNG/PDF 래스터화는 설계서대로 서버 사이드 `resvg`/`CairoSVG` 파이프라인 영역입니다
> (드롭인 빌드는 SVG 단일 포맷).

## PWA 설치

- 앱 메타데이터, 아이콘, 오프라인 캐시 및 설치 안내 코드는 [`pwa/`](pwa/)에 분리되어 있습니다. 루트의 `service-worker.js`는 전체 앱 경로를 제어하기 위한 작은 등록 진입점입니다.
- 최초 브라우저 실행 때 기기별 설치 방법을 안내합니다. 설치된 앱에서는 안내를 건너뛰고, 브라우저 프로필에서는 프로필 창의 `앱 설치 방법`으로 다시 볼 수 있습니다.
- 지원 브라우저에서는 네이티브 `beforeinstallprompt` 설치 창을 호출합니다. iOS Safari 등에서는 공유 메뉴 → 홈 화면에 추가 단계를 표시합니다.
- 오프라인 시 정적 앱 셸과 로컬 파일만 제공하며, Supabase/API 응답이나 사용자 데이터를 서비스 워커 캐시에 저장하지 않습니다.
- HTTPS 배포가 필요합니다. 개발 중에는 `localhost`도 사용할 수 있습니다.

## 실행

```bash
python3 -m http.server 8000   # http://localhost:8000
```

빌드 도구 없이 정적 파일로 실행합니다. 로그인·진도·멘티 관리는 Supabase 네트워크 연결이 필요하며, 화면 샘플은 오프라인에서도 확인할 수 있습니다. (로컬 미리보기는 `python3 -m http.server 8000 --bind 0.0.0.0`)

## Netlify 배포

- 저장소를 Netlify에 연결하면 [`netlify.toml`](netlify.toml)이 빌드 명령과 `dist/` 게시 경로를 자동 설정합니다.
- 빌드는 Node.js 기본 모듈만 사용해 정적 앱 파일을 `dist/`로 복사합니다. `README.md`, UX 문서, Supabase 마이그레이션은 배포 산출물에 포함하지 않습니다.
- 로컬 빌드 확인: `node scripts/netlify-build.js` 후 `dist/` 내용을 정적 서버로 확인하세요. `dist/`는 Git에서 제외됩니다.
- HTTPS는 Netlify 기본 도메인과 연결된 커스텀 도메인에서 제공되며, PWA 설치 및 카메라 권한에 필요합니다.

## 디자인 토큰

```
cream      #FFFDF2   ink        #34332F
cream-deep #F3F1E6   yellow     #F4E38F
muted      #626157   nav-muted  #67665E
error      #A93625
```
