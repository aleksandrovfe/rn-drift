import * as Notifications from 'expo-notifications';
const behavior: Notifications.NotificationBehavior = { shouldShowAlert: true, shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false };
Notifications.setNotificationHandler({ handleNotification: async () => behavior });
