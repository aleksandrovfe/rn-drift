import { BackHandler } from 'react-native';
const onBack = () => true;
BackHandler.addEventListener('hardwareBackPress', onBack);
export const off = () => BackHandler.removeEventListener('hardwareBackPress', onBack);
