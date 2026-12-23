/* ============================================================
   사랑의 스튜디오 4기 — 참가 신청 페이지
   ------------------------------------------------------------
   · 저장: Firebase RTDB studio_s4/applications/{id}
     (1기 studio/..., 2기 studio_s2/... 와 완전히 분리)
   · 신청서를 보내면 바로 번호(남자 N호·여자 N호)와 PIN을 자동 발급해
     studio_s4/participants/{mN|wN} 에 등록하고(사회자 배정 로직과 동일한
     스키마), 신청서에도 배정 정보를 함께 기록합니다.
     → 완료 화면의 [지금 바로 본채팅방 입장하기]로 ?live=1&code=번호-PIN
     개인 초대 링크에 바로 들어가요. 같은 아이디로 다시 보내면 기존 번호·PIN
     그대로 안내합니다.
   · 체험: ?demo=1 이면 이 기기(localStorage)에만 저장
   · 나이 제한 없음 — 출생연도는 선택, 나이대(20대/30대/40대/50대+)는
     버튼으로 바로 고를 수 있어요. 어떤 나이도 차단하지 않아요.
   · 스레드 아이디는 여기서 받아 Firebase studio_s4/ 에만 저장하고
     공개 저장소(data.js 등)에는 넣지 않습니다.
   ============================================================ */

import { createStore } from '../js/store.js?v=6';
import {
  AGE_BANDS,
  TEAMS,
  ageBandOfYear,
  ageClassForBand,
  ageLabelForBand,
  teamInfoOf,
  normalizeTeam,
  teamBadgeHtml,
} from '../js/data.js?v=7';

const APPLY_PATH = 'applications'; // store.js ROOT(studio_s4) 아래 경로

const esc = (v) =>
  String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const $ = (sel, root = document) => root.querySelector(sel);
const MAIN = $('#applyMain');

let store = null;
let submitting = false;
let doneRecord = null;

boot();

async function boot() {
  try {
    store = await createStore();
  } catch (err) {
    console.error(err);
    MAIN.innerHTML = `<div class="apply-error">신청서를 열지 못했어요. 잠시 뒤 다시 열어 주세요.</div>`;
    return;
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

      <div class="field">
        <label for="f-handle">스레드 아이디 <span class="req">필수</span></label>
        <input class="apply-input" id="f-handle" name="handle" type="text" inputmode="text" autocomplete="off"
          autocapitalize="off" spellcheck="false" maxlength="31" placeholder="kimmalgug (앞에 @는 빼도 돼요)">
        <div class="field-msg" id="msg-handle">본인 확인용으로만 저장되고 채팅방에는 번호(남자 N호·여자 N호)로만 보여요 · 같은 아이디로 다시 보내도 번호는 그대로예요</div>
      </div>

      <div class="field">
        <label for="f-nick">방에서 보일 닉네임 <span class="opt-inline">선택</span></label>
        <input class="apply-input" id="f-nick" name="nick" type="text" maxlength="10" autocomplete="off"
          placeholder="예: 말국 (비우면 남자 1호처럼 번호로 보여요)">
        <div class="field-msg">채팅에는 남자 N호·여자 N호로만 보여요 · 비워도 괜찮아요</div>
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
        <div class="field-msg" id="msg-team">고른 구단이 번호(남자 N호·여자 N호) 옆에 표시돼요 · 야구 안 보면 기타를 골라 주세요</div>
      </div>

      <div class="field">
        <div class="field-label">나이대 <span class="req">필수</span></div>
        ${ageChoices('')}
        <div class="field-msg" id="msg-age">닉네임 옆 색으로 표시돼요 · 20대 핑크 · 30대 하늘 · 40대 초록 · 50대+ 골드</div>
      </div>

      <div class="field">
        <label for="f-year">출생연도 <span class="opt-inline">선택</span></label>
        <input class="apply-input" id="f-year" name="year" type="number" inputmode="numeric" min="1940" max="2026"
          step="1" placeholder="예: 1990 (넣으면 나이대가 자동 선택돼요)">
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
      <button class="apply-submit" id="applySubmit" type="submit">💘 4기 신청서 보내기</button>
      <p class="apply-notice">보내는 즉시 번호(남자 N호·여자 N호)와 PIN이 자동으로 나와요 · 바로 본채팅방 입장!</p>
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
    setMsg('handle', '본인 확인용으로만 저장되고 채팅방에는 번호(남자 N호·여자 N호)로만 보여요 · 같은 아이디로 다시 보내도 번호는 그대로예요');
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
      setMsg('team', '고른 구단이 번호(남자 N호·여자 N호) 옆에 표시돼요 · 야구 안 보면 기타를 골라 주세요');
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
    handle: normalizeHandle(get('handle')),
    nick: get('nick').slice(0, 10),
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
    const input = $(`#f-${key}`);
    if (input) input.classList.add('invalid');
    setMsg(key, msg);
  };

  if (!v.handle) mark('handle', '스레드 아이디를 적어 주세요');
  else if (!isValidHandle(v.handle)) mark('handle', '아이디는 영문·숫자·밑줄(_)·마침표(.)만 쓸 수 있어요');

  if (v.side !== 'm' && v.side !== 'w') mark('side', '성별을 골라 주세요');

  if (!teamInfoOf(v.team)) mark('team', '응원 구단을 골라 주세요 (KBO 10개 구단 · 야구 안 봄/기타)');

  if (v.year) {
    if (!validYearNumber(v.year)) mark('year', '출생연도를 다시 확인해 주세요 (1940년생부터)');
  }
  if (!v.ageBand && !v.year) mark('age', '나이대를 골라 주세요 (20대 / 30대 / 40대 / 50대+)');

  if (!v.region) mark('region', '거주 지역을 적어 주세요');

  return errors;
}

