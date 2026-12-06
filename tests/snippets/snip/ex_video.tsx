import { useVideoPlayer, VideoView } from 'expo-video';
export function V() {
  const player = useVideoPlayer('https://x/v.mp4', (p) => { p.loop = true; p.play(); });
  return <VideoView player={player} style={{ width: 300, height: 200 }} />;
}
