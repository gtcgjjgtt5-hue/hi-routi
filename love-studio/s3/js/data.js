/* ============================================================
   사랑의 스튜디오 3기 '급벙개' — 동적 명단 / 나이대 / 단계
   ------------------------------------------------------------
   3기는 사전 신청·번호 배정이 없는 '급벙개'라서 명단이 고정되어
   있지 않습니다. 참가자가 링크(?live=1)로 들어와 입장 폼을 내면
   Firebase studio_s3/participants 에 저장되고, 그 값이 구독으로
   들어올 때마다 setRoster() 로 아래 ROSTER / MEN / WOMEN 을
   비우고 다시 채웁니다. (배열을 새로 만들지 않고 내용만 바꿔서
   다른 모듈이 import 한 ROSTER·MEN·WOMEN 참조가 그대로 살아요)

   · 1기(love-studio/) · 2기(love-studio/s2/)와 파일·데이터 완전 분리
   · Firebase 경로: studio_s3/...
   ============================================================ */

export const APP_TITLE = '사랑의 스튜디오';
export const SEASON_NO = 3;
export const SEASON_NAME = '급벙개';
export const SEASON_LABEL = '3기 · 급벙개';
export const SEASON_HINT = '1990년대 감성 소개팅 쇼';

export const HOST_PIN = '1990'; // 사회자 입장 비밀번호
export const MAX_MSG = 300;
export const LOUNGE_MAX = 2000; // 라운지 입력 — 긴 목록도 붙여넣을 수 있게
export const ANN_MAX = 3000; // 전체 공지(방송)

/* ---------------- 나이대 ----------------
   20대·30대·40대·50대+ 선택과 표시용 라벨 (신청서·프로필)
   ※ 채팅 닉네임·배지 색은 나이대가 아니라 성별(아래 SEX_COLORS)로 칠합니다. */

export const AGE_BANDS = [
  { key: '20', label: '20대', short: '20', cls: 'age-20', color: '#ff6fa9', ink: '#d81e74' },
  { key: '30', label: '30대', short: '30', cls: 'age-30', color: '#5cc8ff', ink: '#0b7fb8' },
  { key: '40', label: '40대', short: '40', cls: 'age-40', color: '#5ce68a', ink: '#118b45' },
  { key: '50', label: '50대+', short: '50', cls: 'age-50', color: '#ffd166', ink: '#9c6a00' },
];
const AGE_KEYS = AGE_BANDS.map((b) => b.key);

export function ageInfoOf(key) {
  return AGE_BANDS.find((b) => b.key === key) || AGE_BANDS[AGE_BANDS.length - 1];
}

/** 신청서처럼 아직 참가자 id 가 없을 때, 나이대 키로 바로 색·라벨 얻기 */
export function ageClassForBand(key) {
  return ageInfoOf(key).cls;
}
export function ageLabelForBand(key) {
  return ageInfoOf(key).label;
}

/** 출생연도 → 나이대 키 ('20' | '30' | '40' | '50'), 범위 밖이면 '' */
export function ageBandOfYear(year) {
  const y = Number(year);
  if (!y || !Number.isFinite(y) || y < 1900 || y > 2015) return '';
  const age = new Date().getFullYear() - y;
  if (age < 30) return '20';
  if (age < 40) return '30';
  if (age < 50) return '40';
  return '50';
}

/* ---------------- 진행 단계 ---------------- */

export const ROUNDS = [
  {
    id: 'waiting',
    step: 0,
    short: '대기중',
    label: '대기중',
    desc: '참가자들이 입장하고 있어요',
    hint: '입장이 끝나면 1부가 시작됩니다',
  },
  {
    id: 'r1',
    step: 1,
    short: '1부',
    label: '1부 · 자기소개 & 단체톡',
    desc: '익명 라운지에서 자기소개를 나눠 주세요',
    hint: '닉네임 옆 색으로 성별을 알아봐요 · 남자 하늘 · 여자 핑크',
  },
  {
    id: 'r2',
    step: 2,
    short: '2부',
    label: '2부 · 첫인상 선택',
    desc: '마음에 든 사람을 1지망·2지망으로 몰래 골라 주세요',
    hint: '선택은 사회자만 볼 수 있어요',
    votingOpen: true,
  },
  {
    id: 'r3',
    step: 3,
    short: '3부',
    label: '3부 · 최종 사랑의 작대기',
    desc: '최종 선택을 남겨 주세요. 결과는 사회자가 공개합니다',
    hint: '최종 선택을 하면 1지망보다 우선해요',
    votingOpen: true,
    final: true,
  },
  {
    id: 'reveal',
    step: 4,
    short: '발표',
    label: '결과 발표 & 매칭방 오픈',
    desc: '사랑의 작대기가 공개되었습니다',
    hint: '서로 선택한 두 사람의 1:1 비밀방이 열렸어요',
    revealed: true,
  },
];

