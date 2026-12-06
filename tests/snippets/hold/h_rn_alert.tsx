import { Alert } from 'react-native';
export const ask = () => Alert.alert('Delete?', 'Sure', [{ text: 'Cancel', style: 'cancel' }, { text: 'OK' }]);
