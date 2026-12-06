import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
firebase.initializeApp({ apiKey: 'x', projectId: 'p' });
export async function load() {
  const snap = await firebase.firestore().collection('users').where('age', '>', 18).get();
  return snap.docs.map((d) => d.data());
}
