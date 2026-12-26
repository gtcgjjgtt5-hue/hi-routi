/* ============================================================
   사랑의 스튜디오 7기 — 사랑의 작대기 (투표 · 매칭 · 관계도)
   ------------------------------------------------------------
   명단은 data.js 의 동적 ROSTER / MEN / WOMEN 을 그대로 읽습니다.
   ============================================================ */

import {
  MEN,
  WOMEN,
  byId,
  nameOf,
  ageKeyOf,
  ageLabelOf,
  teamOf,
  sexColorOf,
  sexInkOf,
} from './data.js?v=10';

/** 투표 원본을 안전한 형태로 */
export function normalizeVote(raw) {
  const v = raw && typeof raw === 'object' ? raw : {};
  return {
    first: v.first || null,
    second: v.second || null,
    final: v.final || null,
    at: v.at || 0,
  };
}

/** 우선순위 순 선택 목록 (최종 > 1지망 > 2지망), 중복 제거 */
export function picksOf(raw) {
  const v = normalizeVote(raw);
  const out = [];
  [v.final, v.first, v.second].forEach((id) => {
    if (id && !out.includes(id)) out.push(id);
  });
  return out;
}

/** 상대가 나를 몇 순위로 골랐는지 */
export function chosenRank(raw, targetId) {
  const v = normalizeVote(raw);
  if (v.final && v.final === targetId) return 'final';
  if (v.first && v.first === targetId) return 'first';
  if (v.second && v.second === targetId) return 'second';
  return null;
}

export function pairKey(a, b) {
  return [a, b].sort().join('__');
}

/**
 * 상호 선택된 커플 계산
 * @param {Object} votes  { [pid]: {first, second, final} }
 * @returns {{pairs: Array<{a:string,b:string,via:string,key:string}>, mutual: Object}}
 */
export function computeMatches(votes) {
  const list = votes || {};
  const pairs = [];
  const mutual = {};
  const ids = Object.keys(list);
  ids.forEach((a) => {
    picksOf(list[a]).forEach((b) => {
      if (!byId(b) || !list[b]) return;
      const back = chosenRank(list[b], a);
      if (!back) return;
      const key = pairKey(a, b);
      if (pairs.some((p) => p.key === key)) return;
      const mine = chosenRank(list[a], b);
      let via = 'first';
      if (mine === 'final' || back === 'final') via = 'final';
      else if (mine === 'second' && back === 'second') via = 'second';
      else if (back === 'second') via = 'second';
      pairs.push({ a, b, via, key });
      mutual[a] = mutual[a] || [];
      mutual[a].push(b);
      mutual[b] = mutual[b] || [];
      mutual[b].push(a);
    });
  });
  return { pairs, mutual };
}

/** 받은 표 집계 */
export function tallyVotes(votes) {
  const out = {};
  Object.entries(votes || {}).forEach(([pid, raw]) => {
    const v = normalizeVote(raw);
    [v.first, v.second, v.final].forEach((target, i) => {
      if (!target) return;
      out[target] = out[target] || { first: 0, second: 0, final: 0, total: 0, from: [] };
      const rank = i === 0 ? 'first' : i === 1 ? 'second' : 'final';
      out[target][rank] += 1;
      out[target].total += 1;
      out[target].from.push({ pid, rank });
    });
  });
  return out;
}

/* ---------------- 관계도(SVG) ----------------
   390px 폰 화면 기준: 남자 노드(왼쪽)·여자 노드(오른쪽) 옆 라벨을 바깥쪽에 붙이고
   [나이대 · 응원 구단 칩] 을 보여 줍니다. 화살표는 노드와 노드 사이 가운데 공간만 지나가요. */

const VB_W = 400;
const COL_LEFT = 108; // 남자 노드 중심 x
const COL_RIGHT = 292; // 여자 노드 중심 x
const NODE_R = 16; // 노드 바깥 링 반지름
const LABEL_GAP = 6; // 링과 라벨(나이대·구단 칩) 사이 여백
const ROW_H = 42;
const TOP_PAD = 54;
const BOTTOM_PAD = 22;

