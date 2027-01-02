/* ============================================================
   사랑의 스튜디오 12기 — 참가 신청 페이지 (사회자 수락 승인제)
   ------------------------------------------------------------
   · 저장: Firebase RTDB studio_s12/applications/{id}
     (이전 기수와 완전히 분리)
   · 신청서를 보내면 status:"pending" 상태로만 저장합니다.
     번호(남자 N호·여자 N호)·PIN·participants 레코드는 여기서 만들지 않아요.
     → 사회자가 신청서를 확인하고 [✅ 수락 (번호 발급)]을 눌렀을 때
       그 성별의 다음 번호 + 4자리 PIN + 개인 입장 링크가 만들어집니다.
   · 완료 화면에는 번호·PIN·입장 버튼 없이 '사회자 확인 대기' 안내만 보여요.
   · 🔐 12기 보안판: 신청서(applications)는 사회자만 읽어요. 보내는 사람은 익명 로그인 후
     새 신청서만 추가할 수 있고(수정·조회 불가), 스레드 아이디는 사회자밖에 볼 수 없어요.
     같은 아이디로 다시 보내면 새 신청서로 접수되고 사회자가 확인 후 하나만 수락해요.
   · 체험: ?demo=1 이면 이 기기(localStorage)에만 저장
   · 나이 제한 없음 — 출생연도는 필수(4자리, 1940년생부터), 나이대(20대/30대/40대/50대+)는
     출생연도를 넣으면 자동으로 골라져요. 어떤 나이도 차단하지 않아요.
   · 스레드 아이디는 여기서 받아 Firebase studio_s12/ 에만 저장하고
     공개 저장소(data.js 등)에는 넣지 않습니다.
   ============================================================ */

import { createStore, authErrorText } from '../js/store.js?v=13';
import {
  AGE_BANDS,
  TEAMS,
  ageBandOfYear,
  ageClassForBand,
  ageLabelForBand,
  teamInfoOf,
  normalizeTeam,
  teamBadgeHtml,
} from '../js/data.js?v=14';

const APPLY_PATH = 'applications'; // store.js ROOT(studio_s12) 아래 경로
const PENDING_MSG = '신청서가 접수됐어요! 사회자가 확인 후 수락하면 번호(남자 N호·여자 N호)와 입장 코드·링크를 보내드려요.';
const HANDLE_MSG = '본인 확인용으로만 저장되고 채팅방에는 번호(남자 N호·여자 N호)로만 보여요 · 사회자가 확인한 뒤 수락해요';
const TEAM_MSG = '고른 구단이 번호(남자 N호·여자 N호) 옆에 표시돼요 · 야구 안 보면 기타를 골라 주세요';
const AGE_MSG = '번호 옆 색으로 표시돼요 · 20대 핑크 · 30대 하늘 · 40대 초록 · 50대+ 골드';
const YEAR_EMPTY_MSG = '출생 연도를 입력해 주세요 (예: 1995)';
const FOLLOW_MSG = '네 또는 예를 골라 주세요 · @bnvs_6bin 팔로우를 확인해 주셔야 개인 링크를 보내드려요';
const FOLLOW_DONE_MSG = '💗 @bnvs_6bin 팔로우 확인 완료';

/** 신청서 상태 — 대기(pending) · 수락(assigned) · 제외(rejected) */
function appStatusOf(a) {
  if (!a) return 'pending';
  if (a.status === 'rejected') return 'rejected';
  if (a.status === 'assigned') return 'assigned';
  if (a.assigned && a.assigned.pid) return 'assigned';
  if (a.pid && a.pin) return 'assigned';
  return 'pending';
}

const esc = (v) =>
  String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const $ = (sel, root = document) => root.querySelector(sel);
const MAIN = $('#applyMain');

let store = null;
let submitting = false;
let doneRecord = null;

boot();

