import * as Notifications from 'expo-notifications';
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowAlert: true, shouldPlaySound: false, shouldSetBadge: false }),
});
const sub = Notifications.addNotificationReceivedListener(() => {});
export const off = () => Notifications.removeNotificationSubscription(sub);
