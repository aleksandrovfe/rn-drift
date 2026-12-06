import { Camera } from 'expo-camera';
export const ask = () => Camera.requestCameraPermissionsAsync().then((r) => r.granted);
