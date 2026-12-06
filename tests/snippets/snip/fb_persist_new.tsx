import { initializeApp } from 'firebase/app';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';
const db = initializeFirestore(initializeApp({ projectId: 'p' }), { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
export { db };
