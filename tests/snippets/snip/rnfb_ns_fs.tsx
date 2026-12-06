import firestore from '@react-native-firebase/firestore';
export async function load() {
  const snap = await firestore().collection('users').where('age', '>', 18).get();
  return snap.docs.map((d) => d.data());
}
