/* ============================================================
   사랑의 스튜디오 3기 '급벙개' — 방청(구경꾼) 신청 페이지
   ------------------------------------------------------------
   · 저장: Firebase RTDB studio_s3/audience_applications/{id}
     (참가자 신청서 studio_s3/applications, 구경꾼 대화
      studio_s3/audience/chat 과 완전히 분리)
   · 체험: ?demo=1 이면 이 기기(localStorage)에만 저장
   · 가볍게: 스레드 아이디/닉네임 + 나이대(선택) + 한 줄 응원·관전 각오(선택)
   ============================================================ */

import { createStore } from '../js/store.js?v=4';
import { AGE_BANDS, ageClassForBand, ageLabelForBand } from '../js/data.js?v=4';

const APPLY_PATH = 'audience_applications'; // store.js ROOT(studio_s3) 아래 경로

const esc = (v) =>
  String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const $ = (sel, root = document) => root.querySelector(sel);
const MAIN = $('#watchApplyMain');

let store = null;
let submitting = false;
let doneRecord = null;

boot();

async function boot() {
  try {
    store = await createStore();
  } catch (err) {
    console.error(err);
    MAIN.innerHTML = `<div class="apply-error">방청 신청서를 열지 못했어요. 잠시 뒤 다시 열어 주세요.</div>`;
    return;
  }

  if (doneRecord) {
    renderDone(doneRecord);
    return;
  }
  renderForm();
}

/* ---------------- 입력값 도우미 ---------------- */

function normalizeName(raw) {
  return String(raw == null ? '' : raw)
    .trim()
    .replace(/\s+/g, '')
    .replace(/^@+/, '');
}
function isValidName(name) {
  return /^[0-9A-Za-z가-힣._-]{2,30}$/.test(String(name || ''));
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

      <div class="field">
        <label for="f-name">스레드 아이디 / 닉네임 <span class="req">필수</span></label>
        <input class="apply-input" id="f-name" name="name" type="text" inputmode="text" autocomplete="off"
          autocapitalize="off" spellcheck="false" maxlength="31" placeholder="예: kimmalgug 또는 옆집구경꾼 (앞에 @는 빼도 돼요)">
        <div class="field-msg" id="msg-name">구경꾼 창에서 이 이름으로 보여요 · 사회자가 확인할 때도 써요</div>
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
      <p class="apply-notice">보내고 나면 구경꾼 창으로 바로 입장할 수 있어요</p>
    </div>
  </form>`;

  bindForm();
}

function bindForm() {
  const form = $('#watchApplyForm');
  if (!form) return;
  form.addEventListener('submit', onSubmit);

  const name = $('#f-name');
  name.addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/^\s*@+/, '');
    e.target.classList.remove('invalid');
    setMsg('name', '구경꾼 창에서 이 이름으로 보여요 · 사회자가 확인할 때도 써요');
  });
  form.querySelectorAll('input[name="ageBand"]').forEach((el) => {
    el.addEventListener('change', () => setMsg('age', ''));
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
    name: normalizeName(get('name')),
    ageBand: get('ageBand') || 'none',
    cheer: get('cheer').slice(0, 100),
  };
}

function validate(v) {
  const errors = [];
  const mark = (key, msg) => {
    errors.push(msg);
    const input = $(`#f-${key}`);
    if (input) input.classList.add('invalid');
    setMsg(key, msg);
  };

  if (!v.name) mark('name', '스레드 아이디나 닉네임을 적어 주세요');
  else if (!isValidName(v.name)) mark('name', '2~30자로 적어 주세요 (영문·한글·숫자·._- 만, 띄어쓰기 없이)');

  return errors;
}