/** 🔐 12기 보안 설정이 아직 안 된 상태 — 신청서를 받을 수 없다고 안내 (크래시 금지) */
function renderSetupNotice() {
  const code = (store && store.blockDetail) || '';
  const detail = authErrorText(code) || (store && store.mode === 'blocked' ? 'Firebase 연결에 실패했어요 · 인터넷 연결을 확인해 주세요' : '');
  MAIN.innerHTML = `
  <section class="apply-done">
    <div class="done-mark">🔐</div>
    <h2>12기 신청서를 지금은 받을 수 없어요</h2>
    <p class="done-msg">12기부터는 개인정보(스레드 아이디·출생연도·지역) 보호를 위해<br><b>Firebase 보안 잠금</b>이 켜져야 신청서를 접수해요<br>사회자가 설정을 마치면 바로 다시 열립니다</p>
    ${detail ? `<p class="done-foot"><small>${esc(detail)}</small></p>` : ''}
    <div class="watch-link-row"><a class="btn primary" href="./">🔄 다시 확인</a></div>
  </section>`;
}

async function boot() {
  try {
    store = await createStore();
  } catch (err) {
    console.error(err);
    MAIN.innerHTML = `<div class="apply-error">신청서를 열지 못했어요. 잠시 뒤 다시 열어 주세요.</div>`;
    return;
  }
  // 🔐 12기: 보안 설정이 아직 안 됐거나 권한이 막혔을 때는 크래시 대신 안내
  store.onBlocked = () => renderSetupNotice();
  if (store.mode === 'blocked' || store.blocked) {
    renderSetupNotice();
    return;
  }
  // 공개 노드(status)를 한 번 읽어 보안 규칙이 게시됐는지 미리 확인해요
  try {
    await store.get('status');
  } catch (err) {
    if (/permission/i.test(String((err && err.code) || ''))) {
      store.blocked = 'rules';
      store.blockDetail = 'PERMISSION_DENIED';
      renderSetupNotice();
      return;
    }
  }

  if (doneRecord) {
    renderDone(doneRecord);
    return;
  }
  renderForm();
}

/* ---------------- 입력값 도우미 ---------------- */

function normalizeHandle(raw) {
  return String(raw == null ? '' : raw)
    .trim()
    .replace(/\s+/g, '')
    .replace(/^@+/, '');
}
function isValidHandle(handle) {
  return /^(?=.*[A-Za-z0-9])[A-Za-z0-9._]{2,30}$/.test(String(handle || ''));
}
function sideLabelOf(side) {
  return side === 'w' ? '여자' : '남자';
}
function validYearNumber(year) {
  const n = Number(year);
  const thisYear = new Date().getFullYear();
  return Number.isInteger(n) && n >= 1940 && n <= thisYear;
}

/* ---------------- 폼 ---------------- */

function choices(name, options, opts = {}) {
  return `<div class="choice-row ${opts.cols || 'two'}">
    ${options
      .map(
        (o) =>
          `<label class="choice${opts.small ? ' sm' : ''}">
            <input type="radio" name="${name}" value="${esc(o.value)}"${opts.checked === o.value ? ' checked' : ''}>
            <span class="${esc(o.cls || '')}">${esc(o.label)}</span>
          </label>`
      )
      .join('')}
  </div>`;
}

function ageChoices(checked) {
  return `<div class="age-choice-row">
    ${AGE_BANDS.map(
      (b) =>
        `<label class="age-choice ${b.cls}">
          <input type="radio" name="ageBand" value="${b.key}"${checked === b.key ? ' checked' : ''}>
          <span>${esc(b.label)}</span>
        </label>`
    ).join('')}
  </div>`;
}

/* 12기 — @bnvs_6bin 팔로우 확인 (네 / 예 둘 중 하나 필수) */
function followChoices(checked) {
  return `<div class="choice-row two follow-choice-row">
    ${['네', '예']
      .map(
        (v) =>
          `<label class="choice follow-choice">
            <input type="radio" name="follow" value="${v}"${checked === v ? ' checked' : ''}>
            <span>${v}</span>
          </label>`
      )
      .join('')}
  </div>`;
}

function teamChoices(checked) {
  return `<div class="team-choice-row">
    ${TEAMS.map(
      (t) =>
        `<label class="team-choice ${t.cls}">
          <input type="radio" name="team" value="${esc(t.key)}"${checked === t.key ? ' checked' : ''}>
          <span><i class="team-dot" aria-hidden="true"></i>${esc(t.short || t.label)}</span>
        </label>`
    ).join('')}
  </div>`;
}

