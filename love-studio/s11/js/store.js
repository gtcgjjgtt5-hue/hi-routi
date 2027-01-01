/* ============================================================
   사랑의 스튜디오 11기 — 저장소
   ------------------------------------------------------------
   같은 인터페이스를 가진 두 가지 구현:
   · firebase : FIREBASE_CONFIG 가 채워졌을 때 (진짜 실시간)
   · demo     : 설정이 비었거나 주소에 ?demo=1 을 붙였을 때 (이 기기에서만)
   ------------------------------------------------------------
   11기 전용 — 이전 기수와 완전히 분리된
   studio_s11/ 경로만 사용합니다.
   ============================================================ */

const ROOT = 'studio_s11'; // Realtime Database 안의 최상위 키 (11기 전용)
const LS_KEY = 'love-studio-s11.demo.v1';

export async function createStore(opts = {}) {
  const cfg = (typeof window !== 'undefined' && window.FIREBASE_CONFIG) || {};
  // 주소에 ?demo=1 을 붙이면 Firebase 설정이 있어도 체험 모드로 엽니다.
  let forceDemo = opts.demo === true;
  if (!forceDemo && typeof window !== 'undefined') {
    try {
      forceDemo = new URLSearchParams(window.location.search).has('demo');
    } catch (_) {
      forceDemo = false;
    }
  }
  if (!forceDemo && cfg && cfg.databaseURL) {
    try {
      return await firebaseStore(cfg);
    } catch (err) {
      console.error('[사랑의 스튜디오 11기] Firebase 초기화 실패 → 체험 모드로 전환', err);
      const s = localStore();
      s.note = '파이어베이스 연결에 실패해 체험 모드로 열었어요';
      return s;
    }
  }
  const s = localStore();
  if (forceDemo) s.note = '주소의 ?demo=1 로 체험 모드로 열었어요';
  return s;
}

/* ---------------- 체험 모드 (localStorage) ---------------- */

