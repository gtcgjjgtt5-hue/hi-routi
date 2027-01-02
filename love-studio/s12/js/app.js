/* ============================================================
   사랑의 스튜디오 12기 — 앱 (사회자 수락 승인제)
   ------------------------------------------------------------
   · 본채팅방 입장은 사회자 수락 후 받은 개인 입장 링크
     (?live=1&code=번호-PIN) 또는 승인 코드(번호+PIN)로만 가능
     — 현장 직접 입장 폼은 닫혀 있어요 (신청서는 /s12/apply/)
   · 신청서는 /s12/apply/ 에서 status:"pending" 으로 접수되고,
     사회자가 [✅ 수락 (번호 발급)]을 눌렀을 때 다음 번호(남자 N호, 여자 1호…)
     + 4자리 PIN + 개인 초대 링크가 만들어져요
   · 채팅 닉네임·배지 색은 성별로 표시
       남자 하늘 · 여자 핑크 (성별 모르는 응원단·옛 신청서는 중립색)
   · Firebase 경로는 studio_s12/ 만 사용 (이전 기수와 완전 분리)

   🔐 12기 보안판
   · 참가자·응원단·신청서 작성자는 Firebase 익명 로그인으로 자기 UID 를 받고,
     번호+PIN 이 맞을 때만 규칙(identity/{uid} 등록)을 통과해요.
   · 사회자 화면은 [14자리 화면 PIN] → [Firebase 사회자 계정(이메일/비밀번호)]
     두 단계를 모두 통과해야 열리고, 그 전에는 민감한 데이터를 전혀 읽지 않아요.
   · 스레드 아이디·PIN 은 participants_private(사회자 전용), 투표는 votes/r2·r3,
     1:1 방은 방 멤버·사회자만 읽어요 (store.js 의 보안 경로 어댑터).
   ============================================================ */

import {
  HOST_PIN_SALT,
  HOST_PIN_HASH,
  SEASON_LABEL,
  ROSTER,
  MEN,
  WOMEN,
  AGE_BANDS,
  TEAMS,
  ROUNDS,
  MAX_MSG,
  LOUNGE_MAX,
  ANN_MAX,
  setRoster,
  byId,
  personOf,
  nameOf,
  numLabelOf,
  labelOf,
  sideOf,
  sideLabel,
  rosterOf,
  otherSide,
  ageInfoOf,
  ageBandOfYear,
  ageKeyOf,
  ageLabelOf,
  ageLabelForBand,
  sexClassOf,
  sexClassFor,
  ageCounts,
  nicknameTaken,
  teamInfoOf,
  teamOf,
  teamBadgeHtml,
  normalizeTeam,
  oneLineProfile,
  cardRows,
  rosterListText,
  myInfoText,
  liveUrl,
  liveInviteText,
  applyUrl,
  applyInviteText,
  watchUrl,
  watchInviteText,
  watchApplyUrl,
  watchApplyInviteText,
  inviteCode,
  inviteUrl,
  inviteText,
  inviteDmText,
  parseInviteCodeParts,
} from './data.js?v=14';
import { createStore, demoTemplate, authErrorText } from './store.js?v=13';
import {
  computeMatches,
  firstOnlyMatches,
  tallyVotes,
  arrowChartSVG,
  fitChartLabels,
  normalizeVote,
  picksOf,
  firstPicksOf,
  finalPickOf,
  chosenRank,
  pairKey,
} from './matching.js?v=13';

/* ---------------- 작은 도구들 ---------------- */

const $ = (sel, root = document) => root.querySelector(sel);

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ESC[c]);

/* ---------------- 선수단 음성 메시지 공통 상수 / 상태 ----------------
   · 외부 저장소 없이 Firebase RTDB 메시지 객체 안에 data URL 로 저장해요:
       { type:'voice', audio:'data:audio/webm;codecs=opus;base64,...', audioDur: 12.3, at }
   · iOS Safari(audio/mp4) · Android·크롬(audio/webm;codecs=opus) 자동 선택
   · 24kbps 저음질 · 최대 30초 자동 종료 · base64 350KB 초과 시 전송 거부 */
const VOICE_MAX_SEC = 30;
const VOICE_MAX_CHARS = 350 * 1024;
const VOICE_BITRATE = 24000;
const VOICE_MIMES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];

// 녹음 상태 (한 번에 하나) · 재생 상태 (한 번에 하나 — DOM 대신 JS Audio 객체로 재생해서
// 실시간 갱신으로 말풍선 DOM 이 바뀌어도 재생이 끊기지 않아요)
const VR = { active: false, starting: false, form: '', recorder: null, stream: null, chunks: [], mime: '', startedAt: 0, timer: null, elapsed: 0, sending: false, cancel: false };
const VP = { audio: null, id: null, playing: false };

function fmtVoiceTime(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** data:audio/... 만 재생합니다 (외부 주소·스크립트 차단) */
function safeAudio(src) {
  return typeof src === 'string' && /^data:audio\/[a-z0-9.+-]+(?:;codecs=[a-z0-9.,+-]+)?;base64,[a-z0-9+/=]+$/i.test(src) ? src : '';
}

function pickVoiceMime() {
  const MR = window.MediaRecorder;
  if (!MR || typeof MR.isTypeSupported !== 'function') return '';
  for (const m of VOICE_MIMES) {
    try {
      if (MR.isTypeSupported(m)) return m;
    } catch (_) {}
  }
  return '';
}

function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(fr.error || new Error('음성 읽기 실패'));
    fr.readAsDataURL(blob);
  });
}

/** 스레드 아이디 정리·검증 — @ 없이 영문·숫자·밑줄(_)·마침표(.) 2~30자 (본인 확인용, 비공개) */
function normalizeHandle(raw) {
  return String(raw == null ? '' : raw)
    .trim()
    .replace(/\s+/g, '')
    .replace(/^@+/, '');
}
function isValidHandle(handle) {
  return /^(?=.*[A-Za-z0-9])[A-Za-z0-9._]{2,30}$/.test(String(handle || ''));
}

