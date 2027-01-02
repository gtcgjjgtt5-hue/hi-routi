/* ============================================================
   사랑의 스튜디오 12기 — 저장소 (🔐 개인정보 보호 보안판)
   ------------------------------------------------------------
   같은 인터페이스를 가진 두 가지 구현:
   · firebase : FIREBASE_CONFIG 가 채워졌을 때 (진짜 실시간 + Firebase Auth + Rules)
   · demo     : 설정이 비었거나 주소에 ?demo=1 을 붙였을 때 (이 기기에서만)

   12기 보안 구조 (studio_s12)
   ------------------------------------------------------------
   · 앱이 쓰는 논리 경로(participants · votes · rooms …)는 그대로 두고,
     이 저장소가 실제 Firebase 경로로 안전하게 나눠 씁니다.
       participants        ↔ participants_public + (사회자만) participants_private
       votes               ↔ votes/r2/{pid} · votes/r3/{pid}
       rooms               ↔ rooms/{roomId} + my_rooms/{pid}/{roomId}
   · 로그인 없이는 아무것도 읽지 못해요 (Firebase Rules: auth != null).
   · 참가자/응원단/신청서 작성자는 Firebase **익명 로그인**(signInAnonymously)으로
     자기 UID 를 받고, 번호+PIN 이 맞을 때만 identity/{uid} 에 "나는 m3" 라고
     스스로 등록(claim)해요 (PIN 해시가 participants_private 의 pinHash 와 같을 때만 규칙이 허용).
   · 사회자는 [화면 PIN] + [Firebase 이메일/비밀번호 계정] 으로 로그인해야
     participants_private · applications · votes · dm 를 읽을 수 있어요.
   ============================================================ */

const ROOT = 'studio_s12'; // Realtime Database 안의 최상위 키 (12기 전용)
const LS_KEY = 'love-studio-s12.demo.v1';
const FB_V = '10.12.2';

/* ---------------- 작은 도구 ---------------- */

function cfgOf() {
  return (typeof window !== 'undefined' && window.FIREBASE_CONFIG) || {};
}
function hostEmailOf() {
  return String((typeof window !== 'undefined' && window.HOST_AUTH_EMAIL) || '').trim();
}
function pinSaltOf() {
  return String((typeof window !== 'undefined' && window.PARTICIPANT_PIN_SALT) || '');
}

export async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** 참가자 PIN 확인용 해시 — participants_private/{pid}/pinHash 와 같은 형식 */
export async function participantPinHash(pin) {
  return sha256Hex(`${pinSaltOf()}:${String(pin || '')}`);
}

const cleanPin = (pin) => String(pin == null ? '' : pin).replace(/\D/g, '').slice(0, 4);

export async function createStore(opts = {}) {
  const cfg = cfgOf();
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
      console.error('[사랑의 스튜디오 12기] Firebase 초기화 실패', err);
      return blockedStore(err);
    }
  }
  const s = localStore();
  if (forceDemo) s.note = '주소의 ?demo=1 로 체험 모드로 열었어요';
  return s;
}

/** Firebase 자체를 열지 못했을 때 — 크래시 대신 안내 화면용 저장소 */
function blockedStore(err) {
  const message = (err && err.message) || String(err || '');
  const store = {
    mode: 'blocked',
    note: '',
    blocked: 'init',
    blockDetail: message,
    hostEmail: hostEmailOf(),
    async ensureAnon() {
      return { ok: false, code: 'init' };
    },
    async hostSignIn() {
      return { ok: false, code: 'init' };
    },
    async hostSignOut() {},
    isHost: () => false,
    currentUser: () => null,
    uid: () => '',
    async claimParticipant() {
      return { ok: false, error: 'blocked' };
    },
    async claimAudience() {
      return { ok: false, error: 'blocked' };
    },
    subscribe() {
      return () => {};
    },
    async get() {
      return null;
    },
    async set() {},
    async update() {},
    async push() {
      return '';
    },
    async transaction() {
      return null;
    },
    async remove() {},
    async readRoot() {
      return null;
    },
    setupDisconnect() {},
    async markPresence() {},
    hasData: () => false,
    onBlocked: null,
  };
  return store;
}