export function roundById(id) {
  return ROUNDS.find((r) => r.id === id) || ROUNDS[0];
}

/* ---------------- 동적 명단 ---------------- */

export const ROSTER = [];
export const MEN = [];
export const WOMEN = [];
const BY_ID = new Map();

/** Firebase studio_s3/participants 값을 받아 명단을 다시 채웁니다 */
export function setRoster(map) {
  ROSTER.length = 0;
  MEN.length = 0;
  WOMEN.length = 0;
  BY_ID.clear();

  const list = Object.entries(map && typeof map === 'object' ? map : {})
    .map(([id, raw]) => {
      const p = raw && typeof raw === 'object' ? raw : {};
      const side = p.side === 'w' ? 'w' : 'm';
      const num = Number(p.num) || 0;
      const ageBand = AGE_KEYS.includes(String(p.ageBand)) ? String(p.ageBand) : '50';
      return {
        ...p,
        id,
        side,
        num,
        nick: String(p.nick || '').trim(),
        ageBand,
        intro: String(p.intro || '').trim(),
        pin: String(p.pin || ''),
        at: Number(p.at) || 0,
      };
    })
    .filter((p) => p.id && p.num > 0)
    .sort((a, b) => {
      if (a.side !== b.side) return a.side === 'm' ? -1 : 1;
      return a.num - b.num;
    });

  list.forEach((p) => {
    ROSTER.push(p);
    (p.side === 'm' ? MEN : WOMEN).push(p);
    BY_ID.set(p.id, p);
  });
}

export function byId(id) {
  return BY_ID.get(id) || null;
}

export function personOf(id) {
  return BY_ID.get(id) || null;
}

export function rosterOf(side) {
  return side === 'm' ? MEN : WOMEN;
}
export function otherSide(side) {
  return side === 'm' ? 'w' : 'm';
}
export function sideOf(id) {
  const p = byId(id);
  return p ? p.side : 'm';
}
export function numOf(id) {
  const p = byId(id);
  return p ? p.num : 0;
}
export function sideLabel(side) {
  return side === 'm' ? '남자' : '여자';
}

/** 번호 표기: 남자 3호 */
export function numLabelOf(id) {
  if (id === 'host') return '사회자';
  const p = byId(id);
  return p ? `${sideLabel(p.side)} ${p.num}호` : '알 수 없음';
}

/** 화면에 크게 보이는 이름 — 항상 번호만 (닉네임은 표시하지 않음) */
export function nameOf(id) {
  if (id === 'host') return '사회자';
  const p = byId(id);
  if (!p) return '알 수 없음';
  return `${sideLabel(p.side)} ${p.num}호`;
}

/** 나이대 키 ('20' | '30' | '40' | '50') — 모르면 '50'(골드) */
export function ageKeyOf(id) {
  if (id === 'host') return '50';
  const p = byId(id);
  return p && AGE_KEYS.includes(p.ageBand) ? p.ageBand : '50';
}
export function ageInfoFor(id) {
  return ageInfoOf(ageKeyOf(id));
}
export function ageLabelOf(id) {
  return ageInfoFor(id).label;
}
export function ageClassOf(id) {
  return ageInfoFor(id).cls;
}
export function ageColorOf(id) {
  return ageInfoFor(id).color;
}
export function ageInkOf(id) {
  return ageInfoFor(id).ink;
}

