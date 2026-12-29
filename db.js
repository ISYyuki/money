// IndexedDB への保存。データはこの端末の中だけに置かれる。
const STORES = ['shifts', 'expenses', 'meta'];
let dbPromise;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('baito-note', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('shifts', { keyPath: 'id' });
      req.result.createObjectStore('expenses', { keyPath: 'id' });
      req.result.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

// work の中の操作をひとつのトランザクションで実行し、完了してから結果を返す
async function transaction(stores, mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const result = work(tx);
    tx.oncomplete = () => resolve(result?.result);
    tx.onabort = () => reject(tx.error);
  });
}

export async function loadAll() {
  let shifts, expenses, settings;
  await transaction(STORES, 'readonly', (tx) => {
    shifts = tx.objectStore('shifts').getAll();
    expenses = tx.objectStore('expenses').getAll();
    settings = tx.objectStore('meta').get('settings');
  });
  return { shifts: shifts.result, expenses: expenses.result, settings: settings.result };
}

export const put = (store, record) => transaction(store, 'readwrite', (tx) => tx.objectStore(store).put(record));
export const remove = (store, id) => transaction(store, 'readwrite', (tx) => tx.objectStore(store).delete(id));
export const saveSettings = (settings) =>
  transaction('meta', 'readwrite', (tx) => tx.objectStore('meta').put(settings, 'settings'));

// 読み込み用。失敗した場合は元のデータがそのまま残る。
export const replaceAll = ({ shifts, expenses, settings }) =>
  transaction(STORES, 'readwrite', (tx) => {
    for (const name of STORES) tx.objectStore(name).clear();
    for (const r of shifts) tx.objectStore('shifts').put(r);
    for (const r of expenses) tx.objectStore('expenses').put(r);
    tx.objectStore('meta').put(settings, 'settings');
  });