const ERROR_TEXT = {
  'auth/configuration-not-found':
    'Firebase Authentication 설정을 찾지 못했어요 · 콘솔 Authentication 에서 시작하기(익명·이메일/비밀번호 켜기)를 먼저 해 주세요',
  'auth/operation-not-allowed': 'Firebase 콘솔 Authentication → Sign-in method 에서 이 로그인 방식을 켜 주세요',
  'auth/invalid-api-key': 'Firebase 설정(apiKey)을 확인해 주세요',
  'auth/api-key-not-valid.-please-pass-a-valid-api-key.': 'Firebase 설정(apiKey)을 확인해 주세요',
  'auth/network-request-failed': '인터넷 연결을 확인해 주세요',
  'auth/too-many-requests': '시도가 많아 잠시 막혔어요 · 잠시 뒤 다시 시도해 주세요',
  'auth/invalid-credential': '이메일 또는 비밀번호가 맞지 않아요',
  'auth/wrong-password': '비밀번호가 맞지 않아요',
  'auth/user-not-found': '이 이메일의 사회자 계정이 아직 없어요',
  'auth/invalid-email': '사회자 계정 이메일 형식을 확인해 주세요',
  'auth/email-already-in-use': '이미 있는 계정이에요',
  'auth/weak-password': '비밀번호가 너무 짧아요',
  'PERMISSION_DENIED': 'Firebase 보안 규칙(Rules)이 아직 게시되지 않았어요',
};

export function authErrorText(code) {
  return ERROR_TEXT[String(code || '')] || '';
}

/* ============================================================
   공통 어댑터 — 논리 경로 ↔ 실제 보안 경로
   ============================================================ */

function splitParticipant(pid, rec) {
  const r = rec && typeof rec === 'object' ? rec : {};
  const pub = {};
  ['id', 'side', 'num', 'nick', 'team', 'ageBand', 'intro', 'at', 'assignedAt', 'appId'].forEach((k) => {
    if (r[k] !== undefined) pub[k] = r[k];
  });
  if (!pub.id) pub.id = pid;
  const priv = {};
  ['handle', 'pin', 'pinHash', 'year', 'region', 'at', 'assignedAt', 'appId'].forEach((k) => {
    if (r[k] !== undefined) priv[k] = r[k];
  });
  return { pub, priv };
}

function roomMirror(rooms) {
  if (!rooms || typeof rooms !== 'object') return null;
  const out = {};
  Object.entries(rooms).forEach(([roomId, r]) => {
    if (!r || typeof r !== 'object') return;
    [r.a, r.b].forEach((pid) => {
      if (!pid) return;
      if (!out[pid]) out[pid] = {};
      out[pid][roomId] = {
        a: r.a,
        b: r.b,
        at: r.at || 0,
        via: r.via || '',
        stage: r.stage || '',
        mode: r.mode || '',
      };
    });
  });
  return Object.keys(out).length ? out : null;
}

function mergeParticipants(pub, priv) {
  const p = pub && typeof pub === 'object' ? pub : {};
  const q = priv && typeof priv === 'object' ? priv : {};
  const out = {};
  Object.keys(p).forEach((pid) => {
    out[pid] = { ...(p[pid] && typeof p[pid] === 'object' ? p[pid] : {}) };
  });
  Object.keys(q).forEach((pid) => {
    out[pid] = { ...(out[pid] || {}), ...(q[pid] && typeof q[pid] === 'object' ? q[pid] : {}) };
  });
  return Object.keys(out).length ? out : null;
}

function mergeVotes(r2, r3) {
  const a = r2 && typeof r2 === 'object' ? r2 : {};
  const b = r3 && typeof r3 === 'object' ? r3 : {};
  const out = {};
  Object.keys(a).forEach((pid) => {
    const v = a[pid] && typeof a[pid] === 'object' ? a[pid] : {};
    out[pid] = {
      first: v.first || null,
      second: v.second || null,
      final: null,
      at: Number(v.at) || 0,
      hasFirst: true,
    };
  });
  Object.keys(b).forEach((pid) => {
    const v = b[pid] && typeof b[pid] === 'object' ? b[pid] : {};
    const cur = out[pid] || { first: null, second: null, final: null, at: 0 };
    out[pid] = { ...cur, final: v.final || null, at: Math.max(Number(cur.at) || 0, Number(v.at) || 0) };
  });
  return Object.keys(out).length ? out : null;
}