function renderForm() {
  const demoNote =
    store && store.mode === 'demo'
      ? `<div class="apply-error" style="background:#fff8e8;border-color:#f0d49a;color:#8a6100">⚠️ 지금은 체험 모드예요 · 신청 내용이 이 기기에만 저장돼요<br><span style="font-size:11px">${esc(store.note || '')}</span></div>`
      : '';

  MAIN.innerHTML = `
  <form id="applyForm" novalidate>
    ${demoNote}
    <div id="formError" class="apply-error" hidden></div>

    <section class="apply-card">
      <div class="apply-card-head"><span class="num">1</span><h2>기본 정보</h2><span class="opt">필수 항목</span></div>

      <div class="follow-note" role="note">
        <b>💗 @bnvs_6bin 팔로우 해주셔야 개인 링크를 전달 받을 수 있습니다.</b>
        <a class="follow-link" href="https://www.threads.net/@bnvs_6bin" target="_blank" rel="noopener noreferrer">@bnvs_6bin 팔로우하러 가기 →</a>
      </div>

      <div class="field follow-field" aria-label="@bnvs_6bin 팔로우 확인">
        <div class="field-label">팔로우 하셨나요? <span class="req">필수</span></div>
        ${followChoices('')}
        <div class="field-msg" id="msg-follow"></div>
      </div>

      <div class="field">
        <label for="f-handle">스레드 아이디 <span class="req">필수</span></label>
        <input class="apply-input" id="f-handle" name="handle" type="text" inputmode="text" autocomplete="off"
          autocapitalize="off" spellcheck="false" maxlength="31" placeholder="kimmalgug (앞에 @는 빼도 돼요)">
        <div class="field-msg" id="msg-handle">${HANDLE_MSG}</div>
      </div>

      <div class="field">
        <div class="field-label">성별 <span class="req">필수</span></div>
        ${choices('side', [
          { value: 'm', label: '🩵 남자', cls: 'blue' },
          { value: 'w', label: '🤍 여자' },
        ])}
        <div class="field-msg" id="msg-side"></div>
      </div>

      <div class="field">
        <div class="field-label">응원 구단 <span class="req">필수</span></div>
        ${teamChoices('')}
        <div class="field-msg" id="msg-team">${TEAM_MSG}</div>
      </div>

      <div class="field">
        <div class="field-label">나이대 <span class="req">필수</span></div>
        ${ageChoices('')}
        <div class="field-msg" id="msg-age">${AGE_MSG}</div>
      </div>

      <div class="field">
        <label for="f-year">출생연도 <span class="req">필수</span></label>
        <input class="apply-input" id="f-year" name="year" type="number" inputmode="numeric" min="1940" max="2026"
          step="1" required aria-required="true" placeholder="예: 1995 (넣으면 나이대가 자동 선택돼요)">
        <div class="year-preview" id="yearPreview">출생연도를 넣으면 나이대를 자동으로 골라 드려요 · 나이 제한은 없어요</div>
        <div class="field-msg" id="msg-year"></div>
      </div>

      <div class="field">
        <label for="f-region">거주 지역 <span class="req">필수</span></label>
        <input class="apply-input" id="f-region" name="region" type="text" maxlength="20" placeholder="예: 대구 북구">
        <div class="field-msg" id="msg-region"></div>
      </div>
    </section>

    <section class="apply-card">
      <div class="apply-card-head"><span class="num">2</span><h2>한 줄 소개</h2><span class="opt">선택 항목</span></div>

      <div class="field">
        <label for="f-intro">편하게 한 줄만 적어 주세요</label>
        <textarea class="apply-textarea" id="f-intro" name="intro" maxlength="120"
          placeholder="예: 대구에서 직장 다녀요 · 야구 직관 좋아해요 · 대화 잘 통하는 분이면 좋아요"></textarea>
        <div class="field-msg">직업·취향·이상형 아무거나 짧게 · 비워도 괜찮아요</div>
      </div>
    </section>

    <div class="apply-actions">
      <button class="apply-submit" id="applySubmit" type="submit">💘 12기 신청서 보내기</button>
      <p class="apply-notice">보내면 사회자가 확인해요 · 수락되면 번호(남자 N호·여자 N호)와 입장 코드·링크를 보내드려요</p>
    </div>
  </form>`;

  bindForm();
}

