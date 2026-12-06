import * as FileSystem from 'expo-file-system/legacy';
export async function read() {
  return FileSystem.readAsStringAsync(FileSystem.documentDirectory + 'a.txt');
}