/* ---------------- 성별 컬러 ----------------
   남자 = 하늘색 · 여자 = 핑크색 (나이대와 무관)
   성별을 모르는 구경꾼·옛 신청서는 무난한 중립색(sex-none) */

export const SEX_COLORS = {
  m: { cls: 'sex-m', color: '#5cc8ff', ink: '#0676ad', label: '남자' },
  w: { cls: 'sex-w', color: '#ff6fa9', ink: '#cf1c6f', label: '여자' },
  none: { cls: 'sex-none', color: '#b9ab9c', ink: '#6b5a50', label: '구경꾼' },
};

export function sexInfoOf(side) {
  return side === 'm' || side === 'w' ? SEX_COLORS[side] : SEX_COLORS.none;
}

/** 성별 키('m' | 'w' | 기타)로 색 클래스 얻기 */
export function sexClassFor(side) {
  return sexInfoOf(side).cls;
}

/** 참가자 id 로 성별 색 클래스 ('sex-m' | 'sex-w' | 'sex-none') */
export function sexClassOf(id) {
  if (id === 'host') return SEX_COLORS.none.cls;
  const p = byId(id);
  return sexClassFor(p ? p.side : '');
}

export function sexColorOf(id) {
  if (id === 'host') return SEX_COLORS.none.color;
  const p = byId(id);
  return sexInfoOf(p ? p.side : '').color;
}

export function sexInkOf(id) {
  if (id === 'host') return SEX_COLORS.none.ink;
  const p = byId(id);
  return sexInfoOf(p ? p.side : '').ink;
}

/** 사회자 화면·토스트용 전체 이름: 남자 1호 (20대) */
export function labelOf(id) {
  if (id === 'host') return '사회자';
  const p = byId(id);
  if (!p) return '알 수 없음';
  return `${nameOf(id)} (${ageLabelOf(id)})`;
}

/** 닉네임 중복 검사 (대소문자·앞뒤 공백 무시) */
export function nicknameTaken(nick, exceptId) {
  const key = String(nick || '').trim().toLowerCase();
  if (!key) return false;
  return ROSTER.some((p) => p.id !== exceptId && p.nick.toLowerCase() === key);
}

export function checkPin(id, pin) {
  const p = byId(id);
  return !!p && p.pin !== '' && p.pin === String(pin);
}

export function pageBaseUrl() {
  const { origin, pathname } = window.location;
  return origin + pathname.replace(/index\.html?$/, '');
}

/** 3기 급벙개 공통 입장 링크 — ?live=1 (현장 즉시 입장) */
export function liveUrl() {
  return `${pageBaseUrl()}?live=1`;
}

/** 스레드·카톡에 붙여넣는 안내 문구 */
export function liveInviteText() {
  return `💘 사랑의 스튜디오 3기 · 급벙개\n나이 제한 없이 링크로 바로 입장!\n${liveUrl()}\n\n닉네임 옆 색으로 성별을 알아봐요\n남자 하늘 · 여자 핑크`;
}

/** 3기 신청서 링크 — /love-studio/s3/apply/ */
export function applyUrl() {
  return `${pageBaseUrl()}apply/`;
}

/** 신청서를 DM·스레드에 보낼 때 쓰는 문구 */
export function applyInviteText() {
  return `💘 사랑의 스튜디오 3기 · 급벙개\n관심 있으면 아래 신청서 한 장만 써 주세요! 나이 제한 없어요 🙂\n${applyUrl()}\n\n신청서 확인하고 번호(남자 1호·여자 1호…)랑 초대 링크를 따로 보내 드려요`;
}

/* ---------------- 구경꾼(방청객) 창 ----------------
   구경꾼은 studio_s3/audience/chat 에서만 이야기합니다.
   본채팅방(lounge)·투표(votes)·명단(participants)은 읽기만 해요. */

export function watchUrl() {
  return `${pageBaseUrl()}?live=1&watch=1`;
}

export function watchInviteText() {
  return `🍿 사랑의 스튜디오 3기 · 급벙개 구경꾼 창\n본채팅방은 읽기만, 구경꾼끼리 따로 수다 떨 수 있어요!\n닉네임만 적으면 바로 입장돼요\n${watchUrl()}`;
}

