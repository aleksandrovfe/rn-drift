import { getAuth } from 'firebase/auth';
export const uid = () => getAuth().currentUser?.uid;
