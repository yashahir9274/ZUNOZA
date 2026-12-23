// Finished photos stay in this browser (IndexedDB). They are never stored on the server.
let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("zunoza", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("photos", { keyPath: "id", autoIncrement: true });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

async function run(mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("photos", mode);
    const request = action(transaction.objectStore("photos"));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

export const savePhoto = (photo) => run("readwrite", (store) => store.add(photo));
export const deletePhoto = (id) => run("readwrite", (store) => store.delete(id));
export const listPhotos = async () => (await run("readonly", (store) => store.getAll())).reverse();
