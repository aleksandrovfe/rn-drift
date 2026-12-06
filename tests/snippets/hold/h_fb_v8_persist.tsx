import firebase from 'firebase/app';
import 'firebase/firestore';
firebase.firestore().enablePersistence({ synchronizeTabs: true });
