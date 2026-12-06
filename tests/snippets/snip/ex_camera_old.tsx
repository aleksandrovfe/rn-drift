import { Camera, CameraType } from 'expo-camera';
export function C() { return <Camera style={{ flex: 1 }} type={CameraType.back} />; }
