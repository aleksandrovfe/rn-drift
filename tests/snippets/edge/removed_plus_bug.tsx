import { BackHandler } from 'react-native';
const h = () => true;
const count: number = 'zero';
export const off = () => BackHandler.removeEventListener('hardwareBackPress', h);