function bindForm() {
  const form = $('#applyForm');
  if (!form) return;
  form.addEventListener('submit', onSubmit);

  const year = $('#f-year');
  const handle = $('#f-handle');
  const region = $('#f-region');

  handle.addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/^\s*@+/, '');
    e.target.classList.remove('invalid');
    setMsg('handle', HANDLE_MSG);
  });
  region.addEventListener('input', (e) => {
    e.target.classList.remove('invalid');
    setMsg('region', '');
  });
  year.addEventListener('input', () => {
    year.classList.remove('invalid');
    setMsg('year', '');
    updateYearPreview();
  });
  form.querySelectorAll('input[name="side"]').forEach((el) => {
    el.addEventListener('change', () => setMsg('side', ''));
  });
  form.querySelectorAll('input[name="team"]').forEach((el) => {
    el.addEventListener('change', () => {
      setMsg('team', TEAM_MSG);
      form.querySelectorAll('.team-choice').forEach((x) => x.classList.remove('invalid'));
    });
  });
  form.querySelectorAll('input[name="ageBand"]').forEach((el) => {
    el.addEventListener('change', () => {
      setMsg('age', '');
      form.querySelectorAll('.age-choice').forEach((x) => x.classList.remove('invalid'));
      updateYearPreview();
    });
  });
  form.querySelectorAll('input[name="follow"]').forEach((el) => {
    el.addEventListener('change', () => {
      form.querySelectorAll('.follow-choice').forEach((x) => x.classList.remove('invalid'));
      setMsg('follow', FOLLOW_DONE_MSG, 'ok');
    });
  });

  updateYearPreview();
}

function setMsg(key, text, kind = '') {
  const el = $(`#msg-${key}`);
  if (!el) return;
  el.textContent = text || '';
  el.className = `field-msg${kind ? ' ' + kind : ''}`;
}

function updateYearPreview() {
  const input = $('#f-year');
  const el = $('#yearPreview');
  if (!input || !el) return;

  const raw = input.value.trim();
  const form = $('#applyForm');

  if (!raw) {
    const checked = form.querySelector('input[name="ageBand"]:checked');
    el.innerHTML = checked
      ? `선택한 나이대 · <b>${esc(ageLabelForBand(checked.value))}</b>`
      : '출생연도를 넣으면 나이대를 자동으로 골라 드려요 · 나이 제한은 없어요';
    return;
  }

  if (!validYearNumber(raw)) {
    el.innerHTML = '출생연도를 다시 확인해 주세요 (1940년생부터)';
    return;
  }

  const band = ageBandOfYear(raw);
  // 출생연도가 들어오면 나이대 버튼을 자동으로 선택해 줘요 (나이 제한 없음)
  const radio = form.querySelector(`input[name="ageBand"][value="${band}"]`);
  if (radio && !radio.checked) {
    radio.checked = true;
    form.querySelectorAll('.age-choice').forEach((x) => x.classList.remove('invalid'));
    setMsg('age', '');
  }
  const age = new Date().getFullYear() - Number(raw);
  el.innerHTML = `<b>${esc(raw)}년생</b> · ${esc(ageLabelForBand(band))} (${age > 0 ? `만 ${age}세` : '나이 확인'})`;
}

/* ---------------- 제출 ---------------- */

function readForm() {
  const form = $('#applyForm');
  const data = new FormData(form);
  const get = (k) => String(data.get(k) == null ? '' : data.get(k)).trim();
  const yearRaw = get('year');
  return {
    follow: get('follow'),
    handle: normalizeHandle(get('handle')),
    // 방에서 보일 닉네임 입력 칸 없음 — 채팅에는 남자 N호·여자 N호로만 보여요 (스키마 호환용 빈 값)
    nick: '',
    side: get('side'),
    team: get('team'),
    ageBand: get('ageBand'),
    year: yearRaw,
    region: get('region').slice(0, 20),
    intro: get('intro').slice(0, 120),
  };
}

