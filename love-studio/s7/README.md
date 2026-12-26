# 사랑의 스튜디오 7기 — 전용 방 + 신청서

이전 기수들과 파일·데이터가 **완전히 분리**된 7기 전용 앱입니다.
Firebase 경로는 `studio_s7/` 만 읽고 씁니다. 이전 기수의 데이터는 읽지도 쓰지도 않습니다.

## 주소

| 누구 | 링크 |
| --- | --- |
| 참가 신청서 (DM으로 받는 링크) | `https://gtcgjjgtt5-hue.github.io/hi-routi/love-studio/s7/apply/` |
| 🍿 방청(응원단) 신청서 | `https://gtcgjjgtt5-hue.github.io/hi-routi/love-studio/s7/watch-apply/` |
| 7기 방 입장 안내 (바로 입장 불가 · 신청서·승인 코드 화면) | `https://gtcgjjgtt5-hue.github.io/hi-routi/love-studio/s7/?live=1` |
| 7기 방 입장 (사회자 수락 후 받은 개인 초대 링크) | `https://gtcgjjgtt5-hue.github.io/hi-routi/love-studio/s7/?live=1&code=w3-8241` |
| 🍿 응원단(방청객) 창 — 응원단 전용방(연민트) + 선수단 본채팅방 읽기 | `https://gtcgjjgtt5-hue.github.io/hi-routi/love-studio/s7/?live=1&watch=1` |
| 사회자 | `https://gtcgjjgtt5-hue.github.io/hi-routi/love-studio/s7/?live=1&host=1990` (비밀번호 `1990`) |
| 체험 모드 (이 기기에서만) | 위 주소 뒤에 `?demo=1` (예: `?live=1&demo=1`) |

개인 초대 코드는 `번호-PIN` 형식입니다 (`w3-8241` = 여자 3호, PIN 8241).

## 🛡️ 7기 사회자 수락 승인제 (신청 → 수락 → 번호 발급)

- **신청서 `/s7/apply/`**: 제출하면 `studio_s7/applications/{id}` 에 **`status:"pending"`** 으로만 저장돼요. 번호·PIN·`participants` 레코드는 만들지 않아요. 완료 화면에는 "신청서가 접수됐어요! 사회자가 확인 후 수락하면 번호(남자 N호·여자 N호)와 입장 코드·링크를 보내드려요." 안내만 보여요(번호·PIN·입장 버튼 없음).
- **사회자 신청서 탭**: 상태 필터 `전체` · `⏳ 대기 중` · `✅ 수락됨` · `🚫 보류/제외` 와 카드별 상태 배지.
  - **`✅ 수락 (번호 발급)`** — `counters/{side}` 트랜잭션으로 그 성별의 다음 번호를 뽑아 4자리 PIN과 함께 `studio_s7/participants/{id}` 에 등록하고, 신청서에 `status:"assigned"` · `pid` · `num` · `pin` · `assignedAt` 을 기록해요.
  - **`🚫 거절/제외`** — 신청서에 `status:"rejected"` 만 표시해요(번호·PIN 미발급, 참가자 미등록).
  - 수락된 카드에는 `여자 3호 · 구단 · PIN` 과 **`📋 개인 초대 링크 복사`** 버튼(`https://gtcgjjgtt5-hue.github.io/hi-routi/love-studio/s7/?live=1&code={pid}-{pin}`)이 나와요.
- **본채팅방 입장**: 현장 직접 입장 폼은 닫혔어요. `?live=1` 로 들어오면 "7기는 사회자 수락 후 받은 개인 입장 링크 또는 번호·PIN으로 입장해요 · 아직 신청 전이면 신청서를 먼저 작성해 주세요" 안내 + 신청서 바로가기 + 승인 코드(또는 번호+PIN) 로그인만 열려요.

## 7기 기능 (이전 기수 최신판 `4bef818` 그대로 계승)