/** 매칭방 안 읽음 추적 — 기기 localStorage에 방별 마지막 확인 시각 저장 */
function loadRoomRead() {
  try {
    const v = JSON.parse(localStorage.getItem('ls.s12.roomRead') || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch (_) {
    return {};
  }
}
function saveRoomRead() {
  try {
    localStorage.setItem('ls.s12.roomRead', JSON.stringify(S.roomRead || {}));
  } catch (_) {}
}

/** 대화 목록을 처음 보여 주는 건수 · '이전 대화 더 보기'를 누를 때마다 이만큼씩 더 붙입니다
 *  (검색·사진첩은 화면에 그린 창이 아니라 메모리의 전체 메시지 배열을 기준으로 찾아요) */
const PAGE_SIZE = 120;

/* ---------------- 스크롤 고정 · 새 메시지 버튼 ----------------
   · 바닥 근처(90px 이내)를 보고 있으면: 새 메시지가 오면 즉시(애니메이션 없이) 따라 내려가요
   · 위쪽을 읽으려고 올려 둔 상태면: scrollTop 을 그대로 지키고 하단에
     '↓ 새 메시지 N' 버튼을 띄워요 (탭 한 번으로 맨 아래로 이동 + 버튼 사라짐)
   · 내가 방금 보낸 메시지는 항상 맨 아래로
   · 자동 추적은 scrollTop 직접 대입(즉시) — 부드러운 스크롤은 버튼 탭 때만
   ================================================================ */
const NEAR_PX = 90;

function scrollStateOf(key) {
  if (!S.scrollState[key]) S.scrollState[key] = { scope: '', near: true, unseen: 0, count: 0 };
  return S.scrollState[key];
}

function bumpNav() {
  S.navTick = (S.navTick || 0) + 1;
}

function setScrollIntent(key, value) {
  if (value === null || value === undefined) delete S.scrollIntent[key];
  else S.scrollIntent[key] = value;
}

function clearScrollIntents() {
  S.scrollIntent = {};
}

function paneVisible(el) {
  return !!el && el.clientHeight > 0 && el.getClientRects().length > 0;
}

/** 현재 화면에서 새 메시지를 받는 스크롤 창 목록 (키 · 메시지 총 개수 · 요소 찾기) */
function scrollStreams() {
  if (!S.ready || !S.me) return [];
  const pane = (key) => document.querySelector(`.pane-msgs[data-pane-msgs="${key}"]`);
  if (S.me.role === 'audience') {
    return [
      { key: 'lounge', hold: 'loungeHold', count: loungeAll().length, box: () => pane('lounge') },
      { key: 'audience', hold: 'audHold', count: audienceChatAll().length, box: () => pane('audience') },
    ];
  }
  const box = () => document.getElementById('scroll');
  if (S.chat) return [{ key: 'main', count: chatMessages().length, box }];
  if (S.me.role === 'host') {
    if (S.hostTab === 'lounge') return [{ key: 'main', hold: 'loungeHold', count: loungeAll().length, box }];
    if (S.hostTab === 'watch') return [{ key: 'main', hold: 'audHold', count: audienceChatAll().length, box, latest: 'cheer' }];
    return [];
  }
  if (S.tab === 'lounge') return [{ key: 'main', hold: 'loungeHold', count: loungeAll().length, box }];
  return [];
}

/** 그 창에서 '최신 메시지가 다 보이는' 스크롤 위치 (기본은 맨 아래) */
function latestTopOf(key, el, latest) {
  const max = Math.max(0, el.scrollHeight - el.clientHeight);
  if (latest === 'cheer' && el) {
    const msgs = el.querySelector('.cheer-msgs');
    if (msgs) {
      const eb = el.getBoundingClientRect();
      const comp = el.querySelector('form.composer');
      const compH = comp ? Math.min(comp.getBoundingClientRect().height, el.clientHeight) : 0;
      const bottomInContent = el.scrollTop + (msgs.getBoundingClientRect().bottom - eb.top);
      return Math.max(0, Math.min(max, Math.round(bottomInContent - (el.clientHeight - compH) + 8)));
    }
  }
  return max;
}

function nearBottomOf(key, el, latest) {
  if (!el || el.clientHeight <= 0) return false;
  return latestTopOf(key, el, latest) - el.scrollTop <= NEAR_PX;
}

/** 다시 그리기 전에 각 스크롤 창의 현재 위치와 '화면 맨 위에 보이는 말풍선'을 기억 */
function captureScroll() {
  const snap = {};
  scrollStreams().forEach((st) => {
    const el = st.box();
    if (!el) return;
    const visible = paneVisible(el);
    let anchor = null;
    if (visible) {
      const boxTop = el.getBoundingClientRect().top;
      const nodes = el.querySelectorAll('.msg, .sysmsg');
      for (let i = 0; i < nodes.length; i += 1) {
        const r = nodes[i].getBoundingClientRect();
        if (r.bottom > boxTop + 1) {
          anchor = { id: nodes[i].dataset.msgId || '', index: i, offset: r.top - boxTop };
          break;
        }
      }
    }
    snap[st.key] = { top: el.scrollTop, height: el.scrollHeight, visible, anchor };
  });
  return snap;
}

/** 새 DOM 에서도 보고 있던 말풍선이 같은 자리에 있도록 scrollTop 을 맞춘다 (위쪽 내용 변화 없으면 scrollTop 그대로) */
function restoreReadingSpot(el, prev) {
  if (!prev) return;
  const a = prev.anchor;
  if (!a) {
    el.scrollTop = prev.top;
    return;
  }
  const boxTop = el.getBoundingClientRect().top;
  let node = null;
  if (a.id) {
    const list = el.querySelectorAll('.msg[data-msg-id]');
    for (let i = 0; i < list.length; i += 1) {
      if (list[i].dataset.msgId === a.id) {
        node = list[i];
        break;
      }
    }
  }
  if (!node) {
    const nodes = el.querySelectorAll('.msg, .sysmsg');
    node = nodes[Math.min(a.index, nodes.length - 1)] || null;
  }
  if (!node) {
    el.scrollTop = prev.top;
    return;
  }
  const delta = node.getBoundingClientRect().top - boxTop - a.offset;
  if (Math.abs(delta) > 0.5) el.scrollTop = Math.max(0, el.scrollTop + delta);
}

/** 위로 올려 둔 채 새 메시지가 오면 120건 창이 밀려 보던 글이 출렁이지 않도록, 그만큼 더 그려 둔다 */
function prepareScrollHolds() {
  scrollStreams().forEach((st) => {
    if (!st.hold) return;
    const stt = scrollStateOf(st.key);
    if (stt.near) return;
    const el = st.box();
    if (!paneVisible(el)) return;
    const delta = st.count - stt.count;
    if (delta > 0) S[st.hold] = (S[st.hold] || 0) + delta;
  });
}

/** 화면을 다시 그린 뒤: 따라 내려갈지 / 읽던 위치를 지킬지 정하고 '새 메시지' 버튼을 갱신 */
function settleScroll(snap) {
  const streams = scrollStreams();
  if (!streams.length) {
    applyMainIntent();
    return;
  }
  const scope = `${viewKey()}#${S.navTick || 0}`;
  let handledMain = false;
  streams.forEach((st) => {
    const el = st.box();
    const stt = scrollStateOf(st.key);
    const prev = snap ? snap[st.key] : null;
    let intent = S.scrollIntent[st.key];
    delete S.scrollIntent[st.key];
    const total = st.count;
    if (st.key === 'main') handledMain = true;
    if (!el) {
      stt.count = total;
      return;
    }
    if (!paneVisible(el)) {
      // 숨김 패널(모바일 비활성 탭 등): 기준만 맞춰 두고 건드리지 않음
      if (stt.scope !== scope) stt.scope = scope;
      stt.near = true;
      stt.unseen = 0;
      stt.count = total;
      updateNewMsgBtn(st.key);
      return;
    }
    if (stt.scope !== scope) {
      // 새 화면: 최신 메시지를 보여 주며 시작
      stt.scope = scope;
      intent = 'bottom';
    }
    let delta = total - stt.count;
    if (delta < 0) delta = 0;

    if (intent === 'bottom') {
      stt.near = true;
      stt.unseen = 0;
      stt.count = total;
      if (st.hold) S[st.hold] = 0;
      el.scrollTop = latestTopOf(st.key, el, st.latest);
    } else if (typeof intent === 'number') {
      el.scrollTop = intent;
      stt.near = nearBottomOf(st.key, el, st.latest);
      if (stt.near) stt.unseen = 0;
      if (stt.near && st.hold) S[st.hold] = 0;
      stt.count = total;
    } else if (stt.near) {
      stt.count = total;
      stt.unseen = 0;
      if (delta > 0 || !prev) {
        // 바닥 근처에서 새 메시지 → 즉시 따라 내려간다 (smooth 금지)
        const target = latestTopOf(st.key, el, st.latest);
        const max = Math.max(0, el.scrollHeight - el.clientHeight);
        el.scrollTop = Math.min(max, Math.max(el.scrollTop, target));
      }
    } else {
      // 위쪽을 읽는 중 → 보던 위치를 그대로 지킨다 (절대 맨 아래/맨 위로 튀지 않음)
      stt.count = total;
      if (delta > 0) stt.unseen += delta;
      if (prev && prev.visible) restoreReadingSpot(el, prev);
      else if (prev) el.scrollTop = prev.top;
    }
    if (st.key === 'main') S.nearBottom = stt.near;
    updateNewMsgBtn(st.key);
  });
  if (!handledMain) applyMainIntent();
}

/** 메시지 목록이 없는 화면(투표·명단·1:1 목록 등)의 #scroll 이동 의도 적용 */
function applyMainIntent() {
  if (S.me && S.me.role === 'audience') return;
  const el = document.getElementById('scroll');
  const intent = S.scrollIntent.main;
  if (!el) {
    delete S.scrollIntent.main;
    return;
  }
  if (intent === 'bottom') el.scrollTop = el.scrollHeight;
  else if (typeof intent === 'number') el.scrollTop = intent;
  delete S.scrollIntent.main;
}

/** 바닥을 보고 있는 창만 최신 위치로 (키보드 열림/닫힘·사진 로딩 때) */
function followVisibleStreams() {
  scrollStreams().forEach((st) => {
    const el = st.box();
    if (!paneVisible(el)) return;
    const stt = scrollStateOf(st.key);
    if (!stt.near) return;
    const target = latestTopOf(st.key, el, st.latest);
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    el.scrollTop = Math.min(max, Math.max(el.scrollTop, target));
    updateNewMsgBtn(st.key);
  });
}

/** 스크롤 이벤트: 바닥 근처인지 갱신하고, 바닥에 닿으면 '새 메시지' 버튼을 지운다 */
function onPaneScroll(key, el) {
  const stt = scrollStateOf(key);
  const stream = scrollStreams().find((s) => s.key === key);
  const near = nearBottomOf(key, el, stream && stream.latest);
  if (key === 'main') S.nearBottom = near;
  if (key === 'audience') S.watchNear.audience = near;
  if (key === 'lounge') S.watchNear.lounge = near;
  if (performance.now() < S.scrollSkipUntil) return; // '새 메시지' 버튼으로 이동 중
  const wasNear = stt.near;
  stt.near = near;
  if (near) {
    if (stt.unseen) stt.unseen = 0;
    if (stream) stt.count = stream.count;
    if (!wasNear && stream && stream.hold && S[stream.hold] > 0) {
      // 바닥에 닿았으니 임시로 늘려 둔 창을 원래 120건으로 되돌려요
      S[stream.hold] = 0;
      scheduleRender();
    }
  }
  updateNewMsgBtn(key);
}

function newMsgDock(key) {
  return `<div class="newmsg-dock" data-newmsg-dock="${key}">
      <button type="button" class="newmsg-btn" data-act="newmsg-bottom" data-key="${key}" aria-label="새 메시지 보기, 맨 아래로 이동" hidden>
        <span class="newmsg-arrow" aria-hidden="true">↓</span><span class="newmsg-text">새 메시지</span><b class="newmsg-count" data-newmsg-count></b>
      </button>
    </div>`;
}

function updateNewMsgBtn(key) {
  const stt = S.scrollState[key];
  const docks = document.querySelectorAll(`[data-newmsg-dock="${key}"]`);
  if (!docks.length) return;
  const show = !!stt && stt.unseen > 0 && !stt.near;
  docks.forEach((dock) => {
    const btn = dock.querySelector('.newmsg-btn');
    if (!btn) return;
    const on = show && dock.getClientRects().length > 0 && dock.offsetParent !== null;
    btn.hidden = !on;
    dock.classList.toggle('show', on);
    if (!on) return;
    const cnt = btn.querySelector('.newmsg-count');
    if (cnt) cnt.textContent = String(stt.unseen);
    placeNewMsgBtn(dock, btn);
  });
}

/** 입력창(composer)이 하단에 붙어 있으면 그 위로 띄운다 */
function placeNewMsgBtn(dock, btn) {
  const host = dock.parentElement;
  const comp = host ? host.querySelector('form.composer') : null;
  const dockTop = dock.getBoundingClientRect().top;
  let bottom = 10;
  if (comp) {
    const cr = comp.getBoundingClientRect();
    if (cr.height > 0 && cr.top < dockTop && cr.bottom <= dockTop + 6) {
      bottom = Math.round(dockTop - cr.top) + 10;
    }
  }
  btn.style.bottom = `${bottom}px`;
}

/** '더 보기'로 대화를 더 그린 뒤에도 보고 있던 위치를 유지하도록 스크롤 앵커를 적용 */
function applyScrollAnchor() {
  const a = S.anchor;
  if (!a) return;
  S.anchor = null;
  let box = null;
  if (S.me && S.me.role === 'audience') {
    const paneKey = a.kind === 'audience' ? 'audience' : 'lounge';
    box = document.querySelector(`[data-pane-msgs="${paneKey}"]`);
    if (box) {
      box.scrollTop = a.top + (box.scrollHeight - a.height);
      const stt = scrollStateOf(paneKey);
      stt.near = nearBottomOf(paneKey, box);
      if (stt.near) stt.unseen = 0;
      updateNewMsgBtn(paneKey);
    }
    return;
  }
  box = document.getElementById('scroll');
  if (!box) return;
  box.scrollTop = a.top + (box.scrollHeight - a.height);
  const stream = scrollStreams().find((s) => s.key === 'main');
  const stt = scrollStateOf('main');
  stt.near = nearBottomOf('main', box, stream && stream.latest);
  S.nearBottom = stt.near;
  if (stt.near) stt.unseen = 0;
  updateNewMsgBtn('main');
}

const fmtTime = (ts) => {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
};

const fmtDateTime = (ts) => {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${fmtTime(ts)}`;
};

const agoLabel = (ts) => {
  const diff = Date.now() - (ts || 0);
  if (diff < 60000) return '방금';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}분 전`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}시간 전`;
  return fmtDateTime(ts);
};

/* ---------------- 상태 ---------------- */

function freshEntry() {
  return {
    step: 'start',
    hostPw: '',
    hostStage: 'pin', // 'pin' (14자리 화면 PIN) → 'account' (Firebase 사회자 계정 비밀번호)
    hostAcctPw: '',
    hostBusy: false,
    error: '',
    code: '',
    form: { handle: '', side: '', nick: '', team: '', ageBand: '', year: '', intro: '', pin: '' },
    recover: { pid: '', pin: '' },
    watch: { handle: '', side: '', nick: '', team: '', ageBand: 'none' },
  };
}

/* 응원단 화면 상단 안내 박스 접기/펼치기 상태 — 기기 localStorage 에 기억 (기본 접힘) */
const WATCH_INFO_KEY = 'ls.s12.watchInfoOpen';
const WATCH_LOUNGE_INFO_KEY = 'ls.s12.watchLoungeInfoOpen';

function loadInfoFlag(key) {
  try {
    return localStorage.getItem(key) === '1';
  } catch (_) {
    return false;
  }
}

function saveInfoFlag(key, open) {
  try {
    localStorage.setItem(key, open ? '1' : '0');
  } catch (_) {}
}

const S = {
  ready: false,
  store: null,
  mode: 'demo',
  note: '',
  blocked: '', // '' | 'auth' | 'rules' | 'init' — 보안 설정이 아직 안 됐을 때 안내 화면용
  me: null,
  joinedAt: 0,
  registering: false,
  assigning: {},
  people: {},
  data: {
    status: { round: 'waiting' },
    announcements: {},
    lounge: {},
    votes: {},
    presence: {},
    rooms: {},
    results: null,
    applications: {},
    audienceApps: {},
    audienceChat: {},
    audienceTeams: {}, // 응원단 aid → 응원 구단 key (공개 · 팀을 바꾸면 지난 메시지 배지도 함께 바뀜)
    myVote: null,
    dmMine: {},
    dmAll: {},
    roomChat: {},
    roomChats: {},
  },
  tab: 'lounge',
  hostTab: 'control',
  applyFilter: 'all', // 사회자 신청서 탭 상태 필터 (all | pending | assigned | rejected)
  chat: null,
  entry: freshEntry(),
  drafts: { lounge: '', chat: '', ann: '', watch: '' },
  watchTab: 'lounge', // 응원단 모바일 전환 탭 (lounge | audience)
  watchNear: { lounge: true, audience: true }, // (호환) 응원단 창 바닥 근처 여부
  watchInfoOpen: loadInfoFlag(WATCH_INFO_KEY), // 🍿 응원단 전용방 상단 안내 펼침 여부 (기본 접힘)
  watchLoungeInfoOpen: loadInfoFlag(WATCH_LOUNGE_INFO_KEY), // 📺 선수단 본채팅방 탭 상단 안내·성별 범례 펼침 여부 (기본 접힘)
  pendingImg: null, // 사회자가 라운지에 붙일 사진(압축된 Data URL) — 전송 전 미리보기용
  replyTo: null, // 라운지 답장 대상 메시지 { id, pid, sender, text } — 입력창 위 취소 바에 표시
  replyWatch: null, // 🍿 응원단 창 답장 대상 메시지 { id, from, sender, side, text } — 응원단 입력창 위 취소 바에 표시
  scrollIntent: {}, // 다음 렌더에 적용할 스크롤 의도 { main|lounge|audience: 'bottom' | 숫자 }
  nearBottom: true, // (호환) 본채팅방 #scroll 이 바닥 근처인지
  scrollState: {
    main: { scope: '', near: true, unseen: 0, count: 0 },
    lounge: { scope: '', near: true, unseen: 0, count: 0 },
    audience: { scope: '', near: true, unseen: 0, count: 0 },
  },
  scrollSkipUntil: 0, // '새 메시지' 버튼으로 이동하는 동안 스크롤 이벤트 무시
  navTick: 0, // 화면 이동마다 +1 — 스크롤 상태를 새로 시작하기 위함
  loungeHold: 0, // 위로 올려 읽는 동안 120건 창이 밀리지 않도록 임시로 더 그리는 건수
  audHold: 0,
  loungeLimit: PAGE_SIZE, // 라운지 대화 표시 한도 (처음 120건, 더 보기마다 +120)
  audLimit: PAGE_SIZE, // 응원단 대화 표시 한도 (처음 120건, 더 보기마다 +120)
  rosterTick: 0, // 참가자 명단(번호·팀)이 바뀐 횟수 — 말풍선 캐시·대조 서명에 사용
  audTeamTick: 0, // 응원단 응원 구단 맵이 바뀐 횟수 — 응원단 말풍선 캐시·대조 서명에 사용
  search: { open: false, kind: 'lounge', q: '', tokens: [], hits: [], idx: -1, listOpen: true, jumped: false }, // 🔍 라운지 검색 상태
  gallery: { open: false, sort: 'new' }, // 🖼️ 사진첩 상태 (new=최신순 · old=오래된순)
  anchor: null, // '더 보기' 클릭 때 보고 있던 위치를 유지하기 위한 스크롤 앵커
  subs: [],
  participantsSub: null,
  presenceTimer: null,
  uiTimer: null,
  renderQueued: false,
  presenceSig: '',
  composing: false, // 한글 IME 조합 중(compositionstart~compositionend)
  compGuardUntil: 0, // 조합 종료 직후 잠깐(performance.now) — 뒤따라오는 input 전에 초안이 입력칸을 덮지 않게
  compTimer: null, // compositionend 가 유실됐을 때를 위한 안전 타이머
  viewportH: 0, // visualViewport 기준 화면 높이(--app-h) — iOS 키보드 높이 대응
  lastKey: '', // 마지막으로 전체 그린 화면 구조 키
  pendingLive: false, // 입력 중이라 미뤄 둔 실시간 렌더
  finalDraft: null, // 3부 최종 선택 임시 초안 { pid, id } — '최종 선택 제출'을 눌러야 저장돼요
  roomRead: {}, // 매칭방별 마지막으로 읽은 시각(기기 localStorage) — 안 읽음 배지 계산용
};

/* ---------------- 시작 ---------------- */

boot();

/** 🔐 보안 안내 상태 (12기) — '' 이 아니면 화면에 설정 안내를 띄워요 */
function securityBlocked() {
  return S.mode === 'blocked' || !!S.blocked;
}
function securityBlockedText() {
  const code = S.store && S.store.blockDetail ? S.store.blockDetail : '';
  if (S.mode === 'blocked') return 'Firebase 연결에 실패했어요 · 인터넷 연결을 확인해 주세요';
  if (S.blocked === 'auth' || S.blocked === 'rules') return authErrorText(code) || '';
  return '';
}
function onStoreBlocked(kind) {
  S.blocked = S.mode === 'blocked' ? 'init' : kind || 'rules';
  // 입장 전이면 바로 안내 화면으로 · 이미 들어와 있으면 조용히 다시 그림
  if (!S.me) render();
  else scheduleRender();
}

async function boot() {
  window.addEventListener('error', (e) => {
    console.error(e.error || e.message);
  });

  S.store = await createStore();
  S.mode = S.store.mode;
  S.note = S.store.note || '';
  S.blocked = S.mode === 'blocked' ? 'init' : S.store.blocked || '';
  S.store.onBlocked = (kind) => onStoreBlocked(kind);
  S.roomRead = loadRoomRead();

  if (S.mode === 'demo' && !S.store.hasData()) {
    await S.store.set('', demoTemplate());
  }

  setupViewport();
  wireEvents();

  const params = new URLSearchParams(location.search);
  const hash = (location.hash || '').replace('#', '');
  const hostParam = params.get('host');
  const code = params.get('code') || params.get('c');
  const saved = loadMe();

  S.ready = true;

  if (S.mode !== 'blocked') {
    // 참가자 공개 명단(studio_s12/participants_public)은 로그인 전에도 구독해요
    // (스레드 아이디·PIN 은 참가자가 읽지 못하고, 사회자 계정으로 로그인하면 자동으로 합쳐져요)
    try {
      S.people = (await S.store.get('participants')) || {};
    } catch (err) {
      console.error('[12기] 참가자 명단을 불러오지 못했어요', err);
      S.people = {};
    }
    setRoster(S.people);
    S.participantsSub = S.store.subscribe('participants', (v) => onParticipants(v));
  }

  // 신청서에서 번호를 배정받은 사람의 개인 초대 링크: ?live=1&code=m3-4821
  if (code) {
    const parts = parseInviteCodeParts(code);
    if (parts) {
      const r = await enterParticipant(parts.id, parts.pin, { fromCode: true });
      if (r.ok) return;
      S.entry.step = 'recover';
      S.entry.code = code;
      S.entry.error = joinErrorText(r);
      render();
      return;
    }
    S.entry.step = 'recover';
    S.entry.code = code;
    S.entry.error = '초대 코드가 올바르지 않아요. 번호와 PIN으로 다시 입장해 주세요.';
    render();
    return;
  }

  if (hostParam !== null || hash === 'host') {
    // 주소의 ?host= 값으로는 절대 자동 입장하지 않아요 — 값과 무관하게 비밀번호 입력 화면만 띄우고 주소창은 정리해요
    stripHostParams();
    setHostPrompt(true);
    if (loadHostAuth() && hostSessionReady()) {
      login({ role: 'host' }, { silent: true });
      return;
    }
    S.entry.step = 'host';
    S.entry.hostStage = 'pin';
    S.entry.error = '';
    startHostLockTimer();
    render();
    focusHostPin();
    return;
  }

  // 응원단(방청객) 전용 링크 ?watch=1 이 최우선 — 사회자 화면을 열었던 탭이어도 응원단 입장 링크는 응원단으로 열려요
  if (params.has('watch')) { setHostPrompt(false); stopHostLockTimer(); }

  // 응원단(방청객) 전용 링크: ?live=1&watch=1 또는 ?watch=1
  // 닉네임만 있으면 PIN·신청서 없이 바로 들어와요 (이 기기에 기억)
  if (params.has('watch')) {
    const prof = loadWatchProfile();
    if (prof && prof.nick) {
      const r = await enterAudience(prof);
      if (r.ok) return;
      S.entry.step = 'watch';
      S.entry.watch = watchEntryFrom(prof);
      S.entry.error = joinErrorText(r);
      render();
      return;
    }
    S.entry.step = 'watch';
    S.entry.watch = watchEntryFrom(prof);
    render();
    return;
  }

  // 이 탭에서 사회자 인증을 마쳤다면 새로고침해도 사회자 화면을 유지해요 (탭을 닫으면 사라져요)
  if (loadHostAuth() && hostSessionReady()) {
    login({ role: 'host' }, { silent: true });
    return;
  }

  // 사회자 화면에서 나간 뒤 새로고침해도 다시 비밀번호를 묻도록, 이 탭에서 사회자 화면을 열었던 흔적만 남겨요
  // (?live=1 / ?join=1 / ?watch=1 같은 입장 링크가 있으면 그 링크를 우선해요)
  if (hasHostPrompt() && !params.has('live') && !params.has('join') && !params.has('watch')) {
    S.entry.step = 'host';
    S.entry.hostStage = 'pin';
    S.entry.error = '';
    startHostLockTimer();
    render();
    focusHostPin();
    return;
  }

  if (saved && validMe(saved)) {
    const r = await enterParticipant(saved.pid, saved.pin, { silent: true });
    if (r.ok) return;
    clearMe();
    if (r.error === 'blocked') {
      render();
      return;
    }
    S.entry.step = 'recover';
    S.entry.code = '';
    S.entry.error = joinErrorText(r);
    S.entry.recover = { pid: saved.pid, pin: '' };
    render();
    return;
  }
  if (saved && saved.role !== 'host') clearMe();

  if (params.has('live') || params.has('join')) {
    // 12기는 현장 직접 입장 폼이 닫혀 있어요 — 사회자 수락 후 받은
    // 개인 입장 링크(승인 코드) 또는 번호+PIN으로만 입장해요
    S.entry.step = 'recover';
    S.entry.error = '';
    S.entry.code = '';
    S.entry.recover = { pid: ROSTER[0] ? ROSTER[0].id : '', pin: '' };
    render();
    return;
  }

  render();
}

/** 사회자 Firebase 세션이 살아 있는지 (데모는 항상 true) */
function hostSessionReady() {
  if (S.mode === 'demo') return true;
  if (S.mode === 'blocked') return false;
  return !!(S.store && S.store.isHost && S.store.isHost());
}

/** 입장 실패 메시지 (참가자·응원단 공통) */
function joinErrorText(r) {
  const err = r && r.error ? r.error : 'pin';
  if (err === 'blocked') return '🔐 12기 보안 설정(Authentication·Rules)이 아직 준비 중이에요 · 사회자가 설정을 마치면 바로 입장할 수 있어요';
  if (err === 'auth') return authErrorText(r && r.code) || '지금은 입장 확인을 할 수 없어요 · 잠시 뒤 다시 시도해 주세요';
  if (err === 'nobody') return '아직 수락되지 않은 번호예요 · 사회자에게 확인해 주세요';
  if (err === 'format') return '번호나 PIN 형식이 맞지 않아요';
  if (err === 'net') return '연결에 실패했어요 · 잠시 뒤 다시 시도해 주세요';
  return 'PIN이 맞지 않아요. 다시 확인해 주세요';
}

/** 번호+PIN 입장 — PIN 확인은 Firebase 규칙(identity 등록)이 서버에서 해요 */
async function enterParticipant(pid, pin, opts = {}) {
  const id = String(pid || '').trim().toLowerCase();
  const code = String(pin == null ? '' : pin).replace(/\D/g, '').slice(0, 4);
  if (!/^[mw]\d{1,3}$/.test(id) || code.length !== 4) return { ok: false, error: 'format' };
  if (securityBlocked()) return { ok: false, error: 'blocked' };
  if (!byId(id)) {
    try {
      S.people = (await S.store.get('participants')) || {};
      setRoster(S.people);
    } catch (_) {}
  }
  if (!byId(id)) return { ok: false, error: 'nobody' };
  const res = await S.store.claimParticipant(id, code);
  if (!res.ok) return { ok: false, error: res.error || 'pin', code: res.code };
  // 내 PIN 은 이 기기에만 기억해요 (다시 들어올 때 claim 에 사용 · 다른 사람에게는 보이지 않아요)
  S.people = { ...(S.people || {}), [id]: { ...((S.people || {})[id] || {}), pin: code } };
  setRoster(S.people);
  S.entry.error = '';
  if (!opts.silent) toast(`${labelOf(id)}로 입장했어요 💘`);
  login({ role: 'participant', pid: id, pin: code });
  return { ok: true };
}

/** 응원단 UID ↔ aid 등록 — 저장된 aid 가 이미 다른 역할에 묶여 있으면 새 aid 로 다시 시도해요 */
async function claimAudienceAid(preferred) {
  let aid = preferred || makeAid();
  let res = await S.store.claimAudience(aid);
  if (!res.ok && res.error !== 'auth' && res.error !== 'blocked') {
    // 예: 이 브라우저가 참가자로 먼저 등록된 경우 → 새 응원단 aid 로 익명 등록
    aid = makeAid();
    res = await S.store.claimAudience(aid);
  }
  return { res, aid };
}

/** 응원단 입장 — 익명 UID 를 내 aid 에 연결(claim)한 뒤 들어가요 */
async function enterAudience(prof) {
  if (securityBlocked()) return { ok: false, error: 'blocked', code: S.store && S.store.blockDetail };
  const { res, aid } = await claimAudienceAid(prof && prof.aid);
  if (!res.ok) return { ok: false, error: res.error || 'auth', code: res.code };
  login({
    role: 'audience',
    aid,
    nick: prof.nick,
    side: prof.side || '',
    handle: prof.handle || '',
    ageBand: prof.ageBand || 'none',
    team: normalizeTeam(prof.team),
  });
  return { ok: true };
}

/** 참가자 명단 구독 콜백 */
function onParticipants(v) {
  S.people = v && typeof v === 'object' ? v : {};
  setRoster(S.people);
  S.rosterTick = (S.rosterTick || 0) + 1;

  // 로그인한 참가자가 명단에서 사라졌다면(사회자가 전체 리셋) 입장 화면으로
  if (
    S.ready &&
    S.me &&
    S.me.role === 'participant' &&
    S.joinedAt &&
    Date.now() - S.joinedAt > 6000 &&
    !byId(S.me.pid)
  ) {
    logoutWithNotice('12기 새로 시작됐어요. 다시 입장해 주세요 💘');
    return;
  }
  scheduleRender();
}

function validMe(me) {
  if (!me || !me.role) return false;
  if (me.role === 'host') return true;
  if (me.role !== 'participant') return false;
  if (!me.pid || !/^\d{4}$/.test(String(me.pin || ''))) return false;
  return !!byId(me.pid);
}

function loadMe() {
  try {
    const raw = sessionStorage.getItem('ls.s12.me') || localStorage.getItem('ls.s12.me');
    const me = raw ? JSON.parse(raw) : null;
    if (me && me.role === 'host') {
      // 사회자 세션은 이 탭의 인증 토큰(sessionStorage)으로만 인정해요 — 예전 버전이 남긴 흔적은 지워요
      localStorage.removeItem('ls.s12.me');
      sessionStorage.removeItem('ls.s12.me');
      return null;
    }
    return me;
  } catch (_) {
    return null;
  }
}

function saveMe(me) {
  try {
    if (me && me.role === 'host') {
      // 사회자 인증은 이 탭에서만 유지 — localStorage 에는 절대 저장하지 않아요
      localStorage.removeItem('ls.s12.me');
      sessionStorage.removeItem('ls.s12.me');
      if (HOST_AUTH_TOKEN) sessionStorage.setItem(HOST_AUTH_KEY, HOST_AUTH_TOKEN);
      return;
    }
    sessionStorage.setItem('ls.s12.me', JSON.stringify(me));
    localStorage.setItem('ls.s12.me', JSON.stringify(me));
  } catch (_) {}
}

function clearMe() {
  try {
    sessionStorage.removeItem('ls.s12.me');
    localStorage.removeItem('ls.s12.me');
    sessionStorage.removeItem(HOST_AUTH_KEY);
  } catch (_) {}
}

/** 사회자 화면 주소에 붙은 ?host= / #host 흔적을 주소창에서 지워요 (?demo=1 만 남김) */
function stripHostParams() {
  try {
    const params = new URLSearchParams(location.search);
    params.delete('host');
    params.delete('live');
    params.delete('join');
    let keep = '';
    if (params.has('demo')) keep = '?demo=1';
    const cleanHash = (location.hash || '').replace('#host', '');
    if (location.search || location.hash) {
      history.replaceState(null, '', location.pathname + keep + cleanHash);
    }
  } catch (_) {}
}

/* 응원단 프로필은 참가자 저장소(ls.s12.me)와 따로, 이 기기에만 기억해요 */
function loadWatchProfile() {
  try {
    const raw = localStorage.getItem('ls.s12.watch');
    const v = raw ? JSON.parse(raw) : null;
    return v && typeof v === 'object' ? v : null;
  } catch (_) {
    return null;
  }
}
function saveWatchProfile(prof) {
  try {
    localStorage.setItem('ls.s12.watch', JSON.stringify(prof));
  } catch (_) {}
}
function clearWatchProfile() {
  try {
    localStorage.removeItem('ls.s12.watch');
  } catch (_) {}
}
/* 방청 신청서(watch-apply/)에서 보낸 내용 — 같은 기기로 이어서 들어오면 입장 폼에 미리 채워요 */
function loadWatchApplyDraft() {
  try {
    const v = JSON.parse(localStorage.getItem('ls.s12.watchApply') || 'null');
    return v && typeof v === 'object' ? v : null;
  } catch (_) {
    return null;
  }
}
/** 응원단 입장 폼 초기값 — 저장된 내 응원단 프로필(없으면 방청 신청서 내용)에서 채워요 */
function watchEntryFrom(prof) {
  const src = prof || loadWatchApplyDraft();
  if (!src) return { handle: '', side: '', nick: '', team: '', ageBand: 'none' };
  return {
    handle: src.handle || '',
    side: src.side === 'w' || src.side === 'm' ? src.side : '',
    nick: src.nick || '',
    team: normalizeTeam(src.team),
    ageBand: ['20', '30', '40', '50'].includes(src.ageBand) ? src.ageBand : 'none',
  };
}
function makeAid() {
  return `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function login(me, opts = {}) {
  // 응원단은 참가자/사회자 세션(ls.s12.me)과 따로 움직입니다
  if (me && me.role === 'audience') {
    S.me = me;
    S.joinedAt = Date.now();
    S.chat = null;
    S.pendingImg = null;
    S.replyTo = null;
    S.replyWatch = null;
    S.watchTab = 'lounge';
    S.watchNear = { lounge: true, audience: true };
    bumpNav();
    clearScrollIntents();
    saveWatchProfile({
      aid: me.aid,
      nick: me.nick,
      side: me.side || '',
      handle: me.handle || '',
      ageBand: me.ageBand || 'none',
      team: normalizeTeam(me.team),
    });
    subscribeFor(me);
    render();
    return;
  }

  S.me = me;
  S.joinedAt = Date.now();
  S.chat = null;
  S.pendingImg = null;
  S.replyTo = null;
  S.replyWatch = null;
  // 초대/입장 파라미터 흔적은 주소창에서 지워요(새로고침 때 재입장 방지)
  try {
    if (/[?&](host|live|join)=/.test(location.search)) {
      let keep = '';
      try {
        if (new URLSearchParams(location.search).has('demo')) keep = '?demo=1';
      } catch (_) {}
      history.replaceState(null, '', location.pathname + keep + location.hash.replace('#host', ''));
    }
  } catch (_) {}
  stopHostLockTimer();
  if (me.role === 'host') setHostPrompt(true);
  else setHostPrompt(false);
  S.tab = me.role === 'host' ? 'control' : 'lounge';
  S.hostTab = 'control';
  bumpNav();
  clearScrollIntents();
  setScrollIntent('main', 0);
  saveMe(me);
  S.nearBottom = isBottomView();
  subscribeFor(me);
  if (me.role === 'participant') startPresence(me.pid);
  else startPresence('host');
  render();
}

function logout() {
  leaveVoice();
  if (S.me && S.me.role === 'audience') {
    S.me = null;
    S.chat = null;
    S.pendingImg = null;
    S.replyTo = null;
    S.replyWatch = null;
    closePhoto();
    const prof = loadWatchProfile();
    S.entry = freshEntry();
    S.entry.step = 'watch';
    S.entry.watch = watchEntryFrom(prof);
    bumpNav();
    clearScrollIntents();
    closeModal();
    render();
    return;
  }
  const wasPid = S.me && S.me.role === 'participant' ? S.me.pid : null;
  const wasHost = S.me && S.me.role === 'host';
  stopPresence();
  unsubAll();
  if (wasPid) {
    try {
      S.store.remove(`presence/${wasPid}`);
    } catch (_) {}
  }
  S.me = null;
  S.joinedAt = 0;
  S.chat = null;
  S.pendingImg = null;
  S.replyTo = null;
  S.replyWatch = null;
  if (wasPid) {
    try {
      localStorage.removeItem(VOTE_BANNER_DISMISS_KEY);
    } catch (_) {}
  }
  closePhoto();
  S.entry = freshEntry();
  clearMe();
  if (wasHost) {
    // 사회자 화면 나가기 — 세션 인증 토큰을 지우고 다시 비밀번호 입력 화면으로 돌아가요
    // (Firebase 사회자 계정 로그아웃 → 익명 세션으로 복귀해서 공개 화면만 다시 읽어요)
    stopHostLockTimer();
    S.entry.step = 'host';
    setHostPrompt(true);
    startHostLockTimer();
    try {
      Promise.resolve(S.store.hostSignOut()).catch(() => {});
    } catch (_) {}
  }
  bumpNav();
  clearScrollIntents();
  closeModal();
  render();
  if (wasHost) focusHostPin();
}

function logoutWithNotice(message) {
  logout();
  toast(message);
}

function startPresence(pid) {
  stopPresence();
  if (S.store.setupDisconnect) S.store.setupDisconnect(pid);
  S.store.markPresence(pid);
  if (S.me && S.me.role === 'host') {
    // 접속 표시가 시간이 지나며 바뀌는 것만 조용히 반영
    S.uiTimer = setInterval(() => {
      const sig = onlineSignature();
      if (sig !== S.presenceSig) {
        S.presenceSig = sig;
        scheduleRender();
      }
    }, 20000);
    return;
  }
  S.presenceTimer = setInterval(() => {
    if (S.me) S.store.markPresence(pid);
  }, 25000);
}

function stopPresence() {
  if (S.presenceTimer) clearInterval(S.presenceTimer);
  if (S.uiTimer) clearInterval(S.uiTimer);
  S.presenceTimer = null;
  S.uiTimer = null;
}

/* ---------------- 구독 ---------------- */

function sub(path, apply, opts = {}) {
  const un = S.store.subscribe(path, (value) => {
    apply(value);
    if (!opts.silent) {
      scheduleRender();
    }
  });
  S.subs.push(un);
}

function unsubAll() {
  unsubMyRoomSubs();
  S.subs.forEach((un) => {
    try {
      un();
    } catch (_) {}
  });
  S.subs = [];
  S.data.status = { round: 'waiting' };
  S.data.announcements = {};
  S.data.lounge = {};
  S.data.votes = {};
  S.data.presence = {};
  S.data.rooms = {};
  S.data.results = null;
  S.data.applications = {};
  S.data.audienceApps = {};
  S.data.audienceChat = {};
  S.data.audienceTeams = {};
  S.data.myVote = null;
  S.data.dmMine = {};
  S.data.dmAll = {};
  S.data.roomChat = {};
  S.data.roomChats = {};
}

/* 내가 속한 매칭방만 따로 구독해서 안 읽은 메시지를 셉니다
   (남의 방·사회자·응원단은 구독하지 않아 비밀 대화를 보지 않아요) */
let myRoomSubs = {};

function unsubMyRoomSubs() {
  Object.keys(myRoomSubs).forEach((id) => {
    try {
      myRoomSubs[id]();
    } catch (_) {}
  });
  myRoomSubs = {};
  if (S.data) S.data.roomChats = {};
}

function syncMyRoomSubs() {
  if (!S.me || S.me.role !== 'participant') {
    unsubMyRoomSubs();
    return;
  }
  const mine = myRooms();
  const ids = new Set(mine.map((r) => r.roomId));
  Object.keys(myRoomSubs).forEach((id) => {
    if (ids.has(id)) return;
    try {
      myRoomSubs[id]();
    } catch (_) {}
    delete myRoomSubs[id];
    if (S.data.roomChats) delete S.data.roomChats[id];
  });
  ids.forEach((id) => {
    if (myRoomSubs[id]) return;
    myRoomSubs[id] = S.store.subscribe(`roomChat/${id}`, (v) => {
      S.data.roomChats = { ...(S.data.roomChats || {}), [id]: v || {} };
      if (S.chat && S.chat.kind === 'room' && S.chat.roomId === id) {
        S.data.roomChat = v || {};
        markRoomRead(id);
      }
      scheduleRender();
    });
  });
}

function subscribeFor(me) {
  unsubAll();
  sub('status', (v) => {
    S.data.status = v && v.round ? v : { round: 'waiting' };
  });
  sub('announcements', (v) => {
    S.data.announcements = v || {};
  });
  sub('lounge', (v) => {
    S.data.lounge = v || {};
  });
  sub(
    'presence',
    (v) => {
      S.data.presence = v || {};
      const sig = onlineSignature();
      if (sig === S.presenceSig) return;
      S.presenceSig = sig;
      scheduleRender();
    },
    { silent: true }
  );

  if (me.role === 'audience') {
    // 응원단은 본채팅방·공지·응원단 창만 읽어요 (투표·1:1·매칭방은 구독하지 않음)
    sub('audience/chat', (v) => {
      S.data.audienceChat = v || {};
    });
    // 응원단 응원 구단 맵 (aid → 구단 key, 공개 정보) — 팀을 바꾸면 지난 메시지 배지도 함께 바뀌어요
    sub('audience/teams', onAudienceTeams);
    return;
  }

  // 🔐 12기: 1:1 매칭방은 방 멤버만 읽어요.
  //   참가자는 내 방 목록(my_rooms/{pid})만 구독하고, 사회자는 전체 rooms 를 읽어요.
  if (me.role === 'participant') {
    sub(`my_rooms/${me.pid}`, (v) => {
      S.data.rooms = v || {};
      syncMyRoomSubs();
    });
  } else {
    sub('rooms', (v) => {
      S.data.rooms = v || {};
    });
  }
  sub('results', (v) => {
    S.data.results = v || null;
  });

  if (me.role === 'host') {
    sub('votes', (v) => {
      S.data.votes = v || {};
    });
    sub('dm', (v) => {
      S.data.dmAll = v || {};
    });
    // 12기 신청서 (studio_s12/applications) — 사회자만 실시간으로 봅니다
    sub('applications', (v) => {
      S.data.applications = v || {};
    });
    // 응원단 창 (studio_s12/audience/chat) — 본채팅방과 완전히 분리
    sub('audience/chat', (v) => {
      S.data.audienceChat = v || {};
    });
    // 응원단 응원 구단 맵 (aid → 구단 key) — 응원단 말풍선 옆 구단 배지·검색에 사용
    sub('audience/teams', onAudienceTeams);
    // 방청 신청서 (studio_s12/audience_applications) — 참가자 신청서와 분리
    sub('audience_applications', (v) => {
      S.data.audienceApps = v || {};
    });
  } else {
    sub(`votes/${me.pid}`, (v) => {
      S.data.myVote = v || null;
    });
    sub(`dm/${me.pid}`, (v) => {
      S.data.dmMine = v || {};
    });
  }

  if (S.chat && S.chat.kind === 'room') {
    const roomId = S.chat.roomId;
    roomSub = S.store.subscribe(`roomChat/${roomId}`, (v) => {
      S.data.roomChat = v || {};
      scheduleRender();
    });
  }
}


/** 응원단 응원 구단 맵이 바뀌면 말풍선 캐시·대조 서명을 새로 만들고 화면을 갱신 */
function onAudienceTeams(v) {
  S.data.audienceTeams = v && typeof v === 'object' ? v : {};
  S.audTeamTick = (S.audTeamTick || 0) + 1;
}

let roomSub = null;

function openRoomChat(roomId) {
  S.chat = { kind: 'room', roomId };
  S.data.roomChat = {};
  if (roomSub) {
    try {
      roomSub();
    } catch (_) {}
    roomSub = null;
  }
  markRoomRead(roomId);
  roomSub = S.store.subscribe(`roomChat/${roomId}`, (v) => {
    S.data.roomChat = v || {};
    S.data.roomChats = { ...(S.data.roomChats || {}), [roomId]: v || {} };
    markRoomRead(roomId);
    scheduleRender();
  });
  bumpNav();
  clearScrollIntents();
  setScrollIntent('main', 'bottom');
  S.nearBottom = true;
  render();
}

/* ---------------- 렌더 ---------------- */

function isBottomView() {
  if (!S.me) return false;
  if (S.chat) return true;
  if (S.me.role === 'host') return S.hostTab === 'lounge';
  return S.me.role === 'participant' && S.tab === 'lounge';
}

/** iOS Safari 키보드 높이에 맞춰 앱 높이를 맞춥니다 (100dvh 는 키보드 높이를 모릅니다)
    · --app-h 를 visualViewport.height 로 계속 갱신 → 입력창이 키보드에 가리지 않고 화면이 튀지 않아요
    · 높이가 바뀌기 직전(키보드 열림·닫힘)에 바닥을 보고 있었으면 최신 메시지를 그대로 따라가고,
      위쪽을 읽고 있었으면 scrollTop 을 그대로 지켜 옛날 메시지로 튀지 않게 합니다 */
function setupViewport() {
  const root = document.documentElement;
  root.classList.add('s12-app');
  const vv = window.visualViewport;

  /** 높이 변화 직후: 바닥을 보고 있던 창은 최신 위치로, 읽던 창은 원래 scrollTop 으로 */
  const pinAfterResize = (before) => {
    scrollStreams().forEach((st) => {
      const el = st.box();
      const b = before[st.key];
      if (!el || !b || !paneVisible(el)) return;
      const stt = scrollStateOf(st.key);
      if (b.near) {
        stt.near = true;
        stt.unseen = 0;
        el.scrollTop = latestTopOf(st.key, el, st.latest);
      } else {
        el.scrollTop = b.top;
      }
      if (st.key === 'main') S.nearBottom = stt.near;
      updateNewMsgBtn(st.key);
    });
  };

  const apply = () => {
    const raw = vv ? vv.height : window.innerHeight;
    const h = Math.max(240, Math.round(raw || window.innerHeight || 0));
    // iOS Safari 가 키보드 때문에 문서를 밀어 올린 경우 되돌립니다 (화면 튕김 방지)
    if (vv && vv.offsetTop > 1) window.scrollTo(0, 0);
    const prev = S.viewportH;
    if (prev === h) return;

    // --app-h 를 바꾸기 전(지금 화면) 기준으로 '바닥을 보고 있었는지'와 scrollTop 을 기억
    const before = {};
    scrollStreams().forEach((st) => {
      const el = st.box();
      if (!el || !paneVisible(el)) return;
      before[st.key] = { top: el.scrollTop, near: nearBottomOf(st.key, el, st.latest) };
    });

    S.viewportH = h;
    root.style.setProperty('--app-h', `${h}px`);

    if (Object.keys(before).length) {
      const pin = () => pinAfterResize(before);
      requestAnimationFrame(() => {
        pin();
        requestAnimationFrame(pin);
      });
      // iOS Safari 가 키보드 애니메이션 뒤 레이아웃을 늦게 맞추는 경우까지 한 번 더
      setTimeout(pin, 140);
    }
  };
  if (vv) {
    vv.addEventListener('resize', apply);
    vv.addEventListener('scroll', apply);
  }
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', () => setTimeout(apply, 150));
  apply();
}

function scheduleRender() {
  if (S.renderQueued) return;
  S.renderQueued = true;
  requestAnimationFrame(() => {
    S.renderQueued = false;
    render({ live: true });
  });
}

/** 지금 화면의 구조 키 — 역할·탭·채팅방·단계가 바뀌면 전체 다시 그리기 */
function viewKey() {
  if (!S.ready) return 'boot';
  if (!S.me) return `entry:${S.entry.step}`;
  const who =
    S.me.role === 'host' ? 'host' : S.me.role === 'audience' ? `aud:${S.me.aid || ''}` : `p:${S.me.pid || ''}`;
  if (S.chat) return `${who}:chat:${S.chat.kind}:${S.chat.pid || S.chat.roomId || ''}`;
  if (S.me.role === 'audience') return `${who}:watch:${S.watchTab}`;
  if (S.me.role === 'host') return `${who}:host:${S.hostTab}`;
  return `${who}:p:${S.tab}`;
}

/** 입력창을 지키면서 [data-live] 영역만 부분 갱신할 수 있는 화면인지 */
function isPatchableView() {
  if (!S.me) return false;
  if (S.chat) return true; // 1:1 채팅방(사회자·매칭방)
  if (S.me.role === 'audience') return true; // 응원단 창
  if (S.me.role === 'host') return S.hostTab === 'lounge' || S.hostTab === 'watch' || S.hostTab === 'ann';
  return S.tab === 'lounge';
}

/** 화면 안의 글자 입력칸에 포커스가 가 있는지 (한글 조합·iOS 포커스 튕김 보호용) */
function isTypingInScreen() {
  const a = document.activeElement;
  if (!a || !a.closest || !a.closest('#screen')) return false;
  if (a.isContentEditable) return true;
  const tag = a.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA';
}

/** 입력칸 id → S.drafts 키 (채팅 입력칸 + 공지 입력칸) */
function draftKeyOf(id) {
  if (id === 'loungeInput') return 'lounge';
  if (id === 'chatInput') return 'chat';
  if (id === 'watchInput') return 'watch';
  if (id === 'annInput') return 'ann';
  return null;
}

/** 채팅 입력창(라운지·1:1·응원단)인지 — Enter 전송 규칙을 적용할 입력칸 */
function isChatInputId(id) {
  return id === 'loungeInput' || id === 'chatInput' || id === 'watchInput';
}

/** 입력칸의 현재 값을 초안에 그대로 반영 (조합 중간값 포함) */
function readDraft(el) {
  const key = el && draftKeyOf(el.id);
  if (key) S.drafts[key] = el.value;
}

/** 입력창 값을 S.drafts 와 맞춥니다 (조합 중·조합 직후에는 절대 건드리지 않음) */
function syncDrafts() {
  if (S.composing) return;
  if (S.compGuardUntil && performance.now() < S.compGuardUntil) return;
  [
    ['loungeInput', S.drafts.lounge],
    ['chatInput', S.drafts.chat],
    ['watchInput', S.drafts.watch],
    ['annInput', S.drafts.ann],
  ].forEach(([id, draft]) => {
    const el = document.getElementById(id);
    if (!el) return;
    const v = draft || '';
    if (el.value === v) return;
    // 사용자가 지금 입력 중인 칸의 값은 입력칸이 주인 — 초안이 비었을 때(전송 직후)만 비워요
    if (el === document.activeElement) {
      if (v !== '') return;
      el.value = '';
      if (el.tagName === 'TEXTAREA') growChatInput(el);
      return;
    }
    el.value = v;
    if (el.tagName === 'TEXTAREA') growChatInput(el);
  });
}

/** 라운지·응원단 composer 위 답장 바·사진 미리보기·음성 녹음 바만 갈아끼웁니다 (입력창 textarea 는 그대로) */
function patchComposerExtras(screen) {
  const loungeForm = screen.querySelector('form.composer[data-form="lounge"]');
  if (loungeForm) {
    const reply = S.replyTo ? replyBar(S.replyTo) : '';
    const pending = S.me && S.me.role === 'host' ? safeImg(S.pendingImg) : '';
    const preview = pending ? composerPreview(pending) : '';
    patchComposerForm(loungeForm, reply + preview + voiceRecBar('lounge'));
  }
  const watchForm = screen.querySelector('form.composer[data-form="watch"]');
  if (watchForm) patchComposerForm(watchForm, S.replyWatch ? audienceReplyBar(S.replyWatch) : '');
  const chatForm = screen.querySelector('form.composer[data-form="chat"]');
  if (chatForm) patchComposerForm(chatForm, voiceRecBar('chat'));
}

/** composer 안 data-slot="extra" 조각(답장 바·사진 미리보기)만 교체 — 바뀐 게 없으면 DOM 그대로 */
function patchComposerForm(form, html) {
  const field = form.querySelector('.chat-input');
  if (!field) return;
  // 바뀐 게 없으면 DOM 을 그대로 둬요 (입력창 위쪽 레이아웃·포커스 흔들림 방지)
  if ((form.dataset.extrasSig || '') === html) return;
  form.dataset.extrasSig = html;
  form.querySelectorAll('[data-slot="extra"]').forEach((n) => n.remove());
  if (html) field.insertAdjacentHTML('beforebegin', html);
}

/**
 * 같은 화면 구조의 실시간 갱신: 화면 전체(입력창 DOM 포함)를 갈아끼우지 않고
 * [data-live] 표시가 붙은 메시지 목록·접속 수·공지 영역만 다시 그립니다.
 * → 모바일 한글 IME 조합 중에도 입력창이 유지되고, iOS Safari 뷰포트가 튀지 않아요.
 */
function patchScreen() {
  const screen = $('#screen');
  if (!screen) return false;
  const snap = captureScroll();
  prepareScrollHolds();
  let html = '';
  try {
    html = S.chat ? chatScreen() : mainScreen();
  } catch (err) {
    console.error('[12기] 부분 갱신 준비 실패', err);
    return false;
  }
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const regions = tpl.content.querySelectorAll('[data-live]');
  if (!regions.length) return false;

  regions.forEach((n) => {
    const key = n.getAttribute('data-live');
    const old = screen.querySelector(`[data-live="${key}"]`);
    if (old) replaceLiveRegion(old, n);
  });
  patchComposerExtras(screen);
  syncDrafts();

  // 따라 내려가거나 읽던 위치를 그대로 지킨 뒤 '새 메시지' 버튼 갱신
  settleScroll(snap);
  applyScrollAnchor();
  // 음성: 녹음 중 composer 표시·재생 중 말풍선 진행 바를 새 DOM 에 다시 맞춤
  applyVoiceComposerState(screen);
  syncVoiceUI();
  // 검색 하이라이트·열린 사진첩이 있으면 새 DOM 에 다시 맞춤
  markSearchHits();
  if (S.gallery.open) refreshGallery();
  return true;
}

/** 대조용 서명 — 말풍선은 메시지 id(+명단 세대)만, 나머지 노드는 HTML 그대로 */
function regionSig(n) {
  if (!n) return '';
  if (n.dataset && n.dataset.msgId) return `m:${n.dataset.msgId}:${n.dataset.bsig || ''}`;
  return `h:${n.outerHTML}`;
}

/** 템플릿 안 새 [data-live] 노드(nextParent)의 자식들을 기존 old 에 증분 반영한다.
 *  · 끝에 새 말풍선만 붙으면 기존 노드(사진 포함)는 그대로 두고 덧붙임
 *  · 창이 밀리면(맨 앞 오래된 말풍선이 빠지고 새 말풍선이 붙음) 앞의 것만 지우고 뒤에만 붙임
 *  · '이전 대화 더 보기'로 앞쪽에 끼워 넣으면 앞에만 추가
 *  맞지 않으면 false 를 돌려 호출부가 전체 교체한다. */
function diffRegionChildren(old, nextParent) {
  const isMore = (n) => !!(n && n.classList && n.classList.contains('load-more-row'));
  const curAll = Array.from(old.children);
  const nextAll = Array.from(nextParent.children);
  // 맨 앞 '더 보기 N건 남음' 행은 내용이 바뀌면 그 노드만 교체하고 말풍선 대조에서 뺸다
  const curMore = isMore(curAll[0]) ? curAll.shift() : null;
  const nextMore = isMore(nextAll[0]) ? nextAll.shift() : null;
  const cur = curAll;
  const next = nextAll;
  const curS = cur.map(regionSig);
  const nextS = next.map(regionSig);

  // 먼저 계획만 세우고(아직 next 노드를 소비하지 않음), 맞지 않으면 false → 호출부가 통째로 교체
  let plan = null;
  if (!cur.length) {
    plan = { type: 'append', from: 0 };
  } else if (!next.length) {
    plan = { type: 'clear' };
  } else {
    // cur 의 앞 d개를 버리고 나면 next 의 앞부분과 겹치는 가장 작은 d
    for (let cand = 0; cand < cur.length && !plan; cand += 1) {
      const overlap = Math.min(cur.length - cand, next.length);
      if (overlap <= 0) break;
      let ok = true;
      for (let i = 0; i < overlap; i += 1) {
        if (curS[cand + i] !== nextS[i]) {
          ok = false;
          break;
        }
      }
      if (ok) plan = { type: 'align', d: cand, kept: cur.length - cand };
    }
    // 앞쪽에 새 말풍선만 끼워 넣은 경우(이전 대화 더 보기): cur 이 next 의 꼬리와 같다
    if (!plan && next.length > cur.length) {
      const add = next.length - cur.length;
      let same = true;
      for (let i = 0; i < cur.length; i += 1) {
        if (curS[i] !== nextS[add + i]) {
          same = false;
          break;
        }
      }
      if (same) plan = { type: 'prepend', add };
    }
  }
  if (!plan) return false;

  // '더 보기' 행 반영
  if (nextMore) {
    if (curMore) {
      if (curMore.outerHTML !== nextMore.outerHTML) curMore.replaceWith(nextMore);
    } else {
      old.insertBefore(nextMore, old.firstChild);
    }
  } else if (curMore) {
    curMore.remove();
  }

  if (plan.type === 'append') {
    for (let i = plan.from; i < next.length; i += 1) old.appendChild(next[i]);
  } else if (plan.type === 'clear') {
    cur.forEach((n) => n.remove());
  } else if (plan.type === 'align') {
    for (let i = 0; i < plan.d; i += 1) cur[i].remove();
    if (plan.kept > next.length) {
      for (let i = next.length; i < plan.kept; i += 1) cur[plan.d + i].remove();
    } else {
      for (let i = plan.kept; i < next.length; i += 1) old.appendChild(next[i]);
    }
  } else if (plan.type === 'prepend') {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < plan.add; i += 1) frag.appendChild(next[i]);
    old.insertBefore(frag, cur[0]);
  }
  return true;
}

/**
 * [data-live] 영역 하나를 조심스럽게 갈아끼웁니다.
 * · 내용이 같으면 DOM 을 그대로 둬요 (불필요한 재배치·포커스 흔들림 방지)
 * · 말풍선 노드는 메시지 id 서명으로 대조해 바뀐 부분만 제자리에서 교체·추가·삭제
 *   → 사진 말풍선(base64 이미지)을 매번 다시 만들지 않아 재디코딩·스크롤 튐이 없어요
 */
function replaceLiveRegion(old, nextParent) {
  if (!old || !nextParent) return;
  if (old.childElementCount === nextParent.childElementCount) {
    let same = true;
    for (let i = 0; i < old.children.length; i += 1) {
      if (regionSig(old.children[i]) !== regionSig(nextParent.children[i])) {
        same = false;
        break;
      }
    }
    if (same) return;
  }
  try {
    if (diffRegionChildren(old, nextParent)) return;
  } catch (err) {
    console.warn('[12기] 영역 갱신 대조 실패', err);
  }
  old.innerHTML = nextParent.innerHTML;
}

function render(opts = {}) {
  const screen = $('#screen');
  if (!screen) return;
  try {
    document.body.classList.toggle('watching', !!(S.me && S.me.role === 'audience'));
  } catch (_) {}
  if (!S.ready) {
    screen.innerHTML = loadingScreen();
    S.lastKey = '';
    return;
  }

  // 🔐 12기: 보안 설정이 아직 안 됐거나 권한이 막혔을 때는 크래시 대신 안내 화면
  // (사회자 화면·사회자 로그인 중에는 안내 문구만 함께 보여 주고 화면은 그대로)
  const hostPath = S.entry.step === 'host' || (S.me && S.me.role === 'host');
  if (securityBlocked() && !hostPath) {
    screen.innerHTML = blockedScreen();
    S.lastKey = 'blocked';
    return;
  }

  const key = viewKey();

  // 화면 구조가 바뀌면(탭·방 이동 등) 검색 창·사진첩 같은 임시 레이어를 정리
  if (key !== S.lastKey) {
    resetSearchState();
    closeGallery();
    closeWatchProfile();
  }

  // 같은 구조가 유지되는 화면이면 입력창·composer DOM 을 지키고 부분 갱신
  if (S.me && key && key === S.lastKey && isPatchableView()) {
    if (patchScreen()) return;
  }

  // 부분 갱신이 안 되는 경우라도 지금 입력 중이면 화면 전체를 다시 그리지 않고 기다립니다
  // (한글 조합 중 screen.innerHTML 교체 = 조합 깨짐·오타·커서 튕김의 주범)
  if (key === S.lastKey && (S.composing || isTypingInScreen())) {
    S.pendingLive = true;
    return;
  }

  if (!S.me) {
    screen.innerHTML = entryScreen();
    S.lastKey = key;
    return;
  }

  const active = document.activeElement;
  const activeId = active && active.id ? active.id : null;
  let selStart = null;
  if (activeId) {
    try {
      selStart = active.selectionStart;
    } catch (_) {}
  }
  const prevMainEl = document.getElementById('scroll');
  const prevMainTop = prevMainEl ? prevMainEl.scrollTop : null;
  const snap = captureScroll();
  prepareScrollHolds();

  screen.innerHTML = S.chat ? chatScreen() : mainScreen();
  S.lastKey = key;
  bindChart();
  growChatInput(document.getElementById('loungeInput'));
  growChatInput(document.getElementById('chatInput'));
  growChatInput(document.getElementById('watchInput'));

  const hadMainIntent = Object.prototype.hasOwnProperty.call(S.scrollIntent, 'main');
  // 따라 내려가거나 읽던 위치를 그대로 지킨 뒤 '새 메시지' 버튼 갱신
  settleScroll(snap);
  // 메시지 창이 없는 화면(투표·1:1 목록·명단 등)은 전체를 다시 그려도 보던 스크롤 위치를 지킨다
  if (!hadMainIntent && prevMainTop != null && !scrollStreams().length) {
    const sc = document.getElementById('scroll');
    if (sc) sc.scrollTop = prevMainTop;
  }

  if (activeId) {
    const el = document.getElementById(activeId);
    if (el) {
      el.focus({ preventScroll: true });
      if (selStart != null && typeof el.setSelectionRange === 'function') {
        try {
          el.setSelectionRange(selStart, selStart);
        } catch (_) {}
      }
    }
  }
  applyScrollAnchor();
  applyVoiceComposerState(screen);
  syncVoiceUI();
  markSearchHits();
  if (S.search.open) mountSearchPanel();
  if (S.gallery.open) refreshGallery();
}

function loadingScreen() {
  return `<div class="loading">
    <div class="loading-heart">💘</div>
    <p>사랑의 스튜디오 12기 준비 중...</p>
  </div>`;
}

/* ---------------- 성별 컬러 도우미 ---------------- */

/** 참가자 id 옆 응원 구단 칩 — team 필드가 없으면 빈 문자열 */
function teamChipOf(pid) {
  if (!pid || pid === 'host') return '';
  const t = teamOf(pid);
  return t ? teamBadgeHtml(t) : '';
}

/** 닉네임 색 배지 (남자 하늘 · 여자 핑크 · 성별 모르면 중립색) + 응원 구단 칩 */
function nameBadge(pid, extra = '') {
  if (pid === 'host') return `<span class="badge host sm">🎤 사회자</span>`;
  if (!byId(pid)) return `<span class="badge age sex-none sm"><i class="age-dot"></i>알 수 없음</span>`;
  return `<span class="badge age ${sexClassOf(pid)} ${extra}"><i class="age-dot"></i>${esc(nameOf(pid))}</span>${teamChipOf(pid)}`;
}

/** 말풍선 위 이름 + 번호 */
function msgWho(pid) {
  if (pid === 'host') return `<span class="badge host sm">🎤 사회자</span>`;
  if (!byId(pid)) return `<span class="badge age sex-none sm"><i class="age-dot"></i>알 수 없음</span>`;
  return `<span class="msg-who">${nameBadge(pid, 'sm')}</span>`;
}

/** 밝은 바탕 위 평문 이름용 성별 색 */
function nameAge(pid, text) {
  const cls = sexClassOf(pid);
  return `<span class="name-age ${cls}">${esc(text)}</span>`;
}

/** 라운지·채팅 상단 성별 컬러 범례 (남자 하늘 · 여자 핑크 · 응원단은 중립색) */
function genderLegend(cls = '', withNeutral = false) {
  return `<div class="age-legend ${cls}" role="note" aria-label="성별 색상 안내">
    <span class="al-title">성별</span>
    <span class="badge age sex-m sm"><i class="age-dot"></i>남자</span>
    <span class="badge age sex-w sm"><i class="age-dot"></i>여자</span>
    ${withNeutral ? '<span class="badge age sex-none sm"><i class="age-dot"></i>응원단</span>' : ''}
    <span class="al-note">닉네임 색으로 성별을 알아봐요 · 남자 하늘 · 여자 핑크</span>
  </div>`;
}

/* ---------------- 입장 화면 ---------------- */

function entryScreen() {
  const e = S.entry;
  const modeBadge =
    S.mode === 'demo'
      ? `<span class="badge demo">체험 모드</span>`
      : `<span class="badge live">실시간 연결</span>`;

  if (e.step === 'recover') return recoverScreen(modeBadge);
  if (e.step === 'watch') return watchJoinScreen(modeBadge);
  if (e.step === 'host') return hostPinScreen();
  return startScreen(modeBadge);
}

function startScreen(modeBadge) {
  return `<div class="entry">
    <div class="hero-photo"><img src="assets/hero.jpg" alt="사랑의 스튜디오 무대"></div>
    <p class="entry-kicker">90년대 감성 소개팅 쇼 · <b>12기</b></p>
    <h1 class="logo">사랑의<br><em>스튜디오</em></h1>
    <p class="entry-sub">12기는 사회자 수락 후 보내드린 개인 링크로 입장해요<br>닉네임 옆 <b>색</b>으로 성별을 알아봐요</p>
    ${genderLegend()}
    <div class="lock-notice" role="note">
      <b>🔒 12기 입장 안내</b>
      <p>12기는 사회자 수락 후 받은 개인 입장 링크 또는 번호·PIN으로 입장해요 · 아직 신청 전이면 신청서를 먼저 작성해 주세요</p>
      <a class="btn primary block" href="apply/">📝 12기 신청서 쓰러 가기</a>
    </div>
    <div class="entry-card ticket">
      <button class="btn primary block" data-act="entry-go-recover">🎟 승인 코드 · 번호 + PIN으로 입장</button>
      <button class="btn ghost block" data-act="entry-go-watch">🍿 응원단으로 입장</button>
      <button class="btn ghost block" data-act="entry-go-host">🎤 사회자로 입장</button>
    </div>
    <p class="entry-foot">${modeBadge} <span>${
      ROSTER.length ? `지금 ${ROSTER.length}명 입장 중` : '실명·연락처는 남기지 않아요'
    }</span></p>
  </div>`;
}

function recoverScreen(modeBadge) {
  const e = S.entry;
  const r = e.recover;
  if (!r.pid && ROSTER.length) r.pid = ROSTER[0].id;
  const options = ROSTER.map(
    (p) =>
      `<option value="${esc(p.id)}" ${r.pid === p.id ? 'selected' : ''}>${esc(nameOf(p.id))} (${esc(ageLabelOf(p.id))})${teamOf(p.id) ? ` · ${esc(teamOf(p.id).label)}` : ''}</option>`
  ).join('');
  return `<div class="entry">
    <div class="entry-bar">
      <button class="icon-btn" data-act="entry-back" aria-label="뒤로">←</button>
      <h2>승인 코드로 입장</h2>
      <span class="spacer"></span>
    </div>
    <div class="lock-notice" role="note">
      <b>🔒 12기는 사회자 수락 후 입장해요</b>
      <p>12기는 사회자 수락 후 받은 개인 입장 링크 또는 번호·PIN으로 입장해요 · 아직 신청 전이면 신청서를 먼저 작성해 주세요</p>
      <a class="btn primary block" href="apply/">📝 12기 신청서 쓰러 가기</a>
    </div>
    <p class="pin-guide">사회자가 수락하면서 보낸 <b>개인 입장 링크</b>를 누르거나, <b>번호 + 재입장 PIN</b>으로 바로 들어와요<br><small>같은 기기·브라우저는 자동으로 기억해요</small></p>
    <form class="code-form ticket" data-form="code" novalidate>
      <label class="jf-label" for="codeInput">개인 초대 코드로 바로 입장 <small>링크가 안 열릴 때</small></label>
      <div class="code-row">
        <input id="codeInput" class="text-input" type="text" autocapitalize="off" autocomplete="off" placeholder="예: m3-4821" value="${esc(e.code || '')}">
        <button class="btn primary" type="submit">입장</button>
      </div>
    </form>
    <div class="or-sep"><span>또는 번호 + PIN으로</span></div>
    ${
      ROSTER.length
        ? `<form class="recover-form ticket" data-form="recover" novalidate>
            <div class="jf-row">
              <label class="jf-label" for="rWho">내 번호</label>
              <select id="rWho">${options}</select>
            </div>
            <div class="jf-row">
              <label class="jf-label" for="rPin">재입장 PIN</label>
              <input id="rPin" class="text-input pin-input" type="text" inputmode="numeric" maxlength="4" placeholder="••••" autocomplete="off" value="${esc(r.pin)}">
            </div>
            ${e.error ? `<p class="pin-error">${esc(e.error)}</p>` : ''}
            <button class="btn primary block" type="submit">💌 다시 입장하기</button>
          </form>`
        : `<div class="card center"><p class="muted">아직 수락된 참가자가 없어요.<br>신청서를 먼저 쓰고 사회자의 수락을 받아 주세요!</p></div>`
    }
    <p class="entry-foot">${modeBadge} <span>PIN을 잊었다면 사회자에게 알려 주세요</span></p>
  </div>`;
}

function watchJoinScreen(modeBadge) {
  const w = S.entry.watch;
  const key = ['20', '30', '40', '50'].includes(w.ageBand) ? w.ageBand : 'none';
  const curTeam = normalizeTeam(w.team);
  const pick = (bandKey, label) =>
    `<button type="button" class="age-pick ${key === bandKey ? 'on' : ''}" data-act="watch-age" data-band="${bandKey}" aria-pressed="${key === bandKey}">${esc(label)}</button>`;
  const sexCls = w.side === 'm' || w.side === 'w' ? sexClassFor(w.side) : 'sex-none';
  return `<div class="entry">
    <div class="entry-bar">
      <button class="icon-btn" data-act="entry-back" aria-label="뒤로">←</button>
      <h2>🍿 응원단 입장</h2>
      <span class="spacer"></span>
    </div>
    <div class="anon-notice entry-anon" role="note">
      <b>🕶 방청객은 익명으로 참여해요</b>
      <p>스레드 아이디는 <b>본인 확인용으로만</b> 받으며 채팅방엔 <b>절대 공개되지 않아요</b> · 원하는 <b>새 닉네임</b>으로 편하게 참여하세요</p>
    </div>
    <form class="join-form ticket" data-form="watch-join" novalidate>
      <div class="jf-row">
        <label class="jf-label" for="wHandle">스레드 아이디 <small>필수 · 비공개 (채팅방에 절대 안 보여요)</small></label>
        <input id="wHandle" class="text-input" type="text" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="31" placeholder="kimmalgug (앞에 @는 빼도 돼요)" value="${esc(w.handle)}">
      </div>
      <div class="jf-row">
        <span class="jf-label">성별 <small>필수 · 닉네임 색과 기본 닉네임에 쓰여요</small></span>
        <div class="seg">
          <button type="button" class="seg-btn ${w.side === 'm' ? 'on m' : ''}" data-act="watch-side" data-side="m">👨 남자</button>
          <button type="button" class="seg-btn ${w.side === 'w' ? 'on w' : ''}" data-act="watch-side" data-side="w">👩 여자</button>
        </div>
      </div>
      <div class="jf-row">
        <label class="jf-label" for="wNick">채팅방에 보일 새 닉네임 <small>선택 · 비우면 방청남 1 / 방청여 1</small></label>
        <input id="wNick" class="text-input" type="text" maxlength="10" placeholder="예: 옆집야구팬" autocomplete="off" value="${esc(w.nick)}">
      </div>
      <div class="jf-row">
        <span class="jf-label" id="wTeamLabel">응원 구단 <small>선택 · 닉네임 옆에 배지로 보여요</small></span>
        <div class="team-picks watch-team-picks" role="group" aria-labelledby="wTeamLabel">
          ${TEAMS.map(
            (t) =>
              `<button type="button" class="team-pick ${t.cls} ${curTeam === t.key ? 'on' : ''}" data-act="watch-team" data-team="${esc(t.key)}" aria-pressed="${curTeam === t.key}"><i class="team-dot" aria-hidden="true"></i>${esc(t.short || t.label)}</button>`
          ).join('')}
          <button type="button" class="team-pick team-none ${curTeam ? '' : 'on'}" data-act="watch-team" data-team="" aria-pressed="${curTeam ? 'false' : 'true'}">선택 안 함</button>
        </div>
      </div>
      <div class="jf-row">
        <span class="jf-label">나이대 <small>선택 · 안 골라도 돼요</small></span>
        <div class="age-picks watch-age-picks">
          ${AGE_BANDS.map((b) => pick(b.key, b.label)).join('')}
          ${pick('none', '비공개')}
        </div>
        <div class="jf-preview">
          <span class="muted">미리보기</span>
          <span class="badge age ${sexCls} sm"><i class="age-dot"></i>${esc(w.nick.trim() || (w.side === 'w' ? '방청여 1' : w.side === 'm' ? '방청남 1' : '공개 닉네임'))}</span>${curTeam ? teamBadgeHtml(curTeam) : ''}
          <span class="muted">· ${w.side === 'w' ? '여자 핑크' : w.side === 'm' ? '남자 하늘' : '성별을 골라 주세요'} · 스레드 아이디는 보이지 않아요</span>
        </div>
      </div>
      ${S.entry.error ? `<p class="pin-error">${esc(S.entry.error)}</p>` : ''}
      <button class="btn primary block" type="submit">🍿 응원단으로 입장</button>
    </form>
    <a class="link-btn" href="watch-apply/">📝 방청 신청서 쓰러 가기</a>
    <p class="entry-foot">${modeBadge} <span>응원단은 본채팅방에 글을 쓰거나 사랑의 작대기 투표를 할 수 없어요</span></p>
  </div>`;
}

function hostPinScreen() {
  const e = S.entry;
  const lockLeft = hostLockRemaining();
  const locked = lockLeft > 0;
  const errHtml = locked
    ? `<p class="pin-error">🔒 비밀번호를 ${HOST_MAX_FAILS}번 잘못 입력했어요. ${lockLeft}초 뒤에 다시 시도해 주세요</p>`
    : e.error
    ? `<p class="pin-error">${esc(e.error)}</p>`
    : '<p class="pin-error"></p>';

  // 2단계 — Firebase 사회자 계정(이메일/비밀번호) 확인
  if (e.hostStage === 'account') {
    const mail = (S.store && S.store.hostEmail) || '';
    return `<div class="entry">
      <div class="entry-bar">
        <button class="icon-btn" data-act="host-acct-back" aria-label="뒤로">←</button>
        <h2>사회자 확인</h2>
        <span class="spacer"></span>
      </div>
      <div class="lock-notice" role="note">
        <b>🔐 2단계 · 사회자 계정 잠금</b>
        <p>화면 비밀번호를 통과했어요 · 사회자 계정으로 로그인해야 신청서·스레드 아이디·투표를 볼 수 있어요</p>
      </div>
      <p class="pin-guide">12기 사회자 계정<br><b>${esc(mail)}</b></p>
      <form class="ticket" data-form="host-account" novalidate>
        <input id="hostAcctPw" class="text-input" type="password" name="hostAcctPw" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="사회자 계정 비밀번호" aria-label="사회자 계정 비밀번호" value="${esc(locked ? '' : e.hostAcctPw || '')}" ${locked || e.hostBusy ? 'disabled' : ''}>
        ${errHtml}
        <button class="btn primary block" type="submit" ${locked || e.hostBusy ? 'disabled' : ''}>${
          locked ? `🔒 ${lockLeft}초 후 다시 시도` : e.hostBusy ? '확인 중...' : '🔐 사회자 계정으로 잠금 해제'
        }</button>
      </form>
      <p class="entry-foot"><span>신청서·스레드 아이디·투표는 사회자 계정으로만 읽을 수 있어요</span></p>
    </div>`;
  }

  const blockedNote = securityBlocked()
    ? `<div class="lock-notice" role="note"><b>🔐 Firebase 보안 설정을 확인해 주세요</b><p>${esc(
        securityBlockedText() || 'Firebase Authentication(익명·이메일/비밀번호)과 보안 규칙(Rules) 게시가 필요해요'
      )}</p></div>`
    : '';
  return `<div class="entry">
    <div class="entry-bar">
      <button class="icon-btn" data-act="entry-back" aria-label="뒤로">←</button>
      <h2>사회자</h2>
      <span class="spacer"></span>
    </div>
    <p class="pin-guide">사랑의 스튜디오 ${esc(SEASON_LABEL)} · 사회자 비밀번호를 입력해 주세요</p>
    ${blockedNote}
    <form class="ticket" data-form="host-pin" novalidate>
      <input id="hostPinInput" class="text-input" type="password" name="hostPin" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="사회자 비밀번호" aria-label="사회자 비밀번호" value="${esc(locked ? '' : e.hostPw || '')}" ${locked ? 'disabled' : ''}>
      ${errHtml}
      <button class="btn primary block" type="submit" ${locked ? 'disabled' : ''}>${
        locked ? `🔒 ${lockLeft}초 후 다시 시도` : '🎤 사회자로 입장'
      }</button>
    </form>
    <p class="entry-foot"><span>사회자는 화면 비밀번호 → 사회자 계정 순서로 두 번 확인해요</span></p>
  </div>`;
}

/** 🔐 12기 보안 안내 화면 — Firebase Authentication·Rules 가 아직 준비 안 됐을 때 (크래시 대신 안내) */
function blockedScreen() {
  const detail = securityBlockedText();
  return `<div class="entry">
    <div class="hero-photo"><img src="assets/hero.jpg" alt="사랑의 스튜디오 무대"></div>
    <p class="entry-kicker">사랑의 스튜디오 · <b>12기</b></p>
    <h1 class="logo">🔐 <em>12기 보안 잠금</em></h1>
    <div class="lock-notice" role="note">
      <b>🔐 12기 보안 설정이 아직 끝나지 않았어요</b>
      <p>12기부터는 개인정보(스레드 아이디·PIN·투표·1:1 대화) 보호를 위해 <b>Firebase Authentication</b> 과 <b>보안 규칙(Rules)</b> 이 켜져야 열려요.</p>
      <p>사회자가 Firebase 콘솔에서 설정을 마치면 바로 열립니다.</p>
    </div>
    ${detail ? `<p class="pin-guide"><small>${esc(detail)}</small></p>` : ''}
    <div class="entry-card ticket">
      <button class="btn primary block" data-act="retry-security">🔄 다시 확인</button>
      <button class="btn ghost block" data-act="entry-go-host">🎤 사회자로 설정 확인</button>
    </div>
    <p class="entry-foot"><span>${
      S.mode === 'demo' ? '체험 모드' : '실시간 연결 · 보안 잠금 대기'
    }</span></p>
  </div>`;
}

/* ---------------- 메인 화면 ---------------- */

function mainScreen() {
  if (S.me.role === 'audience') return audienceScreen();
  const isHost = S.me.role === 'host';
  const roomsN = isHost ? 0 : myRooms().length;
  const unreadN = isHost ? 0 : totalUnread();
  // 채팅 입력창(composer)은 스크롤 영역(#scroll) 밖의 고정 푸터 flex 자식으로 둡니다.
  // → iOS Safari 키보드가 올라와 화면(--app-h)이 줄어도 탭 바 바로 위에 항상 보여요
  //   (스크롤 영역 안 sticky 는 iOS Safari에서 말풍선 아래로 밀려 사라졌어요)
  const watchTab = isHost && S.hostTab === 'watch';
  const loungeTab = isHost ? S.hostTab === 'lounge' : S.tab === 'lounge';
  const footer = watchTab
    ? audienceComposer('사회자로 응원단 창에 말 걸기', 'watchInput', 'cheer-composer footer-composer')
    : loungeTab
    ? composer('lounge', isHost ? '사회자로 라운지에 말 걸기' : '라운지에 인사해 보세요', 'loungeInput', {
        maxLen: LOUNGE_MAX,
        multiline: true,
        photo: isHost,
        voice: true,
        cls: 'footer-composer',
      })
    : '';
  return `
    <header class="topbar">
      <div class="brand"><span class="brand-mark">💘</span><span class="brand-name">사랑의 스튜디오</span><span class="season-chip">🎉 ${esc(SEASON_LABEL)}</span></div>
      ${
        isHost
          ? `<span class="badge host">🎤 사회자</span>`
          : `<span class="topbar-me">${nameBadge(S.me.pid, 'sm')}<span class="topbar-dm-slot" data-live="topbar-dm"><button class="topbar-dm ${unreadN ? 'has-unread' : ''}" type="button" data-act="tab" data-tab="dm" aria-label="1:1 열린 방 ${roomsN}개, 안 읽은 메시지 ${unreadN}개">💌 ${roomsN}${unreadN ? `<i>${unreadN}</i>` : ''}</button></span></span>`
      }
    </header>
    <div class="stage" data-live="stage">${stageHTML()}</div>
    ${!isHost && S.me.role === 'participant' && S.tab !== 'vote' ? `<div class="vote-banner-slot" data-live="vote-banner">${voteRoundBanner()}</div>` : ''}
    <main class="scroll${watchTab ? ' cheer-scroll' : ''}" id="scroll">${isHost ? hostView() : participantView()}</main>
    ${footer}
    ${newMsgDock('main')}
    ${tabbar()}
  `;
}

/** 단계 표시줄 + 공지 티커 (부분 갱신 때도 이 조각만 다시 그림) */
function stageHTML() {
  const r = roundByIdSafe(S.data.status.round);
  return `
      <div class="stage-row">
        <span class="stage-step">${r.step ? `STEP ${r.step}` : 'READY'}</span>
        <span class="stage-label">${esc(r.label)}</span>
        <span class="stage-live"><i></i>${S.mode === 'demo' ? '체험' : 'LIVE'}</span>
      </div>
      ${tickerHTML()}`;
}

function roundByIdSafe(id) {
  return ROUNDS.find((r) => r.id === id) || ROUNDS[0];
}

/* ---------------- 작대기 투표 안내 배너 · 빨간 점 (12기 신규) ----------------
   · status.round 가 r2(첫인상)·r3(최종)이고 내가 아직 그 라운드 투표를 안 냈을 때만 보여요
     (r2 = votes[me].first 없음 · r3 = votes[me].final 없음)
   · 배너는 라운드별 ✕ 로 닫을 수 있고, 빨간 점은 실제로 투표를 내야 사라져요 */
const VOTE_BANNER_DISMISS_KEY = 'ls.s12.voteBannerDismiss';

function voteBannerDismissed() {
  try {
    const v = JSON.parse(localStorage.getItem(VOTE_BANNER_DISMISS_KEY) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch (_) {
    return {};
  }
}

/** 지금 내가 작대기 투표를 아직 안 낸 라운드 ('r2' | 'r3') — 아니면 null */
function votePendingRound() {
  if (!S.me || S.me.role !== 'participant') return null;
  const round = String((S.data.status && S.data.status.round) || '');
  if (round !== 'r2' && round !== 'r3') return null;
  const r = roundByIdSafe(round);
  if (!r.votingOpen || r.revealed) return null;
  const raw = S.data.myVote || ((S.data.votes || {})[S.me.pid]) || null;
  const v = normalizeVote(raw);
  const done = round === 'r2' ? !!v.first : !!v.final;
  return done ? null : round;
}

/** 1:1 채팅방·라운지 상단의 투표 시작 알림 배너 — 투표를 냈거나 ✕ 로 닫으면 안 보여요 */
function voteRoundBanner() {
  const round = votePendingRound();
  if (!round) return '';
  if (voteBannerDismissed()[round]) return '';
  const first = round === 'r2';
  const title = first ? '📢 첫인상 작대기 투표가 시작됐어요!' : '📢 최종 작대기 투표가 시작됐어요!';
  const sub = first ? '1지망·2지망을 지금 골라 주세요' : '최종 선택 딱 1명을 지금 골라 주세요';
  return `<div class="vote-banner${first ? ' is-r2' : ' is-r3'}" role="status" data-vote-banner="${round}">
    <div class="vote-banner-top">
      <b class="vote-banner-title">${title}</b>
      <button class="vote-banner-x" type="button" data-act="dismiss-vote-banner" data-round="${round}" aria-label="알림 닫기">✕</button>
    </div>
    <div class="vote-banner-bottom">
      <span class="vote-banner-sub">${sub}</span>
      <button class="vote-banner-go" type="button" data-act="tab" data-tab="vote">작대기 하러 가기 →</button>
    </div>
  </div>`;
}

function dismissVoteBanner(round) {
  if (round !== 'r2' && round !== 'r3') return;
  const cur = voteBannerDismissed();
  cur[round] = true;
  try {
    localStorage.setItem(VOTE_BANNER_DISMISS_KEY, JSON.stringify(cur));
  } catch (_) {}
  render();
}

function tickerLine(text) {
  const first =
    String(text || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length) || '';
  return first.length > 70 ? `${first.slice(0, 70)}…` : first;
}

function tickerHTML() {
  const anns = sortedAnnouncements();
  if (!anns.length) return '';
  return `<div class="ticker"><span class="ticker-badge">📢</span><span class="ticker-track"><span class="ticker-text">${esc(
    tickerLine(anns[0].text)
  )}</span></span></div>`;
}

function tabbar() {
  const isHost = S.me.role === 'host';
  const pendingApps = isHost ? pendingApplications().length : 0;
  const items = isHost
    ? [
        ['control', '🎬', '진행'],
        ['lounge', '💬', '라운지'],
        ['watch', '🍿', '응원단'],
        ['roster', '🧑‍🤝‍🧑', '명단'],
        ['apply', '📝', '신청서'],
        ['vote', '💘', '투표'],
        ['ann', '📢', '방송'],
      ]
    : [
        ['lounge', '💬', '라운지'],
        ['vote', '💘', '작대기'],
        ['dm', '💌', '1:1'],
        ['my', '👤', 'MY'],
      ];
  const current = isHost ? S.hostTab : S.tab;
  const roomsN = isHost ? 0 : myRooms().length;
  const unreadN = isHost ? 0 : totalUnread();
  const votePending = !isHost && !!votePendingRound();
  return `<nav class="tabs" data-live="tabbar">
    ${items
      .map(
        ([id, icon, label]) =>
          `<button class="tab ${current === id ? 'on' : ''} ${id === 'dm' && unreadN ? 'has-unread' : ''}${id === 'vote' && votePending ? ' vote-pending' : ''}" data-act="${isHost ? 'host-tab' : 'tab'}" data-tab="${id}">
            <span class="tab-icon">${icon}</span><span class="tab-label">${esc(label)}${id === 'apply' && pendingApps ? `<i class="tab-count">${pendingApps}</i>` : ''}${id === 'dm' && roomsN ? `<i class="tab-count room-count">${roomsN}</i>` : ''}${id === 'dm' && unreadN ? `<i class="tab-count unread">${unreadN}</i>` : ''}</span>${id === 'vote' && votePending ? '<i class="tab-dot" role="img" aria-label="작대기 투표 전"></i>' : ''}
          </button>`
      )
      .join('')}
  </nav>`;
}

/* ---------------- 정렬 도우미 ---------------- */

/** 라운지 전체 대화 (시간순) — 화면에는 최근 일부만 보여 주고 '더 보기'로 펼칩니다 */
function loungeAll() {
  return Object.entries(S.data.lounge || {})
    .map(([id, m]) => ({ ...m, id }))
    .sort((a, b) => (a.at || 0) - (b.at || 0));
}

/** 전체 목록에서 최근 limit건과 접혀 있는(더 남은) 건수 */
function pagedMessages(all, limit) {
  const shown = Math.max(PAGE_SIZE, Number(limit) || PAGE_SIZE);
  const cut = Math.max(0, all.length - shown);
  return { msgs: all.slice(cut), remain: cut, total: all.length };
}

/** 지금 그릴 라운지 창 — 위로 올려 읽는 중에는 120건 창이 밀리지 않게 hold 만큼 더 그린다 */
function loungeWindow() {
  return pagedMessages(loungeAll(), S.loungeLimit + (S.loungeHold || 0));
}

/** 지금 그릴 응원단 대화 창 — 위로 올려 읽는 중에는 hold 만큼 더 그린다 */
function audienceWindow() {
  return pagedMessages(audienceChatAll(), S.audLimit + (S.audHold || 0));
}

function sortedLounge() {
  return loungeWindow().msgs;
}

/** 라운지 상단의 컴팩트 도구 버튼 2개 — 🔍 대화 검색 · 🖼️ 사진첩 (접이식/모달이라 평소엔 아이콘만) */
function loungeToolsHTML() {
  return `<span class="mini-tools">
    <button class="mini-tool-btn" type="button" data-act="open-search" aria-label="대화 검색" title="대화 검색">🔍</button>
    <button class="mini-tool-btn" type="button" data-act="open-gallery" aria-label="라운지 사진첩" title="라운지 사진첩">🖼️</button>
  </span>`;
}

/** '이전 대화 더 보기' 버튼 — 남은 대화가 있을 때만 맨 위에 보여요 */
function loadMoreButton(remain, kind) {
  if (remain <= 0) return '';
  return `<div class="load-more-row"><button type="button" class="load-more-btn" data-act="load-more" data-kind="${kind}">↑ 이전 대화 더 보기 <b>${remain}건 남음</b></button></div>`;
}

function sortedAnnouncements() {
  return Object.entries(S.data.announcements || {})
    .map(([id, a]) => ({ ...a, id }))
    .sort((a, b) => (b.at || 0) - (a.at || 0));
}

function onlineCount() {
  const now = Date.now();
  return Object.entries(S.data.presence || {}).filter(
    ([pid, p]) => pid !== 'host' && byId(pid) && p && now - (p.at || 0) < 90000
  ).length;
}

function isOnline(pid) {
  const p = S.data.presence && S.data.presence[pid];
  return !!(p && Date.now() - (p.at || 0) < 90000);
}

function onlineSignature() {
  return Object.entries(S.data.presence || {})
    .filter(([pid, p]) => pid !== 'host' && byId(pid) && p && Date.now() - (p.at || 0) < 90000)
    .map(([pid]) => pid)
    .sort()
    .join(',');
}

function threadList(pid) {
  return Object.entries(pid ? S.data.dmAll[pid] || {} : {})
    .map(([id, m]) => ({ ...m, id }))
    .sort((a, b) => (a.at || 0) - (b.at || 0));
}

function myThread() {
  return Object.entries(S.data.dmMine || {})
    .map(([id, m]) => ({ ...m, id }))
    .sort((a, b) => (a.at || 0) - (b.at || 0));
}

/** 내게 열린 1:1 매칭방 전부 (동시에 여러 방이 열릴 수 있어요) */
function myRooms() {
  if (!S.me || S.me.role !== 'participant') return [];
  const rooms = S.data.rooms || {};
  return Object.entries(rooms)
    .filter(([, v]) => v && (v.a === S.me.pid || v.b === S.me.pid))
    .map(([roomId, v]) => ({ roomId, ...v, partner: v.a === S.me.pid ? v.b : v.a }))
    .sort((a, b) => (b.at || 0) - (a.at || 0));
}

function myRoom() {
  return myRooms()[0] || null;
}

/** 방 하나의 안 읽은 메시지 수 (상대가 보낸 것 중 마지막으로 확인한 시각 이후) */
function roomUnreadCount(roomId) {
  if (!S.me || S.me.role !== 'participant') return 0;
  const fromAll = (S.data.roomChats && S.data.roomChats[roomId]) || null;
  const live = S.chat && S.chat.kind === 'room' && S.chat.roomId === roomId ? S.data.roomChat : null;
  const msgs = live || fromAll || {};
  const mineRead = (S.roomRead && S.roomRead[S.me.pid]) || {};
  const last = Number(mineRead[roomId]) || 0;
  return Object.values(msgs).filter((m) => m && m.from && m.from !== S.me.pid && (m.at || 0) > last).length;
}

function totalUnread() {
  return myRooms().reduce((n, r) => n + roomUnreadCount(r.roomId), 0);
}

function roomLastMsg(roomId) {
  const all = S.data.roomChats || {};
  const live = S.chat && S.chat.kind === 'room' && S.chat.roomId === roomId ? S.data.roomChat : null;
  const msgs = Object.entries(live || all[roomId] || {})
    .map(([id, m]) => ({ ...m, id }))
    .sort((a, b) => (a.at || 0) - (b.at || 0));
  return msgs[msgs.length - 1] || null;
}

/** 그 방을 지금 확인했어요 — 안 읽음 배지가 사라지게 저장 */
function markRoomRead(roomId) {
  if (!roomId || !S.me || S.me.role !== 'participant') return;
  const all = S.data.roomChats || {};
  const live = S.chat && S.chat.kind === 'room' && S.chat.roomId === roomId ? S.data.roomChat : null;
  const msgs = live || all[roomId] || {};
  let maxAt = 0;
  Object.values(msgs).forEach((m) => {
    if (m && (m.at || 0) > maxAt) maxAt = Number(m.at) || 0;
  });
  const stamp = Math.max(Date.now(), maxAt);
  const mineRead = (S.roomRead && S.roomRead[S.me.pid]) || {};
  if (Number(mineRead[roomId]) === stamp) return;
  S.roomRead = { ...(S.roomRead || {}), [S.me.pid]: { ...mineRead, [roomId]: stamp } };
  saveRoomRead();
}

/* ---------------- 응원단(방청객) 창 ----------------
   응원단 대화는 studio_s12/audience/chat 에만 저장합니다.
   본채팅방(lounge)·투표(votes)·명단(participants)과 완전히 분리돼 있고,
   응원단은 본채팅방에 글을 쓰거나 투표할 수 없어요(읽기 전용).
   · 데스크톱(넓은 화면) : 왼쪽 본채팅방(읽기) | 오른쪽 🍿 응원단 창(채팅) 2단
   · 모바일(좁은 화면) : 위쪽 탭(본채팅방 | 🍿 응원단 창)으로 전환 */

/** 응원단 대화 전체 (시간순) */
function audienceChatAll() {
  return Object.entries(S.data.audienceChat || {})
    .map(([id, m]) => ({ ...m, id }))
    .filter((m) => m && typeof m === 'object' && m.text)
    .sort((a, b) => (a.at || 0) - (b.at || 0));
}

function sortedAudienceChat() {
  return audienceWindow().msgs;
}

/** 응원단 색 — 성별(side)이 있으면 같은 규칙(남 하늘·여 핑크), 없으면 중립색 */
function audienceSexClass(side) {
  return sexClassFor(side === 'm' || side === 'w' ? side : '');
}

/** 응원단 메시지 → 응원 구단 key.  aid→팀 맵(최신) → 메시지의 team 스냅샷 → 없으면 '' */
function audienceTeamKey(m) {
  if (!m || m.from === 'host') return '';
  const aid = m.from || '';
  const teams = S.data.audienceTeams || {};
  const has = !!aid && Object.prototype.hasOwnProperty.call(teams, aid);
  return normalizeTeam(has ? teams[aid] : m.team);
}

/** 응원단 닉네임 배지 (+ 닉네임 오른쪽 응원 구단 칩). 구단이 없는 기존 메시지는 칩 없이 그대로 보여요 */
function audienceBadge(m, extra = 'sm') {
  if (m.from === 'host') return `<span class="badge host ${extra}">🎤 사회자</span>`;
  const team = audienceTeamKey(m);
  const badge = `<span class="badge age ${audienceSexClass(m.side)} ${extra}"><i class="age-dot"></i>${esc(m.nick || '응원단')}</span>`;
  return team ? `<span class="msg-who">${badge}${teamBadgeHtml(team)}</span>` : badge;
}

/** 상단 내 응원단 배지 (+ 내 응원 구단 칩) */
function audienceSelfBadge() {
  const team = normalizeTeam(S.me.team);
  const badge = `<span class="badge age ${audienceSexClass(S.me.side)} sm"><i class="age-dot"></i>${esc(S.me.nick)}</span>`;
  return team ? `${badge}${teamBadgeHtml(team)}` : badge;
}

function audienceBubble(m) {
  return memoBubble('A', m, audienceBubbleRaw);
}

/** 응원단 말풍선 HTML — 메시지 내용은 바뀌지 않으므로 id 별로 한 번 만든 HTML 을 재사용 */
function audienceBubbleRaw(m) {
  const isHost = m.from === 'host';
  const mine = (S.me.role === 'host' && isHost) || (S.me.role === 'audience' && m.from === S.me.aid);
  // 답장(지정 댓글) — replyTo 가 없는 기존 메시지도 그대로 잘 그려져요
  const quote = m.replyTo ? watchReplyQuote(m.replyTo) : '';
  const who = audienceSenderName(m);
  return `<div class="msg ${mine ? 'mine' : ''} ${isHost ? 'from-host' : ''}" data-msg-id="${esc(m.id || '')}" data-bsig="${S.rosterTick || 0}-${S.audTeamTick || 0}">
    <div class="msg-head">${audienceBadge(m)}</div>
    ${quote}
    <div class="msg-body">${esc(m.text)}</div>
    <div class="msg-foot">
      <button class="reply-btn" type="button" data-act="reply-watch" data-id="${esc(m.id || '')}" aria-label="${esc(who)}에게 답장">↩ 답장</button>
      <span class="msg-time">${fmtTime(m.at)}</span>
    </div>
  </div>`;
}

/** 응원단 메시지 작성자 표시 이름 — 사회자는 '사회자', 응원단은 공개 닉네임 */
function audienceSenderName(m) {
  if (!m) return '응원단';
  if (m.from === 'host') return '사회자';
  return m.nick || '응원단';
}

/** 응원단 창 말풍선 위 인용 블록 — 탭하면 원본 응원단 메시지로 이동 */
function watchReplyQuote(rq) {
  const who = rq.from === 'host' ? '🎤 사회자' : rq.sender || '응원단';
  const target = rq.id ? ` data-target="${esc(rq.id)}"` : '';
  return `<button class="msg-quote watch-quote" type="button" data-act="jump-msg"${target} aria-label="${esc(who)}의 원래 메시지 보기">
    <span class="rq-who">↳ ${esc(who)}</span>
    <span class="rq-text">${esc(rq.text || '메시지')}</span>
  </button>`;
}

/** 응원단 입력창 위 답장 대상 취소 바 — "↩ 누구에게 답장: 원문…" (연민트) */
function audienceReplyBar(reply) {
  const who = reply.from === 'host' ? '🎤 사회자' : reply.sender || '응원단';
  return `<div class="composer-reply watch-reply" data-slot="extra">
    <span class="cr-icon" aria-hidden="true">↩</span>
    <div class="cr-meta">
      <b>${esc(who)}에게 답장</b>
      <span>${esc(reply.text || '메시지')}</span>
    </div>
    <button class="preview-x" type="button" data-act="cancel-reply-watch" aria-label="답장 취소">✕</button>
  </div>`;
}

/** 모바일 브라우저 자동완성·자동대문자·맞춤법 보정을 꺼서 한글 입력을 방해하지 않게
 *  enterkeyhint="enter" — 모바일 키보드의 Enter 키가 '전송'이 아니라 '줄바꿈'으로 보이게 */
const CHAT_INPUT_ATTRS =
  'autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="enter" data-form-type="other" data-lpignore="true" aria-autocomplete="none"';

function audienceComposer(placeholder, inputId = 'watchInput', cls = '') {
  const reply = S.replyWatch ? audienceReplyBar(S.replyWatch) : '';
  return `<form class="composer watch-composer ${cls}" data-form="watch" data-extras-sig="${esc(reply)}">
    ${reply}
    <textarea id="${inputId}" name="text" class="chat-input chat-input-multi" rows="1" maxlength="${MAX_MSG}"
      placeholder="${esc(placeholder)}" ${CHAT_INPUT_ATTRS}>${esc(S.drafts.watch || '')}</textarea>
    <button class="send" type="submit" aria-label="보내기">↑</button>
  </form>`;
}

/** 🍿 응원단 전용방 상단 안내 박스 — 기본은 한 줄 요약(접힘), 누르면 기존 안내·성별 범례를 펼쳐요 */
function watchAudienceHead(audCount) {
  const open = !!S.watchInfoOpen;
  const toggle = `<button class="watch-info-toggle" type="button" data-act="toggle-watch-info" aria-expanded="${open}" aria-controls="watchAudInfo">${open ? '접기 ▴' : '안내 ▾'}</button>`;
  if (!open) {
    return `<div class="watch-info-summary">
      <span class="wis-text">🍿 응원단 창 · <span class="wis-count">${audCount}개</span></span>
      <span class="head-right">${loungeToolsHTML()}${toggle}</span>
    </div>`;
  }
  return `<div class="watch-info-body" id="watchAudInfo">
    <div class="room-kind-row">
      <span class="room-kind-badge cheer">🍿 응원단 전용방</span>
      <span class="room-kind-sub">연한 민트 · 응원단끼리만</span>
      ${toggle}
    </div>
    <div class="section-head lounge-head"><h2>🍿 응원단 창</h2><span class="head-right"><span class="muted">${audCount}개</span>${loungeToolsHTML()}</span></div>
    <p class="pane-note">응원단끼리 편하게 수다 떠는 곳 · 스레드 아이디는 공개되지 않고 <b>닉네임만</b> 보여요</p>
    ${genderLegend('', true)}
  </div>`;
}

/** 📺 선수단 본채팅방(읽기 전용) 탭 상단 안내·성별 범례 — 기본은 한 줄 요약(접힘) */
function watchLoungeInfo() {
  const open = !!S.watchLoungeInfoOpen;
  const toggle = `<button class="watch-info-toggle lounge" type="button" data-act="toggle-watch-lounge-info" aria-expanded="${open}" aria-controls="watchLoungeInfo">${open ? '접기 ▴' : '안내 ▾'}</button>`;
  if (!open) {
    return `<div class="watch-info-summary lounge-summary">
      <span class="wis-text">👀 응원단은 읽기만 해요 · 성별 색 안내</span>
      ${toggle}
    </div>`;
  }
  return `<div class="watch-info-body" id="watchLoungeInfo">
    <div class="watch-info-summary lounge-summary">
      <span class="wis-text">👀 읽기 전용 안내 · 성별 색</span>
      ${toggle}
    </div>
    <p class="pane-note">👀 응원단은 읽기만 해요 · 선수단 본채팅방에 글을 쓰거나 투표할 수 없어요</p>
    ${genderLegend()}
  </div>`;
}

function audienceScreen() {
  const lounge = loungeWindow();
  const msgs = lounge.msgs;
  const anns = sortedAnnouncements();
  const aud = audienceWindow();
  const audMsgs = aud.msgs;
  return `
    <header class="topbar">
      <div class="brand"><span class="brand-mark">💘</span><span class="brand-name">사랑의 스튜디오</span><span class="season-chip">🎉 ${esc(SEASON_LABEL)}</span></div>
      <span class="watch-me" data-live="watch-me">
        <button class="watch-me-btn" type="button" data-act="open-watch-profile" aria-label="내 응원 프로필 · 응원팀 설정" title="내 응원 프로필 · 응원팀 설정">
          ${audienceSelfBadge()}
          ${normalizeTeam(S.me.team) ? '' : '<span class="team-chip team-none team-chip-edit"><i class="team-dot" aria-hidden="true"></i>팀 설정</span>'}
        </button>
        <span class="watch-tag">🍿 응원단</span>
        <button class="icon-btn sm" data-act="logout" aria-label="응원단 나가기">✕</button>
      </span>
    </header>
    <div class="stage" data-live="stage">${stageHTML()}</div>
    <div class="watch-tabs" role="tablist" aria-label="응원단 화면 전환">
      <button class="watch-tab tab-lounge ${S.watchTab === 'lounge' ? 'on' : ''}" data-act="watch-tab" data-tab="lounge" role="tab">📺 선수단 본채팅방 <small>읽기 전용</small></button>
      <button class="watch-tab tab-audience ${S.watchTab === 'audience' ? 'on' : ''}" data-act="watch-tab" data-tab="audience" role="tab">🍿 응원단 전용방</button>
    </div>
    <main class="scroll watch-scroll" id="scroll">
      <div class="watch-cols">
        <section class="watch-pane pane-lounge ${S.watchTab === 'lounge' ? 'active' : ''}" aria-label="선수단 본채팅방 읽기 전용">
          <div class="pane-head">
            <div class="room-kind-row"><span class="room-kind-badge lounge">📺 선수단 본채팅방</span><span class="room-kind-sub">읽기 전용</span></div>
            <div class="section-head lounge-head"><h2>전체 라운지</h2><span class="head-right"><span class="muted" data-live="watch-online">${onlineCount()}/${ROSTER.length} 접속</span>${loungeToolsHTML()}</span></div>
            <div data-live="watch-lounge-info">${watchLoungeInfo()}</div>
          </div>
          <div class="pane-msgs" data-pane-msgs="lounge" data-live="aud-lounge-msgs">
            ${loadMoreButton(lounge.remain, 'lounge')}
            ${anns.length ? annStack(anns) : ''}
            ${msgs.length ? msgs.map((m) => msgBubble(m)).join('') : emptyState('아직 인사가 없어요', '참가자들이 인사를 남기면 여기에 바로 보여요')}</div>
          ${newMsgDock('lounge')}
        </section>
        <section class="watch-pane pane-audience ${S.watchTab === 'audience' ? 'active' : ''}" aria-label="응원단 전용방">
          <div class="pane-head pane-head-watch">
            <div data-live="watch-aud-head">${watchAudienceHead(audMsgs.length)}</div>
          </div>
          <div class="pane-msgs" data-pane-msgs="audience" data-live="aud-pane-msgs">
            ${loadMoreButton(aud.remain, 'audience')}
            ${audMsgs.length ? audMsgs.map((m) => audienceBubble(m)).join('') : emptyState('아직 응원단 인사가 없어요', '첫 인사를 남겨 보세요 🍿')}</div>
          ${newMsgDock('audience')}
          ${audienceComposer('응원단 창에 한마디 남겨 보세요')}
        </section>
      </div>
    </main>
  `;
}

function sortedAudienceApps() {
  return Object.entries(S.data.audienceApps || {})
    .map(([id, a]) => ({ ...a, id }))
    .filter((a) => a && (a.handle || a.name))
    .sort((a, b) => (b.at || 0) - (a.at || 0));
}

function audienceAppRow(a) {
  const isNone = !['20', '30', '40', '50'].includes(String(a.ageBand));
  const label = isNone ? '비공개' : ageLabelForBand(String(a.ageBand));
  // 새 신청서는 스레드 아이디(handle) + 성별(side), 예전 신청서는 name 뿐일 수 있어요
  const handle = String(a.handle || a.name || '').replace(/^@+/, '');
  const shown = a.handle ? `@${handle}` : handle;
  const side = a.side === 'm' || a.side === 'w' ? a.side : '';
  // 색은 성별 기준(남 하늘·여 핑크), 성별이 없는 옛 신청서는 중립색
  const cls = side ? sexClassFor(side) : 'sex-none';
  return `<div class="watch-app-row">
    <div class="watch-app-top">
      <span class="badge age ${cls} sm"><i class="age-dot"></i>${esc(shown)}</span>
      ${side ? `<span class="badge ${side} sm">${side === 'w' ? '여자' : '남자'}</span>` : ''}
      ${a.nick ? `<span class="watch-app-nick">채팅 닉네임 <b>${esc(a.nick)}</b></span>` : ''}
      ${a.team ? teamBadgeHtml(a.team) : ''}
      <span class="watch-app-age">${esc(label)}</span>
      <span class="watch-app-when">${agoLabel(a.at)}</span>
    </div>
    <p class="watch-app-private">🔒 @${esc(handle)} 는 사회자만 보는 비공개 스레드 아이디예요</p>
    ${a.cheer ? `<p class="watch-app-cheer">${esc(a.cheer)}</p>` : ''}
  </div>`;
}

function hostWatchView() {
  const watch = audienceWindow();
  const msgs = watch.msgs;
  const apps = sortedAudienceApps();
  return `<section class="pad watch-chat-head cheer-head">
    <div class="room-kind-row"><span class="room-kind-badge cheer">🍿 응원단 전용방</span><span class="room-kind-sub">연한 민트 · 응원단끼리만</span></div>
    <div class="section-head lounge-head"><h2>🍿 응원단 창</h2><span class="head-right"><span class="muted" data-live="host-watch-count">${msgs.length}개 · 응원단 전용</span>${loungeToolsHTML()}</span></div>
    <p class="section-note">응원단은 <b>선수단 본채팅방은 읽기만</b> 하고 여기서만 이야기해요. 여기서 보낸 말은 <b>🎤 사회자</b>로 표시돼요. <br>🕶 응원단 채팅에는 <b>공개 닉네임만</b> 보이고, 스레드 아이디는 사회자만 확인해요.</p>
    ${genderLegend('', true)}
    <div class="quick-row">
      ${['🍿 응원단 여러분 환영합니다! 편하게 응원해 주세요', '곧 결과 발표! 응원단 여러분도 두근두근 ✨']
        .map((t) => `<button class="chip" data-act="quick-ann" data-text="${esc(t)}">${esc(t)}</button>`)
        .join('')}
    </div>
  </section>
  <section class="msgs cheer-msgs" data-live="host-watch-msgs">
    ${loadMoreButton(watch.remain, 'audience')}
    ${msgs.length ? msgs.map((m) => audienceBubble(m)).join('') : emptyState('아직 응원단 대화가 없어요', '응원단 링크를 공유하면 여기에 바로 보여요')}</section>
  <section class="pad watch-apps-sec">
    <div class="section-head"><h2>📝 방청 신청서</h2><span class="muted" data-live="watch-app-count">${apps.length}명 접수</span></div>
    <p class="section-note">방청 신청서는 <code>studio_s12/audience_applications</code> 로 따로 들어와요. 응원단 창은 <b>닉네임만 정하면 PIN 없이 바로 입장</b>이라, 신청서를 낸 분에게 응원단 링크를 보내 주면 돼요.</p>
    <div class="roster-tools">
      <button class="btn small primary" data-act="copy-watch-apply-url">📝 방청 신청서 링크 복사</button>
      <button class="btn small ghost" data-act="copy-watch-apply-text">📋 방청 안내 문구 복사</button>
      <button class="btn small ghost" data-act="copy-watch-url">🍿 응원단 링크 복사</button>
      <button class="btn small ghost" data-act="copy-watch-text">📋 응원단 안내 문구</button>
    </div>
    <div class="card watch-apps" data-live="watch-apps">
      ${
        apps.length
          ? apps.map((a) => audienceAppRow(a)).join('')
          : '<p class="muted">아직 방청 신청서가 없어요. 방청 신청서 링크를 공유해 보세요.</p>'
      }
    </div>
  </section>`;
}

/* ---------------- 참가자 화면 ---------------- */

function participantView() {
  if (S.tab === 'vote') return voteView();
  if (S.tab === 'dm') return dmView();
  if (S.tab === 'my') return myView();
  return loungeView();
}

function loungeView() {
  const isHost = S.me.role === 'host';
  const lounge = loungeWindow();
  const msgs = lounge.msgs;
  const anns = sortedAnnouncements();
  return `
  <section class="pad">
    <div class="room-kind-row"><span class="room-kind-badge lounge">📺 선수단 본채팅방</span><span class="room-kind-sub">전체 라운지</span></div>
    <div class="section-head lounge-head">
      <h2>전체 라운지</h2>
      <span class="head-right"><span class="muted" data-live="lounge-online">${onlineCount()}/${ROSTER.length} 접속</span>${loungeToolsHTML()}</span>
    </div>
    <p class="section-note">${
      isHost
        ? '🎤 사회자로 보고 있어요 · 참가자들의 대화가 실시간으로 보입니다. 여기서 보낸 말은 <b>🎤 사회자</b>로 표시돼요.'
        : '🔒 닉네임으로만 대화해요. 실명·연락처는 남기지 마세요. 사회자만 참가자 정보를 확인합니다.'
    }</p>
    <div data-live="lounge-room-alert">${
      !isHost && (myRooms().length || totalUnread())
        ? `<button class="room-alert ${totalUnread() ? 'has-unread' : ''}" type="button" data-act="tab" data-tab="dm">
            <span>💌 열린 1:1 방 <b>${myRooms().length}개</b>${totalUnread() ? ` · 새 메시지 <b>${totalUnread()}개</b>` : ''}</span>
            <em>1:1 보기 →</em>
          </button>`
        : ''
    }</div>
    ${genderLegend()}
    <div data-live="lounge-anns">${anns.length ? annStack(anns) : ''}</div>
  </section>
  <section class="msgs" data-live="lounge-msgs">
    ${loadMoreButton(lounge.remain, 'lounge')}
    ${msgs.length
        ? msgs.map((m) => msgBubble(m)).join('')
        : emptyState('아직 인사가 없어요', isHost ? '참가자들이 인사를 남기면 여기에 바로 보여요' : '첫 번째 인사를 남겨 보세요 🙋')}</section>
  `;
}

function annStack(anns) {
  return `<div class="ann-stack">
    ${anns
      .slice(0, 2)
      .map(
        (a) => `<div class="ann">
          <span class="ann-badge">📢 사회자 공지</span>
          <p>${esc(a.text)}</p>
          <span class="ann-time">${fmtDateTime(a.at)}</span>
        </div>`
      )
      .join('')}
  </div>`;
}

function msgBubble(m) {
  return memoBubble('L', m, msgBubbleRaw);
}

/** 라운지 말풍선 HTML — 메시지 내용은 바뀌지 않으므로 id 별로 한 번 만든 HTML 을 재사용 (큰 사진 문자열 반복 조립 방지) */
function memoBubble(kind, m, make) {
  const id = m && m.id ? m.id : '';
  if (!id) return make(m);
  const who = S.me ? `${S.me.role}:${S.me.pid || S.me.aid || ''}` : '';
  const key = `${kind}|${id}|${who}|${S.rosterTick || 0}|${S.audTeamTick || 0}`;
  let html = bubbleMemo.get(key);
  if (html === undefined) {
    html = make(m);
    if (bubbleMemo.size >= 1800) bubbleMemo.clear();
    bubbleMemo.set(key, html);
  }
  return html;
}
const bubbleMemo = new Map();

function msgBubbleRaw(m) {
  if (m.type === 'system') {
    return `<div class="sysmsg"><span>${esc(m.text)}</span></div>`;
  }
  const mine = S.me.role === 'host' ? m.pid === 'host' : m.pid === S.me.pid;
  const isHost = m.pid === 'host';
  // 사진은 사회자만 붙일 수 있어요 — 사회자 메시지의 img 만 그림으로 그립니다
  const img = isHost ? safeImg(m.img) : '';
  // 선수단 음성 메시지 — data:audio/... 만 재생 (응원단 읽기 전용 창에서도 그대로 재생돼요)
  const voice = m.audio ? voiceBubbleHtml(m) : '';
  const quote = m.replyTo ? replyQuote(m.replyTo) : '';
  return `<div class="msg ${mine ? 'mine' : ''} ${isHost ? 'from-host' : ''}${img ? ' has-photo' : ''}${voice ? ' has-voice' : ''}" data-msg-id="${esc(m.id)}" data-bsig="${S.rosterTick || 0}-${S.audTeamTick || 0}">
    <div class="msg-head">${msgWho(m.pid)}</div>
    ${quote}
    ${m.text ? `<div class="msg-body">${esc(m.text)}</div>` : ''}
    ${voice}
    ${img ? `<div class="msg-body msg-photo"><img class="msg-img" src="${img}" alt="사회자가 보낸 사진" data-act="view-photo" loading="lazy" decoding="async"></div>` : ''}
    <div class="msg-foot">
      ${S.me.role !== 'audience' ? `<button class="reply-btn" type="button" data-act="reply" data-id="${esc(m.id)}" aria-label="${esc(nameOf(m.pid))}에게 답장">↩ 답장</button>` : ''}
      <span class="msg-time">${fmtTime(m.at)}</span>
    </div>
  </div>`;
}

/** 답장 말풍선 위에 붙는 인용 블록 — 탭하면 원본으로 이동 */
function replyQuote(rq) {
  const who = rq.pid ? nameOf(rq.pid) : rq.sender || '알 수 없음';
  const target = rq.id ? ` data-target="${esc(rq.id)}"` : '';
  const cls = rq.pid ? sexClassOf(rq.pid) : 'sex-none';
  return `<button class="msg-quote" type="button" data-act="jump-msg"${target} aria-label="${esc(who)}의 원래 메시지 보기">
    <span class="rq-who name-age ${cls}">↳ ${esc(who)}</span>${teamChipOf(rq.pid)}
    <span class="rq-text">${esc(rq.text || '메시지')}</span>
  </button>`;
}

/** 답장 미리보기용 한 줄 요약 (사진만 있으면 📷 사진, 음성이면 🎤 음성 메시지) */
function replySummary(m) {
  const raw = String(m.text || '').trim();
  if (raw) {
    const first = raw.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length) || raw;
    return first.length > 80 ? `${first.slice(0, 80)}…` : first;
  }
  if (m.img) return '📷 사진';
  if (m.audio) return `🎤 음성 메시지 (${fmtVoiceTime(m.audioDur)})`;
  return '메시지';
}

/** data:image/... 만 그림으로 그립니다(외부 주소·스크립트 차단) */
function safeImg(src) {
  return typeof src === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(src) ? src : '';
}

function composerPreview(pending) {
  return `<div class="composer-preview" data-slot="extra">
        <img src="${pending}" alt="첨부한 사진 미리보기">
        <div class="preview-meta"><b>사진 1장</b><span>보내기를 누르면 함께 올라가요</span></div>
        <button class="preview-x" type="button" data-act="cancel-photo" aria-label="사진 첨부 취소">✕</button>
      </div>`;
}

function composer(kind, placeholder, inputId, opts = {}) {
  const maxLen = opts.maxLen || MAX_MSG;
  const reply = kind === 'lounge' && S.replyTo ? replyBar(S.replyTo) : '';
  const pending = opts.photo ? safeImg(S.pendingImg) : '';
  const preview = pending ? composerPreview(pending) : '';
  const recBar = voiceRecBar(kind);
  const photoBtn = opts.photo
    ? `<button class="photo-btn" type="button" data-act="pick-photo" aria-label="사진 첨부">📷</button>
    <input id="loungePhoto" class="photo-input" type="file" accept="image/*" tabindex="-1" aria-hidden="true">`
    : '';
  // 🎤 선수단 음성 메시지 — 15~30초 녹음해서 채팅방에서 재생 (라운지·1:1 composer)
  const micBtn = opts.voice
    ? `<button class="voice-btn" type="button" data-act="voice-start" data-form="${kind}" aria-label="음성 메시지 녹음" title="음성 메시지">🎤</button>`
    : '';
  const field = `<textarea id="${inputId}" name="text" class="chat-input chat-input-multi" rows="1" maxlength="${maxLen}"
      placeholder="${esc(placeholder)}" ${CHAT_INPUT_ATTRS}>${esc(S.drafts[kind] || '')}</textarea>`;
  return `<form class="composer${opts.cls ? ` ${opts.cls}` : ''}" data-form="${kind}" data-extras-sig="${esc(reply + preview + recBar)}">
    ${reply}
    ${preview}
    ${recBar}
    ${photoBtn}
    ${micBtn}
    ${field}
    <button class="send" type="submit" aria-label="보내기">↑</button>
  </form>`;
}

/** 라운지 입력창 위 답장 대상 취소 바 — "↩ 남자 3호에게 답장: 원문…" */
function replyBar(reply) {
  const who = reply.pid ? nameOf(reply.pid) : reply.sender || '알 수 없음';
  const cls = reply.pid ? sexClassOf(reply.pid) : 'sex-none';
  return `<div class="composer-reply" data-slot="extra">
    <span class="cr-icon" aria-hidden="true">↩</span>
    <div class="cr-meta">
      <b class="name-age ${cls}">${esc(who)}에게 답장</b>${teamChipOf(reply.pid)}
      <span>${esc(reply.text || '메시지')}</span>
    </div>
    <button class="preview-x" type="button" data-act="cancel-reply" aria-label="답장 취소">✕</button>
  </div>`;
}

/** 입력한 만큼 늘어나는 채팅 입력창(최대 5줄 안팎, 넘치면 스크롤) — 라운지·1:1·응원단 공통 */
function growChatInput(el) {
  if (!el || el.tagName !== 'TEXTAREA') return;
  // 먼저 auto 로 되돌려 내용 높이를 다시 잽니다(지운 뒤 한 줄 높이로 줄어들게)
  el.style.height = 'auto';
  // 숨김 패널(모바일 탭 밖 응원단 창 등)에서는 scrollHeight 가 0 이라 기본 한 줄 높이를 유지해요
  if (!el.scrollHeight) {
    el.style.height = '';
    el.style.overflowY = 'hidden';
    return;
  }
  const max = 132;
  const h = Math.min(el.scrollHeight, max);
  el.style.height = `${h}px`;
  el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
}

function emptyState(title, sub) {
  return `<div class="empty"><div class="empty-emoji">💭</div><b>${esc(title)}</b><span>${esc(sub)}</span></div>`;
}

/* ----- 작대기(투표) ----- */

function voteView() {
  const r = roundByIdSafe(S.data.status.round);
  if (r.revealed) return resultView();

  if (!r.votingOpen) {
    return `<section class="pad">
      <div class="locked card">
        <div class="lock-emoji">🔒</div>
        <h3>사랑의 작대기는 2부부터</h3>
        <p>지금은 <b>${esc(r.label)}</b> 단계예요.<br>사회자가 2부를 열면 마음에 든 사람을 몰래 고를 수 있어요.</p>
        <div class="round-dots">
          ${ROUNDS.map((x) => `<span class="rd ${x.step <= r.step ? 'on' : ''}"></span>`).join('')}
        </div>
      </div>
      ${genderLegend()}
      ${tipCard('💡', '선택은 사회자만 볼 수 있어요', '결과는 사회자가 발표할 때 모두에게 공개됩니다.')}
    </section>`;
  }

  const mySide = sideOf(S.me.pid);
  const list = rosterOf(otherSide(mySide));
  const v = normalizeVote(S.data.myVote);
  if (r.final) return finalVoteView(r, list, v);

  // 2부 · 첫인상 — 1지망·2지망만 (최종 선택과 완전히 분리)
  return `<section class="pad">
    <div class="section-head">
      <h2>💘 사랑의 작대기</h2>
      <span class="muted">${esc(r.short)} · 첫인상</span>
    </div>
    <p class="section-note">${esc(r.hint)}</p>
    ${genderLegend()}

    <div class="my-picks card">
      <span class="mini-label">내 첫인상 선택</span>
      <div class="pick-chips">
        ${pickChip('1지망', v.first)}
        ${pickChip('2지망', v.second)}
      </div>
      <span class="save-state">${S.data.myVote && S.data.myVote.at ? `저장됨 ${fmtTime(S.data.myVote.at)}` : '아직 저장 전'}</span>
    </div>

    <p class="section-note"><b>${mySide === 'm' ? '여자' : '남자'} ${list.length}명</b> 중에서 고르세요. 번호를 한 번 더 누르면 취소돼요.</p>
    ${
      list.length
        ? `${pickSection('first', '1지망', '꼭 한 명을 골라 주세요', list, v.first)}
           ${pickSection('second', '2지망', '있으면 골라 주세요 (선택)', list, v.second)}`
        : emptyState('아직 상대가 없어요', '상대 성별 참가자가 입장하면 여기에 바로 보여요')
    }
    ${tipCard('🤫', '마음은 나만 알고 있어요', '결과 발표 전까지 다른 참가자에게는 보이지 않아요.')}
  </section>`;
}

/** 3부 · 최종 선택 — 딱 1명만 고르고 '최종 선택 제출'로 저장. 1·2지망 선택 UI는 보여 주지 않아요 */
function finalVoteView(r, list, v) {
  const mySide = sideOf(S.me.pid);
  const saved = v.final || null;
  const draft = S.finalDraft && S.finalDraft.pid === S.me.pid ? S.finalDraft.id : null;
  const picked = draft || saved;
  const canSubmit = !!draft && draft !== saved;
  const savedAt = S.data.myVote && S.data.myVote.at ? fmtTime(S.data.myVote.at) : '';
  const past = [];
  if (v.first) past.push('1지망 ' + `<b class="name-age ${sexClassOf(v.first)}">${esc(nameOf(v.first))}</b>`);
  if (v.second) past.push('2지망 ' + `<b class="name-age ${sexClassOf(v.second)}">${esc(nameOf(v.second))}</b>`);
  const stateText = canSubmit
    ? '바꾼 최종 선택이 아직 제출되지 않았어요 — 아래 <b>최종 선택 제출</b>을 눌러 주세요'
    : saved
      ? `최종 선택 제출됨 ${savedAt ? `· ${savedAt}` : ''}`
      : '아직 최종 선택을 제출하지 않았어요';

  return `<section class="pad vote-final">
    <div class="section-head">
      <h2>💘 최종 선택</h2>
      <span class="muted">${esc(r.short)} · 딱 1명</span>
    </div>
    <p class="section-note"><b>마음에 드는 단 한 명</b>만 고르세요. 최종 커플은 <b>최종 선택 ↔ 최종 선택</b>이 서로 맞은 두 사람만이에요. (1인 1커플)</p>
    ${genderLegend()}

    <div class="my-picks card final-mine ${saved ? 'done' : ''}">
      <span class="mini-label">내 최종 선택</span>
      <div class="pick-chips">
        ${pickChip('최종', picked)}
      </div>
      <span class="save-state">${stateText}</span>
    </div>

    <p class="section-note"><b>${mySide === 'm' ? '여자' : '남자'} ${list.length}명</b> 중에서 <b>1명</b>만 고르세요. 번호를 한 번 더 누르면 취소돼요.</p>
    ${
      list.length
        ? pickSection('final', '최종 선택 (딱 1명)', '이 사람과 최종 커플이 되고 싶어요', list, picked)
        : emptyState('아직 상대가 없어요', '상대 성별 참가자가 입장하면 여기에 바로 보여요')
    }

    <button class="btn primary block final-submit" data-act="submit-final" ${canSubmit ? '' : 'disabled'}>💘 최종 선택 제출</button>

    ${
      past.length
        ? `<details class="past-picks card"><summary>지난 첫인상 선택 보기 (참고 · 최종 매칭에 영향 없음)</summary>
            <div class="pick-chips">${past.join(' ')}</div>
            <p class="section-note">2부 첫인상(1·2지망) 기록이에요. 최종 매칭은 최종 선택만으로 계산해요.</p>
          </details>`
        : `<p class="section-note center">첫인상(1·2지망) 선택은 최종 매칭에 반영되지 않아요.</p>`
    }
    ${tipCard('🤫', '최종 선택은 사회자만 볼 수 있어요', '결과 발표 전까지 다른 참가자에게는 보이지 않아요.')}
  </section>`;
}

function pickChip(label, id) {
  return `<span class="pick-chip ${id ? 'on' : ''}">
    <em>${label}</em>${
      id
        ? `<b class="name-age ${sexClassOf(id)}">${esc(nameOf(id))}</b>${teamChipOf(id)}<small>${esc(ageLabelOf(id))}</small>`
        : '<b>—</b>'
    }
  </span>`;
}

function pickSection(kind, title, sub, list, selected) {
  return `<div class="pick-section">
    <div class="pick-head"><b>${title}</b><span>${esc(sub)}</span></div>
    <div class="pickgrid">
      ${list
        .map(
          (p) =>
            `<button class="pick ${p.side} ${selected === p.id ? 'on' : ''}" data-act="pick" data-kind="${kind}" data-id="${p.id}" aria-label="${esc(nameOf(p.id))} ${esc(ageLabelOf(p.id))}">
              <b>${p.num}</b><span class="name-age ${sexClassOf(p.id)}">${esc(ageLabelOf(p.id))}</span>${teamChipOf(p.id)}
            </button>`
        )
        .join('')}
    </div>
  </div>`;
}

function tipCard(icon, title, body) {
  return `<div class="tip card"><span class="tip-icon">${icon}</span><div><b>${esc(title)}</b><p>${esc(body)}</p></div></div>`;
}

async function saveVote(kind, target) {
  if (S.me.role !== 'participant') return;
  const pid = S.me.pid;
  const r = roundByIdSafe(S.data.status.round);
  if (!r.votingOpen) {
    toast('지금은 투표 시간이 아니에요');
    return;
  }
  // 3부 최종 선택은 final 하나만 — 따로 제출 버튼(submitFinal)으로 저장해요
  if (r.final) {
    stageFinalPick(target);
    return;
  }
  if (kind === 'final') return;
  const cur = normalizeVote(S.data.myVote);
  const next = { first: cur.first, second: cur.second, final: cur.final };

  if (next[kind] === target) {
    if (kind === 'first') {
      toast('1지망은 비울 수 없어요');
      return;
    }
    next[kind] = null;
  } else {
    if (kind === 'second' && target === next.first) {
      toast('1지망과 같은 사람이어요');
      return;
    }
    next[kind] = target;
    // 같은 사람이 여러 칸에 중복되지 않도록
    if (next.second === next.first) next.second = null;
    if (next.final === next.second) next.second = null;
  }

  if (!next.first) {
    toast('1지망을 먼저 골라 주세요');
    return;
  }

  // 🔐 12기: 투표는 votes/r2/{pid} (첫인상) 에만 쓰고, 내 UID 와 번호가 일치할 때만 규칙이 허용해요
  try {
    await S.store.set(`votes/r2/${pid}`, { first: next.first || null, second: next.second || null, at: Date.now() });
  } catch (err) {
    console.error('[12기] 투표 저장 실패', err);
    toast(authErrorText((err && err.code) || '') || '투표를 저장하지 못했어요 · 잠시 뒤 다시 시도해 주세요');
    return;
  }
  toast('저장했어요 💾');
}

/** 3부 최종 선택 — 카드를 누르면 임시로 골라 두기만 해요 (아직 저장 안 됨) */
function stageFinalPick(target) {
  if (!S.me || S.me.role !== 'participant') return;
  const r = roundByIdSafe(S.data.status.round);
  if (!r.votingOpen || !r.final) return;
  if (!target || !byId(target)) return;
  const cur = S.finalDraft && S.finalDraft.pid === S.me.pid ? S.finalDraft.id : null;
  if (cur === target) {
    S.finalDraft = null;
  } else {
    S.finalDraft = { pid: S.me.pid, id: target };
  }
  render();
}

/** 3부 최종 선택 제출 — final 만 갱신(2부 first·second 기록은 참고용으로 그대로 둠) */
async function submitFinal() {
  if (!S.me || S.me.role !== 'participant') return;
  const pid = S.me.pid;
  const r = roundByIdSafe(S.data.status.round);
  if (!r.votingOpen || !r.final) {
    toast('지금은 최종 선택 시간이 아니에요');
    return;
  }
  const draft = S.finalDraft && S.finalDraft.pid === pid ? S.finalDraft.id : null;
  const cur = normalizeVote(S.data.myVote);
  if (!draft) {
    toast('최종 선택할 1명을 골라 주세요');
    return;
  }
  if (cur.final === draft) {
    toast('이미 최종 선택을 제출했어요');
    return;
  }
  // 🔐 12기: 최종 선택은 votes/r3/{pid} (final) 에만 저장돼요 (3부 r3 일 때만 규칙이 허용)
  try {
    await S.store.set(`votes/r3/${pid}`, { final: draft, at: Date.now() });
  } catch (err) {
    console.error('[12기] 최종 선택 저장 실패', err);
    toast(authErrorText((err && err.code) || '') || '최종 선택을 저장하지 못했어요 · 잠시 뒤 다시 시도해 주세요');
    return;
  }
  S.finalDraft = null;
  toast('최종 선택 제출 완료 💘');
  render();
}

/* ----- 결과 ----- */

function resultView() {
  const results = S.data.results || {};
  const pairs = results.pairs || [];
  const picks = results.picks || {};
  const me = S.me;
  const myMatchRooms = myRooms();
  const myPick = normalizeVote(S.data.myVote || picks[me.pid] || {});
  const excluded = !myPick.final;

  return `<section class="pad result-final">
    ${
      myMatchRooms.length
        ? `${myMatchRooms.map((r) => matchedCard(r.partner, r.roomId)).join('')}
           ${
             myMatchRooms.length >= 2
               ? `<div class="multi-room-note">💌 열린 1:1 방이 <b>${myMatchRooms.length}개</b> 있어요 · 하단 <b>1:1</b> 탭에서 방마다 새 메시지를 확인하세요</div>`
               : ''
           }`
        : excluded
          ? finalExcludedCard()
          : noMatchCard()
    }

    <div class="section-head"><h2>💘 최종 매칭</h2><span class="muted">최종 선택 기준 · ${pairs.length}쌍</span></div>
    <p class="section-note">최종 선택에서 <b>서로를 고른 두 사람</b>만 커플이에요. (1인 1커플)</p>
    ${pairs.length ? `<div class="card final-pairs-card">${pairs
      .map(
        (p) => `<div class="pair-row">
          ${nameBadge(p.a, 'sm')}
          <span class="heart-line">💘</span>
          ${nameBadge(p.b, 'sm')}
        </div>`
      )
      .join('')}</div>` : ''}
    ${arrowChartSVG({ votes: picks, meId: me.pid, showAll: true, mode: 'final' })}

    <div class="section-head"><h2>최종 선택</h2><span class="muted">최종 선택만 표시</span></div>
    <div class="pick-list card">
      ${ROSTER.map((p) => {
        const v = normalizeVote(picks[p.id]);
        const mine = p.id === me.pid;
        return `<div class="pick-row ${mine ? 'me' : ''}">
          ${nameBadge(p.id, 'sm')}
          <span class="pick-row-body">${pickSummary(v, false, 'final')}</span>
        </div>`;
      }).join('')}
    </div>
    ${myPick.final ? `<p class="section-note center">내 최종 선택 · ${esc(nameOf(myPick.final))}</p>` : ''}
  </section>`;
}

/** 결과 공개 후 — 최종 선택을 내지 않은 참가자 안내 */
function finalExcludedCard() {
  return `<div class="result-card final-excluded">
    <span class="result-kicker">최종 선택 미제출</span>
    <p class="result-sub">최종 선택을 제출하지 않아 매칭에서 제외됐습니다.<br>다음엔 마음에 드는 한 명을 꼭 남겨 주세요 💌</p>
    <button class="btn ghost block" data-act="open-host-chat">사회자에게 문의하기</button>
  </div>`;
}

/** 선택 요약 — mode: 'final'(최종만) | 'first'(1·2지망만) | 생략(전부) */
function pickSummary(v, plain, mode) {
  const parts = [];
  const nm = (id) => (plain ? nameOf(id) : `<b class="name-age ${sexClassOf(id)}">${esc(nameOf(id))}</b>${teamChipOf(id)}`);
  const wantFinal = mode !== 'first';
  const wantFirst = mode !== 'final';
  if (wantFinal && v.final) parts.push(plain ? `최종 ${nameOf(v.final)}` : `최종 ${nm(v.final)}`);
  if (wantFirst && v.first) parts.push(plain ? `1지망 ${nameOf(v.first)}` : `1지망 ${nm(v.first)}`);
  if (wantFirst && v.second) parts.push(plain ? `2지망 ${nameOf(v.second)}` : `2지망 ${nm(v.second)}`);
  if (!parts.length) return mode === 'final' ? '<span class="muted">최종 선택 안 함</span>' : '<span class="muted">선택 없음</span>';
  if (plain) return parts.join(' · ').replace(/<[^>]+>/g, '');
  return parts.join(' · ');
}

function matchedCard(partner, roomId) {
  const rid = roomId || (myRoom() ? myRoom().roomId : '');
  const unread = rid ? roomUnreadCount(rid) : 0;
  return `<div class="result-card matched">
    <span class="result-kicker">💘 최종 매칭 성사${unread ? ` · <i class="unread-inline">새 메시지 ${unread}</i>` : ''}</span>
    <h3>${nameBadge(partner, 'big')}</h3>
    <p class="result-sub">${esc(ageLabelOf(partner))} · 최종 선택에서 서로를 골랐어요</p>
    ${rid ? `<button class="btn primary block" data-act="open-room" data-room="${rid}">1:1 비밀방 들어가기 💌${unread ? ` (${unread})` : ''}</button>` : ''}
  </div>`;
}

function noMatchCard() {
  return `<div class="result-card">
    <span class="result-kicker">이번엔 인연이 닿지 않았어요</span>
    <p class="result-sub">괜찮아요, 마음은 이미 충분히 멋졌어요.<br>마음에 남는 사람이 있다면 사회자에게 살짝 알려 주세요.</p>
    <button class="btn ghost block" data-act="open-host-chat">사회자에게 문의하기</button>
  </div>`;
}

/* ----- 1:1 ----- */

function dmView() {
  const rooms = myRooms();
  const unreadTotal = totalUnread();
  const thread = myThread();
  const last = thread[thread.length - 1];
  return `<section class="pad">
    <div class="section-head"><h2>1:1 비밀방</h2><span class="muted">열린 방 ${rooms.length}개${unreadTotal ? ` · 안 읽음 ${unreadTotal}` : ''}</span></div>
    ${genderLegend()}
    ${
      rooms.length
        ? `<div class="room-summary ${unreadTotal ? 'has-unread' : ''}">
            <b>💌 열린 1:1 방 ${rooms.length}개</b>
            <span>${unreadTotal ? `새 메시지 <b>${unreadTotal}개</b>가 아직 안 읽혔어요` : '모든 방을 확인했어요'}</span>
          </div>`
        : ''
    }
    <div class="room-list">
      <button class="room-row" data-act="open-host-chat">
        <span class="avatar host">🎤</span>
        <span class="room-main"><b>사회자</b><small>${last ? esc(last.text || (last.audio ? '🎤 음성 메시지' : '')).slice(0, 28) : '궁금한 걸 물어보세요'}</small></span>
        <span class="room-time">${last ? fmtTime(last.at) : ''}</span>
      </button>
      ${
        rooms.length
          ? rooms
              .map((room) => {
                const unread = roomUnreadCount(room.roomId);
                const lm = roomLastMsg(room.roomId);
                const lmText = lm ? (lm.text || (lm.audio ? '🎤 음성 메시지' : '')) : '';
                const preview = lm ? `${lm.from === S.me.pid ? '나: ' : ''}${String(lmText).slice(0, 24)}` : '아직 대화가 없어요 · 먼저 인사를 건네 보세요';
                const roomKind = room.stage === 'r2' ? '첫인상 방' : '매칭방';
                return `<button class="room-row ${unread ? 'has-unread' : ''}" data-act="open-room" data-room="${room.roomId}">
                  <span class="avatar ${sideOf(room.partner)}">💘</span>
                  <span class="room-main"><b>${nameBadge(room.partner, 'sm')} <span class="muted">${roomKind}</span></b><small>${esc(ageLabelOf(room.partner))} · ${esc(preview)}</small></span>
                  ${unread ? `<span class="unread-badge">새 메시지 <b>${unread}</b></span>` : `<span class="room-time">${lm ? fmtTime(lm.at) : ''}</span>`}
                </button>`;
              })
              .join('')
          : `<div class="room-row locked-row">
              <span class="avatar lock">🔒</span>
              <span class="room-main"><b>매칭 1:1 방</b><small>서로 선택하면 열려요</small></span>
            </div>`
      }
    </div>
    ${tipCard('🔒', '비밀 대화는 두 사람만', '사회자도 대화 내용은 볼 수 없어요.')}
  </section>`;
}

/* ----- MY ----- */

function myView() {
  const pid = S.me.pid;
  const p = personOf(pid);
  return `<section class="pad">
    <div class="my-card card">
      ${nameBadge(pid, 'big')}
      <h3>${esc(ageLabelOf(pid))}</h3>
      <p>${esc(p && p.intro ? p.intro : '한 줄 소개가 비어 있어요')}</p>
    </div>
    ${genderLegend()}
    <div class="card">
      <span class="mini-label">내 번호 · 재입장 PIN</span>
      <code class="link-box">${esc(myInfoText(pid))}</code>
      <div class="btn-row">
        <button class="btn small" data-act="copy-my-info">번호+PIN 복사</button>
      </div>
      <p class="section-note">다른 기기에서 다시 들어올 때 필요해요. 이 브라우저는 자동으로 기억해요.</p>
    </div>
    <div class="card share-card">
      <span class="mini-label">공통 링크</span>
      <code class="link-box">${esc(liveUrl())}</code>
      <div class="btn-row">
        <button class="btn small" data-act="copy-live-url">링크 복사</button>
        <button class="btn small ghost" data-act="copy-live-text">안내 문구 복사</button>
      </div>
    </div>
    <div class="card">
      <span class="mini-label">연결 상태</span>
      <p class="muted">${
        S.mode === 'demo'
          ? '체험 모드예요. 이 기기에서만 저장되고, 탭을 여러 개 열면 서로 대화가 보여요.'
          : '실시간 연결됨 · 참가자들과 바로 대화할 수 있어요.'
      }</p>
      ${S.note ? `<p class="warn">${esc(S.note)}</p>` : ''}
    </div>
    <button class="btn ghost block" data-act="logout">나가기</button>
  </section>`;
}

/* ---------------- 사회자 화면 ---------------- */

function hostView() {
  if (S.hostTab === 'lounge') return loungeView();
  if (S.hostTab === 'watch') return hostWatchView();
  if (S.hostTab === 'roster') return rosterView();
  if (S.hostTab === 'apply') return hostApplyView();
  if (S.hostTab === 'vote') return hostVoteView();
  if (S.hostTab === 'ann') return annView();
  return controlView();
}

function controlView() {
  const r = roundByIdSafe(S.data.status.round);
  const votes = S.data.votes || {};
  const voteCnt = Object.keys(votes).length;
  const paired = S.data.results && S.data.results.pairs ? S.data.results.pairs.length : 0;
  const finalDone = ROSTER.filter((p) => finalPickOf(votes[p.id]));
  const finalMissing = ROSTER.filter((p) => !finalPickOf(votes[p.id]));
  const finalPairs = computeMatches(votes, { mode: 'final' }).pairs;
  const counts = ageCounts();
  const pendingApps = pendingApplications();
  return `<section class="pad">
    <div class="card hero-card">
      <div class="hero-top"><span class="mini-label">12기 진행</span><span class="stage-live"><i></i>${S.mode === 'demo' ? '체험' : 'LIVE'}</span></div>
      <h2>${esc(r.label)}</h2>
      <p>${esc(r.desc)}</p>
      <div class="stat-row">
        <div class="stat"><b>${onlineCount()}</b><span>접속</span></div>
        <div class="stat"><b>${ROSTER.length}</b><span>참가자</span></div>
        <div class="stat"><b>${pendingApps.length}</b><span>신청서</span></div>
        <div class="stat"><b>${voteCnt}</b><span>투표</span></div>
        <div class="stat"><b>${paired}</b><span>매칭</span></div>
      </div>
    </div>

    <div class="card share-card">
      <span class="mini-label">12기 신청서 링크 · DM으로 받은 신청서 확인</span>
      <code class="link-box">${esc(applyUrl())}</code>
      <div class="btn-row">
        <button class="btn small primary" data-act="copy-apply-url">📝 신청서 링크 복사</button>
        <button class="btn small ghost" data-act="copy-apply-text">📋 신청 안내 문구 복사</button>
      </div>
      <div class="btn-row" style="margin-top:6px">
        <button class="btn small ghost" data-act="host-tab-apply">📝 신청서 탭 열기${pendingApps.length ? ` · 새 신청 ${pendingApps.length}` : ''}</button>
      </div>
      <div class="age-summary" style="margin-top:10px;margin-bottom:0">
        <span class="badge m sm">남 ${MEN.length}</span>
        <span class="badge w sm">여 ${WOMEN.length}</span>
        ${AGE_BANDS.map(
          (b) => `<span class="badge age sex-none sm"><i class="age-dot"></i>${esc(b.label)} ${counts[b.key]}</span>`
        ).join('')}
      </div>
    </div>

    <div class="card share-card">
      <span class="mini-label">입장 안내 링크 · 수락 후 개인 링크로 입장</span>
      <code class="link-box">${esc(liveUrl())}</code>
      <p class="section-note" style="margin:6px 0 0">12기는 바로 입장하지 않아요 · 사회자가 신청서를 수락하면서 보내는 <b>개인 초대 링크 (code=번호-PIN)</b>로만 입장해요. 이 링크는 신청서·승인 코드 입장 화면으로 연결돼요.</p>
      <div class="btn-row">
        <button class="btn small" data-act="copy-live-url">🔗 링크 복사</button>
        <button class="btn small ghost" data-act="copy-live-text">📋 안내 문구 복사</button>
      </div>
      <div class="btn-row" style="margin-top:6px">
        <button class="btn small primary" data-act="copy-watch-url">🍿 응원단 링크 복사</button>
        <button class="btn small ghost" data-act="copy-watch-text">📋 응원단 안내</button>
      </div>
      <div class="btn-row" style="margin-top:6px">
        <button class="btn small ghost" data-act="copy-watch-apply-url">📝 방청 신청서 링크 복사</button>
        <button class="btn small ghost" data-act="copy-watch-apply-text">📋 방청 안내 문구</button>
      </div>
    </div>

    <div class="stepper">
      ${ROUNDS.map(
        (x) =>
          `<button class="step ${x.id === r.id ? 'on' : ''} ${x.step < r.step ? 'done' : ''}" data-act="set-round" data-round="${x.id}">
          <span class="step-dot">${x.step || '·'}</span><span class="step-name">${esc(x.short)}</span>
        </button>`
      ).join('')}
    </div>

    <div class="btn-row">
      <button class="btn ghost" data-act="round-prev" ${r.step === 0 ? 'disabled' : ''}>← 이전</button>
      <button class="btn primary" data-act="round-next" ${r.step >= 4 ? 'disabled' : ''}>다음 단계 →</button>
    </div>

    <div class="card final-status final-status-inline ${ROSTER.length && !finalMissing.length ? 'ok' : 'warn'}">
      <span class="mini-label">최종 선택 현황 · 결과 공개 전 확인</span>
      <b class="final-count">최종 선택 완료 ${finalDone.length} / ${ROSTER.length}명 · 최종 매칭 ${finalPairs.length}쌍</b>
      ${
        !ROSTER.length
          ? '<p class="muted">참가자가 아직 없어요.</p>'
          : finalMissing.length
            ? `<p class="final-missing">⚠️ 최종 미선택 ${finalMissing.length}명: ${finalMissing.map((p) => esc(nameOf(p.id))).join(', ')}</p>`
            : '<p class="final-ok">모두 최종 선택을 제출했어요 🎉</p>'
      }
      <p class="section-note">결과 공개는 <b>최종 선택(최종 ↔ 최종)</b>만으로 매칭해요 · 1·2지망(첫인상)은 반영되지 않아요.</p>
    </div>

    <button class="btn reveal block" data-act="reveal">💘 결과 공개 &amp; 매칭방 열기</button>
    <p class="section-note center">공개하면 모든 참가자에게 <b>최종 선택</b>이 보이고, 최종 선택을 서로 고른 두 사람의 1:1 방이 열려요.</p>

    <div class="card">
      <span class="mini-label">바로 보내기</span>
      <div class="quick-row">
        ${[
          '곧 시작합니다 💘 사회자 수락 후 받은 링크로 입장해 주세요!',
          '1부 · 자기소개 & 단체톡 시작!',
          '2부 · 첫인상 선택 시작!',
          '3부 · 최종 선택 시간이에요 💘',
          '결과 발표합니다! 두근두근 ✨',
        ]
          .map((t) => `<button class="chip" data-act="quick-ann" data-text="${esc(t)}">${esc(t)}</button>`)
          .join('')}
      </div>
    </div>

    ${
      S.mode === 'demo'
        ? `<div class="card demo-card">
            <span class="mini-label">체험 모드</span>
            <p>지금은 이 기기에서만 저장돼요. <b>?demo=1</b> 주소로 열면 샘플 참가자 4명(남 2·여 2)으로 성별 색을 바로 확인할 수 있어요.</p>
            <button class="btn small ghost" data-act="demo-reset">체험 데이터 초기화</button>
          </div>`
        : ''
    }

    <button class="btn ghost block danger-text" data-act="reset-session">대화·투표·매칭 초기화</button>
    <button class="btn ghost block danger-text" data-act="reset-all">전체 리셋 (참가자·번호 포함)</button>
    <button class="btn ghost block" data-act="logout">사회자 화면 나가기</button>
  </section>`;
}

function rosterView() {
  const votes = S.data.votes || {};
  const counts = ageCounts();
  return `<section class="pad">
    <div class="section-head">
      <h2>12기 참가자</h2>
      <span class="muted">남 ${MEN.length} · 여 ${WOMEN.length} · ${onlineCount()}명 접속</span>
    </div>
    <p class="section-note">사회자가 신청서를 <b>수락(번호 발급)</b>한 순서대로 번호가 붙어요. <b>PIN</b>은 재입장할 때 쓰는 번호예요. 카드의 <b>1:1</b>을 누르면 그 사람과의 대화가 열려요.</p>

    <div class="roster-tools">
      <button class="btn small primary" data-act="copy-live-url">🔗 링크 복사</button>
      <button class="btn small ghost" data-act="copy-live-text">📋 안내 문구 복사</button>
      <button class="btn small ghost" data-act="copy-all-list">🧑‍🤝‍🧑 명단 요약 복사</button>
      <button class="btn small ghost" data-act="copy-all-profiles">📝 프로필 전체 복사</button>
    </div>

    <div class="age-summary">
      ${AGE_BANDS.map(
        (b) => `<span class="badge age sex-none sm"><i class="age-dot"></i>${esc(b.label)} ${counts[b.key]}명</span>`
      ).join('')}
    </div>
    ${MEN.length ? `<div class="app-group-head"><span>🩵 남자</span><b>${MEN.length}명</b></div>${MEN.map((p) => rosterCard(p)).join('')}` : ''}
    ${WOMEN.length ? `<div class="app-group-head"><span>🤍 여자</span><b>${WOMEN.length}명</b></div>${WOMEN.map((p) => rosterCard(p)).join('')}` : ''}
    ${
      !ROSTER.length
        ? emptyState('아직 입장한 참가자가 없어요', '링크를 공유하면 입장한 순서대로 여기에 번호가 붙어요')
        : ''
    }
    <p class="section-note center">${fmtDateTime(Date.now())} 기준 · 투표 도착 ${Object.keys(votes).length}/${ROSTER.length}명</p>
  </section>`;
}

function rosterCard(p) {
  const online = isOnline(p.id);
  const voted = !!(S.data.votes && S.data.votes[p.id]);
  const rows = cardRows(p.id);
  return `<div class="app-card">
    <div class="app-head">
      <span class="badge age ${sexClassOf(p.id)} num">${p.num}</span>
      <div class="app-main">
        <b>${nameBadge(p.id, 'sm')} <small>${esc(ageLabelOf(p.id))}</small> <span class="dot ${online ? 'on' : ''}"></span>${voted ? ' <span class="vote-mark on">투표</span>' : ''}</b>
        <span class="handle">${p.handle ? '@' + esc(p.handle) + ' · ' : ''}${esc(p.intro) || '<span class="missing">한 줄 소개 미입력</span>'}</span>
      </div>
      <span class="app-pin">PIN <b>${esc(p.pin)}</b></span>
    </div>
    <details class="app-detail">
      <summary>자세히</summary>
      <div class="app-grid">${rows
        .map(([label, value]) => `<div class="app-cell"><span>${esc(label)}</span><b>${esc(value)}</b></div>`)
        .join('')}</div>
    </details>
    <div class="app-btns">
      <button class="mini-btn primary" data-act="copy-dm" data-id="${p.id}">초대 DM</button>
      <button class="mini-btn" data-act="copy-invite" data-id="${p.id}">링크+프로필</button>
      <button class="mini-btn" data-act="copy-link" data-id="${p.id}">링크</button>
      <button class="mini-btn" data-act="copy-pin" data-id="${p.id}">PIN</button>
      <button class="mini-btn" data-act="copy-profile" data-id="${p.id}">프로필</button>
      <button class="mini-btn" data-act="open-dm" data-id="${p.id}">1:1</button>
    </div>
  </div>`;
}

/* ---------------- 12기 신청서 (studio_s12/applications) · 사회자 수락 승인제 ---------------- */

const APP_STATUS_LABEL = {
  pending: '⏳ 대기 중',
  assigned: '✅ 수락됨',
  rejected: '🚫 보류/제외',
};
const APP_SORT_ORDER = { pending: 0, assigned: 1, rejected: 2 };

/** 신청서 상태 — 대기(pending) · 수락(assigned) · 제외(rejected) */
function appStatusOf(a) {
  if (!a) return 'pending';
  if (a.status === 'rejected') return 'rejected';
  if (a.status === 'assigned') return 'assigned';
  if (a.assigned && a.assigned.pid) return 'assigned';
  if (a.pid && a.pin) return 'assigned';
  return 'pending';
}

function sortedApplications() {
  return Object.entries(S.data.applications || {})
    .map(([id, a]) => ({ ...a, id, _st: appStatusOf(a) }))
    .filter((a) => a && a.side)
    .sort((a, b) => {
      const sa = APP_SORT_ORDER[a._st] == null ? 3 : APP_SORT_ORDER[a._st];
      const sb = APP_SORT_ORDER[b._st] == null ? 3 : APP_SORT_ORDER[b._st];
      if (sa !== sb) return sa - sb;
      return (b.at || 0) - (a.at || 0);
    });
}

function pendingApplications() {
  return sortedApplications().filter((a) => a._st === 'pending');
}

function appCounts() {
  const c = { all: 0, pending: 0, assigned: 0, rejected: 0 };
  sortedApplications().forEach((a) => {
    c.all += 1;
    if (c[a._st] != null) c[a._st] += 1;
  });
  return c;
}

function maxNumOf(side) {
  return rosterOf(side).reduce((m, p) => Math.max(m, p.num), 0);
}

function nextNumOf(side) {
  return maxNumOf(side) + 1;
}

/** 사회자가 수락하며 보내는 개인 초대 링크 — https://.../love-studio/s12/?live=1&code={pid}-{pin} */
function personalInviteUrl(pid) {
  return inviteUrl(pid);
}

function pendingListText() {
  const list = pendingApplications();
  if (!list.length) return '대기 중인 신청서가 없어요';
  return list
    .map((a) => {
      const side = a.side === 'w' ? 'w' : 'm';
      const band = a.ageBand || ageBandOfYear(a.year);
      const team = teamInfoOf(a.team);
      return `${sideLabel(side)} · ${a.nick || a.handle || '이름 없음'}${a.handle ? ' (@' + a.handle + ')' : ''} · ${ageLabelForBand(band)}${team ? ' · ⚾ ' + team.label : ''}${a.region ? ' · ' + a.region : ''}${a.intro ? ' — ' + a.intro : ''}`;
    })
    .join('\n');
}

function applyCard(a) {
  const side = a.side === 'w' ? 'w' : 'm';
  const st = a._st || appStatusOf(a);
  const bandKey = a.ageBand || ageBandOfYear(a.year);
  // 신청서 카드의 색도 성별 기준(남 하늘·여 핑크)
  const bandCls = sexClassFor(side);
  const bandLabel = ageLabelForBand(bandKey);
  const who = a.nick || a.handle || '이름 없음';
  const pid = (a.assigned && a.assigned.pid) || a.pid || '';
  const assigned = pid ? byId(pid) : null;
  const pin = (assigned && assigned.pin) || a.pin || '';
  const num = (assigned && Number(assigned.num)) || Number(a.num) || 0;
  const team = normalizeTeam(a.team) || (assigned && normalizeTeam(assigned.team)) || '';
  const nextNum = nextNumOf(side);
  const busy = !!S.assigning[a.id];
  const inviteLink = st === 'assigned' && pid && pin ? personalInviteUrl(pid) : '';
  return `<div class="app-card apply-card ${st === 'assigned' ? 'is-assigned' : st === 'rejected' ? 'is-rejected' : 'is-pending'}">
    <div class="app-head">
      <span class="badge age ${bandCls} num">${esc(bandKey)}</span>
      <div class="app-main">
        <b><span class="badge age ${bandCls} sm"><i class="age-dot"></i>${esc(who)}</span>${team ? teamBadgeHtml(team) : ''} <small>${sideLabel(side)} · ${esc(bandLabel)}${a.year ? ` · ${esc(String(a.year).slice(2))}년생` : ''}</small></b>
        <span class="handle">${a.handle ? '@' + esc(a.handle) : '<span class="missing">아이디 없음</span>'}${a.region ? ` · ${esc(a.region)}` : ''}</span>
      </div>
      <span class="app-when">${agoLabel(a.at)}</span>
    </div>
    <div class="app-status-row"><span class="app-status ${st}">${esc(APP_STATUS_LABEL[st] || APP_STATUS_LABEL.pending)}</span></div>
    ${a.intro ? `<div class="app-quick">${esc(a.intro)}</div>` : ''}
    ${
      st === 'assigned'
        ? `<div class="apply-assigned">
            <div class="apply-assigned-info">✅ ${num ? `${esc(sideLabel(side))} ${num}호` : '수락됨'}${team ? ` ${teamBadgeHtml(team)}` : ''} · PIN <b>${esc(pin)}</b></div>
            ${inviteLink ? `<div class="invite-link-box"><span class="mini-label">개인 초대 링크</span><code>${esc(inviteLink)}</code></div>` : ''}
            <div class="app-btns">
              ${inviteLink ? `<button class="mini-btn primary" data-act="copy-invite-link" data-id="${esc(pid)}">📋 개인 초대 링크 복사</button>` : ''}
              <button class="mini-btn" data-act="copy-dm" data-id="${esc(pid)}">초대 DM 문구</button>
              <button class="mini-btn" data-act="copy-pin" data-id="${esc(pid)}">PIN</button>
              <button class="mini-btn" data-act="open-dm" data-id="${esc(pid)}">1:1</button>
            </div>
          </div>`
        : st === 'rejected'
        ? `<div class="apply-rejected">
            <div class="apply-rejected-info">🚫 보류/제외됨 · 번호·PIN 미발급 · 참가자 미등록</div>
          </div>`
        : `<div class="app-btns">
            <button class="mini-btn primary" data-act="accept-app" data-id="${esc(a.id)}" ${busy ? 'disabled' : ''}>${busy ? '번호 발급 중...' : `✅ 수락 (번호 발급 · ${sideLabel(side)} ${nextNum}호)`}</button>
            <button class="mini-btn danger" data-act="reject-app" data-id="${esc(a.id)}" ${busy ? 'disabled' : ''}>🚫 거절/제외</button>
          </div>`
    }
  </div>`;
}

function hostApplyView() {
  const all = sortedApplications();
  const c = appCounts();
  const filter = ['all', 'pending', 'assigned', 'rejected'].includes(S.applyFilter) ? S.applyFilter : 'all';
  const apps = filter === 'all' ? all : all.filter((a) => a._st === filter);
  const filterBtn = (key, label) =>
    `<button class="filter-chip ${filter === key ? 'on' : ''}" data-act="apply-filter" data-filter="${key}" aria-pressed="${filter === key}">${label}</button>`;
  return `<section class="pad">
    <div class="section-head"><h2>12기 신청서 접수</h2><span class="muted">대기 ${c.pending} · 수락 ${c.assigned} · 제외 ${c.rejected}</span></div>
    <p class="section-note">신청서는 <code>status:"pending"</code>으로 접수돼요. 확인하고 <b>✅ 수락 (번호 발급)</b>을 누르면 그 성별의 다음 번호·PIN·<b>개인 초대 링크</b>가 만들어져요. <b>🚫 거절/제외</b>는 번호·PIN을 만들지 않아요. 스레드 아이디는 Firebase <code>studio_s12/</code>에만 저장돼요.</p>
    <div class="roster-tools">
      <button class="btn small primary" data-act="copy-apply-url">📝 신청서 링크 복사</button>
      <button class="btn small ghost" data-act="copy-apply-text">📋 신청 안내 문구 복사</button>
      <button class="btn small ghost" data-act="copy-pending-list">⏳ 대기 신청 요약 복사</button>
    </div>
    <div class="filter-row" role="group" aria-label="신청서 상태 필터">
      ${filterBtn('all', `전체 ${c.all}`)}
      ${filterBtn('pending', `⏳ 대기 중 ${c.pending}`)}
      ${filterBtn('assigned', `✅ 수락됨 ${c.assigned}`)}
      ${filterBtn('rejected', `🚫 보류/제외 ${c.rejected}`)}
    </div>
    <button class="btn small ghost block" data-act="host-tab" data-tab="watch" style="margin-bottom:10px">🍿 방청 신청서 ${sortedAudienceApps().length}명 접수 · 응원단 탭에서 보기</button>
    ${apps.length ? apps.map((a) => applyCard(a)).join('') : emptyState('신청서가 없어요', filter === 'all' ? '신청서 링크를 공유하면 접수되는 대로 여기에 바로 보여요' : '이 상태의 신청서가 없어요')}
    <p class="section-note center">번호 미리보기 · 다음 남자 ${nextNumOf('m')}호 · 다음 여자 ${nextNumOf('w')}호</p>
  </section>`;
}

function makePin(people) {
  const list = people && typeof people === 'object' ? people : S.people || {};
  const used = new Set(Object.values(list).map((p) => (p && p.pin ? String(p.pin) : '')).filter(Boolean));
  for (let i = 0; i < 60; i += 1) {
    let n = 0;
    try {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      n = buf[0] % 10000;
    } catch (_) {
      n = Math.floor(Math.random() * 10000);
    }
    const pin = String(n).padStart(4, '0');
    if (pin !== '0000' && !used.has(pin)) return pin;
  }
  return String(1000 + Math.floor(Math.random() * 9000));
}

/** ✅ 수락 (번호 발급) — 트랜잭션으로 다음 번호 + 4자리 PIN 생성 → participants 등록 + 신청서 status:assigned */
async function acceptApplication(appId) {
  if (S.assigning[appId]) return;
  const app = (S.data.applications || {})[appId];
  if (!app) {
    toast('신청서를 찾지 못했어요');
    return;
  }
  if (appStatusOf(app) === 'assigned') {
    toast('이미 수락된 신청서예요');
    return;
  }
  S.assigning[appId] = true;
  render();
  try {
    // 다른 기기에서 먼저 수락했을 수 있어 서버의 최신 값을 확인합니다
    const fresh = await S.store.get(`applications/${appId}`);
    if (!fresh) {
      delete S.assigning[appId];
      toast('신청서를 찾지 못했어요');
      render();
      return;
    }
    if (appStatusOf(fresh) === 'assigned') {
      delete S.assigning[appId];
      toast('방금 이미 수락된 신청서예요');
      render();
      return;
    }
    const side = fresh.side === 'w' ? 'w' : 'm';

    // 충돌 방지 — counters/{side} 트랜잭션으로 다음 번호를 뽑고, 빈 번호가 나올 때까지 확인
    let people = (await S.store.get('participants')) || {};
    let num = 0;
    let id = '';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const base = Object.values(people).reduce((m, p) => {
        if (!p || typeof p !== 'object') return m;
        const s = p.side === 'w' ? 'w' : 'm';
        return s === side ? Math.max(m, Number(p.num) || 0) : m;
      }, 0);
      const nVal = await S.store.transaction(`counters/${side}`, (cur) => Math.max(Number(cur) || 0, base) + 1);
      num = Number(nVal) || 0;
      if (!num) throw new Error('번호 트랜잭션 결과가 비어 있어요');
      id = `${side}${num}`;
      people = (await S.store.get('participants')) || {};
      if (!people[id]) break;
      id = '';
    }
    if (!id) throw new Error('빈 번호를 찾지 못했어요');

    const pin = makePin(people);
    const now = Date.now();
    const year = fresh.year ? Number(fresh.year) : null;
    const ageBand = AGE_BANDS.some((b) => b.key === fresh.ageBand) ? fresh.ageBand : ageBandOfYear(year) || '50';
    const nick = String(fresh.nick || '').trim().slice(0, 10);
    const rec = {
      side,
      num,
      nick,
      team: normalizeTeam(fresh.team),
      ageBand,
      year,
      intro: String(fresh.intro || '').trim().slice(0, 120),
      region: String(fresh.region || '').trim().slice(0, 20),
      handle: String(fresh.handle || '').replace(/^@/, '').trim(),
      pin,
      at: now,
      assignedAt: now,
      appId,
    };
    await S.store.set(`participants/${id}`, rec);
    await S.store.update(`applications/${appId}`, {
      status: 'assigned',
      pid: id,
      num,
      side,
      pin,
      assignedAt: now,
      assigned: { pid: id, num, side, at: now },
    });
    S.people = { ...(S.people || {}), [id]: rec };
    setRoster(S.people);
    delete S.assigning[appId];
    render();
    toast(`${sideLabel(side)} ${num}호 수락 완료 · PIN ${pin}`);
  } catch (e) {
    console.error('[12기] 신청서 수락 실패', e);
    delete S.assigning[appId];
    toast('수락에 실패했어요. 잠시 뒤 다시 시도해 주세요');
    render();
  }
}

/** 🚫 거절/제외 — status:rejected 만 표시 (번호·PIN 미발급, 참가자 미등록) */
async function rejectApplication(appId) {
  if (S.assigning[appId]) return;
  const app = (S.data.applications || {})[appId];
  if (!app) {
    toast('신청서를 찾지 못했어요');
    return;
  }
  if (appStatusOf(app) === 'assigned') {
    toast('이미 수락된 신청서는 제외할 수 없어요');
    return;
  }
  S.assigning[appId] = true;
  render();
  try {
    const fresh = await S.store.get(`applications/${appId}`);
    if (fresh && appStatusOf(fresh) === 'assigned') {
      delete S.assigning[appId];
      toast('이미 수락된 신청서예요');
      render();
      return;
    }
    await S.store.update(`applications/${appId}`, { status: 'rejected', rejectedAt: Date.now() });
    delete S.assigning[appId];
    render();
    toast('보류/제외로 표시했어요 · 번호·PIN은 발급하지 않았어요');
  } catch (e) {
    console.error('[12기] 신청서 제외 실패', e);
    delete S.assigning[appId];
    toast('처리에 실패했어요. 잠시 뒤 다시 시도해 주세요');
    render();
  }
}

function hostVoteView() {
  const votes = S.data.votes || {};
  // 첫인상(2부 · 1·2지망) 참고 집계 — final 무시
  const firstTally = tallyVotes(votes, { mode: 'first' });
  const firstPairs = computeMatches(votes, { mode: 'first' }).pairs;
  // 최종 선택(3부 · final) 결과 집계 — first·second 무시, 1인 1커플
  const finalTally = tallyVotes(votes, { mode: 'final' });
  const finalPairs = computeMatches(votes, { mode: 'final' }).pairs;
  const votedCount = Object.keys(votes).length;
  const finalDone = ROSTER.filter((p) => finalPickOf(votes[p.id]));
  const finalMissing = ROSTER.filter((p) => !finalPickOf(votes[p.id]));
  // 2부 첫인상 1:1 방 열기 후보 — 1지망↔1지망(firstOnlyMatches) · 1·2지망 상호(computeMatches first)
  const firstOnlyPairs = firstOnlyMatches(votes).pairs;
  const roomList = Object.entries(S.data.rooms || {}).map(([id, r]) => ({ id, ...(r && typeof r === 'object' ? r : {}) }));
  const r2RoomCount = roomList.filter((r) => r.stage === 'r2').length;
  const finalRoomCount = roomList.length - r2RoomCount;
  const roomsStatus = roomList.length
    ? `지금 열린 1:1 방 ${roomList.length}개${r2RoomCount ? ` · 2부 첫인상 방 ${r2RoomCount}개` : ''}${finalRoomCount ? ` · 최종 매칭 방 ${finalRoomCount}개` : ''} — 방을 열면 이 목록이 새로 바뀌어요.`
    : '지금 열린 1:1 방은 없어요.';

  const finalTallyRows = ROSTER.filter((p) => finalTally[p.id])
    .sort((a, b) => finalTally[b.id].final - finalTally[a.id].final)
    .map((p) => {
      const t = finalTally[p.id];
      return `<div class="tally-row">
        ${nameBadge(p.id, 'sm')}
        <span class="tally-bars">
          <i class="tb final" style="width:${Math.min(100, t.final * 22)}%"></i>
        </span>
        <span class="tally-num">최종 ${t.final}표</span>
      </div>`;
    })
    .join('');

  const firstTallyRows = ROSTER.filter((p) => firstTally[p.id])
    .sort((a, b) => firstTally[b.id].total - firstTally[a.id].total)
    .map((p) => {
      const t = firstTally[p.id];
      return `<div class="tally-row">
        ${nameBadge(p.id, 'sm')}
        <span class="tally-bars">
          <i class="tb first" style="width:${Math.min(100, t.first * 22)}%"></i>
          <i class="tb second" style="width:${Math.min(100, t.second * 18)}%"></i>
        </span>
        <span class="tally-num">1지망 ${t.first} · 2지망 ${t.second}</span>
      </div>`;
    })
    .join('');

  const pairRows = (pairs) =>
    pairs
      .map(
        (p) => `<div class="pair-row">
          ${nameBadge(p.a, 'sm')}
          <span class="heart-line">💘</span>
          ${nameBadge(p.b, 'sm')}
          ${S.data.rooms && S.data.rooms[p.key] ? '<span class="open-mark">방 열림</span>' : ''}
        </div>`
      )
      .join('');

  // 개별 최종 선택 — final 만
  const finalPickRows = ROSTER.map((p) => {
    const v = normalizeVote(votes[p.id]);
    return `<div class="pick-row ${v.final ? '' : 'pending'}">
      ${nameBadge(p.id, 'sm')}
      <span class="pick-row-body">${v.final ? pickSummary(v, false, 'final') : '<span class="muted">최종 선택 안 함</span>'}</span>
    </div>`;
  }).join('');

  // 개별 첫인상 선택 — first·second 만 (final 무시)
  const firstPickRows = ROSTER.map((p) => {
    const v = normalizeVote(votes[p.id]);
    const has = !!(v.first || v.second);
    return `<div class="pick-row ${has ? '' : 'pending'}">
      ${nameBadge(p.id, 'sm')}
      <span class="pick-row-body">${has ? pickSummary(v, false, 'first') : '<span class="muted">첫인상 선택 없음</span>'}</span>
    </div>`;
  }).join('');

  return `<section class="pad host-vote">
    <div class="section-head"><h2>💘 최종 선택 결과</h2><span class="muted">3부 · 최종↔최종</span></div>

    <div class="card final-status ${ROSTER.length && !finalMissing.length ? 'ok' : 'warn'}">
      <span class="mini-label">최종 선택 완료</span>
      <b class="final-count">최종 선택 완료 ${finalDone.length} / ${ROSTER.length}명 · 최종 매칭 ${finalPairs.length}쌍</b>
      ${
        !ROSTER.length
          ? '<p class="muted">참가자가 아직 없어요.</p>'
          : finalMissing.length
            ? `<p class="final-missing">⚠️ 최종 미선택 ${finalMissing.length}명: ${finalMissing.map((p) => esc(nameOf(p.id))).join(', ')}</p>`
            : '<p class="final-ok">모두 최종 선택을 제출했어요 🎉</p>'
      }
      <p class="section-note">최종 매칭은 <b>최종 선택 ↔ 최종 선택</b>이 서로 맞은 두 사람만 1쌍(1인 1커플)이에요. 1·2지망(첫인상)은 반영되지 않아요.</p>
    </div>

    <div class="card final-pairs-card">
      <span class="mini-label">최종 매칭 ${finalPairs.length}쌍 (최종 선택 기준)</span>
      ${finalPairs.length ? pairRows(finalPairs) : '<p class="muted">최종 선택을 서로 고른 커플이 아직 없어요.</p>'}
    </div>

    <button class="btn reveal block" data-act="reveal">💘 결과 공개 &amp; 매칭방 열기</button>

    <div class="card final-tally-card">
      <span class="mini-label">최종 선택 받은 표 (final)</span>
      ${finalTallyRows || '<p class="muted">아직 최종 선택이 없어요.</p>'}
    </div>

    <div class="section-head"><h3>최종 선택 관계도</h3><span class="muted">최종 선택만</span></div>
    ${arrowChartSVG({ votes, showAll: true, mode: 'final' })}

    <div class="section-head"><h3>개별 최종 선택</h3></div>
    <div class="pick-list card">${finalPickRows || '<p class="muted">아직 참가자가 없어요.</p>'}</div>

    <div class="first-ref-block">
      <div class="section-head"><h2>🎈 첫인상 참고</h2><span class="muted">2부 · 1·2지망만 · 최종 무관</span></div>
      <p class="section-note">2부 첫인상(1지망·2지망) 기록이에요. <b>최종 매칭에는 전혀 반영되지 않아요.</b></p>
      <div class="card first-pairs-card">
        <span class="mini-label">1·2지망 상호 호감 ${firstPairs.length}쌍 (참고)</span>
        ${firstPairs.length ? pairRows(firstPairs) : '<p class="muted">1·2지망 상호 호감이 아직 없어요.</p>'}
      </div>
      <div class="card first-room-card">
        <span class="mini-label">💌 1:1 매칭방 열기 <em class="tag-neutral">2부 첫인상 · 최종 선택에 영향 없음</em></span>
        <p class="section-note">2부 첫인상(1지망·2지망)만으로 지금 1:1 방을 열 수 있어요. <b>3부 최종 선택 결과 공개</b>를 누르면 <code>rooms</code> 는 <b>최종 선택(최종↔최종) 커플 방만으로 통째로 교체(set)</b>돼요 — update 가 아니라서 지금 연 2부 방은 남지 않아요.</p>
        <div class="btn-row first-room-btns">
          <button class="btn small primary" type="button" data-act="open-first-rooms" data-mode="first">1지망↔1지망 방 열기 · ${firstOnlyPairs.length}쌍</button>
          <button class="btn small ghost" type="button" data-act="open-first-rooms" data-mode="first2">1·2지망 상호 방 열기 · ${firstPairs.length}쌍</button>
        </div>
        <p class="muted first-room-current">${esc(roomsStatus)}</p>
      </div>
      <div class="card first-tally-card">
        <span class="mini-label">첫인상 받은 표 (1·2지망만)</span>
        ${firstTallyRows || '<p class="muted">아직 1·2지망 표가 없어요.</p>'}
      </div>
      ${arrowChartSVG({ votes, showAll: true, mode: 'first' })}
      <div class="section-head"><h3>개별 첫인상 선택 (참고)</h3><span class="muted">1·2지망만</span></div>
      <div class="pick-list card">${firstPickRows || '<p class="muted">아직 참가자가 없어요.</p>'}</div>
    </div>

    <p class="section-note center">전체 투표 도착 ${votedCount}/${ROSTER.length}명</p>
  </section>`;
}

function annView() {
  const anns = sortedAnnouncements();
  return `<section class="pad">
    <div class="section-head"><h2>방송하기</h2></div>
    <form class="ann-form" data-form="ann">
      <textarea id="annInput" name="text" class="text-area" rows="6" maxlength="${ANN_MAX}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="전체 공지를 입력하세요 (여러 줄 그대로 보여요)">${esc(S.drafts.ann || '')}</textarea>
      <button class="btn primary block" type="submit">📢 전체에게 보내기</button>
    </form>
    <div class="quick-row">
      ${['잠시 후 시작합니다 ⏰', '질문은 사회자 1:1로 주세요 💌', '1지망·2지망 골라 주세요 💘', '결과 곧 발표합니다 ✨']
        .map((t) => `<button class="chip" data-act="quick-ann" data-text="${esc(t)}">${esc(t)}</button>`)
        .join('')}
    </div>

    <div class="section-head"><h2>보낸 공지</h2><span class="muted" data-live="ann-count">${anns.length}개</span></div>
    <div class="ann-list" data-live="ann-list">
      ${
        anns.length
          ? anns
              .map(
                (a) => `<div class="ann">
                  <p>${esc(a.text)}</p>
                  <span class="ann-time">${fmtDateTime(a.at)}</span>
                  <button class="mini-btn" data-act="del-ann" data-id="${a.id}">삭제</button>
                </div>`
              )
              .join('')
          : '<p class="muted">아직 보낸 공지가 없어요.</p>'
      }
    </div>
  </section>`;
}

/* ---------------- 채팅 화면 ---------------- */

/** 지금 열린 1:1 대화의 메시지 목록 (사회자 스레드 · 매칭방 공통) */
function chatMessages() {
  const c = S.chat;
  if (!c || !S.me) return [];
  if (c.kind === 'host') return S.me.role === 'host' ? threadList(c.pid) : myThread();
  return Object.entries(S.data.roomChat || {})
    .map(([id, m]) => ({ ...m, id }))
    .sort((a, b) => (a.at || 0) - (b.at || 0));
}

function chatScreen() {
  const c = S.chat;
  if (!c) return mainScreen();
  let titleHtml = '';
  let subHtml = '';
  let msgs = [];
  let isHostThread = true;

  if (c.kind === 'host') {
    isHostThread = true;
    const pid = c.pid;
    if (S.me.role === 'host') {
      const p = personOf(pid);
      titleHtml = nameBadge(pid, 'md');
      subHtml = `${esc(ageLabelOf(pid))}${p && p.intro ? ` · ${esc(p.intro)}` : ''}`;
    } else {
      titleHtml = '<span class="badge host">🎤 사회자</span>';
      subHtml = '무엇이든 물어보세요';
    }
  } else {
    isHostThread = false;
    const room = (S.data.rooms || {})[c.roomId] || {};
    const partnerId = room.a === S.me.pid ? room.b : room.a;
    titleHtml = partnerId ? nameBadge(partnerId, 'md') : '매칭 1:1';
    subHtml = partnerId
      ? `${esc(ageLabelOf(partnerId))} · 비밀 대화`
      : '비밀 대화';
  }
  msgs = chatMessages();

  const myId = S.me.role === 'host' ? 'host' : S.me.pid;
  return `
    <header class="chat-head">
      <button class="icon-btn" data-act="close-chat" aria-label="뒤로">←</button>
      <div class="chat-title" data-live="chat-title"><b>${titleHtml}</b><span class="chat-sub">${subHtml}</span></div>
      ${isHostThread && S.me.role === 'host' ? '' : '<span class="badge lock-badge">🔒</span>'}
    </header>
    ${S.me.role === 'participant' ? `<div class="vote-banner-slot" data-live="vote-banner">${voteRoundBanner()}</div>` : ''}
    <main class="scroll chat-scroll" id="scroll" data-live="chat-msgs">
      <div class="chat-intro">
        ${
          isHostThread
            ? S.me.role === 'host'
              ? `${esc(nameOf(c.pid))}${teamChipOf(c.pid)}님과의 1:1 대화예요. 다른 참가자에게는 보이지 않아요.`
              : '🎤 사회자와의 1:1 대화예요. 다른 참가자에게는 보이지 않아요.'
            : '💘 매칭된 두 사람만 볼 수 있는 비밀방이에요.'
        }
      </div>
      ${genderLegend('inchat')}
      ${msgs.length ? msgs.map((m) => chatBubble(m, myId)).join('') : emptyState('아직 대화가 없어요', '먼저 인사를 건네 보세요')}</main>
    ${newMsgDock('main')}
    ${composer('chat', '메시지를 입력하세요', 'chatInput', { voice: true })}
    ${S.me.role === 'participant' ? tabbar() : ''}
  `;
}

function chatBubble(m, myId) {
  if (m.type === 'system') return `<div class="sysmsg"><span>${esc(m.text)}</span></div>`;
  const mine = m.from === myId;
  const fromHost = m.from === 'host';
  const voice = m.audio ? voiceBubbleHtml(m) : '';
  return `<div class="msg chat ${mine ? 'mine' : ''}${voice ? ' has-voice' : ''}" data-msg-id="${esc(m.id || '')}">
    <div class="msg-head">${fromHost ? '<span class="badge host sm">🎤 사회자</span>' : msgWho(m.from)}</div>
    ${m.text ? `<div class="msg-body">${esc(m.text)}</div>` : ''}
    ${voice}
    <div class="msg-time">${fmtTime(m.at)}</div>
  </div>`;
}

/* ---------------- 이벤트 ---------------- */

function wireEvents() {
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    handleAction(act, el, e);
  });

  document.addEventListener('submit', (e) => {
    const form = e.target.closest('form[data-form]');
    if (!form) return;
    e.preventDefault();
    // 한글 조합 중(Enter 확정 키 등)에는 보내지 않아요 — 잘린 글자·중복 전송 방지
    if (S.composing) return;
    handleSubmit(form.dataset.form, form);
  });

  // 사진은 늦게 디코딩돼서 높이가 나중에 커지므로, 바닥을 보고 있는 창만 다시 맨 아래로
  document.addEventListener(
    'load',
    (e) => {
      const el = e.target;
      if (el && el.classList && el.classList.contains('msg-img')) followVisibleStreams();
    },
    true
  );

  document.addEventListener('change', (e) => {
    const el = e.target;
    if (!el) return;
    if (el.id === 'loungePhoto') {
      const file = el.files && el.files[0];
      el.value = ''; // 같은 사진을 다시 고를 수 있게 비워 둡니다
      pickPhoto(file);
      return;
    }
    if (el.id === 'fYear') {
      const band = ageBandOfYear(S.entry.form.year);
      if (band) {
        S.entry.form.ageBand = band;
        S.entry.error = '';
        render();
      }
      return;
    }
    if (el.id === 'rWho') {
      S.entry.recover.pid = el.value;
    }
  });

  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!el || !el.id) return;
    if (el.id === 'searchInput') {
      // 🔍 라운지 검색 — 180ms 디바운스로만 결과를 다시 계산
      S.search.q = el.value;
      queueSearch();
      return;
    }
    if (draftKeyOf(el.id)) {
      // 입력칸의 현재 값(조합 중간값 포함)을 초안에 그대로 반영
      readDraft(el);
      if (isChatInputId(el.id) && !S.composing) {
        // 한글 조합 중에는 높이를 건드리지 않아요 (일부 모바일에서 조합이 끊기거나 커서가 튕김)
        growChatInput(el);
      }
      // 입력 중이라 미뤄 둔 실시간 갱신을 조합이 아닐 때만 흘려보내요
      if (S.pendingLive && !S.composing) {
        S.pendingLive = false;
        scheduleRender();
      }
      return;
    }
    if (el.id === 'fHandle') S.entry.form.handle = el.value;
    else if (el.id === 'fNick') S.entry.form.nick = el.value;
    else if (el.id === 'fIntro') S.entry.form.intro = el.value;
    else if (el.id === 'fPin') {
      const clean = el.value.replace(/\D/g, '').slice(0, 4);
      if (el.value !== clean) el.value = clean;
      S.entry.form.pin = clean;
    } else if (el.id === 'fYear') {
      const clean = el.value.replace(/\D/g, '').slice(0, 4);
      if (el.value !== clean) el.value = clean;
      S.entry.form.year = clean;
    } else if (el.id === 'rPin') {
      const clean = el.value.replace(/\D/g, '').slice(0, 4);
      if (el.value !== clean) el.value = clean;
      S.entry.recover.pin = clean;
    } else if (el.id === 'codeInput') {
      S.entry.code = el.value;
    } else if (el.id === 'wHandle') {
      S.entry.watch.handle = el.value;
    } else if (el.id === 'wNick') {
      S.entry.watch.nick = el.value;
    } else if (el.id === 'hostPinInput') {
      S.entry.hostPw = el.value;
    } else if (el.id === 'hostAcctPw') {
      S.entry.hostAcctPw = el.value;
    }
  });

  // 한글 IME 조합 상태 추적 — 조합 중에는 입력창 DOM 을 건드리지 않습니다
  const resetCompTimer = () => {
    if (S.compTimer) clearTimeout(S.compTimer);
    S.compTimer = setTimeout(() => {
      S.compTimer = null;
      S.composing = false;
    }, 4000);
  };
  document.addEventListener('compositionstart', () => {
    S.composing = true;
    S.compGuardUntil = 0;
    resetCompTimer();
  });
  document.addEventListener('compositionupdate', () => {
    resetCompTimer();
  });
  document.addEventListener('compositionend', (e) => {
    if (S.compTimer) {
      clearTimeout(S.compTimer);
      S.compTimer = null;
    }
    S.composing = false;
    // Safari/iOS 는 compositionend 뒤에 마지막 input 이 따로 옵니다.
    // 그 사이 실시간 갱신이 초안으로 입력칸을 덮지 않도록 잠깐 유예하고,
    // 조합이 확정된 현재 값을 바로 초안에 반영해 둡니다.
    S.compGuardUntil = performance.now() + 80;
    const el = e.target;
    if (el && el.id && draftKeyOf(el.id)) {
      readDraft(el);
      if (isChatInputId(el.id)) growChatInput(el);
    }
    if (S.pendingLive) {
      S.pendingLive = false;
      scheduleRender();
    }
  });
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      if (isTypingInScreen()) return;
      // 입력칸 밖으로 나가면 조합 상태가 남지 않게 정리하고, 미뤄 둔 렌더를 흘려보냅니다
      S.composing = false;
      S.compGuardUntil = 0;
      if (S.compTimer) {
        clearTimeout(S.compTimer);
        S.compTimer = null;
      }
      if (S.pendingLive) {
        S.pendingLive = false;
        scheduleRender();
      }
    }, 0);
  });

  /** 데스크톱 PC(마우스·트랙패드 같은 fine pointer)인지 — 응원단 입력창 Enter 전송 판별용
   *  터치 위주 기기(모바일·iPadOS)는 (hover: hover) and (pointer: fine) 이 false 라 모바일 규칙 그대로 */
  function isFinePointerDesktop() {
    try {
      return !!(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches);
    } catch (_) {
      return false;
    }
  }

  document.addEventListener('keydown', (e) => {
    // 채팅 입력창(라운지·1:1·응원단)은 모두 textarea — Enter 는 '줄바꿈'
    //   · 모바일 키보드: Enter 줄바꿈, 전송은 오른쪽 ↑ 버튼(enterkeyhint="enter")
    //   · 데스크톱 라운지·1:1: Enter / Shift+Enter 모두 줄바꿈, 전송은 ↑ 버튼 또는 Ctrl/⌘+Enter
    //   · 데스크톱 응원단 입력창(watchInput): Enter 전송, Shift+Enter 줄바꿈, Ctrl/⌘+Enter 전송
    if (e.key !== 'Enter' && e.keyCode !== 13) return;
    const el = e.target;
    if (!el || !el.id || !isChatInputId(el.id)) return;
    // 한글 IME 조합 중의 Enter 는 '조합 확정'용 키예요 — 브라우저 기본 동작(조합 확정)에 맡깁니다.
    if (e.isComposing || e.keyCode === 229 || S.composing) return;
    const isWatchInput = el.id === 'watchInput';
    if (isWatchInput && isFinePointerDesktop() && !e.shiftKey && !e.altKey) {
      // PC 응원단: 그냥 Enter(또는 Ctrl/⌘+Enter) → 즉시 전송, Shift+Enter → 줄바꿈
      const watchForm = el.closest('form[data-form="watch"]');
      if (!watchForm) return;
      e.preventDefault();
      if (typeof watchForm.requestSubmit === 'function') watchForm.requestSubmit();
      else watchForm.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      return;
    }
    // Ctrl/⌘+Enter 만 전송 (데스크톱 빠른 전송). 일반 Enter·Shift+Enter 는 줄바꿈이라 그대로 둡니다.
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    const form = el.closest('form[data-form]');
    if (!form) return;
    e.preventDefault();
    if (typeof form.requestSubmit === 'function') form.requestSubmit();
    else form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  });

  document.addEventListener(
    'scroll',
    (e) => {
      const el = e.target;
      if (!el || !el.dataset) return;
      if (el.id === 'scroll') onPaneScroll('main', el);
      else if (el.dataset.paneMsgs) onPaneScroll(el.dataset.paneMsgs, el); // 응원단 2단 각 창
    },
    true
  );

  document.addEventListener('keydown', (e) => {
    // 🔍 검색창: Enter → 다음 결과(↓) / Shift+Enter → 이전 결과(↑)
    if (e.key === 'Enter' || e.keyCode === 13) {
      const el = e.target;
      if (el && el.id === 'searchInput') {
        if (e.isComposing || e.keyCode === 229 || S.composing) return;
        e.preventDefault();
        if (S.search.hits.length) selectHit(S.search.idx + (e.shiftKey ? -1 : 1));
        return;
      }
    }
    if (e.key === 'Escape') {
      if (document.querySelector('.lightbox')) {
        closePhoto();
      } else if (watchProfileSheetEl()) {
        closeWatchProfile();
      } else if (S.gallery.open) {
        closeGallery();
      } else if (S.search.open) {
        closeSearch();
      } else if (S.chat) {
        closeChat();
      }
    }
  });
}

