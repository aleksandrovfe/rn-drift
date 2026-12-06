import { BackHandler } from 'react-native';
const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
export const off = () => sub.remove();