const AGE_FS = 11;
const TEAM_FS = 10;
const CHIP = { padL: 5.5, dot: 4.5, gap: 2.5, padR: 5.5 };
const SEP_GAP = 8.5; // 나이대 글자 끝 ↔ 구단 칩 시작 (가운데 · 점)
const SEP_R = 1.2;

const SIDE_COLOR = { m: '#4E8FD8', w: '#E0648F' };

/** SVG 글자 폭 어림값 — 첫 렌더 위치용, 그린 직후 fitChartLabels 가 실제 getBBox 로 맞춥니다 */
function estTextW(s, fs) {
  let w = 0;
  for (const ch of String(s || '')) {
    if (/[\uAC00-\uD7A3\u3130-\u318F]/.test(ch)) w += fs;
    else if (ch === ' ') w += fs * 0.3;
    else if (ch === '·') w += fs * 0.34;
    else if (ch === '+') w += fs * 0.62;
    else if (/[0-9]/.test(ch)) w += fs * 0.6;
    else if (/[A-Z]/.test(ch)) w += fs * 0.68;
    else w += fs * 0.56;
  }
  return w;
}

function chipWOf(teamTextW) {
  return teamTextW > 0 ? CHIP.padL + CHIP.dot + CHIP.gap + teamTextW + CHIP.padR : 0;
}

/** 라벨이 붙는 기준 x — 남자는 노드 왼쪽 끝(오른쪽 정렬), 여자는 노드 오른쪽 끝(왼쪽 정렬) */
function labelEdge(side) {
  return side === 'm' ? COL_LEFT - NODE_R - LABEL_GAP : COL_RIGHT + NODE_R + LABEL_GAP;
}

/** 노드 옆 라벨: 나이대 · [구단 칩]. 구단이 없으면 나이대만 */
function relLabel(p, side, y) {
  const team = teamOf(p.id);
  const teamText = team ? team.short || team.label : '';
  const ageText = ageLabelOf(p.id);
  const edge = labelEdge(side);
  const men = side === 'm';
  const ageW = estTextW(ageText, AGE_FS);
  const teamW = estTextW(teamText, TEAM_FS);
  const chipW = chipWOf(teamW);
  const chipX = men ? edge - chipW : edge + ageW + SEP_GAP;
  const ageX = men ? chipX - SEP_GAP : edge;
  const sepX = men ? chipX - SEP_GAP / 2 : edge + ageW + SEP_GAP / 2;
  const anchor = men ? 'end' : 'start';

  const chip = team
    ? `<rect class="rel-chip" x="${chipX.toFixed(2)}" y="${y - 8}" width="${chipW.toFixed(2)}" height="16" rx="8" fill="${team.soft}" stroke="${team.color}" stroke-opacity="0.35" stroke-width="1"></rect>` +
      `<circle class="rel-dot" cx="${(chipX + CHIP.padL + CHIP.dot / 2).toFixed(2)}" cy="${y}" r="${(CHIP.dot / 2 - 0.3).toFixed(2)}" fill="${team.color}"></circle>` +
      `<text class="rel-team" x="${(chipX + CHIP.padL + CHIP.dot + CHIP.gap).toFixed(2)}" y="${(y + 3.55).toFixed(2)}" font-size="${TEAM_FS}" font-weight="800" fill="${team.ink}">${teamText}</text>`
    : '';

  return (
    `<g class="rel-label" data-side="${side}" data-edge="${edge}" data-id="${p.id}">` +
    `<text class="rel-age" x="${ageX.toFixed(2)}" y="${(y + 3.6).toFixed(2)}" text-anchor="${anchor}" font-size="${AGE_FS}" font-weight="800" fill="${sexInkOf(p.id)}">${ageText}</text>` +
    (team
      ? `<circle class="rel-sep" cx="${sepX.toFixed(2)}" cy="${y}" r="${SEP_R}" fill="#c0b1a3"></circle>${chip}`
      : '') +
    `</g>`
  );
}

