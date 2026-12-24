// الاتصال بـ Firebase: الدخول بالإيميل، ونقل مستندات المزامنة. يتحمّل فقط لما تُستخدم المزامنة.
import { initializeApp } from 'firebase/app';
import { initializeAuth, indexedDBLocalPersistence, connectAuthEmulator, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator, collection, doc, onSnapshot, runTransaction, serverTimestamp } from 'firebase/firestore';

// هذي القيم تعريف للمشروع وليست أسراراً: الحماية من قواعد Firestore وتسجيل الدخول
const app = initializeApp({
  apiKey: 'AIzaSyBgUa0ftQ41mDNMhNbDuNVHmNeh50EdUFU',
  authDomain: 'guard-c5798.firebaseapp.com',
  projectId: 'guard-c5798',
  storageBucket: 'guard-c5798.firebasestorage.app',
  messagingSenderId: '419112161277',
  appId: '1:419112161277:web:c4fd4272da0d3931d71394',
});
const auth = initializeAuth(app, { persistence: indexedDBLocalPersistence });
const db = getFirestore(app);
if (import.meta.env.VITE_FIREBASE_EMULATOR) { // للاختبار المحلي فقط
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}

export const onUser = (cb) => onAuthStateChanged(auth, cb);
export const login = (email, password) => signInWithEmailAndPassword(auth, email, password);
export const logout = () => signOut(auth);
export const resetPassword = (email) => sendPasswordResetEmail(auth, email);

export function transportFor(uid) {
  const col = collection(db, 'users', uid, 'sync');
  return {
    listen(onDoc, onReady, onError) {
      let first = true;
      return onSnapshot(col, { includeMetadataChanges: true }, (snap) => {
        for (const c of snap.docChanges()) if (c.type !== 'removed') onDoc(c.doc.id, c.doc.data());
        // أول نسخة مؤكدة من السيرفر (مو من الذاكرة وقت انقطاع النت)
        if (first && !snap.metadata.fromCache) { first = false; onReady(); }
      }, onError);
    },
    update: (bucket, fn) => runTransaction(db, async (tx) => {
      const ref = doc(col, bucket);
      const s = await tx.get(ref);
      const next = fn(s.exists() ? s.data() : null);
      if (next) tx.set(ref, { ...next, at: serverTimestamp() });
    }),
  };
}

export function errorText(e) {
  const c = (e && e.code) || '';
  if (/invalid-credential|wrong-password|user-not-found|invalid-login/.test(c)) return 'الإيميل أو كلمة المرور غلط';
  if (c === 'auth/invalid-email') return 'الإيميل مكتوب غلط';
  if (c === 'auth/too-many-requests') return 'محاولات كثيرة، انتظر شوي وجرّب مرة ثانية';
  if (/network-request-failed|unavailable/.test(c)) return 'ما فيه اتصال بالإنترنت';
  if (c === 'permission-denied') return 'السحابة رفضت الوصول، راجع قواعد Firestore';
  if (c === 'resource-exhausted') return 'انتهت الحصة المجانية لليوم، وبتكمل المزامنة تلقائياً بعد تجدّدها';
  return 'خطأ: ' + (c || (e && e.message) || e);
}
