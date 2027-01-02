/* ============================================================
   사랑의 스튜디오 12기 — 방청(응원단) 신청 페이지
   ------------------------------------------------------------
   · 저장: Firebase RTDB studio_s12/audience_applications/{id}
     (참가자 신청서 studio_s12/applications, 응원단 대화
      studio_s12/audience/chat 과 완전히 분리)
   · 체험: ?demo=1 이면 이 기기(localStorage)에만 저장
   · 스레드 아이디(handle, 필수 · @ 없이 · 본인 확인용 비공개 저장)
     + 성별(side: m/w, 필수) + 채팅방 표시용 새 닉네임(nick, 선택 · 비우면 방청남 N/방청여 N)
     + 응원 구단(team, 선택 · KBO 10개 구단 + 기타 + 선택 안 함)
     + 나이대(선택) + 한 줄 응원·관전 각오(선택)
   · 스레드 아이디는 사회자 확인용으로만 저장되고 응원단 채팅 화면에는 절대 공개되지 않아요.
   · 비계정·닉네임만 적는 신청은 받지 않아요 (스레드 아이디 검증)
   ============================================================ */

import { createStore, authErrorText } from '../js/store.js?v=13';
import { AGE_BANDS, ageClassForBand, ageLabelForBand, TEAMS, teamInfoOf, teamBadgeHtml, normalizeTeam } from '../js/data.js?v=14';

const APPLY_PATH = 'audience_applications'; // store.js ROOT(studio_s12) 아래 경로

const esc = (v) =>
  String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const $ = (sel, root = document) => root.querySelector(sel);
const MAIN = $('#watchApplyMain');

const HANDLE_HINT = '스레드 아이디는 본인 확인용으로만 저장되고 채팅방엔 절대 공개되지 않아요';
const TEAM_HINT = '고른 구단은 응원단 채팅방 닉네임 옆에 배지로 보여요 · 안 골라도 괜찮아요';

let store = null;
let submitting = false;
let doneRecord = null;

boot();

/** 🔐 12기 보안 설정이 아직 안 된 상태 — 방청 신청서를 받을 수 없다고 안내 (크래시 금지) */
function renderSetupNotice() {
  const code = (store && store.blockDetail) || '';
  const detail = authErrorText(code) || (store && store.mode === 'blocked' ? 'Firebase 연결에 실패했어요 · 인터넷 연결을 확인해 주세요' : '');
  MAIN.innerHTML = `
  <section class="apply-done">
    <div class="done-mark">🔐</div>
    <h2>12기 방청 신청서를 지금은 받을 수 없어요</h2>
    <p class="done-msg">12기부터는 개인정보(스레드 아이디) 보호를 위해<br><b>Firebase 보안 잠금</b>이 켜져야 방청 신청서를 접수해요<br>사회자가 설정을 마치면 바로 다시 열립니다</p>
    ${detail ? `<p class="done-foot"><small>${esc(detail)}</small></p>` : ''}
    <div class="watch-link-row"><a class="btn primary" href="./">🔄 다시 확인</a></div>
  </section>`;
}

