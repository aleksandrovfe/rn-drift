import { getFirestore, collection, getDocs, query, where } from '@react-native-firebase/firestore';
export async function load() {
  const snap = await getDocs(query(collection(getFirestore(), 'users'), where('age', '>', 18)));
  return snap.docs.map((d) => d.data());
}
