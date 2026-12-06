import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
export const login = (e: string, p: string) => signInWithEmailAndPassword(getAuth(), e, p).then((c) => c.user.uid);