async function boot() {
  try {
    store = await createStore();
  } catch (err) {
    console.error(err);
    MAIN.innerHTML = `<div class="apply-error">방청 신청서를 열지 못했어요. 잠시 뒤 다시 열어 주세요.</div>`;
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
    .replace(/^@+/, '');
}
function isValidHandle(handle) {
  return /^(?=.*[A-Za-z0-9])[A-Za-z0-9._]{2,30}$/.test(String(handle || ''));
}
function isReservedNick(nick) {
  const n = String(nick || '').trim();
  return !n || n === '사회자' || /^사회자\b/.test(n) || n.toLowerCase() === 'host';
}
/** 공개 닉네임이 비었을 때 성별에 맞춰 '방청남 N' / '방청여 N' 을 만들어 줍니다 */
function nextWatchNick(side, apps, chat) {
  const prefix = side === 'w' ? '방청여' : '방청남';
  const used = new Set();
  const scan = (nick) => {
    const n = String(nick || '').trim();
    if (n) used.add(n.toLowerCase());
  };
  Object.values(apps || {}).forEach((a) => a && scan(a.nick));
  Object.values(chat || {}).forEach((m) => m && scan(m.nick));
  let max = 0;
  used.forEach((n) => {
    const m = n.match(new RegExp('^' + prefix + '\\s*(\\d+)$'));
    if (m) max = Math.max(max, Number(m[1]) || 0);
  });
  let n = max + 1;
  while (used.has(`${prefix} ${n}`.toLowerCase())) n += 1;
  return `${prefix} ${n}`;
}
function sideLabelOf(side) {
  return side === 'w' ? '여자' : '남자';
}

function sideChoices() {
  const all = [
    { value: 'm', label: '🩵 남자', cls: 'blue' },
    { value: 'w', label: '🤍 여자', cls: '' },
  ];
  return `<div class="choice-row two" id="sideChoices">
    ${all
      .map(
        (o) =>
          `<label class="choice">
            <input type="radio" name="side" value="${o.value}">
            <span class="${o.cls}">${esc(o.label)}</span>
          </label>`
      )
      .join('')}
  </div>`;
}

/* ---------------- 폼 ---------------- */

function ageChoices(checked) {
  const all = AGE_BANDS.map((b) => ({ key: b.key, label: b.label, cls: b.cls }));
  all.push({ key: 'none', label: '비공개', cls: 'age-none' });
  return `<div class="age-choice-row">
    ${all
      .map(
        (b) =>
          `<label class="age-choice ${b.cls}">
            <input type="radio" name="ageBand" value="${b.key}"${(checked || 'none') === b.key ? ' checked' : ''}>
            <span>${esc(b.label)}</span>
          </label>`
      )
      .join('')}
  </div>`;
}

/* 응원 구단 (선택) — KBO 10개 구단 + 기타 + 선택 안 함 (기본값). 스타일은 ../apply/apply.css 재사용 */
function teamChoices(checked) {
  const cur = checked || '';
  const rows = TEAMS.map(
    (t) =>
      `<label class="team-choice ${t.cls}">
        <input type="radio" name="team" value="${esc(t.key)}"${cur === t.key ? ' checked' : ''}>
        <span><i class="team-dot" aria-hidden="true"></i>${esc(t.short || t.label)}</span>
      </label>`
  );
  rows.push(`<label class="team-choice team-choice-none">
      <input type="radio" name="team" value=""${cur ? '' : ' checked'}>
      <span>선택 안 함</span>
    </label>`);
  return `<div class="team-choice-row">${rows.join('')}</div>`;
}

function renderForm() {
  const demoNote =
    store && store.mode === 'demo'
      ? `<div class="apply-error" style="background:#fff8e8;border-color:#f0d49a;color:#8a6100">⚠️ 지금은 체험 모드예요 · 방청 신청 내용이 이 기기에만 저장돼요<br><span style="font-size:11px">${esc(store.note || '')}</span></div>`
      : '';

  MAIN.innerHTML = `
  <form id="watchApplyForm" novalidate>
    ${demoNote}
    <div id="formError" class="apply-error" hidden></div>

    <section class="apply-card">
      <div class="apply-card-head"><span class="num">1</span><h2>방청 신청</h2><span class="opt">10초면 끝</span></div>

      <div class="anon-notice" role="note">
        <b>🕶 방청객은 익명으로 참여해요</b>
        <p>스레드 아이디는 <b>본인 확인용으로만</b> 받으며 채팅방엔 <b>절대 공개되지 않아요</b><br>원하는 <b>새 닉네임</b>으로 편하게 참여하세요</p>
      </div>

      <div class="field">
        <label for="f-handle">스레드 아이디 <span class="req">(@없이 입력 · 필수 · 비공개)</span></label>
        <input class="apply-input" id="f-handle" name="handle" type="text" inputmode="text" autocomplete="off"
          autocapitalize="off" spellcheck="false" maxlength="31" placeholder="예: kimmalgug (앞에 @는 빼도 돼요)">
        <div class="field-msg" id="msg-handle">${HANDLE_HINT}</div>
      </div>

      <div class="field">
        <div class="field-label">성별 <span class="req">필수</span></div>
        ${sideChoices()}
        <div class="field-msg" id="msg-side"></div>
      </div>

      <div class="field">
        <label for="f-nick">채팅방에 보일 새 닉네임 <span class="opt-inline">선택</span></label>
        <input class="apply-input" id="f-nick" name="nick" type="text" maxlength="10" autocomplete="off"
          placeholder="예: 옆집야구팬 (비우면 방청남 1 / 방청여 1)">
        <div class="field-msg" id="msg-nick">이 닉네임만 응원단 창에 보여요 · 스레드 아이디는 아무에게도 보이지 않아요</div>
      </div>

      <div class="field">
        <div class="field-label">응원 구단 <span class="opt-inline">선택</span></div>
        ${teamChoices('')}
        <div class="field-msg" id="msg-team">${TEAM_HINT}</div>
      </div>

      <div class="field watch-age-row">
        <div class="field-label">나이대 <span class="opt-inline">선택</span></div>
        ${ageChoices('none')}
        <div class="field-msg" id="msg-age">닉네임 옆 색으로 보여요 · 20대 핑크 · 30대 하늘 · 40대 초록 · 50대+ 골드 · 비공개</div>
      </div>
    </section>

    <section class="apply-card">
      <div class="apply-card-head"><span class="num">2</span><h2>한 줄 응원 · 관전 각오</h2><span class="opt">선택 항목</span></div>

      <div class="field">
        <label for="f-cheer">방청석에서 한마디</label>
        <textarea class="apply-textarea" id="f-cheer" name="cheer" maxlength="100"
          placeholder="예: 다들 파이팅! 결과가 너무 궁금해요 🍿"></textarea>
        <div class="field-msg">응원 멘트나 관전 각오를 자유롭게 · 비워도 괜찮아요</div>
      </div>
    </section>

    <div class="apply-actions">
      <button class="apply-submit" id="watchApplySubmit" type="submit">🍿 방청 신청서 보내기</button>
      <p class="apply-notice">보내고 나면 응원단 창으로 바로 입장할 수 있어요</p>
    </div>
  </form>`;

  bindForm();
}

function bindForm() {
  const form = $('#watchApplyForm');
  if (!form) return;
  form.addEventListener('submit', onSubmit);

  const handle = $('#f-handle');
  handle.addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/^\s*@+/, '');
    e.target.classList.remove('invalid');
    setMsg('handle', HANDLE_HINT);
  });
  form.querySelectorAll('input[name="side"]').forEach((el) => {
    el.addEventListener('change', () => {
      const row = $('#sideChoices');
      if (row) row.classList.remove('invalid');
      setMsg('side', '');
    });
  });
  const nick = $('#f-nick');
  if (nick) {
    nick.addEventListener('input', (e) => {
      e.target.classList.remove('invalid');
      setMsg('nick', '이 닉네임만 응원단 창에 보여요 · 스레드 아이디는 아무에게도 보이지 않아요');
    });
  }
  form.querySelectorAll('input[name="ageBand"]').forEach((el) => {
    el.addEventListener('change', () => setMsg('age', ''));
  });
  form.querySelectorAll('input[name="team"]').forEach((el) => {
    el.addEventListener('change', () => setMsg('team', TEAM_HINT));
  });
}

