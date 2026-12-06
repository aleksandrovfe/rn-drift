import { useFileSystem } from 'expo-file-system';
export const useDocs = () => useFileSystem().documents;
