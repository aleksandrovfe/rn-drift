import { CameraView } from 'expo-camera';
export function S() { return <CameraView style={{ flex: 1 }} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={(r) => console.log(r.data)} />; }
