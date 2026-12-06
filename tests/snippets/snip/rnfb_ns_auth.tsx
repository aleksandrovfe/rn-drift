import auth from '@react-native-firebase/auth';
export async function login(e: string, p: string) {
  const cred = await auth().signInWithEmailAndPassword(e, p);
  return cred.user.uid;
}
