import { AsyncStorage } from 'react-native';
export const save = () => AsyncStorage.setItem('k', 'v');
