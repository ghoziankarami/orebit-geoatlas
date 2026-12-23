// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Orebit (Ghozian Islam Karami)
// Satu object store IndexedDB (keyPath "id") untuk data yang terlalu besar bagi localStorage: foto lapangan dan layer impor.

/** Mengembalikan `run(mode, op)`. Menolak (reject) bila IndexedDB diblokir atau kuota habis; pemanggil yang menangani. */
export function idbStore(dbName: string, store: string, onCreate: (s: IDBObjectStore) => void = () => {}) {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const openDb = (): Promise<IDBDatabase> => {
    dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => onCreate(req.result.createObjectStore(store, { keyPath: "id" }));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error("IndexedDB blocked"));
    }).catch((e) => {
      dbPromise = null; // coba lagi pada panggilan berikutnya
      throw e;
    });
    return dbPromise;
  };

  return async <T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
    const db = await openDb();
    return new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = op(tx.objectStore(store));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    });
  };
}