function handleAction(act, el, e) {
  switch (act) {
    /* 입장 — 12기는 사회자 수락 후 받은 개인 링크 또는 승인 코드로만 입장해요 */
    case 'entry-go-form':
      // 현장 직접 입장 폼은 닫혔어요 → 승인 코드 입장 화면으로
      S.entry.step = 'recover';
      S.entry.error = '';
      S.entry.code = '';
      S.entry.recover = { pid: ROSTER[0] ? ROSTER[0].id : '', pin: '' };
      render();
      break;
    case 'entry-go-host':
      S.entry.step = 'host';
      S.entry.hostStage = 'pin';
      S.entry.hostPw = '';
      S.entry.hostAcctPw = '';
      S.entry.hostBusy = false;
      S.entry.error = '';
      setHostPrompt(true);
      startHostLockTimer();
      render();
      focusHostPin();
      break;
    case 'host-acct-back':
      S.entry.hostStage = 'pin';
      S.entry.hostAcctPw = '';
      S.entry.error = '';
      render();
      focusHostPin();
      break;
    case 'retry-security':
      try {
        location.reload();
      } catch (_) {}
      break;
    case 'entry-go-recover':
      S.entry.step = 'recover';
      S.entry.error = '';
      S.entry.code = '';
      S.entry.recover = { pid: ROSTER[0] ? ROSTER[0].id : '', pin: '' };
      render();
      break;
    case 'entry-go-watch': {
      const prof = loadWatchProfile();
      S.entry.step = 'watch';
      S.entry.error = '';
      S.entry.watch = watchEntryFrom(prof);
      render();
      break;
    }
    case 'watch-age':
      S.entry.watch.ageBand = el.dataset.band === 'none' ? 'none' : el.dataset.band;
      S.entry.error = '';
      render();
      break;
    case 'watch-side':
      S.entry.watch.side = el.dataset.side === 'w' ? 'w' : 'm';
      S.entry.error = '';
      render();
      break;
    case 'watch-team':
      S.entry.watch.team = normalizeTeam(el.dataset.team);
      S.entry.error = '';
      render();
      break;
    case 'open-watch-profile':
      openWatchProfile();
      break;
    case 'watch-profile-close':
      closeWatchProfile();
      break;
    case 'watch-set-team':
      setWatchTeam(el.dataset.team || '');
      break;
    case 'toggle-watch-info':
      // 응원단 전용방 상단 안내 박스 접기/펼치기 — 기기 localStorage 에 기억
      S.watchInfoOpen = !S.watchInfoOpen;
      saveInfoFlag(WATCH_INFO_KEY, S.watchInfoOpen);
      render();
      break;
    case 'toggle-watch-lounge-info':
      // 선수단 본채팅방(읽기 전용) 탭 상단 안내·성별 범례 접기/펼치기
      S.watchLoungeInfoOpen = !S.watchLoungeInfoOpen;
      saveInfoFlag(WATCH_LOUNGE_INFO_KEY, S.watchLoungeInfoOpen);
      render();
      break;
    case 'watch-tab':
      S.watchTab = el.dataset.tab === 'audience' ? 'audience' : 'lounge';
      S.watchNear[S.watchTab] = true;
      bumpNav();
      clearScrollIntents();
      setScrollIntent(S.watchTab, 'bottom');
      render();
      break;
    case 'newmsg-bottom': {
      // '↓ 새 메시지' 버튼 → 맨 아래로 이동하고 버튼을 지운다
      const key = ['main', 'lounge', 'audience'].includes(el.dataset.key) ? el.dataset.key : 'main';
      const stream = scrollStreams().find((s) => s.key === key);
      const box = stream ? stream.box() : null;
      const stt = scrollStateOf(key);
      stt.near = true;
      stt.unseen = 0;
      if (stream && stream.hold) S[stream.hold] = 0;
      if (key === 'main') S.nearBottom = true;
      if (box) {
        S.scrollSkipUntil = performance.now() + 400;
        box.scrollTop = latestTopOf(key, box, stream && stream.latest);
      }
      updateNewMsgBtn(key);
      scheduleRender();
      break;
    }
    case 'entry-back':
      S.entry.step = 'start';
      S.entry.error = '';
      S.entry.hostPw = '';
      S.entry.hostAcctPw = '';
      S.entry.hostStage = 'pin';
      S.entry.hostBusy = false;
      S.entry.code = '';
      setHostPrompt(false);
      stopHostLockTimer();
      render();
      break;
    case 'join-side':
      S.entry.form.side = el.dataset.side === 'w' ? 'w' : 'm';
      S.entry.error = '';
      render();
      break;
    case 'join-age':
      S.entry.form.ageBand = el.dataset.band;
      S.entry.form.year = '';
      S.entry.error = '';
      render();
      break;
    case 'join-team':
      S.entry.form.team = normalizeTeam(el.dataset.team);
      S.entry.error = '';
      render();
      break;

    /* 이전 대화 더 보기 — 120건씩 더 펼치고 보던 위치 유지 */
    case 'load-more': {
      const kind = el.dataset.kind === 'audience' ? 'audience' : 'lounge';
      const box =
        S.me && S.me.role === 'audience'
          ? document.querySelector(`[data-pane-msgs="${kind === 'audience' ? 'audience' : 'lounge'}"]`)
          : document.getElementById('scroll');
      const top = box ? box.scrollTop : 0;
      const height = box ? box.scrollHeight : 0;
      if (kind === 'audience') S.audLimit += PAGE_SIZE;
      else S.loungeLimit += PAGE_SIZE;
      clearScrollIntents();
      S.anchor = { kind, top, height };
      render();
      break;
    }

    /* 작대기 투표 안내 배너 닫기 (그 라운드에서만) */
    case 'dismiss-vote-banner':
      dismissVoteBanner(el.dataset.round);
      break;

    /* 화면 이동 */
    case 'tab':
      leaveVoice();
      S.tab = el.dataset.tab;
      S.chat = null;
      S.pendingImg = null;
      S.replyTo = null;
      S.replyWatch = null;
      bumpNav();
      clearScrollIntents();
      S.nearBottom = S.tab === 'lounge';
      setScrollIntent('main', S.tab === 'lounge' ? 'bottom' : 0);
      render();
      break;
    case 'host-tab':
      leaveVoice();
      S.hostTab = el.dataset.tab;
      S.chat = null;
      S.pendingImg = null;
      S.replyTo = null;
      S.replyWatch = null;
      bumpNav();
      clearScrollIntents();
      S.nearBottom = el.dataset.tab === 'lounge';
      setScrollIntent('main', el.dataset.tab === 'lounge' || el.dataset.tab === 'watch' ? 'bottom' : 0);
      render();
      break;
    case 'close-chat':
      closeChat();
      break;
    case 'logout':
      logout();
      break;

    /* 작대기 */
    case 'pick':
      saveVote(el.dataset.kind, el.dataset.id);
      break;
    case 'submit-final':
      submitFinal();
      break;

    /* 1:1 */
    case 'open-host-chat':
      S.replyTo = null;
      S.replyWatch = null;
      if (S.me.role === 'host') {
        toast('참가자를 명단에서 골라 주세요');
        S.hostTab = 'roster';
        render();
      } else {
        S.chat = { kind: 'host', pid: S.me.pid };
        bumpNav();
        clearScrollIntents();
        setScrollIntent('main', 'bottom');
        S.nearBottom = true;
        render();
      }
      break;
    case 'open-dm':
      S.replyTo = null;
      S.replyWatch = null;
      S.chat = { kind: 'host', pid: el.dataset.id };
      bumpNav();
      clearScrollIntents();
      setScrollIntent('main', 'bottom');
      S.nearBottom = true;
      render();
      break;
    case 'open-room':
      S.replyTo = null;
      S.replyWatch = null;
      openRoomChat(el.dataset.room);
      break;

    /* 사회자 */
    case 'set-round':
      setRound(el.dataset.round);
      break;
    case 'round-next':
      stepRound(1);
      break;
    case 'round-prev':
      stepRound(-1);
      break;
    case 'reveal':
      confirmReveal();
      break;
    case 'open-first-rooms':
      confirmOpenFirstRooms(el.dataset.mode === 'first' ? 'first' : 'first2');
      break;
    case 'reset-session':
      confirmReset();
      break;
    case 'reset-all':
      confirmResetAll();
      break;
    case 'demo-reset':
      confirmDemoReset();
      break;
    case 'quick-ann':
      sendAnnouncement(el.dataset.text);
      break;
    case 'del-ann':
      S.store.remove(`announcements/${el.dataset.id}`).catch((err) => {
        console.error('[12기] 공지 삭제 실패', err);
        toast('공지를 지우지 못했어요');
      });
      toast('공지를 지웠어요');
      break;

    /* 복사 */
    case 'copy-pin': {
      const p = personOf(el.dataset.id);
      copyText(p ? p.pin : '', `${nameOf(el.dataset.id)} PIN 복사 완료`);
      break;
    }
    case 'copy-profile':
      copyText(oneLineProfile(el.dataset.id), `${nameOf(el.dataset.id)} 프로필 복사 완료`);
      break;
    case 'copy-all-list':
      copyText(rosterListText(), '참가자 명단 요약 복사 완료');
      break;
    case 'copy-all-profiles':
      copyText(ROSTER.map((p) => oneLineProfile(p.id)).join('\n'), '프로필 전체 복사 완료');
      break;
    case 'copy-live-url':
      copyText(liveUrl(), '링크 복사 완료');
      break;
    case 'copy-live-text':
      copyText(liveInviteText(), '안내 문구 복사 완료');
      break;
    case 'copy-my-info':
      copyText(myInfoText(S.me.pid), '내 번호+PIN 복사 완료');
      break;
    case 'copy-apply-url':
      copyText(applyUrl(), '12기 신청서 링크 복사 완료');
      break;
    case 'copy-watch-url':
      copyText(watchUrl(), '응원단 링크 복사 완료');
      break;
    case 'copy-watch-text':
      copyText(watchInviteText(), '응원단 안내 문구 복사 완료');
      break;
    case 'copy-watch-apply-url':
      copyText(watchApplyUrl(), '방청 신청서 링크 복사 완료');
      break;
    case 'copy-watch-apply-text':
      copyText(watchApplyInviteText(), '방청 안내 문구 복사 완료');
      break;
    case 'copy-apply-text':
      copyText(applyInviteText(), '신청 안내 문구 복사 완료');
      break;
    case 'copy-invite':
      copyText(inviteText(el.dataset.id), `${nameOf(el.dataset.id)} 링크+프로필 복사 완료`);
      break;
    case 'copy-link':
      copyText(inviteUrl(el.dataset.id), `${nameOf(el.dataset.id)} 초대 링크 복사 완료`);
      break;
    case 'copy-dm':
      copyText(inviteDmText(el.dataset.id), `${nameOf(el.dataset.id)} 초대 DM 문구 복사 완료`);
      break;
    case 'copy-pending-list':
      copyText(pendingListText(), '대기 신청 요약 복사 완료');
      break;
    case 'copy-invite-link': {
      const pid = el.dataset.id;
      copyText(personalInviteUrl(pid), `${nameOf(pid)} 개인 초대 링크 복사 완료`);
      break;
    }
    case 'accept-app':
    case 'assign-app':
      acceptApplication(el.dataset.id);
      break;
    case 'reject-app':
      rejectApplication(el.dataset.id);
      break;
    case 'apply-filter':
      S.applyFilter = ['all', 'pending', 'assigned', 'rejected'].includes(el.dataset.filter) ? el.dataset.filter : 'all';
      render();
      break;
    case 'host-tab-apply':
      S.hostTab = 'apply';
      S.chat = null;
      S.pendingImg = null;
      S.replyTo = null;
      S.replyWatch = null;
      S.nearBottom = false;
      bumpNav();
      clearScrollIntents();
      setScrollIntent('main', 0);
      render();
      break;

    /* 라운지 답장(대댓글) */
    case 'reply': {
      const id = el.dataset.id;
      const src = S.data.lounge && S.data.lounge[id];
      if (!src || src.type === 'system') {
        toast('답장할 메시지를 찾지 못했어요');
        break;
      }
      S.replyTo = { id, pid: src.pid, sender: nameOf(src.pid), text: replySummary(src) };
      S.nearBottom = true;
      setScrollIntent('main', 'bottom');
      render();
      const input = document.getElementById('loungeInput');
      if (input) {
        try {
          input.focus({ preventScroll: true });
        } catch (_) {
          input.focus();
        }
        growChatInput(input);
      }
      break;
    }
    case 'cancel-reply':
      S.replyTo = null;
      render();
      break;
    /* 응원단 창 답장(지정 댓글) */
    case 'reply-watch': {
      const id = el.dataset.id;
      const src = S.data.audienceChat && S.data.audienceChat[id];
      if (!src || !src.text) {
        toast('답장할 메시지를 찾지 못했어요');
        break;
      }
      S.replyWatch = {
        id,
        from: src.from || '',
        sender: audienceSenderName(src),
        side: src.side || '',
        text: replySummary(src),
      };
      if (S.me.role === 'audience') {
        S.watchTab = 'audience';
        S.watchNear.audience = true;
        bumpNav();
        clearScrollIntents();
        setScrollIntent('audience', 'bottom');
      } else {
        clearScrollIntents();
        setScrollIntent('main', 'bottom');
      }
      render();
      const input = document.getElementById('watchInput');
      if (input) {
        try {
          input.focus({ preventScroll: true });
        } catch (_) {
          input.focus();
        }
        growChatInput(input);
      }
      break;
    }
    case 'cancel-reply-watch':
      S.replyWatch = null;
      render();
      break;
    case 'jump-msg': {
      const target = msgNode(el.dataset.target);
      if (!target) {
        toast('원본 메시지를 찾지 못했어요 (오래된 대화는 지워질 수 있어요)');
        break;
      }
      scrollToMsg(target);
      break;
    }

    /* 🔍 라운지 검색 */
    case 'open-search':
      openSearch();
      break;
    case 'search-close':
      closeSearch();
      break;
    case 'search-prev':
      selectHit(S.search.idx - 1);
      break;
    case 'search-next':
      selectHit(S.search.idx + 1);
      break;
    case 'search-jump': {
      const i = S.search.hits.findIndex((h) => h.id === el.dataset.id);
      if (i >= 0) selectHit(i);
      break;
    }
    case 'search-toggle-list': {
      if (!S.search.q.trim() || !S.search.hits.length) break;
      S.search.listOpen = !S.search.listOpen;
      updateSearchPanel();
      break;
    }

    /* 🖼️ 라운지 사진첩 */
    case 'open-gallery':
      openGallery();
      break;
    case 'gallery-close':
      closeGallery();
      break;
    case 'gallery-sort': {
      S.gallery.sort = S.gallery.sort === 'old' ? 'new' : 'old';
      const grid = document.querySelector('.gallery-sheet .gallery-grid');
      if (grid) grid.scrollTop = 0;
      refreshGallery(true);
      break;
    }
    case 'gallery-open': {
      const id = el.dataset.id;
      const p = galleryPhotos().find((x) => x.id === id);
      if (p) openPhoto(p.img);
      break;
    }

    /* 라운지 사진 (사회자) */
    case 'pick-photo': {
      const input = document.getElementById('loungePhoto');
      if (input) input.click();
      break;
    }
    case 'cancel-photo':
      S.pendingImg = null;
      render();
      toast('사진을 붙이지 않았어요');
      break;
    case 'view-photo': {
      const img = el.tagName === 'IMG' ? el : el.querySelector('img');
      if (img) openPhoto(img.getAttribute('src'));
      break;
    }

    /* 선수단 음성 메시지 */
    case 'voice-start':
      startVoiceRecording(el.dataset.form || 'lounge');
      break;
    case 'voice-cancel':
      cancelVoiceRecording();
      break;
    case 'voice-send':
      sendVoiceRecording();
      break;
    case 'voice-toggle':
      voiceToggle(el.dataset.id);
      break;
    case 'voice-seek':
      voiceSeek(el.dataset.id, e, el);
      break;

    /* 모달 */
    case 'modal-ok':
      resolveModal(true);
      break;
    case 'modal-cancel':
      resolveModal(false);
      break;
    default:
      break;
  }
}

