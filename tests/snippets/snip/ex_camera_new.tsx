import { CameraView, useCameraPermissions } from 'expo-camera';
export function C() {
  const [perm, request] = useCameraPermissions();
  if (!perm?.granted) { request(); return null; }
  return <CameraView style={{ flex: 1 }} facing="back" />;
}
