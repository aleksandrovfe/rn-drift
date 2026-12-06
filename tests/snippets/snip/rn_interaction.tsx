import { InteractionManager } from 'react-native';
export const run = (f: () => void) => InteractionManager.runAfterInteractions(f);
