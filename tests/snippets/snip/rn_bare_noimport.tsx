export function Hello() {
  const [n, setN] = useState(0);
  return <View><Text onPress={() => setN(n + 1)}>{n}</Text></View>;
}