function localStore() {
  let listeners = [];
  let bc = null;
  try {
    bc = new BroadcastChannel('love-studio-s11-demo');
  } catch (_) {
    bc = null;
  }

  const read = () => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  };

  const getPath = (path) => {
    const root = read();
    if (!root) return null;
    if (!path) return root;
    return (
      path
        .split('/')
        .filter(Boolean)
        .reduce((obj, key) => (obj && typeof obj === 'object' ? obj[key] : undefined), root) ?? null
    );
  };

  const emit = () => {
    const copy = listeners.slice();
    copy.forEach((l) => {
      try {
        l.fn(getPath(l.path));
      } catch (err) {
        console.error(err);
      }
    });
  };

  const save = (data) => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(data));
    } catch (err) {
      console.warn('저장 실패', err);
    }
    emit();
    if (bc) {
      try {
        bc.postMessage('sync');
      } catch (_) {}
    }
  };

  const setPath = (obj, path, value) => {
    const keys = path.split('/').filter(Boolean);
    if (!keys.length) return value === null || value === undefined ? {} : value;
    let cur = obj;
    for (let i = 0; i < keys.length - 1; i += 1) {
      const k = keys[i];
      if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
      cur = cur[k];
    }
    const last = keys[keys.length - 1];
    if (value === null || value === undefined) delete cur[last];
    else cur[last] = value;
    return obj;
  };

  const store = {
    mode: 'demo',
    note: '',
    subscribe(path, fn) {
      const entry = { path, fn, last: undefined };
      entry.fn = (value) => {
        let sig;
        try {
          sig = JSON.stringify(value === undefined ? null : value);
        } catch (_) {
          sig = String(Math.random());
        }
        if (sig === entry.last) return;
        entry.last = sig;
        fn(value);
      };
      listeners.push(entry);
      try {
        entry.fn(getPath(path));
      } catch (err) {
        console.error(err);
      }
      return () => {
        listeners = listeners.filter((l) => l !== entry);
      };
    },
    async get(path) {
      return getPath(path);
    },
    async set(path, value) {
      const data = read() || {};
      const next = path ? setPath(data, path, value) : value || {};
      save(next);
    },
    async update(path, patch) {
      const data = read() || {};
      const current = getPath(path);
      const merged = current && typeof current === 'object' ? { ...current } : {};
      Object.entries(patch || {}).forEach(([k, v]) => {
        if (v === null || v === undefined) delete merged[k];
        else merged[k] = v;
      });
      setPath(data, path, merged);
      save(data);
    },
    async push(path, value) {
      const key = `-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
      const data = read() || {};
      const current = getPath(path);
      const merged = current && typeof current === 'object' ? { ...current } : {};
      merged[key] = value;
      setPath(data, path, merged);
      save(data);
      return key;
    },
    /** read → updater → write 를 한 번에 (번호 배정용 카운터) */
    async transaction(path, updater) {
      const data = read() || {};
      const cur = getPath(path);
      const next = updater(cur);
      if (next === undefined) return cur;
      setPath(data, path, next);
      save(data);
      return next;
    },
    async remove(path) {
      const data = read() || {};
      if (!path) {
        localStorage.removeItem(LS_KEY);
        emit();
        if (bc) {
          try {
            bc.postMessage('sync');
          } catch (_) {}
        }
        return;
      }
      setPath(data, path, null);
      save(data);
    },
    setupDisconnect() {
      /* 체험 모드에서는 필요 없음 */
    },
    /** 체험 모드에서는 다른 경로를 읽지 않습니다 */
    async readRoot() {
      return null;
    },
    markPresence(id) {
      return store.update('presence', { [id]: { at: Date.now() } });
    },
    hasData() {
      return !!read();
    },
  };

  const sync = () => emit();
  window.addEventListener('storage', (e) => {
    if (!e.key || e.key === LS_KEY) sync();
  });
  if (bc) bc.onmessage = () => sync();

  return store;
}

/* ---------------- 실시간 모드 (Firebase RTDB) ---------------- */

async function firebaseStore(cfg) {
  const V = '10.12.2';
  const [appMod, dbMod] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${V}/firebase-database.js`),
  ]);

  const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(cfg);
  const db = dbMod.getDatabase(app);
  const refOf = (path) => dbMod.ref(db, ROOT + (path ? `/${path}` : ''));

  const store = {
    mode: 'firebase',
    note: '',
    subscribe(path, fn) {
      return dbMod.onValue(
        refOf(path),
        (snap) => fn(snap.val()),
        (err) => console.error('[사랑의 스튜디오 11기] 구독 오류', path, err)
      );
    },
    async get(path) {
      const snap = await dbMod.get(refOf(path));
      return snap.val();
    },
    /** ROOT 밖의 경로를 읽습니다 (사회자 화면에서 쓸 일이 있을 때만) */
    async readRoot(path) {
      const snap = await dbMod.get(dbMod.ref(db, path));
      return snap.val();
    },
    async set(path, value) {
      await dbMod.set(refOf(path), value);
    },
    async update(path, patch) {
      await dbMod.update(refOf(path), patch);
    },
    async push(path, value) {
      const r = await dbMod.push(refOf(path), value);
      return r.key;
    },
    /** 번호 배정 카운터용: 서버에서 현재 값을 읽고 updater 결과로 한 번에 바꿉니다 */
    async transaction(path, updater) {
      const res = await dbMod.runTransaction(refOf(path), (cur) => updater(cur));
      return res.snapshot.val();
    },
    async remove(path) {
      await dbMod.remove(refOf(path));
    },
    setupDisconnect(id) {
      const mine = dbMod.ref(db, `${ROOT}/presence/${id}`);
      dbMod.onDisconnect(mine).remove();
    },
    async markPresence(id) {
      const mine = dbMod.ref(db, `${ROOT}/presence/${id}`);
      await dbMod.set(mine, { at: Date.now() });
    },
    hasData: () => true,
  };

  return store;
}

/* ---------------- 체험 모드 첫 화면용 샘플 ----------------
   네 나이대가 모두 보이도록 4명을 넣어 둡니다. (?demo=1) */

