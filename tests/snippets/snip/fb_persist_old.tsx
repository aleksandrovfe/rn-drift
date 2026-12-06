import { initializeApp } from 'firebase/app';
import { getFirestore, enableIndexedDbPersistence } from 'firebase/firestore';
const db = getFirestore(initializeApp({ projectId: 'p' }));
enableIndexedDbPersistence(db).catch(() => {});