function validate(v) {
  const errors = [];
  const form = $('#applyForm');
  const mark = (key, msg) => {
    errors.push(msg);
    if (key === 'age') {
      form.querySelectorAll('.age-choice').forEach((x) => x.classList.add('invalid'));
      setMsg('age', msg);
      return;
    }
    if (key === 'team') {
      form.querySelectorAll('.team-choice').forEach((x) => x.classList.add('invalid'));
      setMsg('team', msg);
      return;
    }
    if (key === 'follow') {
      form.querySelectorAll('.follow-choice').forEach((x) => x.classList.add('invalid'));
      setMsg('follow', msg);
      return;
    }
    const input = $(`#f-${key}`);
    if (input) input.classList.add('invalid');
    setMsg(key, msg);
  };

  if (v.follow !== '네' && v.follow !== '예') mark('follow', FOLLOW_MSG);

  if (!v.handle) mark('handle', '스레드 아이디를 적어 주세요');
  else if (!isValidHandle(v.handle)) mark('handle', '아이디는 영문·숫자·밑줄(_)·마침표(.)만 쓸 수 있어요');

  if (v.side !== 'm' && v.side !== 'w') mark('side', '성별을 골라 주세요');

  if (!teamInfoOf(v.team)) mark('team', '응원 구단을 골라 주세요 (KBO 10개 구단 · 야구 안 봄/기타)');

  if (!v.year) mark('year', YEAR_EMPTY_MSG);
  else if (!validYearNumber(v.year)) mark('year', '출생연도를 다시 확인해 주세요 (1940년생부터)');
  if (!v.ageBand && v.year && validYearNumber(v.year)) mark('age', '나이대를 골라 주세요 (20대 / 30대 / 40대 / 50대+)');

  if (!v.region) mark('region', '거주 지역을 적어 주세요');

  return errors;
}

async function onSubmit(e) {
  e.preventDefault();
  if (submitting) return;
  hideFormError();

  const form = $('#applyForm');
  form.querySelectorAll('.invalid').forEach((el) => el.classList.remove('invalid'));
  ['follow', 'handle', 'side', 'team', 'age', 'year', 'region'].forEach((k) =>
    setMsg(k, k === 'handle' ? HANDLE_MSG : k === 'team' ? TEAM_MSG : k === 'age' ? AGE_MSG : '')
  );

  const raw = readForm();
  const errors = validate(raw);
  if (errors.length) {
    showFormError(errors[0]);
    const first = $('.apply-input.invalid, .age-choice.invalid, .team-choice.invalid, .follow-choice.invalid');
    if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  const yearNum = raw.year ? Number(raw.year) : null;
  const ageBand = raw.ageBand || (yearNum ? ageBandOfYear(yearNum) : '50');

  submitting = true;
  const btn = $('#applySubmit');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '보내는 중...';
  }

  try {
    // 🔐 12기: 신청서는 사회자만 읽어요 (보내는 사람은 읽을 수 없음)
    //   → 예전처럼 기존 신청서를 조회하지 않고, 항상 새 신청서(pending)만 추가합니다.
    const now = Date.now();
    // 번호·PIN·참가자 레코드는 만들지 않고, 대기(pending) 신청서로만 저장합니다
    const record = {
      followBnvs: raw.follow, // '네' | '예' — @bnvs_6bin 팔로우 확인
      followConfirmed: true,
      handle: raw.handle,
      nick: raw.nick,
      side: raw.side,
      team: normalizeTeam(raw.team),
      ageBand,
      year: yearNum,
      region: raw.region,
      intro: raw.intro,
      status: 'pending',
      at: now,
      updatedAt: now,
    };

    const id = await store.push(APPLY_PATH, record);

    doneRecord = { ...record, id, updated: false, state: 'pending' };
    renderDone(doneRecord);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    console.error('[사랑의 스튜디오 12기] 신청 저장 실패', err);
    const code = (err && err.code) || '';
    if (/permission/i.test(code) && store && store.blocked) {
      renderSetupNotice();
    } else {
      showFormError('신청서를 보내지 못했어요 · 잠시 뒤 다시 시도해 주세요');
    }
    if (btn) {
      btn.disabled = false;
      btn.textContent = '💘 12기 신청서 보내기';
    }
  } finally {
    submitting = false;
  }
}

