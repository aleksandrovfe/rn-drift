import { getFirestore, doc, getDoc } from 'firebase/firestore';
export async function has(id: string) {
  const s = await getDoc(doc(getFirestore(), 'users', id));
  if (s.exists) return s.data();
  return null;
}
