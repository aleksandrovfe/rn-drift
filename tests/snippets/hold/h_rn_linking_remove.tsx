import { Linking } from 'react-native';
const h = (e: { url: string }) => console.log(e.url);
Linking.addEventListener('url', h);
export const off = () => Linking.removeEventListener('url', h);