function makeStore(raw) {
  const state = {
    blocked: raw.blocked || '',
    blockDetail: raw.blockDetail || '',
    onBlocked: null,
  };
  const noteBlocked = (kind, err) => {
    if (!state.blocked) {
      state.blocked = kind;
      state.blockDetail = (err && (err.code || err.message)) || kind;
      try {
        if (typeof store.onBlocked === 'function') store.onBlocked(state.blocked, state.blockDetail);
      } catch (_) {}
    }
  };
  const subErr = (path) => (err) => {
    const code = String((err && (err.code || err.message)) || '');
    if (/permission/i.test(code)) noteBlocked('rules', err);
    console.error('[사랑의 스튜디오 12기] 구독 오류', path, code || err);
  };
  const writeErr = (err) => {
    const code = String((err && (err.code || err.message)) || '');
    if (/permission/i.test(code)) noteBlocked('rules', err);
    throw err;
  };

  /* ---------- participants (공개 + 사회자만 비공개) ---------- */
  function subscribeParticipants(fn) {
    let pub = null;
    let priv = null;
    let unPriv = null;
    let stopped = false;
    const emit = () => fn(mergeParticipants(pub, priv));
    const attachPriv = () => {
      if (unPriv || stopped || !raw.isHost()) return;
      unPriv = raw.subscribe('participants_private', (v) => {
        priv = v;
        emit();
      }, subErr('participants_private'));
    };
    const unPub = raw.subscribe('participants_public', (v) => {
      pub = v;
      emit();
    }, subErr('participants_public'));
    attachPriv();
    const offHost = raw.onHostChange(() => {
      if (raw.isHost()) attachPriv();
      else {
        if (unPriv) {
          try {
            unPriv();
          } catch (_) {}
          unPriv = null;
        }
        priv = null;
        emit();
      }
    });
    return () => {
      stopped = true;
      try {
        unPub();
      } catch (_) {}
      if (unPriv) {
        try {
          unPriv();
        } catch (_) {}
      }
      offHost();
    };
  }

  /* ---------- votes (r2/r3 분리 저장 → 화면용으로 합침) ---------- */
  function subscribeVotesAll(fn) {
    let r2 = null;
    let r3 = null;
    const emit = () => fn(mergeVotes(r2, r3));
    const u1 = raw.subscribe('votes/r2', (v) => {
      r2 = v;
      emit();
    }, subErr('votes/r2'));
    const u2 = raw.subscribe('votes/r3', (v) => {
      r3 = v;
      emit();
    }, subErr('votes/r3'));
    return () => {
      try {
        u1();
        u2();
      } catch (_) {}
    };
  }

  function subscribeMyVote(pid, fn) {
    let r2 = null;
    let r3 = null;
    let got = 0;
    const emit = () => {
      if (!got) return;
      if (!r2 && !r3) {
        fn(null);
        return;
      }
      fn({
        first: (r2 && r2.first) || null,
        second: (r2 && r2.second) || null,
        final: (r3 && r3.final) || null,
        at: Math.max(Number(r2 && r2.at) || 0, Number(r3 && r3.at) || 0),
      });
    };
    const u1 = raw.subscribe(`votes/r2/${pid}`, (v) => {
      r2 = v;
      got += 1;
      emit();
    }, subErr('votes/r2'));
    const u2 = raw.subscribe(`votes/r3/${pid}`, (v) => {
      r3 = v;
      got += 1;
      emit();
    }, subErr('votes/r3'));
    return () => {
      try {
        u1();
        u2();
      } catch (_) {}
    };
  }

  const store = {
    mode: raw.mode,
    note: raw.note || '',
    hostEmail: hostEmailOf(),
    get blocked() {
      return state.blocked;
    },
    set blocked(v) {
      state.blocked = v || '';
    },
    get blockDetail() {
      return state.blockDetail;
    },
    set blockDetail(v) {
      state.blockDetail = v || '';
    },
    onBlocked: null,

    /* ---------- 인증 ---------- */
    ensureAnon: () => raw.ensureAnon(),
    hostSignIn: (email, pw) => raw.hostSignIn(email, pw),
    hostSignOut: () => raw.hostSignOut(),
    isHost: () => raw.isHost(),
    currentUser: () => raw.currentUser(),
    uid: () => raw.uid(),
    setClaim: (claim) => raw.setClaim(claim),
    pinHash: (pin) => participantPinHash(cleanPin(pin)),

    /** 번호 + PIN 이 맞을 때만 내 UID 를 그 참가자에게 연결 (규칙이 PIN 해시를 대조) */
    async claimParticipant(pid, pin) {
      const clean = cleanPin(pin);
      if (!pid || clean.length !== 4) return { ok: false, error: 'pin' };
      return raw.claimParticipant(pid, clean);
    },

    /** 응원단 UID ↔ aid 연결 (PIN 없음 · 공개 닉네임만 쓰는 익명 응원단) */
    async claimAudience(aid) {
      if (!aid) return { ok: false, error: 'aid' };
      return raw.claimAudience(aid);
    },

    /* ---------- 구독 (논리 경로 → 보안 경로) ---------- */
    subscribe(path, fn) {
      if (path === 'participants') return subscribeParticipants(fn);
      if (path === 'votes') return subscribeVotesAll(fn);
      const mv = /^votes\/([^/]+)$/.exec(path || '');
      if (mv) return subscribeMyVote(mv[1], fn);
      return raw.subscribe(path, fn, subErr(path));
    },

    async get(path) {
      if (path === 'participants') {
        const pub = await raw.get('participants_public');
        if (!raw.isHost()) return mergeParticipants(pub, null);
        const priv = await raw.get('participants_private');
        return mergeParticipants(pub, priv);
      }
      if (path === 'votes') {
        const [a, b] = await Promise.all([raw.get('votes/r2'), raw.get('votes/r3')]);
        return mergeVotes(a, b);
      }
      return raw.get(path);
    },

    async readRoot(path) {
      return raw.readRoot(path);
    },

    async set(path, value) {
      if (path === 'participants') {
        return raw.updatePaths({ participants_public: null, participants_private: null }).catch(writeErr);
      }
      const mp = /^participants\/([^/]+)$/.exec(path || '');
      if (mp) {
        if (value === null || value === undefined) {
          return raw.updatePaths({ [`participants_public/${mp[1]}`]: null, [`participants_private/${mp[1]}`]: null }).catch(writeErr);
        }
        const { pub, priv } = splitParticipant(mp[1], value);
        const pin = cleanPin(priv.pin || '');
        if (pin) priv.pin = pin;
        if (pin) priv.pinHash = await participantPinHash(pin);
        return raw.updatePaths({ [`participants_public/${mp[1]}`]: pub, [`participants_private/${mp[1]}`]: priv }).catch(writeErr);
      }
      if (path === 'rooms') {
        const rooms = value && typeof value === 'object' && Object.keys(value).length ? value : null;
        return raw.updatePaths({ rooms, my_rooms: roomMirror(rooms) }).catch(writeErr);
      }
      return raw.set(path, value).catch(writeErr);
    },

    async update(path, patch) {
      const mp = /^participants\/([^/]+)$/.exec(path || '');
      if (mp) {
        const { pub, priv } = splitParticipant(mp[1], patch || {});
        const paths = {};
        if (Object.keys(pub).length) paths[`participants_public/${mp[1]}`] = pub;
        if (Object.keys(priv).length) paths[`participants_private/${mp[1]}`] = priv;
        if (!Object.keys(paths).length) return;
        return raw.updatePaths(paths).catch(writeErr);
      }
      return raw.update(path, patch).catch(writeErr);
    },

    async push(path, value) {
      return raw.push(path, value).catch(writeErr);
    },

    async transaction(path, updater) {
      return raw.transaction(path, updater).catch(writeErr);
    },

    async remove(path) {
      if (path === 'participants' || path === '') return raw.updatePaths({ participants_public: null, participants_private: null }).catch(writeErr);
      const mp = /^participants\/([^/]+)$/.exec(path || '');
      if (mp) {
        return raw.updatePaths({ [`participants_public/${mp[1]}`]: null, [`participants_private/${mp[1]}`]: null }).catch(writeErr);
      }
      return raw.remove(path).catch(writeErr);
    },

    setupDisconnect(id) {
      raw.setupDisconnect(id);
    },

    async markPresence(id) {
      const mine = `presence/${id}`;
      return raw.set(mine, { at: Date.now() }).catch((err) => {
        console.warn('[사랑의 스튜디오 12기] 접속 표시 실패', err && err.code ? err.code : err);
      });
    },

    hasData: () => raw.hasData(),
  };

  return store;
}

