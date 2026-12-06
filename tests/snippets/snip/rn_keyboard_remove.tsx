import { Keyboard } from 'react-native';
const h = () => {};
Keyboard.addListener('keyboardDidShow', h);
export const off = () => Keyboard.removeListener('keyboardDidShow', h);
