import { getFirestore, doc, getDoc } from 'firebase/firestore';
export async function has(id: string) { const s = await getDoc(doc(getFirestore(), 'users', id)); return { found: s.exists }; }
