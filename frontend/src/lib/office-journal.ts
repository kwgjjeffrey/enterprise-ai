/** Account-scoped unacknowledged changes only. The caller verifies access
 * before recovering entries and chooses its own merge or review policy. */
export function pendingJournal<T extends { key: string; scope: string }>(name: string) {
  const TABLE = "pending";
  let db: Promise<IDBDatabase> | undefined;
  function database(): Promise<IDBDatabase> {
    return (db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        const table = request.result.createObjectStore(TABLE, { keyPath: "key" });
        table.createIndex("scope", "scope");
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Recovery storage is busy."));
      request.onsuccess = () => {
        const connection = request.result;
        connection.onversionchange = () => {
          connection.close();
          db = undefined;
        };
        resolve(connection);
      };
    }).catch((error) => {
      db = undefined;
      throw error;
    }));
  }

  async function recover(scope: string): Promise<T[]> {
    const storage = await database();
    return new Promise((resolve, reject) => {
      const query = storage.transaction(TABLE).objectStore(TABLE).index("scope").getAll(scope);
      query.onsuccess = () => resolve(query.result);
      query.onerror = () => reject(query.error);
    });
  }

  async function modify(apply: (store: IDBObjectStore) => void) {
    const storage = await database();
    return new Promise<void>((resolve, reject) => {
      const tx = storage.transaction(TABLE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
      apply(tx.objectStore(TABLE));
    });
  }

  const record = (entry: T) => modify((store) => store.put(entry));
  const forget = (entries: Pick<T, "key">[]) =>
    modify((store) => {
      for (const entry of entries) store.delete(entry.key);
    });

  return { record, forget, recover };
}
