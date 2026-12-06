import { getFirestore, collection, getDocs } from 'firebase/firestore/lite';
export const all = async () => (await getDocs(collection(getFirestore(), 'users'))).size;
