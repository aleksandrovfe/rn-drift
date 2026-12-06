import { BackHandler } from 'react-native';
const h = () => false;
export const off = () => BackHandler.removeEventListener('hardwareBackPress', h);