/** 그려진 관계도 라벨을 실제 글자 폭(getBBox)에 맞춰 다시 배치 — 폰트가 달라도 칩·나이대가 겹치지 않게 */
export function fitChartLabels(root) {
  if (!root) return;
  root.querySelectorAll('.rel-label').forEach((g) => {
    const side = g.dataset.side;
    const edge = parseFloat(g.dataset.edge);
    if (!Number.isFinite(edge)) return;
    const age = g.querySelector('.rel-age');
    const team = g.querySelector('.rel-team');
    const chip = g.querySelector('.rel-chip');
    const dot = g.querySelector('.rel-dot');
    const sep = g.querySelector('.rel-sep');
    if (!age) return;
    let ageW = 0;
    let teamW = 0;
    try {
      ageW = age.getBBox().width;
      if (team) teamW = team.getBBox().width;
    } catch (_) {
      return;
    }
    const men = side === 'm';
    const chipW = chipWOf(teamW);
    const chipX = men ? edge - chipW : edge + ageW + SEP_GAP;
    age.setAttribute('x', (men ? chipX - SEP_GAP : edge).toFixed(2));
    if (sep) sep.setAttribute('cx', (men ? chipX - SEP_GAP / 2 : edge + ageW + SEP_GAP / 2).toFixed(2));
    if (chip) {
      chip.setAttribute('x', chipX.toFixed(2));
      chip.setAttribute('width', chipW.toFixed(2));
    }
    if (dot) dot.setAttribute('cx', (chipX + CHIP.padL + CHIP.dot / 2).toFixed(2));
    if (team) team.setAttribute('x', (chipX + CHIP.padL + CHIP.dot + CHIP.gap).toFixed(2));
  });
}

