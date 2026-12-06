import { Audio } from 'expo-av';
export async function play() {
  const { sound } = await Audio.Sound.createAsync({ uri: 'https://x/a.mp3' });
  await sound.playAsync();
}