/* ---------------- 사회자 비밀번호 확인 ----------------
   · 평문 비밀번호는 어디에도 저장하지 않고, config.js 의 s12 기수 고유 솔트 + SHA-256 해시로만 확인해요
   · 인증 토큰은 이 탭의 sessionStorage 에만 둬요 (탭을 닫거나 '사회자 화면 나가기'를 누르면 사라짐)
   · 5회 연속 틀리면 30초 동안 입력을 막아요 (sessionStorage 에 남겨 새로고침으로도 우회되지 않아요) */

const HOST_AUTH_KEY = 'ls.s12.hostAuth';
const HOST_PROMPT_KEY = 'ls.s12.hostPrompt';
const HOST_LOCK_KEY = 'ls.s12.hostLock';
const HOST_AUTH_TOKEN = String(HOST_PIN_HASH || '').slice(0, 16);
const HOST_MAX_FAILS = 5;
const HOST_LOCK_MS = 30000;
let hostLockTimer = null;

function setHostPrompt(on) {
  try {
    if (on) sessionStorage.setItem(HOST_PROMPT_KEY, '1');
    else sessionStorage.removeItem(HOST_PROMPT_KEY);
  } catch (_) {}
}

function hasHostPrompt() {
  try {
    return sessionStorage.getItem(HOST_PROMPT_KEY) === '1';
  } catch (_) {
    return false;
  }
}