function setMsg(key, text, kind = '') {
  const el = $(`#msg-${key}`);
  if (!el) return;
  el.textContent = text || '';
  el.className = `field-msg${kind ? ' ' + kind : ''}`;
}

/* ---------------- 제출 ---------------- */

function readForm() {
  const form = $('#watchApplyForm');
  const data = new FormData(form);
  const get = (k) => String(data.get(k) == null ? '' : data.get(k)).trim();
  return {
    handle: normalizeHandle(get('handle')),
    side: get('side'),
    nick: get('nick').replace(/\s+/g, ' ').slice(0, 10),
    team: normalizeTeam(get('team')),
    ageBand: get('ageBand') || 'none',
    cheer: get('cheer').slice(0, 100),
  };
}

function validate(v) {
  const errors = [];
  const mark = (key, msg) => {
    errors.push(msg);
    if (key === 'side') {
      const row = $('#sideChoices');
      if (row) row.classList.add('invalid');
      setMsg('side', msg);
      return;
    }
    const input = $(`#f-${key}`);
    if (input) input.classList.add('invalid');
    setMsg(key, msg);
  };

  if (!v.handle) mark('handle', '스레드 아이디를 적어 주세요 (@ 없이, 닉네임은 안 돼요)');
  else if (!isValidHandle(v.handle))
    mark('handle', '스레드 아이디는 영문·숫자·밑줄(_)·마침표(.)만, 띄어쓰기 없이 2~30자로 적어 주세요');

  if (v.side !== 'm' && v.side !== 'w') mark('side', '성별을 골라 주세요 (남자 / 여자)');

  if (v.nick && isReservedNick(v.nick) && v.nick) mark('nick', '이 닉네임은 쓸 수 없어요 · 다른 닉네임으로 해 주세요');

  if (v.nick && [...v.nick].length > 10) mark('nick', '닉네임은 10자까지 쓸 수 있어요');

  return errors;
}

