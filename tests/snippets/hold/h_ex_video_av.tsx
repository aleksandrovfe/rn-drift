import { Video, ResizeMode } from 'expo-av';
export function V() { return <Video source={{ uri: 'https://x/v.mp4' }} resizeMode={ResizeMode.CONTAIN} shouldPlay />; }