function loadHostAuth() {
  try {
    const token = sessionStorage.getItem(HOST_AUTH_KEY) || '';
    return !!HOST_AUTH_TOKEN && token === HOST_AUTH_TOKEN;
  } catch (_) {
    return false;
  }
}

function hostLockState() {
  try {
    const v = JSON.parse(sessionStorage.getItem(HOST_LOCK_KEY) || 'null');
    if (v && typeof v === 'object') return { fails: Number(v.fails) || 0, until: Number(v.until) || 0 };
  } catch (_) {}
  return { fails: 0, until: 0 };
}

function saveHostLock(v) {
  try {
    sessionStorage.setItem(HOST_LOCK_KEY, JSON.stringify(v));
  } catch (_) {}
}

function hostLockRemaining() {
  const st = hostLockState();
  return Math.max(0, Math.ceil((st.until - Date.now()) / 1000));
}

function stopHostLockTimer() {
  if (hostLockTimer) clearInterval(hostLockTimer);
  hostLockTimer = null;
}

function startHostLockTimer() {
  stopHostLockTimer();
  if (hostLockRemaining() <= 0) return;
  hostLockTimer = setInterval(() => {
    if (S.entry.step !== 'host') {
      stopHostLockTimer();
      return;
    }
    if (hostLockRemaining() <= 0) {
      stopHostLockTimer();
      saveHostLock({ fails: 0, until: 0 });
      S.entry.error = '';
      render();
      focusHostPin();
      toast('이제 비밀번호를 다시 입력할 수 있어요');
      return;
    }
    render();
  }, 1000);
}

