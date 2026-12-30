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


/* 사회자 비밀번호 확인용 — 9기 고유 솔트 + SHA-256 해시 (평문 비밀번호는 저장하지 않아요) */
window.hostPinSalt = "a4cff2cc2c03785beb886a7f4b407225";
window.hostPinHash = "9241b66b1cdc0f434f2141ff28023dcdca13391693996864d92659b2d2540e7b";