/* ============================================================
   체험 모드 (localStorage) — 실제 12기 보안 스키마와 같은 모양
   ============================================================ */

function localStore() {
  let listeners = [];
  let bc = null;
  try {
    bc = new BroadcastChannel('love-studio-s12-demo');
  } catch (_) {
    bc = null;
  }
  const hostListeners = new Set();
  const authState = { uid: 'demo-uid', role: '', id: '', host: false };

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

  const fireHost = () => {
    hostListeners.forEach((fn) => {
      try {
        fn(authState.host);
      } catch (_) {}
    });
  };

  const raw = {
    mode: 'demo',
    note: '',
    blocked: '',
    blockDetail: '',
    isHost: () => authState.host,
    onHostChange(fn) {
      hostListeners.add(fn);
      return () => hostListeners.delete(fn);
    },
    uid: () => authState.uid,
    currentUser: () => (authState.host ? { uid: 'demo-host', email: hostEmailOf() } : { uid: authState.uid, email: null, isAnonymous: true }),
    async ensureAnon() {
      return { ok: true };
    },
    async hostSignIn(email, pw) {
      if (!pw) return { ok: false, code: 'auth/wrong-password' };
      authState.host = true;
      fireHost();
      return { ok: true };
    },
    async hostSignOut() {
      authState.host = false;
      fireHost();
    },
    async setClaim(claim) {
      authState.role = (claim && claim.role) || '';
      authState.id = (claim && claim.id) || '';
      return { ok: true };
    },
    async claimParticipant(pid, pin) {
      const tree = read() || {};
      const priv = (tree.participants_private || {})[pid];
      if (!priv || String(priv.pin || '') !== String(pin)) return { ok: false, error: 'pin' };
      authState.role = 'participant';
      authState.id = pid;
      return { ok: true };
    },
    async claimAudience(aid) {
      authState.role = 'audience';
      authState.id = aid;
      return { ok: true };
    },
    subscribe(path, fn) {
      const entry = { path, fn };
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
    async updatePaths(map) {
      let data = read() || {};
      Object.entries(map || {}).forEach(([path, value]) => {
        data = setPath(data, path, value);
      });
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
    async readRoot() {
      return null;
    },
    setupDisconnect() {},
    hasData() {
      return !!read();
    },
  };

  const sync = () => emit();
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => {
      if (!e.key || e.key === LS_KEY) sync();
    });
  }
  if (bc) bc.onmessage = () => sync();

  return makeStore(raw);
}

