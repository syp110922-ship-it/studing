# STUDING

수학 학습 앱 화면 프로토타입 — splash / login / 홈(4탭) 정적 페이지 + **도형 렌더링 엔진**.
**폰(390~430px) 기준**, 배경 `#FAF9D7` · 텍스트 `#3D3D3D`.

## 폰트

- **한글: SUITE** (`sun-typeface/SUITE` v2.0.4, CDN + 로컬 woff2 폴백)
- **영문: Fredoka** (`google/fonts` variable, CDN + 로컬 woff2 폴백)
- `<head>`에 CDN 링크 + `styles.css` 내 로컬 `@font-face` 병행 → 오프라인/차단 환경에서도 동일 렌더

## 구조

- `index.html` — 스플래시 → 로그인 → 홈(하단 탭 4개)
- `styles.css` — 디자인 시스템(공통 색·타이포), 모바일 폰 기준
- `app.js` — 탭 전환 / 로그인 검증(학습번호 2글자·생년월일 숫자) / QR 제출 / 인사말·과제 렌더
- `assets/fonts/` — SUITE 300~800, Fredoka variable (로컬 woff2)
- `assets/characters/` — 노랑이·분홍이·주황이·초록이·파랑이 (전 캐릭터 사용)
- `assets/footer-logo.png` — 스플래시 하단 로고

## 화면

| # | 화면 | 비고 |
|---|------|------|
| 1 | 스플래시 | `image-1.png` 재현 (WELCOME TO / STUDING + 손그림 + 푸터 로고) |
| 2 | 로그인 | 미니멀 센터드 신규 디자인 — 텍스트는 원본 수준만 (어서오세요! · 학습번호 · 생년월일) |
| 3 | 홈 | `gpt의 초안.jpg` 문구·배치 재현 + 디자인 시스템 통일, 비필수 문구 제거 |
| 4 | 하단 탭 | 홈 / 과제 / 성적 / 내 정보 |

## 로그인 · 권한 · 저장 구조 (v5)

| 구분 | 저장 위치 | 내용 |
|------|-----------|------|
| **기기** (localStorage) | `studing_session_v1` | 로그인 세션 JSON **만** → 자동 로그인 |
| **서버** (Supabase REST) | `accounts` 테이블 | 계정 고유 id · 역할(멘토/멘티) · 권한 부여 |
| **서버** (Supabase REST) | `progress` 테이블 | 사용자별 진도(과제·알림 설정 등) |

- **멘토(관리자) 계정**: `시율-0922`, `민수-0530` (서버에 시드)
- **멘티 로그인**: 멘토가 `내 정보 → 관리자 기능` 탭에서 이름+생일로 등록한 계정만 로그인 가능
- **로그인 화면**: 라벨 `이름` / `생일`(MMDD, 출생년도 제외) + 안내문 "이름 2글자와 출생년도를 제외한 생일을 입력해주세요"
- **로그아웃**: "정말로 로그아웃 할건가요?" 확인 모달 → **기기 세션만 삭제** (서버 계정·진도 유지)
- 프로젝트: Supabase `studing` (ap-northeast-2) — 클라이언트 publishable 키는 `app.js`의 `SERVER` 설정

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

## 실행

```bash
python3 -m http.server 8000   # http://localhost:8000
```

정적 파일만 사용 — 빌드·백엔드 없음. (캐시 문제 시 `?v=4` 캐시버스트로 즉시 반영)

## 디자인 토큰

```
cream      #FAF9D7   ink        #3D3D3D
yellow     #ECD352   nav-active #F3E094
pill-gray  #DBD9D8   badge-pink #FADCEC
muted      #5E5E54   orange     #F18229
error      #C7492F
```
