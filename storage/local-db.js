// Simple IndexedDB helper for schedule data and rolling backups
// DB: schedule-db
// Stores:
//   - data (key: 'timeline' -> whole timeline JSON object)
//   - backups (key: auto-increment timestamp ts, value: snapshot JSON)

const DB_NAME = 'schedule-db';
const DB_VERSION = 1;
const STORE_DATA = 'data';
const STORE_BACKUPS = 'backups';

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_DATA)) {
        db.createObjectStore(STORE_DATA);
      }
      if (!db.objectStoreNames.contains(STORE_BACKUPS)) {
        const backups = db.createObjectStore(STORE_BACKUPS, { keyPath: 'ts' });
        backups.createIndex('ts_idx', 'ts');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function tx(db, storeName, mode = 'readonly') {
  return db.transaction(storeName, mode).objectStore(storeName);
}

export async function getTimeline() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const store = tx(db, STORE_DATA);
    const req = store.get('timeline');
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function saveTimeline(data) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const store = tx(db, STORE_DATA, 'readwrite');
    const req = store.put(data, 'timeline');
    req.onsuccess = () => resolve(true);
    req.onerror = () => reject(req.error);
  });
}

export async function clearTimeline() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const store = tx(db, STORE_DATA, 'readwrite');
    const req = store.delete('timeline');
    req.onsuccess = () => resolve(true);
    req.onerror = () => reject(req.error);
  });
}

export async function addBackup(snapshot) {
  const db = await openDb();
  const backup = { ts: Date.now(), snapshot };
  return new Promise((resolve, reject) => {
    const store = tx(db, STORE_BACKUPS, 'readwrite');
    const req = store.put(backup);
    req.onsuccess = () => resolve(backup.ts);
    req.onerror = () => reject(req.error);
  });
}

export async function listBackups(limit = 10) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const store = tx(db, STORE_BACKUPS);
    const index = store.index('ts_idx');
    const results = [];
    const cursorReq = index.openCursor(null, 'prev');
    cursorReq.onsuccess = (e) => {
      const cursor = e.target.result;
      if (cursor && results.length < limit) {
        results.push({ ts: cursor.value.ts });
        cursor.continue();
      } else {
        resolve(results);
      }
    };
    cursorReq.onerror = () => reject(cursorReq.error);
  });
}

export async function restoreBackup(ts) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const store = tx(db, STORE_BACKUPS);
    const req = store.get(ts);
    req.onsuccess = async () => {
      const b = req.result;
      if (!b) return resolve(null);
      await saveTimeline(b.snapshot);
      resolve(b.snapshot);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function pruneBackups(max = 10) {
  const db = await openDb();
  const existing = await listBackups(Number.MAX_SAFE_INTEGER);
  if (existing.length <= max) return 0;
  const toDelete = existing.slice(max);
  return new Promise((resolve, reject) => {
    const store = tx(db, STORE_BACKUPS, 'readwrite');
    let deleted = 0;
    const next = () => {
      if (toDelete.length === 0) return resolve(deleted);
      const item = toDelete.shift();
      const delReq = store.delete(item.ts);
      delReq.onsuccess = () => { deleted += 1; next(); };
      delReq.onerror = () => reject(delReq.error);
    };
    next();
  });
}

// Best-effort persistence (browsers that support StorageManager.persist)
export async function requestPersistenceIfAvailable() {
  if (navigator.storage && navigator.storage.persist) {
    try { await navigator.storage.persist(); } catch (e) { /* ignore */ }
  }
}