/* ============================================================
   실시간 모드 (Firebase RTDB + Auth + Rules)
   ============================================================ */

async function firebaseStore(cfg) {
  const [appMod, authMod, dbMod] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${FB_V}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${FB_V}/firebase-auth.js`),
    import(`https://www.gstatic.com/firebasejs/${FB_V}/firebase-database.js`),
  ]);

  const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(cfg);
  const db = dbMod.getDatabase(app);
  const auth = authMod.getAuth(app);
  try {
    // 탭을 닫으면 로그인도 끝나요 (사회자 계정이 기기에 오래 남지 않게)
    await authMod.setPersistence(auth, authMod.browserSessionPersistence);
  } catch (_) {}

  const hostEmail = hostEmailOf().toLowerCase();
  const hostListeners = new Set();
  let lastHost = false;
  const state = { blocked: '', blockDetail: '', anonBusy: null };

  const refOf = (path) => (path ? dbMod.ref(db, `${ROOT}/${path}`) : dbMod.ref(db, ROOT));

  const isHostUser = (u) => !!u && !!u.email && hostEmail !== '' && String(u.email).toLowerCase() === hostEmail;

  const fireHost = () => {
    const h = isHostUser(auth.currentUser);
    if (h !== lastHost) {
      lastHost = h;
      hostListeners.forEach((fn) => {
        try {
          fn(h);
        } catch (_) {}
      });
    }
  };

  try {
    authMod.onAuthStateChanged(auth, () => fireHost());
  } catch (_) {}

  const raw = {
    mode: 'firebase',
    note: '',
    get blocked() {
      return state.blocked;
    },
    get blockDetail() {
      return state.blockDetail;
    },
    isHost: () => isHostUser(auth.currentUser),
    onHostChange(fn) {
      hostListeners.add(fn);
      return () => hostListeners.delete(fn);
    },
    uid: () => (auth.currentUser ? auth.currentUser.uid : ''),
    currentUser: () => {
      const u = auth.currentUser;
      if (!u) return null;
      return { uid: u.uid, email: u.email || null, isAnonymous: !!u.isAnonymous };
    },

    async ensureAnon() {
      if (auth.currentUser) return { ok: true, uid: auth.currentUser.uid };
      if (state.anonBusy) return state.anonBusy;
      state.anonBusy = (async () => {
        try {
          await authMod.signInAnonymously(auth);
          fireHost();
          return { ok: true, uid: auth.currentUser ? auth.currentUser.uid : '' };
        } catch (e) {
          if (!state.blocked) {
            state.blocked = 'auth';
            state.blockDetail = (e && e.code) || 'auth/error';
          }
          console.warn('[사랑의 스튜디오 12기] 익명 로그인 실패', (e && e.code) || e);
          return { ok: false, code: (e && e.code) || 'auth/error' };
        } finally {
          state.anonBusy = null;
        }
      })();
      return state.anonBusy;
    },

    async hostSignIn(email, pw) {
      const mail = String(email || hostEmailOf() || '').trim();
      if (!mail || !pw) return { ok: false, code: 'auth/invalid-credential' };
      try {
        await authMod.signInWithEmailAndPassword(auth, mail, pw);
        fireHost();
        if (!isHostUser(auth.currentUser)) {
          // 사회자 이메일이 아닌 계정 — 바로 로그아웃하고 익명 세션으로 복귀
          try {
            await authMod.signOut(auth);
          } catch (_) {}
          await raw.ensureAnon();
          return { ok: false, code: 'not-host' };
        }
        state.blocked = state.blocked === 'auth' ? '' : state.blocked;
        return { ok: true };
      } catch (e) {
        return { ok: false, code: (e && e.code) || 'auth/error' };
      }
    },

    async hostSignOut() {
      try {
        await authMod.signOut(auth);
      } catch (_) {}
      fireHost();
      try {
        await authMod.signInAnonymously(auth);
      } catch (_) {}
      fireHost();
    },

    async setClaim(claim) {
      const u = auth.currentUser;
      if (!u) return { ok: false, error: 'auth' };
      if (isHostUser(u)) return { ok: true }; // 사회자 계정은 규칙이 이메일로 통과
      try {
        await dbMod.set(dbMod.ref(db, `${ROOT}/identity/${u.uid}`), claim);
        return { ok: true };
      } catch (e) {
        const code = (e && e.code) || '';
        if (/permission/i.test(code)) return { ok: false, error: 'pin' };
        return { ok: false, error: 'net', code };
      }
    },

    async claimParticipant(pid, pin) {
      const anon = await raw.ensureAnon();
      const u = auth.currentUser;
      if (!anon.ok || !u || isHostUser(u)) return { ok: false, error: anon.ok ? 'auth' : 'auth', code: anon.code };
      let h;
      try {
        h = await participantPinHash(pin);
      } catch (_) {
        return { ok: false, error: 'hash' };
      }
      try {
        await dbMod.set(dbMod.ref(db, `${ROOT}/identity/${u.uid}`), {
          role: 'participant',
          id: pid,
          pinHash: h,
          at: Date.now(),
        });
        return { ok: true, uid: u.uid };
      } catch (e) {
        const code = (e && e.code) || '';
        if (/permission/i.test(code)) {
          // 규칙이 아직 게시되지 않아 막힌 건지, PIN 이 틀린 건지 구분해요
          let rulesOk = true;
          try {
            await dbMod.get(refOf('status'));
          } catch (_) {
            rulesOk = false;
          }
          if (!rulesOk) {
            if (!state.blocked) {
              state.blocked = 'rules';
              state.blockDetail = 'PERMISSION_DENIED';
            }
            return { ok: false, error: 'blocked' };
          }
          return { ok: false, error: 'pin' };
        }
        return { ok: false, error: 'net', code };
      }
    },

    async claimAudience(aid) {
      const anon = await raw.ensureAnon();
      const u = auth.currentUser;
      if (!anon.ok || !u || isHostUser(u)) return { ok: false, error: 'auth', code: anon.code };
      try {
        await dbMod.set(dbMod.ref(db, `${ROOT}/identity/${u.uid}`), { role: 'audience', id: aid, at: Date.now() });
        return { ok: true, uid: u.uid };
      } catch (e) {
        const code = (e && e.code) || '';
        if (/permission/i.test(code)) {
          let rulesOk = true;
          try {
            await dbMod.get(refOf('status'));
          } catch (_) {
            rulesOk = false;
          }
          if (!rulesOk) {
            if (!state.blocked) {
              state.blocked = 'rules';
              state.blockDetail = 'PERMISSION_DENIED';
            }
            return { ok: false, error: 'blocked' };
          }
        }
        return { ok: false, error: 'net', code };
      }
    },

    subscribe(path, fn, onErr) {
      return dbMod.onValue(
        refOf(path),
        (snap) => fn(snap.val()),
        (err) => {
          if (onErr) onErr(err);
        }
      );
    },
    async get(path) {
      const snap = await dbMod.get(refOf(path));
      return snap.val();
    },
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
    async updatePaths(map) {
      const clean = {};
      Object.entries(map || {}).forEach(([k, v]) => {
        clean[k] = v === undefined ? null : v;
      });
      if (!Object.keys(clean).length) return;
      await dbMod.update(dbMod.ref(db, ROOT), clean);
    },
    async push(path, value) {
      const r = await dbMod.push(refOf(path), value);
      return r.key;
    },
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
    hasData: () => true,
  };

  // 앱을 열면 바로 익명 로그인을 시도해요 (실패해도 크래시하지 않고 안내 상태만 남겨요)
  await raw.ensureAnon();

  return makeStore(raw);
}

