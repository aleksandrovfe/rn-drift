import { initializeApp } from 'firebase/app';
import { getFirestore, collection } from 'firebase/firestore';
const db = getFirestore(initializeApp({ projectId: 'p' }));
export const p = collection(db, 'users').get();
