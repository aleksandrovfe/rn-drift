import auth, { getAuth } from '@react-native-firebase/auth';
export const uid = () => getAuth().currentUser?.uid;
