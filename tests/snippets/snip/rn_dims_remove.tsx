import { Dimensions } from 'react-native';
const h = () => {};
Dimensions.addEventListener('change', h);
export const off = () => Dimensions.removeEventListener('change', h);