export function demoTemplate() {
  const now = Date.now();
  return {
    counters: { m: 2, w: 2 },
    participants: {
      m1: {
        side: 'm',
        num: 1,
        nick: '말국',
        team: '삼성',
        ageBand: '20',
        year: 2000,
        intro: '삼성 라이온즈 직관 메이트 찾아요 ⚾',
        pin: '1111',
        at: now - 1000 * 60 * 14,
      },
      w1: {
        side: 'w',
        num: 1,
        nick: '하늘바람',
        team: 'LG',
        ageBand: '30',
        year: 1992,
        intro: '주말엔 전시회, 평일엔 야구 직관 다녀요',
        pin: '2222',
        at: now - 1000 * 60 * 13,
      },
      m2: {
        side: 'm',
        num: 2,
        nick: '모래시계',
        team: '롯데',
        ageBand: '40',
        year: 1984,
        intro: '대구에서 20년째 야구 보는 직장인입니다 ㅎㅎ',
        pin: '3333',
        at: now - 1000 * 60 * 12,
      },
      w2: {
        side: 'w',
        num: 2,
        nick: '봄날',
        team: '한화',
        ageBand: '50',
        year: 1975,
        intro: '따뜻한 대화 좋아해요. 편하게 말 걸어 주세요',
        pin: '4444',
        at: now - 1000 * 60 * 11,
      },
    },
    // 사회자 신청서 탭 체험용 — 대기 중(pending) 신청서 2건 (번호·PIN 없음)
    applications: {
      'demo-app-1': {
        handle: 'baseball_girl_93',
        nick: '직관메이트',
        side: 'w',
        team: '삼성',
        ageBand: '30',
        year: 1993,
        region: '대구 북구',
        intro: '주말마다 라이온즈파크 직관 가요 ⚾ 대화 편한 분 좋아요',
        status: 'pending',
        at: now - 1000 * 60 * 26,
        updatedAt: now - 1000 * 60 * 26,
      },
      'demo-app-2': {
        handle: 'sajik_seagull_88',
        nick: '부산갈매기',
        side: 'm',
        team: '롯데',
        ageBand: '30',
        year: 1988,
        region: '부산 사하구',
        intro: '사직야구장 단골 · 영화 좋아해요 · 편하게 말 걸어 주세요',
        status: 'pending',
        at: now - 1000 * 60 * 18,
        updatedAt: now - 1000 * 60 * 18,
      },
    },
    status: { round: 'r1', updatedAt: now },
    announcements: {
      a1: {
        text: '11기 환영합니다 💘 닉네임 색으로 성별을 확인해요 (남 하늘 · 여 핑크)',
        at: now - 1000 * 60 * 12,
      },
    },
    lounge: {
      s1: {
        pid: 'w1',
        text: '안녕하세요 하늘바람이에요 :) 잘 부탁드려요!',
        at: now - 1000 * 60 * 9,
      },
      s2: {
        pid: 'm1',
        text: '반갑습니다 말국입니다. 대구에서 왔어요 ⚾',
        at: now - 1000 * 60 * 7,
      },
      s3: {
        pid: 'w2',
        text: '봄날이에요~ 다들 어떤 음악 좋아하세요?',
        at: now - 1000 * 60 * 5,
      },
      s11: {
        pid: 'm2',
        text: '저는 90년대 발라드요. 이 무드에 딱이네요 ㅎㅎ',
        at: now - 1000 * 60 * 3,
        replyTo: { id: 's3', pid: 'w2', sender: '봄날', text: '봄날이에요~ 다들 어떤 음악 좋아하세요?' },
      },
    },
    votes: {},
    presence: {},
    rooms: {},
    dm: {},
    roomChat: {},
    results: null,
    // 응원단(방청객) 창 — 본채팅방(lounge)과 완전히 분리된 studio_s11/audience/chat
    audience: {
      chat: {
        au1: {
          from: 'aud-demo-1',
          nick: '옆집응원단',
          side: 'm',
          team: '삼성',
          ageBand: '20',
          text: '와 시작한다 ㅋㅋㅋ 응원단 창까지 있네',
          at: now - 1000 * 60 * 4,
        },
        au2: {
          from: 'host',
          nick: '사회자',
          ageBand: '',
          text: '🍿 응원단 여러분 환영합니다! 본채팅방은 읽기만, 여기서 편하게 수다 떠세요',
          at: now - 1000 * 60 * 2,
        },
        au3: {
          from: 'aud-demo-2',
          nick: '응원단2',
          side: 'w',
          team: '한화',
          ageBand: 'none',
          text: '본채팅방 분위기 좋네요 ㅎㅎ 결과가 궁금해요',
          at: now - 1000 * 60 * 1,
        },
      },
    },
  };
}
