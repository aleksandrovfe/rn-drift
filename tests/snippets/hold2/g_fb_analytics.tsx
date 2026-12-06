import { getAnalytics, logEvent } from 'firebase/analytics';
export const track = () => logEvent(getAnalytics(), 'login', { method: 'email' });