- **💘 관계도에 나이대 · 응원 구단 표시** — 사회자 `투표` 탭과 참가자 결과 화면의 관계도에서 번호 옆에 `30대 · [구단 칩]`(예: `30대 · 삼성`, `50대+ · KIA`)이 바뀌어 보여요. 라벨은 노드 바깥쪽에 붙고 화살표·매칭 하트는 가운데 통로만 지나가 390px 폰에서도 글자와 선이 겹치지 않아요. 구단이 없는 참가자는 나이대만 표시합니다.
- **💬 채팅방 배경색 구분 (신규)** — 선수단 본채팅방(라운지·1:1)은 기존 따뜻한 크림색(`#fff7ea`), **응원단 전용방**(응원단 뷰 `?live=1&watch=1`의 응원단 창과 사회자 `🍿 응원단` 탭의 응원단 채팅 박스)은 **연한 민트(`#e9f7f2`) 계열**로 바꿨어요. 말풍선·헤더·입력창·보내기 버튼까지 민트로 맞췄고, 상단 헤더에 `📺 선수단 본채팅방` / `🍿 응원단 전용방` 배지가 붙어 스레드 캡처를 나란히 올려도 한눈에 구분돼요.
- **매 기수 완전 분리** — Firebase `studio_s7/` · localStorage `ls.s7.*` · 체험 데이터 `love-studio-s7.demo.v1`.
- **스레드 아이디 & 성별 무조건 필수** — `/s7/apply/`, `/s7/watch-apply/` 모두 스레드 아이디(영문·숫자·밑줄(_)·마침표(.) 2~30자, @ 없이)와 성별을 골라야 제출돼요. 기본 선택 없음.
- **응원 구단 선택(필수) & 표시** — KBO 10개 구단(삼성·LG·KIA·두산·롯데·한화·SSG·KT·NC·키움) + `야구 안 봄/기타`. 신청서·현장 입장에서 고르고, `남자 N호`/`여자 N호` 옆에 작은 구단 칩으로 표시돼요.
- **본채팅방 번호 고정** — `nameOf(id)` 는 항상 `남자 N호` / `여자 N호` (커스텀 닉네임 표시 안 함).
- **성별 색 통일** — 남자 하늘 `#5cc8ff` · 여자 핑크 `#ff6fa9` · 성별 없는 응원단/기타는 중립색.
- **한글 오타·화면 튕김 방지** — 입력창 DOM 보존 + `[data-live]` 부분 갱신 + IME `composition` 보호 + 채팅 입력창 16px.
- **이전 대화 더 보기** — 처음 최근 200건, `↑ 이전 대화 더 보기 N건 남음` 버튼으로 200건씩 펼치고 보던 스크롤 위치 유지.

## 🕶 방청객 익명 안내 & 공개 닉네임 분리

- `/s7/watch-apply/`와 응원단 입장 화면 상단에 다음 안내가 눈에 띄게 표시돼요.
  > 스레드 아이디는 본인 확인용으로만 받으며 채팅방엔 절대 공개되지 않아요 · 원하는 새 닉네임으로 편하게 참여하세요
- 방청 신청서 입력: **스레드 아이디**(필수 · 비공개 · 본인 확인용) · **성별**(필수) · **채팅방에 보일 새 닉네임**(선택 · 비우면 `방청남 1` / `방청여 1`) · 나이대(선택) · 한 줄 응원(선택).
- 저장: `studio_s7/audience_applications/{id}` 에 `handle`(비공개)·`side`·`nick`(공개)·`ageBand`·`cheer`.
- 응원단 채팅 메시지(`studio_s7/audience/chat`)에는 **공개 닉네임과 성별만** 저장되고 스레드 아이디는 절대 들어가지 않아요. 응원단 화면 어디에도 아이디가 보이지 않아요.
- 사회자 화면 **🍿 응원단** 탭에서만 신청자의 `@스레드 아이디`와 공개 닉네임을 함께 확인할 수 있어요.

## 💌 1:1 매칭방 여러 개 · 안 읽음 강조

- 결과 발표 후 한 사람에게 매칭방이 2개 이상 열릴 수 있어요. 열린 방은 **전부** 결과 화면 카드와 1:1 목록에 보여요.
- **상단 바로가기**(💌 방 수 + 안 읽은 수), **하단 1:1 탭**(열린 방 수 + 빨간 안 읽음 숫자), **라운지 알림 배너**, **1:1 방 목록의 방별 `새 메시지 N` 배지**로 놓치지 않게 표시해요.
- 방을 열면 그 방의 안 읽음이 사라지고, 안 읽음 기준은 기기 localStorage(`ls.s7.roomRead`)에 방별로 기억해요.
- 참가자는 자기 방만 구독하고, 사회자·응원단은 비밀 대화를 구독하지 않아요.

## Firebase 경로 (7기 전용)

```
studio_s7/applications          ← 7기 참가 신청서 (스레드 아이디 포함, 여기에만 저장 · status: pending/assigned/rejected)
studio_s7/audience_applications ← 🍿 방청 신청서 (handle 비공개 · nick 공개)
studio_s7/participants          ← 입장·배정된 참가자 (번호·성별·구단·나이대·PIN·소개·handle)
studio_s7/counters              ← 성별별 마지막 번호 (m / w)
studio_s7/status
studio_s7/announcements
studio_s7/lounge
studio_s7/audience/chat         ← 🍿 응원단 창 대화 (공개 닉네임만, 본채팅방과 분리)
studio_s7/votes
studio_s7/rooms                 ← 매칭방 (한 사람에게 여러 방 가능)
studio_s7/results
studio_s7/dm
studio_s7/roomChat              ← 매칭 1:1 방 대화 (두 사람만)
studio_s7/presence
```

## 초기화

- `대화·투표·매칭 초기화`: `studio_s7` 안의 대화·공지·투표·매칭방·응원단 창만 지움 (참가자·번호·신청서는 유지)
- `전체 리셋 (참가자·번호 포함)`: `participants`·`applications`·`audience_applications`·`counters` 포함 전부 지움

## 배포

`main` 브랜치에 커밋·푸시하면 GitHub Pages에 바로 반영됩니다.
파일을 고치면 `index.html`의 `?v=` 값(및 js import 의 `?v=`)을 함께 올려 주세요(캐시 방지).
