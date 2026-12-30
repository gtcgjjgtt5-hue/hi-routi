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


/* 사회자 비밀번호 확인용 — 8기 고유 솔트 + SHA-256 해시 (평문 비밀번호는 저장하지 않아요) */
window.hostPinSalt = "4fb9a437ec9f58e2d6d46521614c6060";
window.hostPinHash = "ef888ef2321affb2e480b15c789130d327dd5468517f1e1ea3407a2d65a6559b";
