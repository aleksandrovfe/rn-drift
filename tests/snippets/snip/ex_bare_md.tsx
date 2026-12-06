Here is how to play a video in SDK 54:

```tsx
export function Player({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (p) => p.play());
  ...
  return <VideoView player={player} style={styles.video} />;
}
```