async function hashHostPassword(input) {
  const data = new TextEncoder().encode(`${HOST_PIN_SALT}:${input}`);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function focusHostPin() {
  setTimeout(() => {
    const el = document.getElementById('hostPinInput');
    if (el && S.entry.step === 'host' && S.entry.hostStage !== 'account' && !el.disabled) {
      try {
        el.focus({ preventScroll: true });
      } catch (_) {}
    }
  }, 0);
}

function focusHostAcct() {
  setTimeout(() => {
    const el = document.getElementById('hostAcctPw');
    if (el && S.entry.step === 'host' && S.entry.hostStage === 'account' && !el.disabled) {
      try {
        el.focus({ preventScroll: true });
      } catch (_) {}
    }
  }, 0);
}

/** 사회자 로그인 실패 횟수 +1 → 5회면 30초 잠금 (화면 PIN·계정 비밀번호 공통) */
function hostAuthFail(inputEl, message) {
  const st = hostLockState();
  const fails = (st.until && st.until <= Date.now() ? 0 : st.fails) + 1;
  if (inputEl) {
    inputEl.value = '';
    inputEl.blur();
  }
  if (fails >= HOST_MAX_FAILS) {
    saveHostLock({ fails: HOST_MAX_FAILS, until: Date.now() + HOST_LOCK_MS });
    S.entry.error = `비밀번호를 ${HOST_MAX_FAILS}번 잘못 입력했어요. ${Math.ceil(HOST_LOCK_MS / 1000)}초 뒤에 다시 시도해 주세요`;
    render();
    startHostLockTimer();
    toast(`🔒 ${Math.ceil(HOST_LOCK_MS / 1000)}초 동안 다시 시도할 수 없어요`);
    return;
  }
  saveHostLock({ fails, until: 0 });
  S.entry.error = `${message || '비밀번호가 달라요'} (${fails}/${HOST_MAX_FAILS})`;
  render();
  if (S.entry.hostStage === 'account') focusHostAcct();
  else focusHostPin();
}

async function submitHostPin() {
  if (S.entry.step !== 'host') return;
  if (hostLockRemaining() > 0) {
    startHostLockTimer();
    render();
    return;
  }
  // 잠금 시간이 지났으면 실패 횟수 초기화
  const prev = hostLockState();
  if (prev.until && prev.until <= Date.now()) saveHostLock({ fails: 0, until: 0 });

  const inputEl = document.getElementById('hostPinInput');
  const value = String((inputEl ? inputEl.value : S.entry.hostPw) || '');
  if (!value) {
    S.entry.error = '비밀번호를 입력해 주세요';
    if (inputEl) inputEl.blur();
    render();
    focusHostPin();
    return;
  }
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    S.entry.error = '지금 주소에서는 비밀번호를 확인할 수 없어요. https 주소로 다시 열어 주세요.';
    if (inputEl) inputEl.blur();
    render();
    return;
  }

  let ok = false;
  try {
    ok = (await hashHostPassword(value)) === HOST_PIN_HASH;
  } catch (_) {
    ok = false;
  }

  if (ok) {
    saveHostLock({ fails: 0, until: 0 });
    stopHostLockTimer();
    S.entry.hostPw = '';
    S.entry.error = '';
    if (inputEl) inputEl.blur();

    if (S.mode === 'demo') {
      // 체험 모드 — Firebase 없이 바로 사회자 화면 (이 기기에서만)
      try {
        await S.store.hostSignIn(S.store.hostEmail || 'demo', 'demo');
      } catch (_) {}
      login({ role: 'host' });
      toast('사회자로 입장했어요 🎤');
      return;
    }
    if (S.mode === 'blocked') {
      S.entry.error = 'Firebase 연결에 실패해 사회자 화면을 열 수 없어요 · 인터넷 연결을 확인한 뒤 다시 열어 주세요';
      render();
      return;
    }
    if (S.store.isHost()) {
      // 같은 세션에서 이미 사회자 계정으로 로그인되어 있어요
      login({ role: 'host' });
      toast('사회자로 입장했어요 🎤');
      return;
    }
    // 2단계 — Firebase 사회자 계정 비밀번호를 받아요
    S.entry.hostStage = 'account';
    S.entry.hostAcctPw = '';
    S.entry.error = '';
    render();
    focusHostAcct();
    return;
  }

  const st = hostLockState();
  const fails = (st.until && st.until <= Date.now() ? 0 : st.fails) + 1;
  S.entry.hostPw = '';
  if (inputEl) inputEl.value = '';
  if (fails >= HOST_MAX_FAILS) {
    saveHostLock({ fails: HOST_MAX_FAILS, until: Date.now() + HOST_LOCK_MS });
    S.entry.error = `비밀번호를 ${HOST_MAX_FAILS}번 잘못 입력했어요. ${Math.ceil(HOST_LOCK_MS / 1000)}초 뒤에 다시 시도해 주세요`;
    if (inputEl) inputEl.blur();
    render();
    startHostLockTimer();
    toast(`🔒 ${Math.ceil(HOST_LOCK_MS / 1000)}초 동안 다시 시도할 수 없어요`);
    return;
  }
  saveHostLock({ fails, until: 0 });
  S.entry.error = `비밀번호가 달라요 (${fails}/${HOST_MAX_FAILS})`;
  if (inputEl) inputEl.blur();
  render();
  focusHostPin();
}

