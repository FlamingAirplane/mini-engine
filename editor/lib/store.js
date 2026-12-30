// Autosave in the browser (IndexedDB, because scenes can hold whole models).
// Two slots: 'current' is the scene being edited, 'previous' the one before New or Open.

const DB = 'mini-engine';
const STORE = 'scenes';

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Browser storage is busy.'));
  });
}

async function run(mode, work) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Browser storage is full.'));
    });
  } finally {
    db.close();
  }
}

/** record: { data, baseUrl, savedAt, unsaved } */
export const saveSlot = (slot, record) => run('readwrite', (store) => store.put(record, slot));
export const loadSlot = (slot) => run('readonly', (store) => store.get(slot));
export const clearSlot = (slot) => run('readwrite', (store) => store.delete(slot));
