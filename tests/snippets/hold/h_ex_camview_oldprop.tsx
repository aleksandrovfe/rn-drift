import { CameraView } from 'expo-camera';
export function S() { return <CameraView style={{ flex: 1 }} onBarCodeScanned={(r) => console.log(r.data)} />; }