/** 2단계 — Firebase 사회자 계정(이메일/비밀번호) 로그인 · 성공해야 민감 데이터를 읽어요 */
async function submitHostAccount() {
  if (S.entry.step !== 'host' || S.entry.hostStage !== 'account') return;
  if (S.entry.hostBusy) return;
  if (hostLockRemaining() > 0) {
    startHostLockTimer();
    render();
    return;
  }
  const prev = hostLockState();
  if (prev.until && prev.until <= Date.now()) saveHostLock({ fails: 0, until: 0 });

  const inputEl = document.getElementById('hostAcctPw');
  const pw = String((inputEl ? inputEl.value : S.entry.hostAcctPw) || '');
  if (!pw) {
    S.entry.error = '사회자 계정 비밀번호를 입력해 주세요';
    render();
    focusHostAcct();
    return;
  }
  S.entry.hostBusy = true;
  S.entry.error = '';
  render();
  let res;
  try {
    res = await S.store.hostSignIn(S.store.hostEmail, pw);
  } catch (e) {
    res = { ok: false, code: (e && e.code) || 'auth/error' };
  }
  S.entry.hostBusy = false;
  if (res && res.ok) {
    saveHostLock({ fails: 0, until: 0 });
    stopHostLockTimer();
    S.entry.hostAcctPw = '';
    S.entry.error = '';
    S.entry.hostStage = 'pin';
    if (inputEl) inputEl.blur();
    login({ role: 'host' });
    toast('사회자로 입장했어요 🎤');
    return;
  }
  const code = (res && res.code) || 'auth/error';
  let msg = authErrorText(code) || '사회자 계정 로그인에 실패했어요';
  if (code === 'not-host') msg = '이 계정은 12기 사회자 계정이 아니에요';
  S.entry.hostAcctPw = '';
  hostAuthFail(inputEl, msg);
}

function closeChat() {
  leaveVoice();
  if (roomSub) {
    try {
      roomSub();
    } catch (_) {}
    roomSub = null;
  }
  S.chat = null;
  S.nearBottom = true;
  S.drafts.chat = '';
  bumpNav();
  clearScrollIntents();
  setScrollIntent('main', 0);
  render();
}

/* ---------------- 입장 처리 ---------------- */

function isReservedWatchNick(nick) {
  const n = String(nick || '').trim();
  return n === '사회자' || /^사회자\b/.test(n) || n.toLowerCase() === 'host';
}

/** 공개 닉네임이 비었을 때 성별에 맞춰 '방청남 N' / '방청여 N' (기존 응원단 대화 닉네임과 안 겹치게) */
function nextWatchNick(side, chat) {
  const prefix = side === 'w' ? '방청여' : '방청남';
  const used = new Set();
  Object.values(chat || {}).forEach((m) => {
    const n = String((m && m.nick) || '').trim();
    if (n) used.add(n.toLowerCase());
  });
  Object.values(S.data.audienceApps || {}).forEach((a) => {
    const n = String((a && a.nick) || '').trim();
    if (n) used.add(n.toLowerCase());
  });
  let max = 0;
  used.forEach((n) => {
    const m = n.match(new RegExp('^' + prefix + '\\s*(\\d+)$'));
    if (m) max = Math.max(max, Number(m[1]) || 0);
  });
  let n = max + 1;
  while (used.has(`${prefix} ${n}`.toLowerCase())) n += 1;
  return `${prefix} ${n}`;
}

async function submitWatch() {
  if (S.registering) return;
  const w = S.entry.watch;
  const handleEl = document.getElementById('wHandle');
  const nickEl = document.getElementById('wNick');
  if (handleEl) w.handle = handleEl.value;
  if (nickEl) w.nick = nickEl.value;
  const handle = normalizeHandle(w.handle);
  const side = w.side === 'w' ? 'w' : w.side === 'm' ? 'm' : '';
  let nick = String(w.nick || '').trim().replace(/\s+/g, ' ').slice(0, 10);

  if (!handle) {
    S.entry.error = '스레드 아이디를 적어 주세요 (@ 없이, 본인 확인용으로만 쓰여요)';
    render();
    return;
  }
  if (!isValidHandle(handle)) {
    S.entry.error = '스레드 아이디는 영문·숫자·밑줄(_)·마침표(.)만, 띄어쓰기 없이 2~30자로 적어 주세요';
    render();
    return;
  }
  if (side !== 'm' && side !== 'w') {
    S.entry.error = '성별을 골라 주세요 (남자 / 여자)';
    render();
    return;
  }
  if (nick && isReservedWatchNick(nick)) {
    S.entry.error = '사회자는 쓸 수 없는 닉네임이에요';
    render();
    return;
  }

  const ageBand = ['20', '30', '40', '50'].includes(w.ageBand) ? w.ageBand : 'none';
  const team = normalizeTeam(w.team);
  const prof = loadWatchProfile();
  S.registering = true;
  let chat = null;
  try {
    chat = await S.store.get('audience/chat');
  } catch (_) {
    chat = S.data.audienceChat || null;
  }
  if (!nick) nick = nextWatchNick(side, chat);
  S.registering = false;
  // 🔐 12기: 익명 UID 를 내 응원단 aid 에 연결(claim)해야 프로필·채팅 쓰기가 허용돼요
  const claimed = await claimAudienceAid(prof && prof.aid);
  const aid = claimed.aid;
  const claim = claimed.res;
  if (!claim.ok) {
    S.entry.error = joinErrorText({ error: claim.error || 'auth', code: claim.code });
    render();
    return;
  }
  // 스레드 아이디는 사회자 확인용(비공개 · 사회자만 읽기)으로만 저장하고, 채팅 메시지·화면에는 절대 넣지 않아요
  try {
    await S.store.set(`audience/profiles/${aid}`, { handle, side, nick, team, at: Date.now() });
  } catch (err) {
    console.warn('[12기] 응원단 프로필 저장 실패', err);
  }
  // 응원 구단은 공개 맵(aid → 구단 key)에도 저장 — 팀을 바꾸면 지난 메시지 배지까지 함께 바뀌어요
  try {
    await S.store.set(`audience/teams/${aid}`, team);
  } catch (err) {
    console.warn('[12기] 응원 구단 저장 실패', err);
  }
  const me = { role: 'audience', aid, nick, side, handle, ageBand, team };
  S.entry.error = '';
  login(me);
  toast(`🍿 ${nick} 응원단으로 입장했어요`);
}

async function submitRecover() {
  const r = S.entry.recover;
  const sel = document.getElementById('rWho');
  const pinEl = document.getElementById('rPin');
  if (sel) r.pid = sel.value;
  if (pinEl) r.pin = pinEl.value;
  const pin = String(r.pin || '').replace(/\D/g, '');
  if (!r.pid || !byId(r.pid)) {
    S.entry.error = '내 번호를 골라 주세요';
    render();
    return;
  }
  if (!/^\d{4}$/.test(pin)) {
    S.entry.error = 'PIN 숫자 4자리를 넣어 주세요';
    render();
    return;
  }
  if (S.recovering) return;
  S.recovering = true;
  const res = await enterParticipant(r.pid, pin);
  S.recovering = false;
  if (!res.ok) {
    S.entry.error = joinErrorText(res);
    render();
  }
}

/* ---------------- 보내기 ---------------- */

async function handleSubmit(kind, form) {
  if (kind === 'host-pin') {
    await submitHostPin();
    return;
  }
  if (kind === 'host-account') {
    await submitHostAccount();
    return;
  }
  if (kind === 'join') {
    // 현장 직접 입장 폼은 닫혔어요 — 신청서 + 사회자 수락(승인 코드)으로만 입장
    S.entry.step = 'recover';
    S.entry.error = '';
    toast('12기는 사회자 수락 후 받은 개인 입장 링크 또는 번호·PIN으로 입장해요');
    render();
    return;
  }
  if (kind === 'recover') {
    await submitRecover();
    return;
  }
  if (kind === 'watch-join') {
    await submitWatch();
    return;
  }
  if (kind === 'watch') {
    const winput = form.querySelector('.chat-input');
    const wtext = (winput ? winput.value : '').trim();
    if (!wtext || !S.me) return;
    if (wtext.length > MAX_MSG) {
      toast(`메시지는 ${MAX_MSG}자까지 보낼 수 있어요`);
      return;
    }
    const isHost = S.me.role === 'host';
    const msg = {
      from: isHost ? 'host' : S.me.aid,
      nick: isHost ? '사회자' : S.me.nick,
      ageBand: isHost ? '' : S.me.ageBand || 'none',
      side: isHost ? '' : S.me.side || '',
      team: isHost ? '' : normalizeTeam(S.me.team),
      text: wtext,
      at: Date.now(),
    };
    // 답장(지정 댓글)이면 원본 응원단 메시지 정보를 선택 필드 replyTo 로 함께 저장 (기존 메시지 구조 그대로)
    if (S.replyWatch) {
      msg.replyTo = {
        id: S.replyWatch.id,
        from: S.replyWatch.from,
        sender: S.replyWatch.sender,
        side: S.replyWatch.side || '',
        text: S.replyWatch.text,
      };
    }
    S.drafts.watch = '';
    S.replyWatch = null;
    if (winput) {
      winput.value = '';
      growChatInput(winput);
    }
    S.watchNear.audience = true;
    // 내가 보낸 메시지는 항상 맨 아래로
    if (S.me.role === 'audience') setScrollIntent('audience', 'bottom');
    else setScrollIntent('main', 'bottom');
    await safePush('audience/chat', msg);
    render();
    return;
  }
  if (kind === 'code') {
    const inp = document.getElementById('codeInput');
    const raw = String((inp ? inp.value : '') || S.entry.code || '').trim();
    const parts = parseInviteCodeParts(raw);
    if (parts) {
      if (S.recovering) return;
      S.recovering = true;
      const res = await enterParticipant(parts.id, parts.pin, { fromCode: true });
      S.recovering = false;
      if (res.ok) {
        S.entry.error = '';
        S.entry.code = '';
      } else {
        S.entry.code = raw;
        S.entry.error = res.error === 'nobody' ? '초대 코드가 맞지 않아요. 사회자에게 다시 확인해 주세요.' : joinErrorText(res);
        render();
      }
    } else {
      S.entry.code = raw;
      S.entry.error = '초대 코드가 맞지 않아요. 사회자에게 다시 확인해 주세요.';
      render();
    }
    return;
  }

  const input = form.querySelector('.chat-input') || form.querySelector('input, textarea');
  const text = (input ? input.value : '').trim();
  // 라운지 사진은 사회자만 — 미리보기로 걸어둔 사진이 있으면 글 없이도 보낼 수 있어요
  const attach = kind === 'lounge' && S.me && S.me.role === 'host' ? safeImg(S.pendingImg) : '';
  if (!text && !attach) return;

  if (kind === 'lounge') {
    if (text.length > LOUNGE_MAX) {
      toast(`라운지 글은 ${LOUNGE_MAX}자까지 보낼 수 있어요`);
      return;
    }
    const isHost = S.me.role === 'host';
    const msg = { pid: isHost ? 'host' : S.me.pid, at: Date.now() };
    if (text) msg.text = text;
    if (attach) msg.img = attach;
    // 답장이면 원본 메시지 정보를 함께 저장 (기존 메시지 구조는 그대로 둡니다)
    if (S.replyTo) {
      msg.replyTo = { id: S.replyTo.id, pid: S.replyTo.pid, sender: S.replyTo.sender, text: S.replyTo.text };
    }
    S.drafts.lounge = '';
    S.pendingImg = null;
    S.replyTo = null;
    S.nearBottom = true;
    setScrollIntent('main', 'bottom');
    if (input) {
      input.value = '';
      growChatInput(input);
    }
    await sendLounge(msg);
    render();
    return;
  }

  if (kind === 'chat') {
    S.drafts.chat = '';
    if (input) {
      input.value = '';
      growChatInput(input);
    }
    const c = S.chat;
    if (!c) return;
    // 내가 보낸 메시지는 항상 맨 아래로
    setScrollIntent('main', 'bottom');
    if (c.kind === 'host') {
      const pid = c.pid;
      const from = S.me.role === 'host' ? 'host' : S.me.pid;
      await safePush(`dm/${pid}`, { from, text, at: Date.now() });
    } else {
      await safePush(`roomChat/${c.roomId}`, { from: S.me.pid, text, at: Date.now() });
    }
    return;
  }

  if (kind === 'ann') {
    if (S.me.role !== 'host') return;
    S.drafts.ann = '';
    if (input) input.value = '';
    await sendAnnouncement(text);
    return;
  }
}

/** 메시지 전송 — 권한/네트워크 오류로 실패해도 화면이 멈추지 않게 안내만 해요 */
async function safePush(path, value) {
  try {
    return await S.store.push(path, value);
  } catch (err) {
    console.error('[12기] 전송 실패', path, err);
    toast(authErrorText((err && err.code) || '') || '보내지 못했어요 · 잠시 뒤 다시 시도해 주세요');
    return '';
  }
}

async function sendLounge(msg) {
  await safePush('lounge', msg);
}

/** id 로 말풍선 DOM 찾기 (라운지·응원단·1:1 모두 data-msg-id 사용) */
function msgNode(id) {
  if (!id) return null;
  const nodes = document.querySelectorAll('.msg[data-msg-id]');
  for (let i = 0; i < nodes.length; i += 1) {
    if (nodes[i].dataset.msgId === id) return nodes[i];
  }
  return null;
}

/** 해당 말풍선을 화면 가운데로 부드럽게 스크롤 + 잠깐 하이라이트 (응원단 2단 창은 .pane-msgs 스크롤) */
function scrollToMsg(target) {
  const sc = target.closest('.pane-msgs') || document.getElementById('scroll');
  if (sc) {
    const scRect = sc.getBoundingClientRect();
    const tRect = target.getBoundingClientRect();
    const pad = Math.max(0, (sc.clientHeight - tRect.height) / 2);
    const top = Math.max(0, sc.scrollTop + (tRect.top - scRect.top) - pad);
    try {
      sc.scrollTo({ top, behavior: 'smooth' });
    } catch (_) {
      sc.scrollTop = top;
    }
  }
  target.classList.remove('msg-flash');
  void target.offsetWidth; // 애니메이션 다시 시작
  target.classList.add('msg-flash');
  if (target._flashTimer) clearTimeout(target._flashTimer);
  target._flashTimer = setTimeout(() => target.classList.remove('msg-flash'), 1600);
}

/* ---------------- 사회자 라운지 사진 ----------------
   예전에는 '긴 변 1000px' 기준이라 1040×2695 같은 세로 요약 카드가 386×1000 으로 줄어
   글씨가 뭉개졌어요. 이제는 '가로폭' 기준으로만 줄입니다 — 가로 1240px 이하·세로 8000px
   이하 원본은 크기를 그대로 두고(1040×2695 → 그대로), 고품질 JPEG(0.95부터)로 압축해
   Data URL 이 1.3MB(1300×1024자 ≈ 원본 1.0MB) 이하가 되는 첫 결과를 씁니다.
   그래도 크면 품질을 낮추고, 그래도 크면 가로·세로를 15%씩 줄여 다시 시도합니다. */

const PHOTO_MAX_W = 1240;
const PHOTO_MAX_H = 8000;
const PHOTO_QUALITIES = [0.95, 0.92, 0.9, 0.86, 0.82, 0.76, 0.7, 0.64];
const PHOTO_MAX_CHARS = 1300 * 1024;
const PHOTO_MAX_TRIES = 8;

function loadPhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('사진을 열지 못했어요'));
    };
    img.src = url;
  });
}

async function compressPhoto(file) {
  const img = await loadPhoto(file);
  const sw = img.naturalWidth || img.width || 1;
  const sh = img.naturalHeight || img.height || 1;
  let capW = PHOTO_MAX_W;
  let capH = PHOTO_MAX_H;
  let out = '';
  for (let tries = 0; tries < PHOTO_MAX_TRIES; tries += 1) {
    // 가로폭 기준으로만 축소 — 세로로 긴 카드도 글씨 크기(가로 해상도)를 지켜요
    const scale = Math.min(1, capW / sw, capH / sh);
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    for (const q of PHOTO_QUALITIES) {
      out = canvas.toDataURL('image/jpeg', q);
      if (out.length <= PHOTO_MAX_CHARS) return out;
    }
    capW = Math.max(1, Math.round(w * 0.85));
    capH = Math.max(1, Math.round(h * 0.85));
  }
  return out;
}

async function pickPhoto(file) {
  if (!file) return;
  if (file.type && !/^image\//.test(file.type)) {
    toast('사진 파일만 붙일 수 있어요');
    return;
  }
  try {
    S.pendingImg = await compressPhoto(file);
    render();
  } catch (err) {
    console.error(err);
    S.pendingImg = null;
    toast('사진을 읽지 못했어요. 다른 사진으로 다시 해 주세요');
    render();
  }
}

function openPhoto(src) {
  if (!safeImg(src)) return;
  closePhoto();
  const box = document.createElement('div');
  box.className = 'lightbox';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', '사진 크게 보기');
  box.innerHTML = `<div class="lightbox-scroll"><img src="${src}" alt="라운지 사진 원본"></div>
    <div class="lightbox-bar"><button class="lightbox-zoom" type="button" data-act="photo-zoom" aria-pressed="false">🔍 원본 크기로 보기</button><span class="lightbox-hint">탭하면 닫혀요</span></div>`;
  box.addEventListener('click', (e) => {
    const zoomBtn = e.target && e.target.closest ? e.target.closest('[data-act="photo-zoom"]') : null;
    if (zoomBtn && box.contains(zoomBtn)) {
      // 세로 카드도 1:1 원본 해상도로 읽을 수 있게 맞춤 ↔ 원본 크기 전환
      const on = box.classList.toggle('zoom');
      zoomBtn.setAttribute('aria-pressed', String(on));
      zoomBtn.textContent = on ? '↩ 화면에 맞추기' : '🔍 원본 크기로 보기';
      const sc = box.querySelector('.lightbox-scroll');
      if (sc) sc.scrollTo(0, 0);
      return;
    }
    closePhoto();
  });
  document.body.appendChild(box);
}

function closePhoto() {
  document.querySelectorAll('.lightbox').forEach((el) => el.remove());
}

/* ---------------- 🔍 라운지 대화 검색 ----------------
   · 🔍 버튼 → 상단에 컴팩트 검색 바가 열려요 (메시지 목록 DOM 은 건드리지 않음)
   · 화면에 그린 120건 창이 아니라 메모리의 전체 메시지(loungeAll/audienceChatAll)를 찾아요
   · 텍스트 키워드 · 호수/팀(남자 5호 · 삼성) · 사진 · 음성 → 여러 단어는 AND
   · 결과 목록을 탭하거나 ↑/↓ 로 매칭 말풍선으로 이동·하이라이트, ✕ 로 즉시 전체 보기 복귀
   · 입력은 180ms 디바운스 — 타자마다 전체를 다시 그리지 않아요 */
const SEARCH_DEBOUNCE_MS = 180;

function normSearch(v) {
  return String(v == null ? '' : v).toLowerCase().replace(/\s+/g, '');
}

/** 지금 보고 있는 창의 검색 대상 — 라운지 / 응원단 전용방 / 사회자의 응원단 창 */
function searchScopeInfo() {
  if (S.me && S.me.role === 'audience') {
    return S.watchTab === 'audience'
      ? { kind: 'audience', label: '응원단 전용방' }
      : { kind: 'lounge', label: '선수단 본채팅방' };
  }
  if (S.me && S.me.role === 'host' && S.hostTab === 'watch') return { kind: 'audience', label: '응원단 창' };
  return { kind: 'lounge', label: '전체 라운지' };
}

/** 검색용 레코드 — 전체 메시지 배열에서 매번 즉석 계산 (메모리 배열이 원본) */
function searchEntries(kind) {
  if (kind === 'audience') {
    return audienceChatAll().map((m) => {
      const t = m.from === 'host' ? null : teamInfoOf(audienceTeamKey(m));
      const teamText = t ? [t.key, t.label, t.name, t.short || ''].join(' ') : '';
      return {
        id: m.id,
        at: m.at || 0,
        text: String(m.text || ''),
        hasImg: false,
        hasVoice: false,
        img: '',
        voiceDur: 0,
        whoHtml: audienceBadge(m, 'sm'),
        senderNorm: normSearch(`${audienceSenderName(m)} ${m.nick || ''}`),
        teamNorm: normSearch(teamText),
      };
    });
  }
  return loungeAll().map((m) => {
    const isSystem = m.type === 'system';
    const isHost = m.pid === 'host';
    const img = isHost ? safeImg(m.img) : '';
    const hasVoice = !!safeAudio(m.audio);
    const t = isHost || isSystem ? null : teamOf(m.pid);
    const teamText = t ? [t.key, t.label, t.name, t.short || ''].join(' ') : '';
    return {
      id: m.id,
      at: m.at || 0,
      text: String(m.text || ''),
      hasImg: !!img,
      hasVoice,
      img,
      voiceDur: Number(m.audioDur) || 0,
      whoHtml: isSystem ? `<span class="badge age sex-none sm"><i class="age-dot"></i>시스템</span>` : msgWho(m.pid),
      senderNorm: normSearch(isSystem ? '시스템' : nameOf(m.pid)),
      teamNorm: normSearch(teamText),
    };
  });
}

