import firebase from 'firebase';
export const login = (e: string, p: string) => firebase.auth().signInWithEmailAndPassword(e, p);
