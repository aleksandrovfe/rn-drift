import { File, Paths } from 'expo-file-system';
export async function read() {
  return new File(Paths.document, 'a.txt').text();
}
