import { useAudioPlayer } from 'expo-audio';
export function usePlay() {
  const player = useAudioPlayer({ uri: 'https://x/a.mp3' });
  return () => player.play();
}