async function onSubmit(e) {
  e.preventDefault();
  if (submitting) return;
  hideFormError();

  const form = $('#applyForm');
  form.querySelectorAll('.invalid').forEach((el) => el.classList.remove('invalid'));
  ['handle', 'side', 'team', 'age', 'year', 'region'].forEach((k) =>
    setMsg(
      k,
      k === 'handle'
        ? '본인 확인용으로만 저장되고 채팅방에는 번호(남자 N호·여자 N호)로만 보여요 · 같은 아이디로 다시 보내도 번호는 그대로예요'
        : k === 'team'
        ? '고른 구단이 번호(남자 N호·여자 N호) 옆에 표시돼요 · 야구 안 보면 기타를 골라 주세요'
        : k === 'age'
        ? '닉네임 옆 색으로 표시돼요 · 20대 핑크 · 30대 하늘 · 40대 초록 · 50대+ 골드'
        : ''
    )
  );

  const raw = readForm();
  const errors = validate(raw);
  if (errors.length) {
    showFormError(errors[0]);
    const first = $('.apply-input.invalid, .age-choice.invalid, .team-choice.invalid');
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
    const apps = (await store.get(APPLY_PATH)) || {};
    const dup = Object.entries(apps).find(
      ([, a]) => a && normalizeHandle(a.handle).toLowerCase() === raw.handle.toLowerCase()
    );

    // 같은 스레드 아이디로 이미 번호를 받은 신청서가 있으면
    // 새 번호를 뽑지 않고 기존 번호·PIN 을 그대로 다시 안내합니다
    if (dup && dup[1]) {
      const existing = await resolveExistingAssignment(dup[0], dup[1]);
      if (existing) {
        doneRecord = {
          ...dup[1],
          handle: dup[1].handle || raw.handle,
          nick: dup[1].nick || raw.nick,
          side: existing.side,
          team: normalizeTeam(dup[1].team) || normalizeTeam(raw.team),
          ageBand: dup[1].ageBand || ageBand,
          year: dup[1].year || yearNum,
          region: dup[1].region || raw.region,
          intro: dup[1].intro || raw.intro,
          id: dup[0],
          updated: true,
          already: true,
          assignedId: existing.id,
          assignedLabel: existing.label,
          num: existing.num,
          pin: existing.pin,
        };
        renderDone(doneRecord);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
    }

    const now = Date.now();
    const record = {
      handle: raw.handle,
      nick: raw.nick,
      side: raw.side,
      team: normalizeTeam(raw.team),
      ageBand,
      year: yearNum,
      region: raw.region,
      intro: raw.intro,
      at: dup ? dup[1].at || now : now,
      updatedAt: now,
    };

    let id;
    if (dup) {
      id = dup[0];
      await store.update(`${APPLY_PATH}/${id}`, record);
    } else {
      id = await store.push(APPLY_PATH, record);
    }

    // 신청서 저장 직후 바로 번호·PIN 자동 발급 (사회자 배정 로직과 동일)
    let assigned;
    try {
      assigned = await assignNow(id, { ...record, ageBand, year: yearNum });
    } catch (assignErr) {
      console.error('[사랑의 스튜디오 4기] 자동 번호 배정 실패', assignErr);
      showFormError('신청서는 접수됐어요 · 번호 배정이 잠깐 멈췄으니 버튼을 한 번 더 눌러 주세요');
      if (btn) {
        btn.disabled = false;
        btn.textContent = '💘 4기 신청서 보내기';
      }
      return;
    }

    doneRecord = {
      ...record,
      id,
      updated: !!dup,
      already: false,
      side: assigned.side,
      assignedId: assigned.id,
      assignedLabel: assigned.label,
      num: assigned.num,
      pin: assigned.pin,
      at: record.at,
      updatedAt: Date.now(),
    };
    renderDone(doneRecord);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    console.error('[사랑의 스튜디오 4기] 신청 저장 실패', err);
    showFormError('신청서를 보내지 못했어요 · 잠시 뒤 다시 시도해 주세요');
    if (btn) {
      btn.disabled = false;
      btn.textContent = '💘 4기 신청서 보내기';
    }
  } finally {
    submitting = false;
  }
}

/* ---------------- 번호·PIN 자동 발급 (s3/js/app.js 사회자 배정 로직과 동일) ---------------- */

function maxNumOf(people, side) {
  return Object.values(people && typeof people === 'object' ? people : {}).reduce((m, p) => {
    if (!p || typeof p !== 'object') return m;
    const s = p.side === 'w' ? 'w' : 'm';
    if (s !== side) return m;
    return Math.max(m, Number(p.num) || 0);
  }, 0);
}

function makePin(usedPins) {
  const used = usedPins instanceof Set ? usedPins : new Set();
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

/** 이미 배정된 신청서인지 확인 → { id, pin, num, side, label } 또는 null */
async function resolveExistingAssignment(appId, app) {
  const pid = (app.assigned && app.assigned.pid) || app.assignedId || '';
  if (!pid) return null;
  const people = (await store.get('participants')) || {};
  const p = people[pid];
  const pin = p && p.pin ? String(p.pin) : String(app.pin || '');
  if (!pin) return null;
  const side = (p && p.side) || (app.assigned && app.assigned.side) || app.side || 'm';
  const num =
    (p && Number(p.num)) ||
    (app.assigned && Number(app.assigned.num)) ||
    Number(String(pid).replace(/\D/g, '')) ||
    0;
  return { id: pid, pin, num, side: side === 'w' ? 'w' : 'm', label: `${sideLabelOf(side)} ${num}호` };
}

/** counters/{side} 트랜잭션으로 다음 번호를 뽑고, 빈 번호가 나올 때까지 확인 */
async function allocateNumber(side) {
  let people = (await store.get('participants')) || {};
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const base = maxNumOf(people, side);
    const nVal = await store.transaction(`counters/${side}`, (cur) => Math.max(Number(cur) || 0, base) + 1);
    const num = Number(nVal) || 0;
    if (!num) throw new Error('번호 트랜잭션 결과가 비어 있어요');
    const id = `${side}${num}`;
    people = (await store.get('participants')) || {};
    if (!people[id]) return { num, id, people };
  }
  throw new Error('빈 번호를 찾지 못했어요');
}

async function assignNow(appId, app) {
  const side = app.side === 'w' ? 'w' : 'm';
  const { num, id, people } = await allocateNumber(side);

  const usedPins = new Set(Object.values(people).map((p) => (p && p.pin ? String(p.pin) : '')).filter(Boolean));
  const pin = makePin(usedPins);

  const year = app.year ? Number(app.year) : null;
  const ageBand = AGE_BANDS.some((b) => b.key === app.ageBand) ? app.ageBand : ageBandOfYear(year) || '50';
  const nick = String(app.nick || '').trim().slice(0, 10);
  const now = Date.now();

  // 참가자 레코드 — 사회자 배정(assignApplication)과 같은 필드
  const rec = {
    side,
    num,
    nick,
    team: normalizeTeam(app.team),
    ageBand,
    year,
    intro: String(app.intro || '').trim().slice(0, 60),
    region: String(app.region || '').trim().slice(0, 20),
    handle: String(app.handle || '').replace(/^@/, '').trim(),
    pin,
    at: now,
    assignedAt: now,
    appId,
  };
  await store.set(`participants/${id}`, rec);

  // 신청서에도 배정 정보 기록 (사회자 화면 신청서 탭은 assigned.pid 를 읽어요)
  const label = `${sideLabelOf(side)} ${num}호`;
  await store.update(`${APPLY_PATH}/${appId}`, {
    assigned: { pid: id, num, side, at: now },
    status: 'assigned',
    assignedId: id,
    assignedLabel: label,
    pin,
    assignedAt: now,
  });

  return { id, num, side, pin, label, rec };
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
  const when = new Date(rec.updatedAt || rec.at || Date.now());
  const stamp = `${when.getMonth() + 1}월 ${when.getDate()}일 ${String(when.getHours()).padStart(2, '0')}:${String(
    when.getMinutes()
  ).padStart(2, '0')}`;
  const bandCls = ageClassForBand(rec.ageBand);
  const bandLabel = ageLabelForBand(rec.ageBand);
  const side = rec.side === 'w' ? 'w' : 'm';
  const numLabel = rec.assignedLabel || `${sideLabelOf(side)} ${rec.num}호`;
  const code = rec.assignedId && rec.pin ? `${rec.assignedId}-${rec.pin}` : '';
  const demo = store && store.mode === 'demo' ? '&demo=1' : '';
  const enterHref = code ? `../?live=1&code=${encodeURIComponent(code)}${demo}` : '../?live=1';

  MAIN.innerHTML = `
  <section class="apply-done">
    <div class="done-mark">💘</div>
    <h2>${rec.already ? '이미 번호를 받았어요!' : '신청 완료! 번호 나왔어요'}</h2>
    <p class="done-msg">${
      rec.already
        ? '이 아이디로 이미 번호를 받았어요<br>새 번호를 뽑지 않고 <b>기존 번호와 PIN 그대로</b> 알려 드려요'
        : '신청서가 접수되고 <b>번호와 PIN이 바로 배정됐어요</b>'
    }</p>

    <div class="done-ticket">
      <span class="done-ticket-cap">${rec.already ? '내 번호 (기존)' : '내 번호'}</span>
      <strong class="done-ticket-num">${esc(numLabel)}</strong>
      ${teamBadgeHtml(rec.team) ? `<div class="done-ticket-team">${teamBadgeHtml(rec.team)}</div>` : ''}
      <span class="done-ticket-pin">재입장 PIN <b>${esc(rec.pin || '----')}</b></span>
    </div>
    <p class="done-save-note">📸 지금 화면을 꼭 캡처해 두세요 · 나중에 다시 들어올 때 번호와 PIN이 필요해요</p>

    <a class="done-enter" id="enterRoom" href="${esc(enterHref)}">💘 지금 바로 본채팅방 입장하기</a>
    <p class="done-enter-note">누르면 번호와 PIN으로 바로 4기 본채팅방에 들어가요</p>

    <div class="done-badge-row">
      <span class="badge age ${bandCls}"><i class="age-dot"></i>${esc(bandLabel)}</span>
      <span class="badge ${side} sm">${esc(sideLabelOf(side))}</span>
      ${teamBadgeHtml(rec.team)}
    </div>

    <div class="done-summary">
      <div class="done-row"><span>스레드 아이디</span><b>@${esc(rec.handle)}</b></div>
      <div class="done-row"><span>번호 · PIN</span><b>${esc(numLabel)} · ${esc(rec.pin || '')}</b></div>
      <div class="done-row"><span>성별 · 나이대</span><b>${esc(sideLabelOf(side))} · ${esc(bandLabel)}${rec.year ? ` (${esc(String(rec.year).slice(2))}년생)` : ''}</b></div>
      ${teamInfoOf(rec.team) ? `<div class="done-row"><span>응원 구단</span><b>${esc(teamInfoOf(rec.team).name)}</b></div>` : ''}
      ${rec.nick ? `<div class="done-row"><span>닉네임</span><b>${esc(rec.nick)}</b></div>` : ''}
      <div class="done-row"><span>지역</span><b>${esc(rec.region)}</b></div>
      ${rec.intro ? `<div class="done-row"><span>한 줄 소개</span><b>${esc(rec.intro)}</b></div>` : ''}
      <div class="done-row"><span>접수 시각</span><b>${esc(stamp)}</b></div>
    </div>

    <p class="done-foot">번호를 잊어버리면 같은 스레드 아이디로 신청서를 다시 보내면 그대로 다시 보여줘요<br>같은 기기·브라우저에서는 본채팅방에 다시 들어와도 자동으로 기억해요</p>
  </section>`;
}
