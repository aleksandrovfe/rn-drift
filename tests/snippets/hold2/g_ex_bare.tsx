const styles = StyleSheet.create({ root: { flex: 1 } });
export function A({ src }: { src: string }) {
  const player = useAudioPlayer(src);
  return <View style={styles.root}><Button title="Play" onPress={() => player.play()} /></View>;
}
