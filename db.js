/* Lokaler Speicher: IndexedDB mit zwei Tabellen – Rechnungen (Daten) und Fotos (Bilder). */
'use strict';
const DB = (() => {
  const NAME = 'meine-rechnungen', VERSION = 1;
  let dbp = null;

  function openDb() {
    return dbp ||= new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('receipts')) db.createObjectStore('receipts', {keyPath: 'id'});
        if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos');
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); dbp = null; };
        resolve(db);
      };
      req.onerror = () => { dbp = null; reject(req.error); };
      req.onblocked = () => reject(new Error('Die App ist in einem anderen Tab geöffnet. Bitte dort schließen.'));
    });
  }

  const done = tx => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('Abgebrochen')); });
  const result = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

  async function store(names, mode) { const db = await openDb(); return db.transaction(names, mode); }

  return {
    async all() { const tx = await store('receipts', 'readonly'); return result(tx.objectStore('receipts').getAll()); },
    async put(doc) { const tx = await store('receipts', 'readwrite'); tx.objectStore('receipts').put(doc); return done(tx); },
    async remove(id, photoId) {
      const tx = await store(['receipts', 'photos'], 'readwrite');
      tx.objectStore('receipts').delete(id);
      if (photoId) tx.objectStore('photos').delete(photoId);
      return done(tx);
    },
    async getPhoto(id) { const tx = await store('photos', 'readonly'); return result(tx.objectStore('photos').get(id)); },
    async putPhoto(id, blob) { const tx = await store('photos', 'readwrite'); tx.objectStore('photos').put(blob, id); return done(tx); },
    async deletePhoto(id) { const tx = await store('photos', 'readwrite'); tx.objectStore('photos').delete(id); return done(tx); },
    /* Speichert Rechnung und (optional) neues Foto in einem Schritt; altes Foto wird entfernt. */
    async save(doc, newPhoto, oldPhotoId) {
      const tx = await store(['receipts', 'photos'], 'readwrite');
      if (newPhoto) tx.objectStore('photos').put(newPhoto.blob, newPhoto.id);
      if (oldPhotoId && oldPhotoId !== doc.photoId) tx.objectStore('photos').delete(oldPhotoId);
      tx.objectStore('receipts').put(doc);
      return done(tx);
    },
    async clear() {
      const tx = await store(['receipts', 'photos'], 'readwrite');
      tx.objectStore('receipts').clear(); tx.objectStore('photos').clear();
      return done(tx);
    },
    async getMeta(key) { const tx = await store('meta', 'readonly'); return result(tx.objectStore('meta').get(key)); },
    async setMeta(key, val) { const tx = await store('meta', 'readwrite'); tx.objectStore('meta').put(val, key); return done(tx); },
  };
})();