function ringOf(id) {
  // 성별 색(남 하늘 · 여 핑크)을 옅게 깔아 동그라미 테두리로도 성별이 은은하게 보이게
  const hex = sexColorOf(id).replace('#', '');
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, 0.42)`;
}

/**
 * @param {{votes:Object, meId?:string, showAll?:boolean}} opts
 *   showAll=false 이면 내가 고른 선만 그립니다(공개 전 참가자 화면).
 */
export function arrowChartSVG(opts = {}) {
  const votes = opts.votes || {};
  const meId = opts.meId || null;
  const showAll = opts.showAll !== false;
  // 명단 인원이 늘어나도 줄 수에 맞춰 높이가 늘어나도록 계산
  const rows = Math.max(MEN.length, WOMEN.length, 10);
  const height = TOP_PAD + ROW_H * rows + BOTTOM_PAD;
  const { pairs } = computeMatches(votes);
  const pairMap = new Map(pairs.map((p) => [p.key, p]));
  const rowsY = (i) => TOP_PAD + i * ROW_H + ROW_H / 2;

  const lines = [];
  Object.entries(votes).forEach(([pid, raw]) => {
    if (!showAll && pid !== meId) return;
    const person = byId(pid);
    if (!person) return;
    const v = normalizeVote(raw);
    [['first', v.first], ['second', v.second], ['final', v.final]].forEach(([rank, target]) => {
      const other = byId(target);
      if (!other || other.side === person.side) return;
      const y1 = rowsY(person.num - 1);
      const y2 = rowsY(other.num - 1);
      const x1 = person.side === 'm' ? COL_LEFT + NODE_R : COL_RIGHT - NODE_R;
      const x2 = person.side === 'm' ? COL_RIGHT - NODE_R : COL_LEFT + NODE_R;
      const mid = (x1 + x2) / 2;
      const key = pairKey(pid, target);
      const isPair = pairMap.has(key);
      const stroke = SIDE_COLOR[person.side];
      const dash = rank === 'second' ? 'stroke-dasharray="4 5"' : rank === 'final' ? 'stroke-dasharray="9 4"' : '';
      const width = isPair ? 2.6 : rank === 'second' ? 1.3 : 1.9;
      const opacity = rank === 'second' ? 0.38 : 0.72;
      lines.push(
        `<path class="arrow" data-from="${pid}" data-to="${target}" data-rank="${rank}" data-pair="${isPair ? 1 : 0}" ` +
          `d="M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}" ` +
          `fill="none" stroke="${isPair ? '#E4386B' : stroke}" stroke-width="${width}" stroke-linecap="round" ` +
          `opacity="${opacity}" ${dash}></path>`
      );
    });
  });

  const hearts = pairs
    .map((p) => {
      const a = byId(p.a);
      const b = byId(p.b);
      if (!a || !b) return '';
      const y1 = rowsY(a.num - 1);
      const y2 = rowsY(b.num - 1);
      const y = (y1 + y2) / 2;
      // 이모지 대신 도형 하트 — 폰·PC 어디서나 같은 색·크기로 선 위에 또렷하게
      return (
        `<g class="heart" data-pair="${p.key}">` +
        `<path transform="translate(${(VB_W / 2 - 9.6).toFixed(2)} ${(y - 10).toFixed(2)}) scale(0.8)" ` +
        `d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" ` +
        `fill="#E4386B" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"></path></g>`
      );
    })
    .join('');

  const node = (p, side) => {
    const x = side === 'm' ? COL_LEFT : COL_RIGHT;
    const y = rowsY(p.num - 1);
    const fill = side === 'm' ? '#5B9BE8' : '#F2729F';
    return (
      `<g class="node" data-id="${p.id}" data-side="${side}" data-age="${ageKeyOf(p.id)}">` +
      `<circle cx="${x}" cy="${y}" r="${NODE_R}" fill="${ringOf(p.id)}"></circle>` +
      `<circle cx="${x}" cy="${y}" r="13.5" fill="${fill}"></circle>` +
      `<text x="${x}" y="${y + 4.5}" text-anchor="middle" font-size="12" font-weight="700" fill="#fff">${p.num}</text>` +
      relLabel(p, side, y) +
      `</g>`
    );
  };

  // 머리글은 라벨+노드를 합친 열의 가운데에
  const LABEL_MAX_W = 80;
  const headL = (labelEdge('m') - LABEL_MAX_W + COL_LEFT + NODE_R) / 2;
  const headR = VB_W - headL;

  return `
  <div class="chart-wrap">
    <svg class="chart" viewBox="0 0 ${VB_W} ${height}" role="img" aria-label="사랑의 작대기 관계도 (번호 옆 나이대·응원 구단)">
      <text x="${headL}" y="24" text-anchor="middle" font-size="11" font-weight="700" fill="#4E8FD8">남자</text>
      <text x="${headR}" y="24" text-anchor="middle" font-size="11" font-weight="700" fill="#E0648F">여자</text>
      <line x1="14" y1="34" x2="${VB_W - 14}" y2="34" stroke="#EADFD2" stroke-width="1"></line>
      <g class="lines">${lines.join('')}</g>
      <g class="hearts">${hearts}</g>
      <g class="nodes">
        ${MEN.map((p) => node(p, 'm')).join('')}
        ${WOMEN.map((p) => node(p, 'w')).join('')}
      </g>
    </svg>
    <p class="chart-legend">
      <span><i class="ln m"></i>남자 선택</span>
      <span><i class="ln w"></i>여자 선택</span>
      <span><i class="ln pair"></i>매칭</span>
    </p>
    <p class="chart-tip">번호 옆 표시는 나이대 · 응원 구단 · 번호를 누르면 그 사람의 작대기만 볼 수 있어요</p>
  </div>`;
}

export function personName(id) {
  return `${nameOf(id)}`;
}
