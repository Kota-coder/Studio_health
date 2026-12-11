// Visits saved on this device while there is no internet, kept until they can be sent.
//
// This is the one place the app keeps patient details on the device, so they are locked:
// every visit is encrypted (AES-GCM) with a key made from a passcode the person sets on this
// device, and the key is held only in memory (it is lost when the tab closes, so the passcode
// is asked again before anything is sent). A visit is deleted from the device as soon as it
// has been sent. Nothing is stored in plain text, not even names.

const DB_NAME = 'seva-offline';
const QUEUE = 'queue';
const META = 'meta';
const VERIFIER_TEXT = 'seva-passcode-ok';
const ITERATIONS = 250_000;

let key: CryptoKey | null = null;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(QUEUE, { keyPath: 'id' });
      request.result.createObjectStore(META);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(store: string, mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = action(db.transaction(store, mode).objectStore(store));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

const bytes = (data: ArrayBuffer | Uint8Array) => new Uint8Array(data instanceof Uint8Array ? data : new Uint8Array(data));

async function deriveKey(passcode: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passcode), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: ITERATIONS, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

async function encrypt(k: CryptoKey, plain: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(plain));
  return { iv, cipher };
}

async function decrypt(k: CryptoKey, iv: Uint8Array, cipher: ArrayBuffer | Uint8Array): Promise<string> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv) as BufferSource }, k, bytes(cipher) as BufferSource);
  return new TextDecoder().decode(plain);
}

export const offlineSupported = () => typeof indexedDB !== 'undefined' && typeof crypto !== 'undefined' && !!crypto.subtle;
export const isUnlocked = () => key !== null;
export const lock = () => { key = null; };

export async function hasPasscode(): Promise<boolean> {
  return !!(await run(META, 'readonly', s => s.get('salt')));
}

// First use on this device: choose the passcode.
export async function setPasscode(passcode: string): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const k = await deriveKey(passcode, salt);
  const verifier = await encrypt(k, VERIFIER_TEXT);
  await run(META, 'readwrite', s => s.put(salt, 'salt'));
  await run(META, 'readwrite', s => s.put(verifier, 'verifier'));
  key = k;
}

// Returns false for a wrong passcode.
export async function unlock(passcode: string): Promise<boolean> {
  const salt = await run<Uint8Array | undefined>(META, 'readonly', s => s.get('salt'));
  const verifier = await run<{ iv: Uint8Array; cipher: ArrayBuffer } | undefined>(META, 'readonly', s => s.get('verifier'));
  if (!salt || !verifier) return false;
  const k = await deriveKey(passcode, bytes(salt));
  try {
    if ((await decrypt(k, verifier.iv, verifier.cipher)) !== VERIFIER_TEXT) return false;
  } catch { return false; }
  key = k;
  return true;
}

// Locks and encrypts one visit; needs the device to be unlocked.
export async function enqueue(payload: object): Promise<string> {
  if (!key) throw new Error('Unlock this device first.');
  const { iv, cipher } = await encrypt(key, JSON.stringify(payload));
  const id = crypto.randomUUID();
  await run(QUEUE, 'readwrite', s => s.put({ id, createdAt: Date.now(), iv, cipher }));
  return id;
}

export async function queuedIds(): Promise<string[]> {
  const ids = await run<IDBValidKey[]>(QUEUE, 'readonly', s => s.getAllKeys());
  return ids.map(String);
}

export const queuedCount = async () => (await queuedIds()).length;

export async function readQueued<T>(id: string): Promise<T | null> {
  if (!key) throw new Error('Unlock this device first.');
  const item = await run<{ iv: Uint8Array; cipher: ArrayBuffer } | undefined>(QUEUE, 'readonly', s => s.get(id));
  return item ? (JSON.parse(await decrypt(key, item.iv, item.cipher)) as T) : null;
}

export const removeQueued = (id: string) => run(QUEUE, 'readwrite', s => s.delete(id)).then(() => undefined);

// Forgotten passcode, or a shared device being handed back: erases everything saved here.
export async function eraseAll(): Promise<void> {
  await run(QUEUE, 'readwrite', s => s.clear());
  await run(META, 'readwrite', s => s.clear());
  key = null;
}
