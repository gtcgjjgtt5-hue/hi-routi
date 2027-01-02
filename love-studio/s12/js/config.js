/* ============================================================
   사랑의 스튜디오 12기 — Firebase 설정 (보안판)
   ------------------------------------------------------------
   · 12기부터는 Firebase Authentication + 보안 규칙(Rules)으로
     스레드 아이디·PIN·투표·1:1 대화를 외부에서 읽지 못하게 잠급니다.
   · 사회자는 [화면 PIN(14자리)] + [Firebase 사회자 계정(이메일/비밀번호)] 두 겹으로
     로그인해야 민감한 데이터(신청서·참가자 비공개 정보·투표)를 읽을 수 있어요.
   · 비밀번호 평문은 어디에도 저장하지 않아요 (솔트 + SHA-256 해시만).
   ============================================================ */

window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyD1xZaZLQQhqmdebLTIObsMeiyTq-jxLxM",
  authDomain: "love-studio-6bin-4b51b.firebaseapp.com",
  databaseURL: "https://love-studio-6bin-4b51b-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "love-studio-6bin-4b51b",
  storageBucket: "love-studio-6bin-4b51b.firebasestorage.app",
  messagingSenderId: "707373996725",
  appId: "1:707373996725:web:efba4feddaafaff60dbcfc"
};


/* 사회자 화면 PIN — 12기 고유 솔트 + SHA-256 해시 (평문 비밀번호는 저장하지 않아요) */
window.hostPinSalt = "af77a7fd47b9e09ad11cfa4afeb3f55c";
window.hostPinHash = "1e5b2ec73e8921573c79b2221af530e5a99733eebfe874d992fa373a3d424d74";

/* Firebase 사회자 계정 — Firebase 콘솔 Authentication 에서 이 이메일로 계정 1개를 만들어요.
   (같은 이메일이 Firebase 보안 규칙의 isHost() 에도 들어가 있어요) */
window.HOST_AUTH_EMAIL = "host-s12@love-studio-6bin-4b51b.firebaseapp.com";

/* 참가자 PIN 확인용 해시 솔트 — participants_private/{pid}/pinHash = SHA-256("솔트:PIN")
   ※ PIN 원본은 사회자만 읽을 수 있는 participants_private 에만 있어요 */
window.PARTICIPANT_PIN_SALT = "s12-pin-6b1f0c2d9a4e77b3";
