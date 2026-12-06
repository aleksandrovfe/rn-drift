import * as Notifications from 'expo-notifications';
export const token = () => Notifications.getExpoPushTokenAsync({ projectId: 'abc' }).then((t) => t.data);
