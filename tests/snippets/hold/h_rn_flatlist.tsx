export function L({ items }: { items: string[] }) {
  return <FlatList data={items} keyExtractor={(x) => x} renderItem={({ item }) => <Text>{item}</Text>} />;
}
