import * as FileSystem from 'expo-file-system/legacy';
export const dl = () => FileSystem.downloadAsync('https://x/a.zip', FileSystem.cacheDirectory + 'a.zip');
