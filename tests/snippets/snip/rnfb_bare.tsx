export async function addUser(name: string) {
  await addDoc(collection(getFirestore(), 'users'), { name, createdAt: serverTimestamp() });
  navigation.goBack();
}