async function onSubmit(e) {
  e.preventDefault();
  if (submitting) return;
  hideFormError();

  const form = $('#watchApplyForm');
  form.querySelectorAll('.invalid').forEach((el) => el.classList.remove('invalid'));
  setMsg('name', '구경꾼 창에서 이 이름으로 보여요 · 사회자가 확인할 때도 써요');

  const raw = readForm();
  const errors = validate(raw);
  if (errors.length) {
    showFormError(errors[0]);
    const first = $('.apply-input.invalid');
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
    const apps = (await store.get(APPLY_PATH)) || {};
    const key = raw.name.toLowerCase();
    const dup = Object.entries(apps).find(([, a]) => a && normalizeName(a.name).toLowerCase() === key);

    const now = Date.now();
    const record = {
      name: raw.name,
      ageBand: ['20', '30', '40', '50'].includes(raw.ageBand) ? raw.ageBand : 'none',
      cheer: raw.cheer,
      at: dup ? (dup[1] && dup[1].at) || now : now,
      updatedAt: now,
    };

    let id;
    if (dup) {
      id = dup[0];
      await store.update(`${APPLY_PATH}/${id}`, record);
    } else {
      id = await store.push(APPLY_PATH, record);
    }

    doneRecord = { ...record, id, updated: !!dup };
    renderDone(doneRecord);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    console.error('[사랑의 스튜디오 3기] 방청 신청 저장 실패', err);
    showFormError('방청 신청서를 보내지 못했어요 · 잠시 뒤 다시 시도해 주세요');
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

  MAIN.innerHTML = `
  <section class="apply-done">
    <div class="done-mark">🍿</div>
    <h2>방청 신청 완료!</h2>
    <p class="done-msg">${rec.updated ? '이미 신청한 이름이라 <b>내용을 새로 저장했어요</b>' : '방청 신청서가 잘 접수됐어요'}<br>이제 <b>구경꾼 창</b>으로 바로 들어가서 구경할 수 있어요</p>

    <div class="done-badge-row">
      <span class="badge age ${bandCls}"><i class="age-dot"></i>${esc(bandLabel)}</span>
    </div>

    <div class="done-summary">
      <div class="done-row"><span>스레드 아이디 / 닉네임</span><b>@${esc(rec.name)}</b></div>
      <div class="done-row"><span>나이대</span><b>${esc(bandLabel)}</b></div>
      ${rec.cheer ? `<div class="done-row"><span>응원 한마디</span><b>${esc(rec.cheer)}</b></div>` : ''}
      <div class="done-row"><span>접수 시각</span><b>${esc(stamp)}</b></div>
    </div>

    <div class="done-steps">
      <div class="done-step on"><b>1</b><span>방청 신청서 접수 완료</span></div>
      <div class="done-step"><b>2</b><span>구경꾼 창에서 방청객끼리 수다<br><small>본채팅방은 읽기 전용 · 글쓰기·투표는 참가자만</small></span></div>
      <div class="done-step"><b>3</b><span>닉네임만 정하면 PIN 없이 바로 입장<br><small>사회자가 확인 후 스레드 DM으로 링크를 보내 드리기도 해요</small></span></div>
    </div>

    <div class="watch-guide">
      <p><b>본채팅방은 읽기만</b> 해요 — 참가자들의 대화를 실시간으로 구경하고, 사랑의 작대기 투표에는 참여하지 않아요.</p>
      <p><b>🍿 구경꾼 창</b>에서 방청객끼리 자유롭게 수다 떨 수 있어요. (20대 핑크 · 30대 하늘 · 40대 초록 · 50대+ 골드 · 비공개)</p>
      <p>컴퓨터 넓은 화면에서는 <b>본채팅방과 구경꾼 창이 나란히</b>, 휴대폰에서는 위쪽 탭으로 오가며 볼 수 있어요.</p>
    </div>

    <div class="watch-link-row">
      <a class="btn primary" href="../?live=1&watch=1">🍿 지금 구경꾼으로 입장</a>
      <a class="btn ghost" href="../">💘 사랑의 스튜디오 3기 보러 가기</a>
    </div>
    <code class="watch-link-code">${esc(`${location.origin}${location.pathname.replace(/watch-apply\/index\.html?$|watch-apply\/?$/, '')}?live=1&watch=1`)}</code>

    <p class="done-foot">구경꾼은 닉네임만 정하면 PIN·신청서 없이 바로 입장돼요<br>내용을 고치고 싶으면 같은 이름으로 다시 보내 주세요</p>
  </section>`;
}
