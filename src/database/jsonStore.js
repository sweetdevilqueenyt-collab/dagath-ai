const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

/**
 * Minimal synchronous JSON-file-backed store. Good enough for a single-process
 * bot; avoids native-module build issues (e.g. better-sqlite3 on Windows).
 * Writes are debounced so bursts of updates don't hammer disk I/O.
 */
// Every store registers here so shutdown can flush them all at once.
const instances = new Set();

class JsonStore {
  constructor(fileName, defaultData = {}) {
    this.filePath = path.join(DATA_DIR, fileName);
    this._saveTimer = null;
    this.data = this._load(defaultData);
    instances.add(this);
  }

  /** The live instance for a data file (e.g. 'levels.json'), or null if nothing has loaded it. */
  static byFile(fileName) {
    for (const store of instances) if (path.basename(store.filePath) === fileName) return store;
    return null;
  }

  /** Write every store with a pending (debounced) save immediately. Called on
   *  shutdown — without it, a stop within 250ms of a change loses that change. */
  static flushAll() {
    let flushed = 0;
    for (const store of instances) {
      if (store._saveTimer) {
        store.saveSync();
        flushed++;
      }
    }
    if (flushed) console.log(`[JsonStore] Flushed ${flushed} pending store(s) before exit.`);
    return flushed;
  }

  _load(defaultData) {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        return raw.trim() ? JSON.parse(raw) : structuredClone(defaultData);
      }
    } catch (err) {
      console.error(`[JsonStore] Failed to load ${this.filePath}, starting fresh:`, err);
    }
    return structuredClone(defaultData);
  }

  _writeNow() {
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2));
    } catch (err) {
      console.error(`[JsonStore] Failed to save ${this.filePath}:`, err);
    }
  }

  save() {
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this._writeNow(), 250);
  }

  saveSync() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    this._writeNow();
  }

  get(key, fallback) {
    return key in this.data ? this.data[key] : fallback;
  }

  set(key, value) {
    this.data[key] = value;
    this.save();
    return value;
  }

  delete(key) {
    delete this.data[key];
    this.save();
  }
}

module.exports = JsonStore;
