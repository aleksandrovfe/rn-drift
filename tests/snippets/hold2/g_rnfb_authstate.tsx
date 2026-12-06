import { getAuth, onAuthStateChanged } from '@react-native-firebase/auth';
export const watch = (cb: (u: string | null) => void) => onAuthStateChanged(getAuth(), (u) => cb(u?.uid ?? null));
