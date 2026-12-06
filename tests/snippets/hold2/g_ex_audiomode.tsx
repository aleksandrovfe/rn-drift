import { setAudioModeAsync } from 'expo-audio';
export const init = () => setAudioModeAsync({ playsInSilentMode: true });
