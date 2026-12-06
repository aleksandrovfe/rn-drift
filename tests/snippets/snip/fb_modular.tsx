import { initializeApp } from 'firebase/app';
import { getFirestore, collection, getDocs, query, where } from 'firebase/firestore';
const app = initializeApp({ apiKey: 'x', projectId: 'p' });
const db = getFirestore(app);
export async function load() {
  const snap = await getDocs(query(collection(db, 'users'), where('age', '>', 18)));
  return snap.docs.map((d) => d.data());
}