/* ---------------- 체험 모드 첫 화면용 샘플 ---------------- */
/* 실제 12기 스키마(participants_public + participants_private 분리, votes r2/r3 분리)와 같은 모양 */

export function demoTemplate() {
  const now = Date.now();
  return {
    counters: { m: 2, w: 2 },
    participants_public: {
      m1: { id: 'm1', side: 'm', num: 1, nick: '말국', team: '삼성', ageBand: '20', intro: '삼성 라이온즈 직관 메이트 찾아요 ⚾', at: now - 1000 * 60 * 14 },
      w1: { id: 'w1', side: 'w', num: 1, nick: '하늘바람', team: 'LG', ageBand: '30', intro: '주말엔 전시회, 평일엔 야구 직관 다녀요', at: now - 1000 * 60 * 13 },
      m2: { id: 'm2', side: 'm', num: 2, nick: '모래시계', team: '롯데', ageBand: '40', intro: '대구에서 20년째 야구 보는 직장인입니다 ㅎㅎ', at: now - 1000 * 60 * 12 },
      w2: { id: 'w2', side: 'w', num: 2, nick: '봄날', team: '한화', ageBand: '50', intro: '따뜻한 대화 좋아해요. 편하게 말 걸어 주세요', at: now - 1000 * 60 * 11 },
    },
    participants_private: {
      m1: { handle: 'malgug_m1', pin: '1111', year: 2000, region: '대구 북구', at: now - 1000 * 60 * 14 },
      w1: { handle: 'haneul_w1', pin: '2222', year: 1992, region: '대구 수성구', at: now - 1000 * 60 * 13 },
      m2: { handle: 'morae_m2', pin: '3333', year: 1984, region: '대구 달서구', at: now - 1000 * 60 * 12 },
      w2: { handle: 'bomnal_w2', pin: '4444', year: 1975, region: '대구 중구', at: now - 1000 * 60 * 11 },
    },
    // 사회자 신청서 탭 체험용 — 대기 중(pending) 신청서 2건 (번호·PIN 없음)
    applications: {
      'demo-app-1': {
        handle: 'baseball_girl_93',
        nick: '',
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
        nick: '',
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
    audience_applications: {},
    identity: {},
    status: { round: 'r1', updatedAt: now },
    announcements: {
      a1: {
        text: '12기 환영합니다 💘 닉네임 색으로 성별을 확인해요 (남 하늘 · 여 핑크)',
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
      s12: {
        pid: 'm2',
        text: '저는 90년대 발라드요. 이 무드에 딱이네요 ㅎㅎ',
        at: now - 1000 * 60 * 3,
        replyTo: { id: 's3', pid: 'w2', sender: '봄날', text: '봄날이에요~ 다들 어떤 음악 좋아하세요?' },
      },
    },
    votes: { r2: {}, r3: {} },
    presence: {},
    rooms: {},
    my_rooms: {},
    dm: {},
    roomChat: {},
    results: null,
    // 응원단(방청객) 창 — 본채팅방(lounge)과 완전히 분리된 studio_s12/audience/chat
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
      teams: { 'aud-demo-1': '삼성', 'aud-demo-2': '한화' },
      profiles: {},
    },
  };
}