function showFormError(msg) {
  const el = $('#formError');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function hideFormError() {
  const el = $('#formError');
  if (el) el.hidden = true;
}

/* ---------------- 완료 ---------------- */

function renderDone(rec) {
  const state = rec.state || appStatusOf(rec);
  const when = new Date(rec.updatedAt || rec.at || Date.now());
  const stamp = `${when.getMonth() + 1}월 ${when.getDate()}일 ${String(when.getHours()).padStart(2, '0')}:${String(
    when.getMinutes()
  ).padStart(2, '0')}`;
  const side = rec.side === 'w' ? 'w' : 'm';
  const bandKey = rec.ageBand || ageBandOfYear(rec.year);
  const bandCls = ageClassForBand(bandKey);
  const bandLabel = ageLabelForBand(bandKey);

  if (state === 'assigned') {
    const num = Number(rec.num) || 0;
    MAIN.innerHTML = `
  <section class="apply-done">
    <div class="done-mark">✅</div>
    <h2>이미 수락된 신청서예요</h2>
    <p class="done-msg">이 스레드 아이디의 신청서는 사회자가 이미 수락했어요<br>사회자가 보내드린 <b>개인 입장 링크</b> 또는 <b>번호·PIN</b>으로 입장해 주세요</p>
    <div class="done-summary">
      <div class="done-row"><span>스레드 아이디</span><b>@${esc(rec.handle)}</b></div>
      <div class="done-row"><span>상태</span><b>✅ 수락됨${num ? ` · ${esc(sideLabelOf(side))} ${num}호` : ''}</b></div>
      <div class="done-row"><span>성별 · 나이대</span><b>${esc(sideLabelOf(side))} · ${esc(bandLabel)}</b></div>
    </div>
    <p class="done-foot">입장 링크나 PIN을 잊었다면 사회자에게 DM으로 다시 요청해 주세요</p>
  </section>`;
    return;
  }

  if (state === 'rejected') {
    MAIN.innerHTML = `
  <section class="apply-done">
    <div class="done-mark">🕶</div>
    <h2>이 신청서는 진행 대상이 아니에요</h2>
    <p class="done-msg">이 스레드 아이디의 신청서는 사회자가 확인한 뒤 <b>진행 대상에서 제외</b>했어요<br>궁금한 점이 있으면 사회자에게 DM으로 문의해 주세요</p>
    <p class="done-foot">이 아이디로는 다시 접수되지 않아요</p>
  </section>`;
    return;
  }

  MAIN.innerHTML = `
  <section class="apply-done">
    <div class="done-mark">💌</div>
    <h2>신청서 접수 완료!</h2>
    <p class="done-msg">${PENDING_MSG}</p>

    <div class="done-pending-box">
      <span class="done-pending-cap">현재 상태</span>
      <strong>⏳ 사회자 확인 대기 중</strong>
      <span class="done-pending-sub">수락되면 번호와 입장 코드가 정해져요</span>
    </div>

    <div class="done-badge-row">
      <span class="badge age ${bandCls}"><i class="age-dot"></i>${esc(bandLabel)}</span>
      <span class="badge ${side} sm">${esc(sideLabelOf(side))}</span>
      ${teamBadgeHtml(rec.team)}
    </div>

    <div class="done-summary">
      <div class="done-row"><span>스레드 아이디</span><b>@${esc(rec.handle)}</b></div>
      ${rec.followBnvs ? `<div class="done-row"><span>@bnvs_6bin 팔로우</span><b>💗 ${esc(rec.followBnvs)}</b></div>` : ''}
      <div class="done-row"><span>성별 · 나이대</span><b>${esc(sideLabelOf(side))} · ${esc(bandLabel)}${rec.year ? ` (${esc(String(rec.year).slice(2))}년생)` : ''}</b></div>
      ${teamInfoOf(rec.team) ? `<div class="done-row"><span>응원 구단</span><b>${esc(teamInfoOf(rec.team).name)}</b></div>` : ''}
      ${rec.nick ? `<div class="done-row"><span>닉네임</span><b>${esc(rec.nick)}</b></div>` : ''}
      <div class="done-row"><span>지역</span><b>${esc(rec.region)}</b></div>
      ${rec.intro ? `<div class="done-row"><span>한 줄 소개</span><b>${esc(rec.intro)}</b></div>` : ''}
      <div class="done-row"><span>접수 시각</span><b>${esc(stamp)}</b></div>
    </div>

    <p class="done-foot">사회자가 확인한 뒤 수락하면 번호 · PIN · 개인 입장 링크를 보내드려요<br>아직 번호와 PIN은 나오지 않았어요 · 수락되면 스레드 DM으로 알려 드릴게요<br><b>@bnvs_6bin</b> 팔로우를 안 하셨다면 지금 팔로우해 주셔야 개인 링크를 받을 수 있어요</p>
  </section>`;
}
