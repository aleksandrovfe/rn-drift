import { useAudioPlayer } from 'expo-audio';
export function useBeep() { const p = useAudioPlayer(require('./beep.mp3')); return () => p.play(); }
