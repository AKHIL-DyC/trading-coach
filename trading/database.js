const DB_NAME = 'TradingCoachDB';
const DB_VERSION = 1;

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains('trades')) {
        const tradeStore = db.createObjectStore('trades', { keyPath: 'id' });
        tradeStore.createIndex('timestamp', 'timestamp', { unique: false });
        tradeStore.createIndex('result', 'result', { unique: false });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('rulebook')) {
        db.createObjectStore('rulebook', { keyPath: 'id', autoIncrement: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2, 9);
}

window.TradingDB = {
  async addTrade(trade) {
    const db = await openDB();
    const tx = db.transaction('trades', 'readwrite');
    const store = tx.objectStore('trades');
    trade.id = generateId();
    trade.createdAt = Date.now();
    store.add(trade);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    return trade;
  },

  async updateTrade(id, updates) {
    const db = await openDB();
    const tx = db.transaction('trades', 'readwrite');
    const store = tx.objectStore('trades');
    const trade = await new Promise((resolve, reject) => {
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (!trade) throw new Error('Trade not found');
    Object.assign(trade, updates);
    store.put(trade);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    return trade;
  },

  async getTrade(id) {
    const db = await openDB();
    const tx = db.transaction('trades', 'readonly');
    const store = tx.objectStore('trades');
    return new Promise((resolve, reject) => {
      const req = store.get(id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },

  async getAllTrades() {
    const db = await openDB();
    const tx = db.transaction('trades', 'readonly');
    const store = tx.objectStore('trades');
    const index = store.index('timestamp');
    return new Promise((resolve, reject) => {
      const req = index.openCursor(null, 'prev');
      const trades = [];
      req.onsuccess = (event) => {
        const cursor = event.target.result;
        if (cursor) {
          trades.push(cursor.value);
          cursor.continue();
        } else {
          resolve(trades);
        }
      };
      req.onerror = () => reject(req.error);
    });
  },

  async deleteTrade(id) {
    const db = await openDB();
    const tx = db.transaction('trades', 'readwrite');
    const store = tx.objectStore('trades');
    store.delete(id);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  },

  async getSetting(key) {
    const db = await openDB();
    const tx = db.transaction('settings', 'readonly');
    const store = tx.objectStore('settings');
    return new Promise((resolve, reject) => {
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : null);
      req.onerror = () => reject(req.error);
    });
  },

  async setSetting(key, value) {
    const db = await openDB();
    const tx = db.transaction('settings', 'readwrite');
    const store = tx.objectStore('settings');
    store.put({ key, value });
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  },

  async saveRulebook(content) {
    const db = await openDB();
    const tx = db.transaction('rulebook', 'readwrite');
    const store = tx.objectStore('rulebook');
    const id = await new Promise((resolve, reject) => {
      const req = store.put({ content, updatedAt: Date.now() });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return id;
  },

  async getRulebook() {
    const db = await openDB();
    const tx = db.transaction('rulebook', 'readonly');
    const store = tx.objectStore('rulebook');
    return new Promise((resolve, reject) => {
      const req = store.getAll();
      req.onsuccess = () => {
        const entries = req.result;
        resolve(entries.length > 0 ? entries[entries.length - 1] : null);
      };
      req.onerror = () => reject(req.error);
    });
  }
};
