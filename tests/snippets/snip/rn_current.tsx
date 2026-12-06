import { View, Text, Pressable, useWindowDimensions } from 'react-native';
export function Card({ title }: { title: string }) {
  const { width } = useWindowDimensions();
  return (<Pressable onPress={() => {}}><View style={{ width }}><Text>{title}</Text></View></Pressable>);
}
