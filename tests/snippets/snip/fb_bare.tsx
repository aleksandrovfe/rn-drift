const snap = await getDocs(collection(db, 'users'));
snap.forEach((d) => console.log(d.id));
