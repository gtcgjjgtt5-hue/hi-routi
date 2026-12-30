/* ============================================================
   사랑의 스튜디오 — Firebase 설정
   ------------------------------------------------------------ */

window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyD1xZaZLQQhqmdebLTIObsMeiyTq-jxLxM",
  authDomain: "love-studio-6bin-4b51b.firebaseapp.com",
  databaseURL: "https://love-studio-6bin-4b51b-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "love-studio-6bin-4b51b",
  storageBucket: "love-studio-6bin-4b51b.firebasestorage.app",
  messagingSenderId: "707373996725",
  appId: "1:707373996725:web:efba4feddaafaff60dbcfc"
};


/* 사회자 비밀번호 확인용 — 10기 고유 솔트 + SHA-256 해시 (평문 비밀번호는 저장하지 않아요) */
window.hostPinSalt = "756d14bd648c34de295957b8caf76549";
window.hostPinHash = "9ac5122164b895a0723eb24016e6e9f4bd16d4036e955ba4fbfd57e77a3104fe";