/** 검색어 한 단어가 이 메시지와 맞는지 — 사진/음성은 미디어 종류로도 매칭 */
function tokenMatchesEntry(e, tokRaw) {
  const tok = String(tokRaw || '').trim().toLowerCase();
  if (!tok) return true;
  const nt = normSearch(tok);
  if (tok === '사진' || tok === '사진첩' || tok === 'photo') {
    if (e.hasImg) return true;
  } else if (tok === '음성' || tok === '음성메시지' || tok === '보이스' || tok === 'voice') {
    if (e.hasVoice) return true;
  }
  if (nt && (e.senderNorm.includes(nt) || (e.teamNorm && e.teamNorm.includes(nt)))) return true;
  return e.text.toLowerCase().includes(tok);
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 결과 미리보기 한 줄 — 첫 매칭 위치 주변을 잘라 키워드에 <mark> */
function searchSnippet(e, tokens) {
  const text = String(e.text || '').replace(/\s+/g, ' ').trim();
  const media = `${e.hasImg ? '📷 사진' : ''}${e.hasImg && e.hasVoice ? ' · ' : ''}${e.hasVoice ? `🎤 음성 ${fmtVoiceTime(e.voiceDur)}` : ''}`;
  const mediaHtml = media ? `<span class="search-row-media">${esc(media)}</span>` : '';
  if (!text) return esc(media || '메시지');
  const low = text.toLowerCase();
  let pos = -1;
  tokens.forEach((t) => {
    const tok = String(t || '').toLowerCase();
    if (!tok) return;
    const i = low.indexOf(tok);
    if (i >= 0 && (pos < 0 || i < pos)) pos = i;
  });
  const MAX = 60;
  let start = 0;
  if (pos > 20) start = pos - 14;
  const end = Math.min(text.length, start + MAX);
  const slice = text.slice(start, end);
  const toks = tokens.map((t) => String(t).trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  let marked = esc(slice);
  if (toks.length) {
    try {
      const re = new RegExp(`(${toks.map(escapeRe).join('|')})`, 'gi');
      marked = slice
        .split(re)
        .map((part, i) => (i % 2 === 1 ? `<mark>${esc(part)}</mark>` : esc(part)))
        .join('');
    } catch (_) {}
  }
  return `${start > 0 ? '…' : ''}${marked}${end < text.length ? '…' : ''}${media ? ` ${mediaHtml}` : ''}`;
}

function searchResultRow(e, cur) {
  return `<button class="search-row${cur ? ' cur' : ''}" type="button" data-act="search-jump" data-id="${esc(e.id)}">
    <span class="search-row-head">${e.whoHtml}<span class="search-row-time">${fmtDateTime(e.at)}</span></span>
    <span class="search-row-text">${searchSnippet(e, S.search.tokens || [])}</span>
  </button>`;
}

function mountSearchPanel() {
  const screen = document.getElementById('screen');
  if (!screen) return null;
  let panel = screen.querySelector('.search-panel');
  if (!panel) {
    panel = document.createElement('div');
    panel.className = 'search-panel';
    panel.setAttribute('role', 'search');
    panel.setAttribute('aria-label', '라운지 대화 검색');
    panel.innerHTML = `<div class="search-bar">
        <span class="search-ico" aria-hidden="true">🔍</span>
        <input id="searchInput" class="search-input" type="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" placeholder="키워드 · 남자 5호 · 삼성 · 사진 · 음성" aria-label="검색어 입력">
        <button class="search-count" type="button" data-act="search-toggle-list" aria-label="검색 결과 목록 보기 또는 접기" hidden></button>
        <button class="search-nav search-prev" type="button" data-act="search-prev" aria-label="이전 검색 결과" disabled>↑</button>
        <button class="search-nav search-next" type="button" data-act="search-next" aria-label="다음 검색 결과" disabled>↓</button>
        <button class="search-close" type="button" data-act="search-close" aria-label="검색 닫기">✕</button>
      </div>
      <div class="search-results" data-search-results hidden></div>`;
    screen.appendChild(panel);
  }
  const inp = panel.querySelector('#searchInput');
  if (inp && inp.value !== S.search.q) inp.value = S.search.q;
  return panel;
}

function updateSearchPanel() {
  const panel = document.querySelector('.search-panel');
  if (!panel) return;
  const s = S.search;
  const q = s.q.trim();
  const n = s.hits.length;
  const cnt = panel.querySelector('.search-count');
  const prev = panel.querySelector('.search-prev');
  const next = panel.querySelector('.search-next');
  const res = panel.querySelector('.search-results');
  if (!cnt || !res) return;
  cnt.hidden = !q;
  cnt.disabled = !q || !n;
  cnt.textContent = q ? (n ? `${s.idx + 1}/${n} ${s.listOpen ? '▴' : '▾'}` : '0개') : '';
  if (prev) prev.disabled = !n;
  if (next) next.disabled = !n;
  if (!q || !s.listOpen) {
    res.hidden = true;
    if (!q) res.innerHTML = '';
    return;
  }
  res.hidden = false;
  if (!n) {
    res.innerHTML = '<div class="search-empty">검색 결과가 없어요 · 다른 키워드로 찾아보세요</div>';
    return;
  }
  res.innerHTML = s.hits.map((e, i) => searchResultRow(e, s.jumped && i === s.idx)).join('');
  const curRow = res.querySelector('.search-row.cur');
  if (curRow) {
    try {
      res.scrollTop = Math.max(0, curRow.offsetTop - res.offsetTop - 44);
    } catch (_) {}
  }
}

/** debounce — 입력이 멈추고 180ms 뒤에만 전체 메시지를 훑어요 */
function queueSearch() {
  if (S.searchTimer) clearTimeout(S.searchTimer);
  S.searchTimer = setTimeout(() => {
    S.searchTimer = null;
    runSearch();
  }, SEARCH_DEBOUNCE_MS);
}

function runSearch() {
  const s = S.search;
  if (!s.open || !document.querySelector('.search-panel')) return;
  const q = s.q.trim();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  s.tokens = tokens;
  s.hits = q ? searchEntries(s.kind).filter((e) => tokens.every((t) => tokenMatchesEntry(e, t))).reverse() : [];
  s.idx = s.hits.length ? 0 : -1;
  s.jumped = false;
  s.listOpen = true;
  updateSearchPanel();
  markSearchHits();
}

function openSearch() {
  const sc = searchScopeInfo();
  if (S.search.open && S.search.kind !== sc.kind) resetSearchState();
  S.search.open = true;
  S.search.kind = sc.kind;
  S.search.q = '';
  S.search.tokens = [];
  S.search.hits = [];
  S.search.idx = -1;
  S.search.listOpen = true;
  S.search.jumped = false;
  const panel = mountSearchPanel();
  if (panel) {
    const inp = panel.querySelector('#searchInput');
    if (inp) {
      inp.value = '';
      try {
        inp.focus({ preventScroll: true });
      } catch (_) {
        inp.focus();
      }
    }
  }
  updateSearchPanel();
  markSearchHits();
}

/** 검색 상태를 모두 지우고 하이라이트·패널 제거 (✕ 닫기 · 탭 이동 때) */
function resetSearchState() {
  if (S.searchTimer) {
    clearTimeout(S.searchTimer);
    S.searchTimer = null;
  }
  S.search.open = false;
  S.search.q = '';
  S.search.tokens = [];
  S.search.hits = [];
  S.search.idx = -1;
  S.search.listOpen = true;
  S.search.jumped = false;
  const panel = document.querySelector('.search-panel');
  if (panel) panel.remove();
  document.querySelectorAll('.msg.search-hit, .msg.search-cur').forEach((n) => n.classList.remove('search-hit', 'search-cur'));
}

function closeSearch() {
  resetSearchState();
}

/** 현재 렌더된 말풍선에 검색 매칭(노란 링) · 현재 결과(굵은 링) 표시 */
function markSearchHits() {
  const s = S.search;
  const nodes = document.querySelectorAll('.msg[data-msg-id]');
  if (!nodes.length) return;
  const on = s.open && !!s.q.trim() && s.hits.length > 0;
  if (!on) {
    nodes.forEach((n) => n.classList.remove('search-hit', 'search-cur'));
    return;
  }
  const hitSet = new Set(s.hits.map((h) => h.id));
  const curId = s.jumped && s.hits[s.idx] ? s.hits[s.idx].id : '';
  nodes.forEach((n) => {
    const id = n.getAttribute('data-msg-id');
    const hit = hitSet.has(id);
    n.classList.toggle('search-hit', hit);
    n.classList.toggle('search-cur', hit && id === curId);
  });
}

/** 검색 대상 창(응원단 2단 창은 해당 pane 안)에서 말풍선 노드 찾기 */
function searchMsgNode(kind, id) {
  if (!id) return null;
  let root = document;
  if (S.me && S.me.role === 'audience') {
    root = document.querySelector(`[data-pane-msgs="${kind === 'audience' ? 'audience' : 'lounge'}"]`) || document;
  }
  const nodes = root.querySelectorAll('.msg[data-msg-id]');
  for (let i = 0; i < nodes.length; i += 1) if (nodes[i].dataset.msgId === id) return nodes[i];
  return null;
}

/** 결과가 지금 120건 창 밖(옛날 메시지)이면 그 메시지까지 보이도록 창을 넓힌다 → 다시 그릴 필요 여부 반환 */
function ensureRenderedForSearch(kind, id) {
  if (searchMsgNode(kind, id)) return false;
  const all = kind === 'audience' ? audienceChatAll() : loungeAll();
  const idx = all.findIndex((m) => m.id === id);
  if (idx < 0) return false;
  const need = all.length - idx;
  if (kind === 'audience') {
    if (S.audLimit + (S.audHold || 0) < need) {
      S.audLimit = Math.ceil(need / PAGE_SIZE) * PAGE_SIZE;
      return true;
    }
  } else if (S.loungeLimit + (S.loungeHold || 0) < need) {
    S.loungeLimit = Math.ceil(need / PAGE_SIZE) * PAGE_SIZE;
    return true;
  }
  return false;
}

/** 검색 결과 i번째로 이동 — 그 말풍선까지 창을 넓히고 부드럽게 스크롤 + 하이라이트 */
function selectHit(i) {
  const s = S.search;
  const n = s.hits.length;
  if (!n) return;
  s.idx = ((i % n) + n) % n;
  s.jumped = true;
  s.listOpen = false;
  const hit = s.hits[s.idx];
  const inp = document.getElementById('searchInput');
  if (inp && document.activeElement === inp) {
    try {
      inp.blur();
    } catch (_) {}
  }
  const needRender = ensureRenderedForSearch(s.kind, hit.id);
  if (needRender) render();
  const node = searchMsgNode(s.kind, hit.id);
  if (node) scrollToMsg(node);
  markSearchHits();
  updateSearchPanel();
}

/* ---------------- 🖼️ 라운지 사진첩 (2열 그리드 시트) ----------------
   · 라운지에 올라온 모든 사진(사회자 사진·요약 카드)을 메모리의 전체 메시지에서 모아 최신순 2열로
   · 썹네일 탭 → 기존 고화질 라이트박스(openPhoto + 원본 크기로 보기 1:1 토글) 그대로 연결
   · 응원단(?watch=1)도 같은 사진첩을 읽기 전용으로 열람 (업로드 버튼 없음) */
function galleryPhotos() {
  return loungeAll()
    .filter((m) => m && m.pid === 'host' && safeImg(m.img))
    .map((m) => ({ id: m.id, at: m.at || 0, img: m.img }));
}

function gallerySig(photos) {
  return `${S.gallery.sort}|${photos.map((p) => p.id).join(',')}`;
}

function galleryHTML(photos) {
  const list = photos.slice();
  if (S.gallery.sort !== 'old') list.reverse(); // 기본: 최신순
  const tiles = list
    .map(
      (p) => `<button class="gal-tile" type="button" data-act="gallery-open" data-id="${esc(p.id)}" aria-label="사회자가 보낸 사진 크게 보기 · ${esc(fmtDateTime(p.at))}">
      <span class="gal-thumb"><img src="${p.img}" alt="라운지 사진" loading="lazy" decoding="async"></span>
      <span class="gal-cap"><span class="badge host sm">🎤 사회자</span><span class="gal-time">${esc(fmtDateTime(p.at))}</span></span>
    </button>`
    )
    .join('');
  return `<div class="gallery-backdrop" data-act="gallery-close"></div>
    <div class="gallery-panel">
      <div class="gallery-head">
        <div class="gallery-title"><span class="gallery-ico" aria-hidden="true">🖼️</span><b>라운지 사진첩</b><span class="gallery-count">총 ${photos.length}장</span></div>
        <div class="gallery-actions">
          <button class="gallery-sort" type="button" data-act="gallery-sort" aria-label="정렬 바꾸기">${S.gallery.sort === 'old' ? '오래된순 ↑' : '최신순 ↓'}</button>
          <button class="gallery-x" type="button" data-act="gallery-close" aria-label="사진첩 닫기">✕</button>
        </div>
      </div>
      ${
        photos.length
          ? `<div class="gallery-grid">${tiles}</div>`
          : `<div class="gallery-empty"><div class="gallery-empty-ico">🖼️</div><p>아직 라운지에 올라온 사진이 없어요</p><span>사회자가 사진을 올리면 여기에 모여요</span></div>`
      }
    </div>`;
}

function gallerySheetEl() {
  return document.querySelector('.gallery-sheet');
}

function refreshGallery(force = false) {
  if (!S.gallery.open) return;
  const el = gallerySheetEl();
  if (!el) return;
  const photos = galleryPhotos();
  const sig = gallerySig(photos);
  if (!force && el.dataset.sig === sig) return;
  const prevGrid = el.querySelector('.gallery-grid');
  const top = prevGrid ? prevGrid.scrollTop : 0;
  el.dataset.sig = sig;
  el.innerHTML = galleryHTML(photos);
  const grid = el.querySelector('.gallery-grid');
  if (grid && top) grid.scrollTop = top;
}

function openGallery() {
  S.gallery.open = true;
  let el = gallerySheetEl();
  if (!el) {
    el = document.createElement('div');
    el.className = 'gallery-sheet';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', '라운지 사진첩');
    document.body.appendChild(el);
  }
  refreshGallery(true);
}

function closeGallery() {
  S.gallery.open = false;
  const el = gallerySheetEl();
  if (el) el.remove();
}

/* ---------------- ⚾ 내 응원 프로필 시트 (응원단 응원 구단 설정·변경) ----------------
   · 응원단 화면 상단 내 배지(팀 설정 칩)를 누르면 아래에서 올라오는 시트
   · 구단을 고르면 바로 저장 — audience/teams/{aid}(공개 · aid→구단 key) · audience/profiles/{aid}.team
     · 이 기기 localStorage(ls.s12.watch) → 새 메시지에는 team 스냅샷도 함께 저장
   · 화면·검색은 teams 맵(최신) → 메시지 team 순으로 읽어서, 팀을 바꾸면 지난 메시지 배지도 함께 바뀌어요 */
function watchProfileSheetEl() {
  return document.querySelector('.wp-sheet');
}

function watchProfileHTML() {
  const team = normalizeTeam(S.me.team);
  const t = team ? teamInfoOf(team) : null;
  const picks = TEAMS.map(
    (x) =>
      `<button type="button" class="team-pick wp-team ${x.cls} ${team === x.key ? 'on' : ''}" data-act="watch-set-team" data-team="${esc(x.key)}" aria-pressed="${team === x.key}"><i class="team-dot" aria-hidden="true"></i>${esc(x.short || x.label)}</button>`
  ).join('');
  const none = `<button type="button" class="team-pick wp-team team-none ${team ? '' : 'on'}" data-act="watch-set-team" data-team="" aria-pressed="${team ? 'false' : 'true'}">선택 안 함</button>`;
  return `<div class="wp-backdrop" data-act="watch-profile-close"></div>
    <div class="wp-panel" role="dialog" aria-modal="true" aria-label="내 응원 프로필">
      <div class="wp-head">
        <div class="wp-title"><span aria-hidden="true">⚾</span><b>내 응원 프로필</b></div>
        <button class="gallery-x" type="button" data-act="watch-profile-close" aria-label="닫기">✕</button>
      </div>
      <div class="wp-me">
        <span class="badge age ${audienceSexClass(S.me.side)} sm"><i class="age-dot"></i>${esc(S.me.nick)}</span>
        ${t ? teamBadgeHtml(t) : '<span class="wp-team-none">팀 미설정</span>'}
      </div>
      <div class="wp-label">응원 구단 <small>닉네임 옆 배지로 보여요 · 언제든 바꿀 수 있어요</small></div>
      <div class="team-picks wp-teams">${picks}${none}</div>
      <p class="wp-note">팀을 고르면 바로 저장되고, 내가 보낸 메시지 옆 배지도 함께 바뀌어요.<br>닉네임·성별을 바꾸려면 ✕ 로 나갔다가 다시 입장해 주세요.</p>
    </div>`;
}

function openWatchProfile() {
  if (!S.me || S.me.role !== 'audience') return;
  let el = watchProfileSheetEl();
  if (!el) {
    el = document.createElement('div');
    el.className = 'wp-sheet';
    document.body.appendChild(el);
  }
  el.innerHTML = watchProfileHTML();
}

function closeWatchProfile() {
  const el = watchProfileSheetEl();
  if (el) el.remove();
}

/** 응원단 내 응원 구단 저장 — 기기 프로필 + 서버(teams·profiles) + 새 메시지 스냅샷 */
async function setWatchTeam(raw) {
  if (!S.me || S.me.role !== 'audience') return;
  const team = normalizeTeam(raw);
  const aid = S.me.aid;
  S.me.team = team;
  const prof = loadWatchProfile() || {};
  saveWatchProfile({
    ...prof,
    aid,
    nick: S.me.nick,
    side: S.me.side || '',
    handle: S.me.handle || '',
    ageBand: S.me.ageBand || 'none',
    team,
  });
  // 내 화면은 서버 응답을 기다리지 않고 바로 반영
  S.data.audienceTeams = { ...(S.data.audienceTeams || {}), [aid]: team };
  S.audTeamTick = (S.audTeamTick || 0) + 1;
  closeWatchProfile();
  render();
  const info = team ? teamInfoOf(team) : null;
  toast(info ? `⚾ ${info.label} 응원팀으로 설정했어요` : '응원팀을 비웠어요');
  try {
    await S.store.set(`audience/teams/${aid}`, team);
  } catch (err) {
    console.error('[12기] 응원단 팀 저장 실패', err);
    toast('팀 저장에 실패했어요 · 잠시 뒤 다시 시도해 주세요');
    return;
  }
  try {
    await S.store.update(`audience/profiles/${aid}`, { team });
  } catch (_) {}
}

/* ---------------- 선수단 음성 메시지 (15~30초 녹음 → 채팅방 재생) ----------------
   말풍선은 가볍게 그리고(▶ 버튼 + 진행 바 + 길이), 실제 소리는 JS Audio 객체 하나로 재생해요.
   실시간 갱신(replaceLiveRegion)으로 말풍선 DOM 이 다시 그려져도 재생이 끊기지 않고,
   syncVoiceUI() 로 진행 바·버튼만 다시 맞춥니다. */

/** 말풍선용 음성 플레이어 HTML — 라운지·응원단 읽기 전용·1:1 공통 */
function voiceBubbleHtml(m) {
  const src = safeAudio(m && m.audio);
  if (!src) {
    return `<div class="msg-body msg-voice missing"><span class="voice-label">🎤 음성 메시지 (재생할 수 없음)</span></div>`;
  }
  const dur = Math.max(0, Number(m.audioDur) || 0);
  return `<div class="msg-body msg-voice" data-voice-id="${esc(m.id || '')}" data-audio-dur="${dur}">
    <button class="voice-play" type="button" data-act="voice-toggle" data-id="${esc(m.id || '')}" aria-label="음성 메시지 재생">▶</button>
    <div class="voice-main">
      <div class="voice-track" data-act="voice-seek" data-id="${esc(m.id || '')}" role="slider" aria-label="음성 재생 위치">
        <i class="voice-fill"></i><i class="voice-knob"></i>
      </div>
      <div class="voice-meta">
        <span class="voice-label">🎤 음성 메시지</span>
        <span class="voice-time">${fmtVoiceTime(dur)}</span>
      </div>
    </div>
  </div>`;
}

/** id 로 음성 메시지 원본 찾기 (라운지·응원단 창·1:1 방·사회자 DM) */
function voiceFind(id) {
  if (!id) return null;
  const hit = (obj) => (obj && typeof obj === 'object' && obj[id] ? obj[id] : null);
  let m = hit(S.data.lounge) || hit(S.data.audienceChat) || hit(S.data.roomChat);
  if (m) return m;
  for (const roomId of Object.keys(S.data.roomChats || {})) {
    m = hit(S.data.roomChats[roomId]);
    if (m) return m;
  }
  if (S.chat && S.chat.kind === 'host' && S.me) {
    m = S.me.role === 'host' ? hit((S.data.dmAll || {})[S.chat.pid]) : hit(S.data.dmMine);
    if (m) return m;
  }
  return null;
}

/** 재생 상태(진행 바·▶/⏸·시간)를 지금 화면의 음성 말풍선들에 반영 */
function syncVoiceUI() {
  const nodes = document.querySelectorAll('.msg-voice[data-voice-id]');
  nodes.forEach((el) => {
    const id = el.dataset.voiceId;
    const active = !!(VP.audio && VP.id === id);
    const playing = active && VP.playing && !VP.audio.paused;
    el.classList.toggle('playing', playing);
    el.classList.toggle('paused', active && !playing);
    const btn = el.querySelector('.voice-play');
    if (btn) btn.textContent = playing ? '⏸' : '▶';
    const fallbackDur = Number(el.dataset.audioDur) || 0;
    const dur = active && isFinite(VP.audio.duration) && VP.audio.duration > 0 ? VP.audio.duration : fallbackDur;
    const cur = active ? Math.max(0, Math.min(VP.audio.currentTime || 0, dur || 0)) : 0;
    const ratio = dur > 0 ? Math.max(0, Math.min(1, cur / dur)) : 0;
    const fill = el.querySelector('.voice-fill');
    const knob = el.querySelector('.voice-knob');
    if (fill) fill.style.width = `${(ratio * 100).toFixed(1)}%`;
    if (knob) knob.style.left = `${(ratio * 100).toFixed(1)}%`;
    const time = el.querySelector('.voice-time');
    if (time) time.textContent = active ? `${fmtVoiceTime(cur)} / ${fmtVoiceTime(dur)}` : fmtVoiceTime(fallbackDur);
  });
}

function voiceToggle(id) {
  const m = voiceFind(id);
  const src = m && safeAudio(m.audio);
  if (!src) {
    toast('음성 메시지를 찾지 못했어요');
    return;
  }
  if (VP.id === id && VP.audio) {
    if (VP.audio.paused) {
      const p = VP.audio.play();
      if (p && p.then) {
        p.then(() => {
          VP.playing = true;
          syncVoiceUI();
        }).catch(() => {
          VP.playing = false;
          toast('음성을 재생하지 못했어요');
          syncVoiceUI();
        });
      } else VP.playing = true;
    } else {
      VP.audio.pause();
      VP.playing = false;
    }
    syncVoiceUI();
    return;
  }
  // 다른 음성 재생 중이면 멈추고 새로 재생
  if (VP.audio) {
    try {
      VP.audio.pause();
    } catch (_) {}
    VP.audio.onended = null;
    VP.audio.ontimeupdate = null;
    VP.audio.onloadedmetadata = null;
    VP.audio.onerror = null;
  }
  const audio = new Audio();
  audio.preload = 'auto';
  audio.src = src;
  VP.audio = audio;
  VP.id = id;
  VP.playing = false;
  audio.onended = () => {
    VP.playing = false;
    // 재생이 끝나면 초기 상태(▶ · 총 길이만 표시)로 돌아가고 Audio 객체를 정리
    if (VP.audio === audio) {
      VP.audio = null;
      VP.id = null;
    }
    audio.onended = null;
    audio.ontimeupdate = null;
    audio.onloadedmetadata = null;
    audio.onerror = null;
    try {
      audio.currentTime = 0;
    } catch (_) {}
    syncVoiceUI();
  };
  audio.onerror = () => {
    VP.playing = false;
    toast('음성을 재생하지 못했어요. 다시 녹음해 주세요');
    syncVoiceUI();
  };
  audio.ontimeupdate = () => syncVoiceUI();
  audio.onloadedmetadata = () => syncVoiceUI();
  const p = audio.play();
  if (p && p.then) {
    p.then(() => {
      if (VP.audio === audio) {
        VP.playing = true;
        syncVoiceUI();
      }
    }).catch(() => {
      if (VP.audio === audio) {
        VP.playing = false;
        toast('음성을 재생하지 못했어요');
        syncVoiceUI();
      }
    });
  } else {
    VP.playing = true;
  }
  syncVoiceUI();
}

function voiceSeek(id, e, el) {
  if (!VP.audio || VP.id !== id || !el) return;
  const rect = el.getBoundingClientRect();
  if (!rect.width) return;
  const x = e && typeof e.clientX === 'number' ? e.clientX : rect.left + rect.width / 2;
  const ratio = Math.max(0, Math.min(1, (x - rect.left) / rect.width));
  const box = el.closest('.msg-voice');
  const dur = isFinite(VP.audio.duration) && VP.audio.duration > 0 ? VP.audio.duration : Number(box && box.dataset.audioDur) || 0;
  if (dur > 0) {
    try {
      VP.audio.currentTime = ratio * dur;
    } catch (_) {}
  }
  syncVoiceUI();
}

/* ----- 녹음 ----- */

/** 녹음 중 표시 바 (빨간 점 + 경과/0:30 + 취소·전송) — composer 의 data-slot="extra" 로 끼워 넣어요 */
function voiceRecBar(kind) {
  if (!VR.active || VR.form !== kind) return '';
  return `<div class="voice-rec-bar" data-slot="extra" role="status" aria-live="polite">
    <span class="voice-rec-dot" aria-hidden="true"></span>
    <span class="voice-rec-meta"><b>녹음 중…</b><span class="voice-rec-timer">0:00 / ${fmtVoiceTime(VOICE_MAX_SEC)}</span></span>
    <button class="vr-btn cancel" type="button" data-act="voice-cancel">취소</button>
    <button class="vr-btn go" type="button" data-act="voice-send">전송</button>
  </div>`;
}

function updateVoiceTimerText() {
  const t = document.querySelector('.voice-rec-timer');
  if (t) t.textContent = `${fmtVoiceTime(VR.elapsed)} / ${fmtVoiceTime(VOICE_MAX_SEC)}`;
}

/** 녹음 중인 composer 에만 voice-recording 클래스 + 타이머 글자 반영 */
function applyVoiceComposerState(screen) {
  const root = screen || document.getElementById('screen');
  if (!root) return;
  root.querySelectorAll('form.composer[data-form]').forEach((f) => {
    const k = f.dataset.form;
    f.classList.toggle('voice-recording', !!(VR.active && VR.form === k));
  });
  updateVoiceTimerText();
}

async function startVoiceRecording(formKind) {
  if (VR.active || VR.starting) return;
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function' || !window.MediaRecorder) {
    toast('이 브라우저에서는 음성 녹음을 지원하지 않아요');
    return;
  }
  const kind = formKind === 'chat' ? 'chat' : 'lounge';
  let stream;
  VR.starting = true;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (err) {
    VR.starting = false;
    console.warn('[12기] 마이크 권한/시작 실패', err);
    const name = err && err.name;
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      toast('마이크 권한이 필요해요. 주소창의 마이크 권한을 허용해 주세요 🎤');
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      toast('사용할 수 있는 마이크를 찾지 못했어요');
    } else if (name === 'NotReadableError' || name === 'TrackStartError') {
      toast('마이크를 다른 앱이 쓰고 있어요. 잠시 후 다시 시도해 주세요');
    } else {
      toast('마이크를 켜지 못했어요. 다시 시도해 주세요');
    }
    return;
  }
  try {
    const mime = pickVoiceMime();
    let rec;
    try {
      rec = mime
        ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: VOICE_BITRATE })
        : new MediaRecorder(stream, { audioBitsPerSecond: VOICE_BITRATE });
    } catch (_) {
      // 일부 기기는 mimeType·bitrate 옵션을 거부 → 기본 설정으로
      rec = new MediaRecorder(stream);
    }
    VR.active = true;
    VR.form = kind;
    VR.recorder = rec;
    VR.stream = stream;
    VR.chunks = [];
    VR.mime = (rec && rec.mimeType) || mime || '';
    VR.startedAt = Date.now();
    VR.elapsed = 0;
    VR.sending = false;
    VR.cancel = false;
    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size) VR.chunks.push(ev.data);
    };
    rec.onstop = () => finishVoiceStop();
    rec.onerror = () => {
      toast('녹음 중 문제가 생겼어요. 다시 시도해 주세요');
      VR.cancel = true;
      VR.sending = false;
      stopRecorder();
    };
    try {
      rec.start(250);
    } catch (_) {
      // 일부 기기는 타임슬라이스 인자를 거부 → 기본 start()
      rec.start();
    }
    VR.starting = false;
    VR.timer = setInterval(() => {
      VR.elapsed = Math.min(VOICE_MAX_SEC, (Date.now() - VR.startedAt) / 1000);
      updateVoiceTimerText();
      if (VR.elapsed >= VOICE_MAX_SEC) {
        // 30초가 되면 자동 종료 → 그대로 전송
        VR.sending = true;
        stopRecorder();
      }
    }, 200);
    render();
    applyVoiceComposerState(document.getElementById('screen'));
  } catch (err) {
    console.warn('[12기] 녹음 시작 실패', err);
    try {
      stream.getTracks().forEach((t) => t.stop());
    } catch (_) {}
    VR.active = false;
    VR.starting = false;
    VR.recorder = null;
    VR.stream = null;
    toast('녹음을 시작하지 못했어요. 다시 시도해 주세요');
    render();
  }
}

function stopRecorder() {
  if (VR.timer) {
    clearInterval(VR.timer);
    VR.timer = null;
  }
  const rec = VR.recorder;
  if (rec && rec.state && rec.state !== 'inactive') {
    try {
      rec.stop();
    } catch (_) {
      finishVoiceStop();
    }
  } else {
    finishVoiceStop();
  }
}

function cancelVoiceRecording() {
  if (!VR.active) return;
  VR.cancel = true;
  VR.sending = false;
  stopRecorder();
}

/** 화면을 떠날 때: 녹음 중이면 취소하고 재생 중인 음성도 멈춤 */
function leaveVoice() {
  VR.starting = false;
  if (VR.active) cancelVoiceRecording();
  if (VP.audio) {
    try {
      VP.audio.pause();
    } catch (_) {}
    VP.audio.onended = null;
    VP.audio.ontimeupdate = null;
    VP.audio.onloadedmetadata = null;
    VP.audio.onerror = null;
    VP.audio = null;
    VP.id = null;
    VP.playing = false;
  }
}

function sendVoiceRecording() {
  if (!VR.active || VR.sending) return;
  VR.elapsed = Math.min(VOICE_MAX_SEC, (Date.now() - VR.startedAt) / 1000);
  if (VR.elapsed < 0.5) {
    toast('아직 너무 짧아요. 잠깐 더 녹음해 주세요');
    return;
  }
  VR.sending = true;
  stopRecorder();
}

async function finishVoiceStop() {
  if (!VR.active) return;
  VR.active = false;
  if (VR.timer) {
    clearInterval(VR.timer);
    VR.timer = null;
  }
  const dur = Math.max(0.5, Math.min(VOICE_MAX_SEC, (Date.now() - VR.startedAt) / 1000));
  const wantSend = VR.sending && !VR.cancel;
  const formKind = VR.form;
  const chunks = VR.chunks.slice();
  const mime = VR.mime || (VR.recorder && VR.recorder.mimeType) || pickVoiceMime() || 'audio/webm';
  const stream = VR.stream;
  VR.recorder = null;
  VR.stream = null;
  VR.chunks = [];
  VR.mime = '';
  VR.timer = null;
  VR.sending = false;
  VR.cancel = false;
  VR.form = '';
  if (stream) {
    try {
      stream.getTracks().forEach((t) => t.stop());
    } catch (_) {}
  }
  render();
  applyVoiceComposerState(document.getElementById('screen'));
  if (!wantSend) return;
  if (!chunks.length) {
    toast('녹음된 소리가 없어요. 다시 시도해 주세요');
    return;
  }
  let dataUrl = '';
  try {
    const blob = new Blob(chunks, { type: mime });
    dataUrl = await blobToDataURL(blob);
  } catch (err) {
    console.error('[12기] 음성 변환 실패', err);
    toast('녹음한 음성을 읽지 못했어요. 다시 시도해 주세요');
    return;
  }
  // blob type 이 비어 data:application/octet-stream 으로 나온 경우 보정
  if (dataUrl.startsWith('data:application/octet-stream') && /^audio\//i.test(mime)) {
    dataUrl = `data:${mime};base64,` + dataUrl.slice('data:application/octet-stream;base64,'.length);
  }
  if (!safeAudio(dataUrl)) {
    toast('이 브라우저의 녹음 형식을 재생할 수 없어요');
    return;
  }
  if (dataUrl.length > VOICE_MAX_CHARS) {
    toast('음성 용량이 너무 커요. 30초 이내로 다시 녹음해 주세요');
    return;
  }
  try {
    await sendVoiceMessage(formKind, dataUrl, Math.round(dur * 10) / 10);
    toast('음성 메시지를 보냈어요 🎤');
  } catch (err) {
    console.error('[12기] 음성 전송 실패', err);
    toast('음성 메시지를 보내지 못했어요. 다시 시도해 주세요');
  }
}

async function sendVoiceMessage(kind, dataUrl, dur) {
  const now = Date.now();
  if (kind === 'chat' && S.chat) {
    const c = S.chat;
    const base = { type: 'voice', audio: dataUrl, audioDur: dur, at: now };
    if (c.kind === 'host') {
      const from = S.me.role === 'host' ? 'host' : S.me.pid;
      await safePush(`dm/${c.pid}`, { ...base, from });
    } else {
      await safePush(`roomChat/${c.roomId}`, { ...base, from: S.me.pid });
    }
    setScrollIntent('main', 'bottom');
    render();
    return;
  }
  const isHost = S.me.role === 'host';
  const msg = { pid: isHost ? 'host' : S.me.pid, type: 'voice', audio: dataUrl, audioDur: dur, at: now };
  if (S.replyTo) msg.replyTo = { id: S.replyTo.id, pid: S.replyTo.pid, sender: S.replyTo.sender, text: S.replyTo.text };
  S.replyTo = null;
  S.nearBottom = true;
  setScrollIntent('main', 'bottom');
  await sendLounge(msg);
  render();
}

async function sendAnnouncement(text) {
  const clean = String(text || '').trim();
  if (!clean) return;
  await safePush('announcements', { text: clean, at: Date.now() });
  toast('전체에게 방송했어요 📢');
}

/* ---------------- 진행 / 결과 ---------------- */

async function setRound(id) {
  const target = roundByIdSafe(id);
  if (S.data.status.round === target.id) return;
  await S.store.update('status', { round: target.id, updatedAt: Date.now() });
  await safePush('lounge', {
    pid: 'host',
    type: 'system',
    text: `📢 ${target.label}${target.id === 'waiting' ? ' 상태로 돌아갔습니다' : '이 시작되었습니다'}`,
    at: Date.now(),
  });
  toast(target.label);
}

async function stepRound(dir) {
  const cur = roundByIdSafe(S.data.status.round);
  const next = ROUNDS[Math.min(ROUNDS.length - 1, Math.max(0, cur.step + dir))];
  if (!next || next.id === cur.id) return;
  if (next.id === 'reveal') {
    confirmReveal();
    return;
  }
  await setRound(next.id);
}

/* ----- 2부 첫인상(r2) 1:1 매칭방 열기 — 사회자 전용
   2부 첫인상(1지망↔1지망 / 1·2지망 상호)만으로 1:1 방을 엽니다.
   최종 선택(3부) 결과 공개(doReveal)는 rooms 를 set 으로 통째로 교체하므로,
   나중에 최종 선택을 공개하면 지금 연 2부 방은 남지 않아요. ----- */

/** 2부 첫인상 모드별 방 후보 쌍 — 'first' = 1지망↔1지망만 / 'first2' = 1·2지망 상호 */
function firstRoomPairsOf(votes, mode) {
  return mode === 'first' ? firstOnlyMatches(votes).pairs : computeMatches(votes, { mode: 'first' }).pairs;
}

function confirmOpenFirstRooms(mode) {
  const votes = S.data.votes || {};
  const isFirstOnly = mode === 'first';
  const label = isFirstOnly ? '1지망↔1지망' : '1·2지망 상호';
  const pairs = firstRoomPairsOf(votes, isFirstOnly ? 'first' : 'first2');
  if (!pairs.length) {
    toast(`2부 첫인상 ${label} 상호 호감이 아직 없어요`);
    return;
  }
  const currentCount = Object.keys(S.data.rooms || {}).length;
  openModal({
    title: `💌 2부 첫인상 ${label} 방을 열까요?`,
    body: `<b>2부 첫인상 · 최종 선택에 영향 없음</b><br><br><b>${label}${isFirstOnly ? ' 상호' : ''} 호감 ${pairs.length}쌍</b>의 1:1 방을 지금 열어요.<br>${
      currentCount
        ? `지금 열려 있는 1:1 방 <b>${currentCount}개</b>는 이 ${pairs.length}쌍으로 <b>통째로 바뀌어요</b> (기존 방의 대화 기록 roomChat 은 지워지지 않지만 1:1 목록에서는 사라져요).<br>`
        : ''
    }<br>※ 나중에 <b>3부 최종 선택 결과 공개</b>를 하면 <code>rooms</code> 는 <b>최종 선택(최종↔최종) 커플 방만으로 다시 통째로 교체(set)</b>돼요 — update 가 아니라서 지금 연 2부 방은 남지 않아요.`,
    okText: '방 열기',
    danger: currentCount > 0,
    onOk: () => doOpenFirstRooms(isFirstOnly ? 'first' : 'first2'),
  });
}

async function doOpenFirstRooms(mode) {
  const votes = S.data.votes || {};
  const pairs = firstRoomPairsOf(votes, mode);
  if (!pairs.length) {
    toast('2부 첫인상 상호 호감이 아직 없어요');
    return;
  }
  const rooms = {};
  pairs.forEach((p) => {
    rooms[p.key] = { a: p.a, b: p.b, at: Date.now(), via: p.via || 'first', stage: 'r2', mode };
  });
  // 통째로 교체 — 지금 열려 있던 방 목록(최종 매칭방 포함)은 이 목록으로 바뀝니다
  await S.store.set('rooms', rooms);
  await safePush('lounge', {
    pid: 'host',
    type: 'system',
    text: `💌 2부 첫인상 ${mode === 'first' ? '1지망↔1지망' : '1·2지망 상호'}로 ${pairs.length}쌍의 1:1 방이 열렸어요! 1:1 탭에서 확인해 보세요`,
    at: Date.now(),
  });
  toast(`2부 첫인상 ${pairs.length}쌍 1:1 방 열기 완료`);
}

function confirmReveal() {
  const votes = S.data.votes || {};
  // 최종 매칭은 오직 final ↔ final 상호만 (first·second 무시)
  const { pairs } = computeMatches(votes, { mode: 'final' });
  const total = ROSTER.length;
  const finalDone = ROSTER.filter((p) => finalPickOf(votes[p.id]));
  const missing = ROSTER.filter((p) => !finalPickOf(votes[p.id]));
  const already = S.data.results && S.data.results.pairs;
  const r2Rooms = Object.values(S.data.rooms || {}).filter((r) => r && r.stage === 'r2').length;
  openModal({
    title: '💘 결과를 공개할까요?',
    body: `최종 선택 완료 <b class="confirm-final-done">${finalDone.length}/${total}명</b> · 최종 매칭 <b class="confirm-final-pairs">${pairs.length}쌍</b>${
      missing.length
        ? `<br><span class="missing-warn">⚠️ 최종 선택 미제출 ${missing.length}명: ${esc(missing.map((p) => nameOf(p.id)).join(', '))}<br>이 참가자들은 최종 매칭에서 제외돼요.</span>`
        : total
          ? '<br>✅ 모두 최종 선택을 제출했어요'
          : ''
    }<br><br>최종 선택(최종 ↔ 최종)을 서로 고른 <b>${pairs.length}쌍</b>의 1:1 방이 열리고, 모든 참가자에게 <b>최종 선택</b>이 공개됩니다.<br>첫인상(1·2지망)은 최종 매칭에 반영되지 않아요.${
      r2Rooms ? `<br><span class="missing-warn">💌 지금 열린 2부 첫인상 방 ${r2Rooms}개는 이 최종 매칭 방으로 통째로 교체(set)돼요.</span>` : ''
    }${
      already ? '<br><br><b>이미 공개된 결과가 있어요. 다시 공개하면 새로 계산해 덮어씁니다.</b>' : ''
    }`,
    okText: '공개하기',
    danger: missing.length > 0,
    onOk: doReveal,
  });
}

async function doReveal() {
  const votes = S.data.votes || {};
  // 최종 선택(최종 ↔ 최종) 상호만 — 1인 1커플. first·second 는 절대 섞지 않아요
  const { pairs } = computeMatches(votes, { mode: 'final' });
  const rooms = {};
  pairs.forEach((p) => {
    rooms[p.key] = { a: p.a, b: p.b, at: Date.now(), via: 'final' };
  });
  const picks = {};
  Object.entries(votes).forEach(([pid, raw]) => {
    const v = normalizeVote(raw);
    picks[pid] = { first: v.first, second: v.second, final: v.final };
  });

  // 최종 커플 방만 남기도록 통째로 교체(이전 공개 때 열린 방이 남지 않게)
  await S.store.set('rooms', Object.keys(rooms).length ? rooms : {});
  await S.store.set('results', { at: Date.now(), pairs, picks, count: pairs.length, mode: 'final' });
  await S.store.update('status', { round: 'reveal', updatedAt: Date.now() });
  await safePush('lounge', {
    pid: 'host',
    type: 'system',
    text: `🎉 사랑의 작대기 대망의 최종 결과 발표! 최종 선택 ${pairs.length}쌍의 매칭이 성사되었습니다`,
    at: Date.now(),
  });
  toast(`최종 결과 공개 완료 · 최종 매칭 ${pairs.length}쌍`);
}

function confirmReset() {
  openModal({
    title: '대화·투표·매칭을 초기화할까요?',
    body: '라운지 대화, 공지, 1:1 대화, 투표, 매칭방이 모두 사라집니다.<br>참가자 명단과 번호·PIN은 그대로 남아요.',
    okText: '초기화',
    danger: true,
    onOk: doReset,
  });
}

async function doReset() {
  // 🔐 12기: rooms 를 지우면 my_rooms(참가자별 방 목록)도 함께 비워요 (store 가 같이 처리)
  const paths = ['lounge', 'announcements', 'votes', 'rooms', 'my_rooms', 'results', 'dm', 'roomChat', 'presence', 'audience'];
  for (const p of paths) await S.store.set(p, null);
  await S.store.update('status', { round: 'waiting', updatedAt: Date.now() });
  toast('초기화했어요');
}

function confirmResetAll() {
  openModal({
    title: '12기 전체 리셋할까요?',
    body: '참가자 명단·번호·PIN, 신청서, 라운지 대화, 공지, 1:1 대화, 투표, 매칭방이 <b>모두</b> 사라지고 번호가 남자 1호·여자 1호부터 다시 시작해요.<br>되돌릴 수 없어요.',
    okText: '전체 리셋',
    danger: true,
    onOk: doResetAll,
  });
}

async function doResetAll() {
  const paths = ['participants', 'applications', 'audience_applications', 'counters', 'lounge', 'announcements', 'votes', 'rooms', 'my_rooms', 'results', 'dm', 'roomChat', 'presence', 'audience'];
  for (const p of paths) await S.store.set(p, null);
  await S.store.update('status', { round: 'waiting', updatedAt: Date.now() });
  toast('12기 전체 리셋했어요');
}

function confirmDemoReset() {
  openModal({
    title: '체험 데이터를 처음으로?',
    body: '이 기기에 저장된 체험용 참가자·대화·투표를 지우고 샘플 화면으로 돌아갑니다.',
    okText: '되돌리기',
    danger: true,
    onOk: async () => {
      await S.store.remove('');
      await S.store.set('', demoTemplate());
      toast('체험 데이터를 초기화했어요');
    },
  });
}

/* ---------------- 모달 ---------------- */

let modalResolver = null;

function openModal({ title, body, okText = '확인', cancelText = '취소', danger = false, onOk }) {
  const el = $('#modal');
  if (!el) return;
  modalResolver = onOk || null;
  el.hidden = false;
  el.innerHTML = `<div class="modal-backdrop" data-act="modal-cancel"></div>
    <div class="modal-card">
      <h3>${esc(title)}</h3>
      <p>${body}</p>
      <div class="btn-row">
        <button class="btn ghost" data-act="modal-cancel">${esc(cancelText)}</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-act="modal-ok">${esc(okText)}</button>
      </div>
    </div>`;
}

function resolveModal(ok) {
  const fn = modalResolver;
  modalResolver = null;
  closeModal();
  if (ok && fn) fn();
}

function closeModal() {
  const el = $('#modal');
  if (!el) return;
  el.hidden = true;
  el.innerHTML = '';
}

/* ---------------- 토스트 / 복사 ---------------- */

let toastTimer = null;

function toast(message) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
    el.textContent = '';
  }, 2200);
}

async function copyText(text, message) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      legacyCopy(text);
    }
  } catch (_) {
    legacyCopy(text);
  }
  toast(message || '복사했어요');
}

function legacyCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-1000px';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
  } catch (_) {}
  document.body.removeChild(ta);
}

/* ---------------- 관계도 상호작용 ---------------- */

function bindChart() {
  const chart = $('.chart');
  if (!chart) return;
  // 나이대·구단 칩 라벨을 실제 글자 폭에 맞춰 배치 (폰트 로딩이 늦으면 로드 뒤 한 번 더)
  fitChartLabels(chart);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      const cur = $('.chart');
      if (cur) fitChartLabels(cur);
    });
  }
  const nodes = chart.querySelectorAll('.node');
  nodes.forEach((node) => {
    node.addEventListener('click', () => {
      const id = node.dataset.id;
      const same = chart.dataset.focus === id;
      chart.dataset.focus = same ? '' : id;
      const paths = chart.querySelectorAll('.arrow');
      paths.forEach((p) => {
        const hit = !same && (p.dataset.from === id || p.dataset.to === id);
        p.classList.toggle('hl', hit);
        p.classList.toggle('dim', !same && !hit && chart.dataset.focus !== '');
      });
      nodes.forEach((n) => n.classList.toggle('focus', !same && n.dataset.id === id));
    });
  });
}