async function onSubmit(e) {
  e.preventDefault();
  if (submitting) return;
  hideFormError();

  const form = $('#watchApplyForm');
  form.querySelectorAll('.invalid').forEach((el) => el.classList.remove('invalid'));
  setMsg('handle', HANDLE_HINT);
  setMsg('side', '');

  const raw = readForm();
  const errors = validate(raw);
  if (errors.length) {
    showFormError(errors[0]);
    const first = $('.apply-input.invalid, .choice-row.invalid');
    if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  submitting = true;
  const btn = $('#watchApplySubmit');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '보내는 중...';
  }

  try {
    // 🔐 12기: 방청 신청서(audience_applications)는 사회자만 읽어요 (보내는 사람은 조회 불가)
    //   → 항상 새 신청서로 접수합니다. 공개 응원단 채팅(audience/chat)은 기본 닉네임을 정할 때만 읽어요.
    const now = Date.now();
    let chat = {};
    try {
      chat = (await store.get('audience/chat')) || {};
    } catch (_) {
      chat = {};
    }
    const publicNick = raw.nick || nextWatchNick(raw.side, null, chat);
    const record = {
      handle: raw.handle,
      side: raw.side,
      nick: publicNick,
      team: raw.team,
      ageBand: ['20', '30', '40', '50'].includes(raw.ageBand) ? raw.ageBand : 'none',
      cheer: raw.cheer,
      at: now,
      updatedAt: now,
    };

    const id = await store.push(APPLY_PATH, record);

    doneRecord = { ...record, id, updated: false };
    // 같은 기기에서 이어서 '응원단으로 입장'하면 응원단 입장 폼에 닉네임·구단을 미리 채워 줘요
    try {
      localStorage.setItem(
        'ls.s12.watchApply',
        JSON.stringify({
          handle: raw.handle,
          side: raw.side,
          nick: publicNick,
          team: raw.team,
          ageBand: record.ageBand,
          at: now,
        })
      );
    } catch (_) {}
    renderDone(doneRecord);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    console.error('[사랑의 스튜디오 12기] 방청 신청 저장 실패', err);
    const code = (err && err.code) || '';
    if (/permission/i.test(code) && store && store.blocked) {
      renderSetupNotice();
    } else {
      showFormError('방청 신청서를 보내지 못했어요 · 잠시 뒤 다시 시도해 주세요');
    }
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🍿 방청 신청서 보내기';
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
  const when = new Date(rec.updatedAt || rec.at || Date.now());
  const stamp = `${when.getMonth() + 1}월 ${when.getDate()}일 ${String(when.getHours()).padStart(2, '0')}:${String(
    when.getMinutes()
  ).padStart(2, '0')}`;
  const isNone = rec.ageBand === 'none';
  const bandCls = isNone ? 'age-none' : ageClassForBand(rec.ageBand);
  const bandLabel = isNone ? '비공개' : ageLabelForBand(rec.ageBand);
  const teamKey = normalizeTeam(rec.team);
  const team = teamKey ? teamInfoOf(teamKey) : null;
  const side = rec.side === 'w' ? 'w' : 'm';
  const sideLabel = sideLabelOf(rec.side);
  const handle = normalizeHandle(rec.handle || rec.name || '');

  MAIN.innerHTML = `
  <section class="apply-done">
    <div class="done-mark">🍿</div>
    <h2>방청 신청 완료!</h2>
    <p class="done-msg">방청 신청서가 잘 접수됐어요<br>이제 <b>응원단 창</b>으로 바로 들어가서 함께 응원할 수 있어요</p>

    <div class="done-badge-row">
      <span class="badge ${side} sm">${esc(sideLabel)}</span>
      <span class="badge age ${bandCls}"><i class="age-dot"></i>${esc(bandLabel)}</span>
      ${team ? teamBadgeHtml(teamKey) : ''}
      ${rec.nick ? `<span class="badge age sex-none sm"><i class="age-dot"></i>${esc(rec.nick)}</span>` : ''}
    </div>

    <div class="anon-notice done-anon" role="note">
      <b>🕶 채팅방에는 이 닉네임만 보여요</b>
      <p>응원단 창에 보이는 이름은 <b>${esc(rec.nick || '')}</b> · 스레드 아이디 <b>@${esc(handle)}</b>는 본인 확인용으로만 저장되고 채팅방엔 절대 공개되지 않아요</p>
    </div>

    <div class="done-summary">
      <div class="done-row"><span>채팅방 닉네임</span><b>${esc(rec.nick || '')}</b></div>
      <div class="done-row"><span>스레드 아이디 (비공개)</span><b>@${esc(handle)}</b></div>
      <div class="done-row"><span>성별</span><b>${esc(sideLabel)}</b></div>
      <div class="done-row"><span>응원 구단</span><b>${team ? esc(team.name) : '선택 안 함'}</b></div>
      <div class="done-row"><span>나이대</span><b>${esc(bandLabel)}</b></div>
      ${rec.cheer ? `<div class="done-row"><span>응원 한마디</span><b>${esc(rec.cheer)}</b></div>` : ''}
      <div class="done-row"><span>접수 시각</span><b>${esc(stamp)}</b></div>
    </div>

    <div class="done-steps">
      <div class="done-step on"><b>1</b><span>방청 신청서 접수 완료</span></div>
      <div class="done-step"><b>2</b><span>응원단 창에서 방청객끼리 수다<br><small>본채팅방은 읽기 전용 · 글쓰기·투표는 참가자만</small></span></div>
      <div class="done-step"><b>3</b><span>새 닉네임으로 PIN 없이 바로 입장<br><small>스레드 아이디는 채팅방에 절대 표시되지 않아요</small></span></div>
    </div>

    <div class="watch-guide">
      <p><b>본채팅방은 읽기만</b> 해요 — 참가자들의 대화를 실시간으로 지켜보고, 사랑의 작대기 투표에는 참여하지 않아요.</p>
      <p><b>🍿 응원단 창</b>에서 방청객끼리 자유롭게 수다 떨 수 있어요. (20대 핑크 · 30대 하늘 · 40대 초록 · 50대+ 골드 · 비공개)</p>
      <p>컴퓨터 넓은 화면에서는 <b>본채팅방과 응원단 창이 나란히</b>, 휴대폰에서는 위쪽 탭으로 오가며 볼 수 있어요.</p>
    </div>

    <div class="watch-link-row">
      <a class="btn primary" href="../?live=1&watch=1">🍿 지금 응원단으로 입장</a>
      <a class="btn ghost" href="../">💘 사랑의 스튜디오 12기 보러 가기</a>
    </div>
    <code class="watch-link-code">${esc(`${location.origin}${location.pathname.replace(/watch-apply\/index\.html?$|watch-apply\/?$/, '')}?live=1&watch=1`)}</code>

    <p class="done-foot">응원단은 원하는 닉네임만 정하면 PIN 없이 바로 입장돼요<br>신청 내용을 고치고 싶으면 방청 신청서를 새로 보내 주세요 (사회자가 최신 것만 확인해요)</p>
  </section>`;
}
