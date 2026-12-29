// الاتصال بـ Firebase: الدخول بالإيميل، ونقل مستندات المزامنة. يتحمّل فقط لما تُستخدم المزامنة.
import { initializeApp } from 'firebase/app';
import { initializeAuth, indexedDBLocalPersistence, inMemoryPersistence, connectAuthEmulator, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, sendPasswordResetEmail } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator, collection, doc, onSnapshot, runTransaction, serverTimestamp, query, where, getDoc, getDocs, setDoc, deleteDoc, updateDoc, arrayUnion, arrayRemove, deleteField, limit } from 'firebase/firestore';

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
// التسجيل مفتوح: الحساب الجديد يدخل مباشرة. القفل من Firebase: Authentication > Settings > User actions
export const signup = (email, password) => createUserWithEmailAndPassword(auth, email, password);
export const logout = () => signOut(auth);
export const resetPassword = (email) => sendPasswordResetEmail(auth, email);

export function transportFor(uid) {
  const col = collection(db, 'users', uid, 'sync');
  return {
    listen(onDoc, onReady, onError) {
      let first = true;
      // مستندات المزامنة بس (فيها n)، عشان صور المصروفات اللي بنفس المجموعة ما تنزل كلها مع كل فتح
      return onSnapshot(query(col, where('n', '>', 0)), { includeMetadataChanges: true }, (snap) => {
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

// صور المصروفات: كل صورة مستند لحالها (img-<id>) بجنب مستندات المزامنة، فتمشي عليها نفس قواعد الحساب.
// تنزل الصورة لما تنفتح بس
export function imagesFor(uid) {
  const ref = (id) => doc(db, 'users', uid, 'sync', 'img-' + id);
  return {
    put: (id, img) => setDoc(ref(id), { img }),
    get: async (id) => { const s = await getDoc(ref(id)); return s.exists() ? s.data().img : null; },
    del: (id) => deleteDoc(ref(id)),
  };
}

/* ===== حساب المحل =====
   بيانات المحل هي بيانات صاحبه نفسها (users/{صاحب المحل}/sync)، وقائمة الموظفين في shops/{صاحب المحل}.
   القواعد (firestore.rules) تسمح لصاحب المحل ولمن في members بس */
// المحل اللي هذا الحساب موظف فيه، أو null
export async function findShop(uid) {
  const s = await getDocs(query(collection(db, 'shops'), where('members', 'array-contains', uid), limit(1)));
  return s.empty ? null : s.docs[0].data();
}
export async function getShop(owner) {
  const s = await getDoc(doc(db, 'shops', owner));
  return s.exists() ? s.data() : null;
}
// حساب الموظف يتسوّى (أو يتأكد) في نسخة دخول ثانية، عشان صاحب المحل يبقى داخل
let staffAuth;
function staff() {
  if (!staffAuth) {
    staffAuth = initializeAuth(initializeApp(app.options, 'staff'), { persistence: inMemoryPersistence });
    if (import.meta.env.VITE_FIREBASE_EMULATOR) connectAuthEmulator(staffAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
  }
  return staffAuth;
}
export async function addStaff(owner, ownerEmail, email, password) {
  const a = staff();
  let cred;
  try { cred = await createUserWithEmailAndPassword(a, email, password); } catch (e) {
    if (e.code !== 'auth/email-already-in-use') throw e;
    cred = await signInWithEmailAndPassword(a, email, password); // عنده حساب: نتأكد بكلمة مروره
  }
  const uid = cred.user.uid;
  await signOut(a);
  if (uid === owner) throw Object.assign(new Error('self'), { code: 'guard/self' });
  await setDoc(doc(db, 'shops', owner), { owner, ownerEmail, members: arrayUnion(uid), emails: { [uid]: email.trim().toLowerCase() } }, { merge: true });
}
export const removeStaff = (owner, uid) => updateDoc(doc(db, 'shops', owner), { members: arrayRemove(uid), ['emails.' + uid]: deleteField() });

export function errorText(e) {
  const c = (e && e.code) || '';
  if (/invalid-credential|wrong-password|user-not-found|invalid-login/.test(c)) return 'الإيميل أو كلمة المرور غلط';
  if (c === 'auth/invalid-email') return 'الإيميل مكتوب غلط';
  if (c === 'auth/email-already-in-use') return 'هذا الإيميل عنده حساب، سجّل دخولك بدل ما تنشئ حساب جديد';
  if (/weak-password|password-does-not-meet/.test(c)) return 'كلمة المرور ضعيفة، اكتب 8 أحرف أو أكثر';
  if (/admin-restricted-operation|operation-not-allowed/.test(c)) return 'إنشاء الحسابات مقفول حالياً';
  if (c === 'auth/too-many-requests') return 'محاولات كثيرة، انتظر شوي وجرّب مرة ثانية';
  if (/network-request-failed|unavailable/.test(c)) return 'ما فيه اتصال بالإنترنت';
  if (c === 'permission-denied') return 'السحابة رفضت الوصول، راجع قواعد Firestore';
  if (c === 'guard/self') return 'هذا حسابك أنت، اكتب إيميل الموظف';
  if (c === 'resource-exhausted') return 'انتهت الحصة المجانية لليوم، وبتكمل المزامنة تلقائياً بعد تجدّدها';
  return 'خطأ: ' + (c || (e && e.message) || e);
}
