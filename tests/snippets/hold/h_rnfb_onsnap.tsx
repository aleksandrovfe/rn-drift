import { getFirestore, collection, onSnapshot } from '@react-native-firebase/firestore';
export const sub = onSnapshot(collection(getFirestore(), 'users'), (s) => console.log(s.size));