/** 방청(구경꾼) 신청서 링크 — /love-studio/s3/watch-apply/ */
export function watchApplyUrl() {
  return `${pageBaseUrl()}watch-apply/`;
}

export function watchApplyInviteText() {
  return `🍿 사랑의 스튜디오 3기 · 급벙개 방청 신청서\n본채팅방은 읽기만, 구경꾼끼리 수다 떠는 방청석으로 초대할게요!\n관심 있으면 아래 방청 신청서 한 장만 써 주세요\n${watchApplyUrl()}`;
}

/* ---------------- 초대 코드 (?live=1&code=m1-1460) ----------------
   신청서에서 번호를 배정받은 사람은 [번호-PIN] 개인 초대 링크로 바로 입장. */

export function inviteCode(id) {
  const p = byId(id);
  return p ? `${p.id}-${p.pin}` : '';
}

/** 초대 코드 문자열 → 참가자 id (PIN이 맞을 때만) */
export function parseInviteCode(raw) {
  if (!raw) return null;
  const value = String(raw).trim().toLowerCase().replace(/\s+/g, '');
  const m = value.match(/^([mw])(\d{1,3})-(\d{4})$/);
  if (m) {
    const id = `${m[1]}${Number(m[2])}`;
    const p = byId(id);
    if (p && p.pin === m[3]) return p.id;
    return null;
  }
  return null;
}

/** 개인 초대 링크 — ?live=1&code=m1-1460 */
export function inviteUrl(id) {
  const code = inviteCode(id);
  return code ? `${pageBaseUrl()}?live=1&code=${encodeURIComponent(code)}` : '';
}

/** 링크 + 한 줄 프로필 (스레드 DM에 붙여넣는 형태) */
export function inviteText(id) {
  return `${oneLineProfile(id)}\n${inviteUrl(id)}`;
}

/** 사회자가 스레드 DM으로 보내는 초대 문구 (아이디 멘션 포함) */
export function inviteDmText(id) {
  const p = byId(id);
  if (!p) return '';
  const at = p.handle ? `@${p.handle} ` : '';
  return `${at}💘 사랑의 스튜디오 3기 · 급벙개\n${nameOf(id)} (${ageLabelOf(id)})로 번호 배정됐어요!\n아래 링크로 바로 입장하면 돼요 (재입장 PIN ${p.pin})\n${inviteUrl(id)}`;
}

/* ---------------- 프로필 도우미 ---------------- */

export function oneLineProfile(id) {
  const p = byId(id);
  if (!p) return '';
  const heart = p.side === 'm' ? '🩵' : '🤍';
  return `${heart} ${nameOf(id)} (${ageLabelOf(id)}) ➡️ ${p.intro || '한 줄 소개 없음'}`;
}

export function cardRows(id) {
  const p = byId(id);
  if (!p) return [];
  return [
    ['나이대', ageLabelOf(id)],
    ['성별', sideLabel(p.side)],
    ['번호', numLabelOf(id)],
    ['출생연도', p.year ? `${p.year}년생` : ''],
    ['거주 지역', p.region || ''],
    ['스레드 아이디', p.handle ? `@${p.handle}` : ''],
    ['한 줄 소개', p.intro],
  ].filter(([, value]) => value);
}

/** 사회자 명단 복사용 요약 */
export function rosterListText() {
  const rows = [];
  const line = (p) =>
    `${nameOf(p.id)} · ${ageLabelOf(p.id)} · PIN ${p.pin}${p.intro ? ` — ${p.intro}` : ''}`;
  if (MEN.length) rows.push('[🩵 남자]', ...MEN.map(line));
  if (WOMEN.length) rows.push('[🤍 여자]', ...WOMEN.map(line));
  return rows.join('\n');
}

export function myInfoText(id) {
  const p = byId(id);
  if (!p) return '';
  return `${nameOf(id)} (${ageLabelOf(id)}) · 재입장 PIN ${p.pin}`;
}

export function ageCounts() {
  const out = {};
  AGE_BANDS.forEach((b) => {
    out[b.key] = ROSTER.filter((p) => p.ageBand === b.key).length;
  });
  return out;
}
