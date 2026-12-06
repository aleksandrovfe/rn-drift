import { getAuth, signInWithEmailAndPassword } from '@react-native-firebase/auth';
export async function login(e: string, p: string) {
  const cred = await signInWithEmailAndPassword(getAuth(), e, p);
  return cred.user.uid;
}
