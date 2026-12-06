import { Button } from 'react-native';
export function Go() {
  return <Button title="Go" onPress={() => navigation.navigate('Home')} />;
}
