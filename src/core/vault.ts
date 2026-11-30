import { mergeVault } from '../merge';
import { isSpaceImage } from './space-image';
import { isClassicTheme } from './themes';
import { withSpaces } from '../spaces';
import type { Attachment, EncryptedBundle, VaultData } from './types';
import { openLocalDatabase } from '../open-local-database';
import { draftPrefix, emptyDraft, selectionKey, type ComposerSelection, type ComposerState, type Draft } from './composer-state';

const DB_NAME = 'notes-vault-v2';
let accountScope = '';
export function selectVaultAccount(subject: string): void { accountScope = subject ? `:${encodeURIComponent(subject)}` : ''; }
const DB_VERSION = 1;
const VAULT_MAGIC = new TextEncoder().encode('FLIONV01');
const FILE_MAGIC = new TextEncoder().encode('FLIONF01');
const SALT_BYTES = 16;
const IV_BYTES = 12;
const ITERATIONS = 600_000;
export const MIN_PASSPHRASE_LENGTH = 8;
export const MAX_ATTACHMENTS_PER_MESSAGE = 100;
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
const MAX_FILE_COUNT = 10_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

type StoredState = {
  revision: string;
  manifest: Uint8Array;
  fileSizes: Record<string, number>;
  fileKeys?: Record<string, string>;
  remoteFiles?: string[];
};
type RemoteAttachmentLoader = (attachment: Attachment) => Promise<Uint8Array>;
type ComposerUpdate = { key: string; value?: Uint8Array };
export type VaultSecret = string | Uint8Array;
export interface VaultSession {
  readonly data: VaultData;
  save(data: VaultData): Promise<void>;
  update(change: (data: VaultData) => VaultData, sentDraft?: { channelId: string; draft: Draft }): Promise<void>;
  readComposer(): Promise<ComposerState>;
  saveSelection(selection: ComposerSelection): Promise<void>;
  saveDraftText(channelId: string, text: string): Promise<void>;
  removeDraftFile(channelId: string, id: string): Promise<void>;
  discardDraft(channelId: string): Promise<void>;
  snapshot(): Promise<{data: VaultData; manifest: Uint8Array; revision: string}>;
  mergeRemote(base: VaultData, remote: VaultData, availableRemotely: (attachment: Attachment) => boolean): Promise<void>;
  setRemoteAttachmentLoader(load?: RemoteAttachmentLoader): void;
  cacheRemoteAttachments(): Promise<void>;
  addFile(file: File, draftChannel?: string): Promise<Attachment>;
  readFile(attachment: Attachment): Promise<Blob>;
  readFileBytes(attachment: Attachment): Promise<Uint8Array<ArrayBuffer>>;
  removeFile(id: string): Promise<void>;
  exportBundle(): Promise<EncryptedBundle>;
  exportManifest(): Promise<Uint8Array>;
  readEncryptedFile(id: string, localOnly?: boolean): Promise<Uint8Array>;
  appendBackup(bundle: EncryptedBundle, secret: VaultSecret): Promise<string>;
  usedBytes(): Promise<number>;
  storageRevision(): Promise<string>;
  lock(): void;
}

function copy(bytes: Uint8Array): Uint8Array<ArrayBuffer> { return new Uint8Array(bytes); }
function concat(...values: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const output = new Uint8Array(values.reduce((sum, value) => sum + value.byteLength, 0));
  let offset = 0;
  for (const value of values) { output.set(value, offset); offset += value.byteLength; }
  return output;
}
function startsWith(bytes: Uint8Array, prefix: Uint8Array) {
  return prefix.every((value, index) => value === bytes[index]);
}
function storageFailure(error: unknown): unknown {
  if (error && typeof error === 'object' && 'name' in error && error.name === 'QuotaExceededError') return new Error('Le stockage de cet appareil est plein. Libérez de la place puis réessayez. Le coffre précédent est conservé.');
  return error;
}
function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(storageFailure(req.error ?? new Error('Stockage local indisponible.'))); });
}
function completion(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(storageFailure(transaction.error ?? new Error('Échec du stockage local.')));
    transaction.onabort = () => reject(storageFailure(transaction.error ?? new Error('Écriture locale annulée.')));
  });
}
async function database(): Promise<IDBDatabase> {
  return openLocalDatabase(DB_NAME + accountScope, DB_VERSION, db => {
    db.createObjectStore('state');
    db.createObjectStore('files');
  });
}
async function readState(): Promise<StoredState | undefined> {
  const db = await database();
  try { return await request(db.transaction('state').objectStore('state').get('vault')); }
  finally { db.close(); }
}
function physicalKey(state: StoredState, id: string): string { return state.fileKeys?.[id] ?? id; }
function localFileKeys(state: StoredState, sizes: Record<string, number>, remote: Set<string>): Record<string, string> {
  return Object.fromEntries(Object.keys(sizes).filter(id => !remote.has(id)).map(id => [id, physicalKey(state, id)]));
}
const STORAGE_PART_SIZE = 16 * 1024 * 1024;
interface StoredFileParts { size: number; partSize: number; }
function isByteArray(value: unknown): value is Uint8Array {
  return ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]';
}
function deleteStoredFile(store: IDBObjectStore, key: string) {
  store.delete(key);
  store.delete(IDBKeyRange.bound([key, 0], [key, Number.MAX_SAFE_INTEGER]));
}
function writeStoredFile(store: IDBObjectStore, key: string, bytes: Uint8Array) {
  deleteStoredFile(store, key);
  // Keep each IndexedDB record within the browser's serialization limit.
  if (bytes.byteLength <= STORAGE_PART_SIZE) {
    store.put(copy(bytes), key);
    return;
  }
  store.put({ size: bytes.byteLength, partSize: STORAGE_PART_SIZE } satisfies StoredFileParts, key);
  for (let offset = 0; offset < bytes.byteLength; offset += STORAGE_PART_SIZE) {
    store.put(copy(bytes.subarray(offset, offset + STORAGE_PART_SIZE)), [key, offset]);
  }
}
function readStoredFile(store: IDBObjectStore, key: string, size: number, done: (bytes?: Uint8Array) => void) {
  const request = store.get(key);
  request.onsuccess = () => {
    const stored: Uint8Array | StoredFileParts | undefined = request.result;
    if (isByteArray(stored)) {
      done(stored.byteLength === size ? stored : undefined);
      return;
    }
    if (!stored || stored.size !== size || stored.partSize !== STORAGE_PART_SIZE) {
      done();
      return;
    }
    const bytes = new Uint8Array(size);
    const readPart = (offset: number) => {
      const part = store.get([key, offset]);
      part.onsuccess = () => {
        const chunk = part.result;
        const length = Math.min(STORAGE_PART_SIZE, size - offset);
        if (!isByteArray(chunk) || chunk.byteLength !== length) { done(); return; }
        bytes.set(chunk, offset);
        if (offset + length < size) readPart(offset + length);
        else done(bytes);
      };
    };
    readPart(0);
  };
}
async function readStorage(): Promise<{ state?: StoredState; files: Record<string, Uint8Array> }> {
  const db = await database();
  try {
    const tx = db.transaction(['state', 'files']);
    const done = completion(tx);
    let state: StoredState | undefined;
    let failure: unknown;
    const files: Record<string, Uint8Array> = Object.create(null);
    const req = tx.objectStore('state').get('vault');
    req.onsuccess = () => {
      state = req.result;
      if (!state) return;
      const store = tx.objectStore('files');
      for (const [id, size] of Object.entries(state.fileSizes)) {
        readStoredFile(store, physicalKey(state, id), size, (bytes) => {
          if (!bytes) { failure = new Error('Une pièce jointe locale est manquante.'); tx.abort(); return; }
          files[id] = bytes;
        });
      }
    };
    try { await done; } catch (error) { throw failure ?? error; }
    return { state, files };
  } finally { db.close(); }
}
function conflict(): Error { return new Error('Le coffre a changé dans un autre onglet. Réessayez pour récupérer les dernières modifications.'); }

/** An explicit replacement is used only after all decryption and validation succeeds. */
async function replaceStorage(expected: string | undefined, manifest: Uint8Array, files: Record<string, Uint8Array>): Promise<string> {
  const db = await database();
  try {
    const tx = db.transaction(['state', 'files'], 'readwrite');
    const done = completion(tx);
    const state = tx.objectStore('state');
    const revision = crypto.randomUUID();
    let mismatch = false;
    const req = state.get('vault');
    req.onsuccess = () => {
      if ((req.result as StoredState | undefined)?.revision !== expected) { mismatch = true; tx.abort(); return; }
      state.put({ revision, manifest: copy(manifest), fileSizes: Object.fromEntries(Object.entries(files).map(([id, bytes]) => [id, bytes.byteLength])) } satisfies StoredState, 'vault');
      const store = tx.objectStore('files');
      for (const [id, bytes] of Object.entries(files)) writeStoredFile(store, id, bytes);
    };
    try { await done; } catch (error) { if (mismatch) throw conflict(); throw error; }
    return revision;
  } finally { db.close(); }
}

async function updateStorage(expected: string, manifest: Uint8Array, fileSizes: Record<string, number>, changes: Record<string, Uint8Array | undefined>, guard: () => void, composer?: ComposerUpdate): Promise<string> {
  const db = await database();
  try {
    const tx = db.transaction(['state', 'files'], 'readwrite');
    const done = completion(tx);
    const state = tx.objectStore('state');
    const revision = crypto.randomUUID();
    let failure: unknown;
    const req = state.get('vault');
    req.onsuccess = () => {
      try {
        guard();
        const current = req.result as StoredState | undefined;
        if (current?.revision !== expected) throw conflict();
        const remoteFiles = new Set(current.remoteFiles?.filter(id => fileSizes[id] !== undefined && !(id in changes)));
        const fileKeys = localFileKeys(current, fileSizes, remoteFiles);
        const store = tx.objectStore('files');
        for (const [id, bytes] of Object.entries(changes)) {
          const objectKey = physicalKey(current, id);
          if (bytes) writeStoredFile(store, objectKey, bytes); else deleteStoredFile(store, objectKey);
        }
        if (composer?.value) state.put(composer.value, composer.key);
        else if (composer) state.delete(composer.key);
        state.put({
          revision, manifest: copy(manifest), fileSizes: { ...fileSizes }, fileKeys,
          remoteFiles: [...remoteFiles],
        } satisfies StoredState, 'vault');
      } catch (error) { failure = error; tx.abort(); }
    };
    try { await done; } catch (error) { throw storageFailure(failure ?? error); }
    return revision;
  } finally { db.close(); }
}
async function readOneFile(id: string): Promise<{ state?: StoredState; bytes?: Uint8Array }> {
  const db = await database();
  try {
    const tx = db.transaction(['state', 'files']);
    const done = completion(tx);
    let state: StoredState | undefined;
    let bytes: Uint8Array | undefined;
    const req = tx.objectStore('state').get('vault');
    req.onsuccess = () => {
      state = req.result;
      if (!state || state.fileSizes[id] === undefined || state.remoteFiles?.includes(id)) return;
      readStoredFile(tx.objectStore('files'), physicalKey(state, id), state.fileSizes[id], file => { bytes = file; });
    };
    await done;
    return { state, bytes };
  } finally { db.close(); }
}
async function removeObjects(keys: string[]): Promise<void> {
  if (!keys.length) return;
  const db = await database();
  try {
    const tx = db.transaction('files', 'readwrite'); const done = completion(tx);
    const store = tx.objectStore('files');
    for (const key of keys) deleteStoredFile(store, key);
    await done;
  } finally { db.close(); }
}
async function cleanUnreachableObjects(expectedRevision: string): Promise<void> {
  const db = await database();
  try {
    const tx = db.transaction(['state', 'files'], 'readwrite'); const done = completion(tx);
    let failure: unknown;
    const req = tx.objectStore('state').get('vault');
    req.onsuccess = () => {
      const state = req.result as StoredState | undefined;
      if (state?.revision !== expectedRevision) { failure = conflict(); tx.abort(); return; }
      const live = new Set(Object.values(localFileKeys(state, state.fileSizes, new Set(state.remoteFiles))));
      const store = tx.objectStore('files');
      const keys = store.getAllKeys();
      keys.onsuccess = () => { for (const key of keys.result) if (typeof key === 'string' && !live.has(key)) deleteStoredFile(store, key); };
    };
    try { await done; } catch (error) { throw failure ?? error; }
  } finally { db.close(); }
}
async function stageObject(key: string, bytes: Uint8Array): Promise<void> {
  const db = await database();
  try {
    const tx = db.transaction('files', 'readwrite'); const done = completion(tx);
    writeStoredFile(tx.objectStore('files'), key, bytes);
    await done;
  } catch (error) { throw storageFailure(error); }
  finally { db.close(); }
}
async function activateStagedVault(expected: string | undefined, manifest: Uint8Array, fileSizes: Record<string, number>, fileKeys: Record<string, string>, guard: () => void = () => {}, remoteFiles: string[] = []): Promise<string> {
  const db = await database();
  try {
    const tx = db.transaction(['state', 'files'], 'readwrite'); const done = completion(tx);
    const revision = crypto.randomUUID(); let failure: unknown;
    const stateStore = tx.objectStore('state'); const fileStore = tx.objectStore('files');
    const req = stateStore.get('vault');
    req.onsuccess = () => {
      const current = req.result as StoredState | undefined;
      try { guard(); } catch (error) { failure = error; tx.abort(); return; }
      if (current?.revision !== expected) { failure = conflict(); tx.abort(); return; }
      const keys = fileStore.getAllKeys();
      keys.onsuccess = () => {
        try { guard(); } catch (error) { failure = error; tx.abort(); return; }
        const existing = new Set(keys.result);
        const wanted = new Set(Object.values(fileKeys));
        if ([...wanted].some(key => !existing.has(key))) { failure = new Error('Le téléchargement a été interrompu dans un autre onglet. Votre coffre précédent est conservé.'); tx.abort(); return; }
        stateStore.put({ revision, manifest, fileSizes, fileKeys, remoteFiles } satisfies StoredState, 'vault');
        // Release old live files in the same transaction as the manifest switch.
        if (current) for (const id of Object.keys(current.fileSizes)) { const key = physicalKey(current, id); if (!wanted.has(key)) deleteStoredFile(fileStore, key); }
      };
    };
    try { await done; } catch (error) { throw storageFailure(failure ?? error); }
    return revision;
  } finally { db.close(); }
}
function ensureReferenceSizes(data: VaultData, fileSizes: Record<string, number>) {
  for (const [id, item] of references(data)) if (fileSizes[id] !== item.storedSize) throw new Error('Une pièce jointe est manquante ou endommagée.');
}
function quotaSizes(data: VaultData, manifest: Uint8Array, fileSizes: Record<string, number>) {
  if (manifest.byteLength + Object.values(fileSizes).reduce((sum, size) => sum + size, 0) > data.preferences.limitBytes) throw new Error('La limite de stockage du coffre est atteinte. Augmentez-la dans les paramètres ou supprimez des fichiers.');
}

function invalid(): never { throw new Error('Ce fichier ne contient pas un coffre Notes valide.'); }
function isRecord(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
function text(value: unknown, max: number, empty = true): value is string { return typeof value === 'string' && value.length <= max && (empty || value.length > 0); }
function number(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number { return Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= max; }
function timestamp(value: unknown): value is string { return typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value)); }
function uuid(value: unknown): value is string { return typeof value === 'string' && UUID.test(value); }
function attachment(value: unknown): value is Attachment {
  if (!isRecord(value)) return false;
  return uuid(value.id) && text(value.name, 1024, false) && text(value.mime, 255) && number(value.size) && number(value.storedSize) && value.storedSize === value.size + 36;
}
function validateData(value: unknown): asserts value is VaultData {
  if (!isRecord(value) || (value.version !== 1 && value.version !== 2) || !uuid(value.id) || !timestamp(value.createdAt)) invalid();
  if (!Array.isArray(value.channels) || (value.channels.length > 10_000) || !Array.isArray(value.messages) || value.messages.length > 100_000 || !isRecord(value.preferences)) invalid();
  if (value.owner !== undefined && (!isRecord(value.owner) || value.owner.provider !== 'google' || !text(value.owner.subject, 255, false))) invalid();
  const preferences = value.preferences;
  if (preferences.changedAt !== undefined && !timestamp(preferences.changedAt)) invalid();
  if (!isClassicTheme(preferences.theme) || !['system', 'inter', 'serif', 'mono'].includes(String(preferences.font)) || !number(preferences.fontSize, 32) || Number(preferences.fontSize) < 12 || !number(preferences.limitBytes) || !preferences.limitBytes) invalid();
  if (preferences.themeVariant !== undefined && (typeof preferences.themeVariant !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(preferences.themeVariant))) invalid();
  const spaceIds = new Set<string>();
  if (value.spaces !== undefined) {
    if (!Array.isArray(value.spaces) || !value.spaces.length || value.spaces.length > 1000) invalid();
    for (const space of value.spaces) {
      if (!isRecord(space) || !uuid(space.id) || spaceIds.has(space.id) || !text(space.name, 100, false) || (space.changedAt !== undefined && !timestamp(space.changedAt))) invalid();
      if (space.image !== undefined && space.image !== null && !isSpaceImage(space.image)) invalid();
      if (space.icon !== undefined && space.icon !== null && !['hash', 'bookmark', 'image', 'file', 'plane', 'code', 'heart'].includes(String(space.icon))) invalid();
      if (space.channelOrder !== undefined && (!Array.isArray(space.channelOrder) || space.channelOrder.length > 10_000 || new Set(space.channelOrder).size !== space.channelOrder.length || !space.channelOrder.every(uuid))) invalid();
      spaceIds.add(space.id);
    }
  } else spaceIds.add(value.id);
  const channelIds = new Set<string>();
  for (const channel of value.channels) {
    if (!isRecord(channel) || !uuid(channel.id) || channelIds.has(channel.id) || !text(channel.name, 100, false) || !text(channel.description, 1000) || !['hash', 'bookmark', 'image', 'file', 'plane', 'code', 'heart'].includes(String(channel.icon))) invalid();
    if (channel.changedAt !== undefined && !timestamp(channel.changedAt)) invalid();
    if (!spaceIds.has(String(channel.spaceId ?? value.id))) invalid();
    channelIds.add(channel.id);
  }
  const messageIds = new Set<string>();
  const attachments = new Map<string, string>();
  for (const message of value.messages) {
    if (!isRecord(message) || !uuid(message.id) || messageIds.has(message.id) || !channelIds.has(String(message.channelId)) || !text(message.text, 1_000_000) || !timestamp(message.createdAt) || (message.updatedAt !== undefined && !timestamp(message.updatedAt)) || !Array.isArray(message.attachments) || message.attachments.length > MAX_ATTACHMENTS_PER_MESSAGE || typeof message.pinned !== 'boolean') invalid();
    if (message.changedAt !== undefined && !timestamp(message.changedAt)) invalid();
    if (message.linkPreviews !== undefined) {
      if (!Array.isArray(message.linkPreviews) || message.linkPreviews.length > 3) invalid();
      const urls = new Set<string>();
      for (const preview of message.linkPreviews) {
        if (!isRecord(preview) || !text(preview.url, 8192, false) || !/^https?:\/\//i.test(preview.url) || urls.has(preview.url) || !text(preview.title, 240, false) ||
            (preview.description !== undefined && !text(preview.description, 600)) || (preview.siteName !== undefined && !text(preview.siteName, 100)) ||
            (preview.image !== undefined && !isSpaceImage(preview.image))) invalid();
        urls.add(preview.url);
      }
    }
    messageIds.add(message.id);
    for (const item of message.attachments) {
      if (!attachment(item)) invalid();
      const serialized = JSON.stringify(item);
      if (attachments.has(item.id) && attachments.get(item.id) !== serialized) invalid();
      attachments.set(item.id, serialized);
    }
  }
  if (attachments.size > MAX_FILE_COUNT) invalid();
}
function references(data: VaultData): Map<string, Attachment> {
  const output = new Map<string, Attachment>();
  for (const message of data.messages) for (const item of message.attachments) output.set(item.id, item);
  return output;
}
function ensureFileReferences(data: VaultData, files: Record<string, Uint8Array>) {
  for (const [id, item] of references(data)) if (!files[id] || files[id].byteLength !== item.storedSize) throw new Error('Une pièce jointe est manquante ou endommagée.');
}
function quota(data: VaultData, manifest: Uint8Array, files: Record<string, Uint8Array>) {
  const total = manifest.byteLength + Object.values(files).reduce((sum, file) => sum + file.byteLength, 0);
  if (total > data.preferences.limitBytes) throw new Error('La limite de stockage du coffre est atteinte. Augmentez-la dans les paramètres ou supprimez des fichiers.');
}
function validatePassphrase(passphrase: string) {
  if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE_LENGTH || passphrase.length > 1024) throw new Error(`Utilisez un mot de passe de ${MIN_PASSPHRASE_LENGTH} à 1 024 caractères.`);
}
async function derive(passphrase: VaultSecret, salt: Uint8Array): Promise<CryptoKey> {
  // Parameters are fixed by the format, never accepted from an imported envelope.
  if (passphrase instanceof Uint8Array) {
    if (passphrase.byteLength !== 32) throw new Error('Clé Notes invalide.');
    return crypto.subtle.importKey('raw', copy(passphrase), 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  validatePassphrase(passphrase);
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: copy(salt), iterations: ITERATIONS }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encryptManifest(data: VaultData, key: CryptoKey, salt: Uint8Array): Promise<Uint8Array> {
  const bytes = encoder.encode(JSON.stringify(data));
  if (bytes.byteLength > MAX_MANIFEST_BYTES - 52) throw new Error('Le coffre contient trop de messages pour cette version de Notes.');
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const aad = concat(VAULT_MAGIC, salt);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, bytes);
  return concat(aad, iv, new Uint8Array(ciphertext));
}
function parseManifest(manifest: Uint8Array): { salt: Uint8Array; iv: Uint8Array; ciphertext: Uint8Array } {
  if (!(manifest instanceof Uint8Array) || manifest.byteLength < 52 || manifest.byteLength > MAX_MANIFEST_BYTES || !startsWith(manifest, VAULT_MAGIC)) invalid();
  return { salt: copy(manifest.subarray(8, 24)), iv: copy(manifest.subarray(24, 36)), ciphertext: copy(manifest.subarray(36)) };
}
async function decryptManifest(manifest: Uint8Array, passphrase: VaultSecret): Promise<{ key: CryptoKey; salt: Uint8Array; data: VaultData }> {
  const { salt, iv, ciphertext } = parseManifest(manifest);
  const key = await derive(passphrase, salt);
  let bytes: ArrayBuffer;
  try { bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: copy(iv), additionalData: concat(VAULT_MAGIC, salt) }, key, copy(ciphertext)); }
  catch { throw new Error(typeof passphrase === 'string' ? 'Mot de passe incorrect ou coffre endommagé.' : 'Impossible d’ouvrir cet espace Notes. Reconnectez-vous avec Google.'); }
  let data: unknown;
  try { data = JSON.parse(decoder.decode(bytes)); } catch { invalid(); }
  validateData(data);
  return { key, salt, data };
}
async function decryptFile(bytes: Uint8Array, id: string, key: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  if (bytes.byteLength < 36 || !startsWith(bytes, FILE_MAGIC)) throw new Error('Pièce jointe endommagée.');
  try {
    const ciphertext = bytes.subarray(20);
    const input = ciphertext.buffer instanceof ArrayBuffer ? ciphertext as Uint8Array<ArrayBuffer> : copy(ciphertext);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: copy(bytes.subarray(8, 20)), additionalData: concat(FILE_MAGIC, encoder.encode(id)) }, key, input));
  } catch { throw new Error('Pièce jointe endommagée.'); }
}

async function encryptFile(plaintext: ArrayBuffer, id: string, key: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: concat(FILE_MAGIC, encoder.encode(id)) }, key, plaintext);
  return concat(FILE_MAGIC, iv, new Uint8Array(ciphertext));
}

function composerContext(data: VaultData, record: string): string {
  return JSON.stringify([data.owner?.subject ?? '', data.id, record]);
}

async function decodeComposer(bytes: unknown, record: string, data: VaultData, key: CryptoKey): Promise<unknown> {
  if (!isByteArray(bytes)) return undefined;
  try {
    const plaintext = await decryptFile(bytes, composerContext(data, record), key);
    return JSON.parse(decoder.decode(plaintext));
  } catch {
    return undefined;
  }
}

async function encodeComposer(keyName: string, entry: unknown, data: VaultData, key: CryptoKey): Promise<ComposerUpdate> {
  if (entry === undefined) return { key: keyName };
  const value = await encryptFile(encoder.encode(JSON.stringify(entry)).buffer, composerContext(data, keyName), key);
  return { key: keyName, value };
}

function parseDraft(value: unknown): Draft {
  if (!isRecord(value) || !text(value.text, 100_000) || !Array.isArray(value.files) || value.files.length > MAX_ATTACHMENTS_PER_MESSAGE) return emptyDraft();
  return { text: value.text, files: value.files.filter(attachment) };
}

async function readComposerRecord(record: string, data: VaultData, key: CryptoKey): Promise<unknown> {
  const db = await database();
  try {
    const bytes = await request(db.transaction('state').objectStore('state').get(record));
    return decodeComposer(bytes, record, data, key);
  } finally { db.close(); }
}

async function readStoredComposer(data: VaultData, key: CryptoKey, state: StoredState): Promise<ComposerState> {
  const db = await database();
  try {
    const store = db.transaction('state').objectStore('state');
    const range = IDBKeyRange.bound(draftPrefix, draftPrefix + '\uffff');
    const [records, values, selectionBytes] = await Promise.all([
      request(store.getAllKeys(range)), request(store.getAll(range)), request(store.get(selectionKey)),
    ]);
    const available = new Set(data.channels.map(channel => channel.id));
    const sent = references(data);
    const drafts: Record<string, Draft> = {};
    for (const [index, record] of records.entries()) {
      if (typeof record !== 'string') continue;
      const channelId = record.slice(draftPrefix.length);
      if (!available.has(channelId)) continue;
      const draft = parseDraft(await decodeComposer(values[index], record, data, key));
      draft.files = draft.files.filter(item => !sent.has(item.id) && state.fileSizes[item.id] === item.storedSize);
      if (draft.text || draft.files.length) drafts[channelId] = draft;
    }
    const selected = await decodeComposer(selectionBytes, selectionKey, data, key);
    const selection = isRecord(selected) && uuid(selected.spaceId) && (selected.channelId === '' || uuid(selected.channelId))
      ? { spaceId: selected.spaceId, channelId: selected.channelId }
      : undefined;
    return { drafts, selection };
  } finally { db.close(); }
}

async function writeComposerRecord(entry: ComposerUpdate, guard: () => void): Promise<void> {
  const db = await database();
  try {
    guard();
    const tx = db.transaction('state', 'readwrite');
    const done = completion(tx);
    const store = tx.objectStore('state');
    if (entry.value) store.put(entry.value, entry.key);
    else store.delete(entry.key);
    await done;
  } finally { db.close(); }
}

/** Exports a snapshot under a separate key, without sharing the live vault key. */
export async function rekeyExport(vault: VaultSession, data: VaultData, secret: Uint8Array) {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const key = await derive(secret, salt);
  return {
    manifest: await encryptManifest(data, key, salt),
    async read(item: Attachment) {
      const file = await vault.readFile(item);
      return encryptFile(await file.arrayBuffer(), item.id, key);
    },
  };
}

export async function inspectManifest(passphrase: VaultSecret, manifest: Uint8Array): Promise<VaultData> {
  return structuredClone((await decryptManifest(manifest, passphrase)).data);
}
export async function localManifest(): Promise<Uint8Array | null> { const state = await readState(); return state ? copy(state.manifest) : null; }
export async function sealManifest(secret: VaultSecret, data: VaultData, template?: Uint8Array): Promise<Uint8Array> {
  validateData(data);
  const salt = template ? parseManifest(template).salt : crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  return encryptManifest(data, await derive(secret, salt), salt);
}
export async function hasVault(): Promise<boolean> { return !!(await readState()); }
export async function createVault(passphrase: VaultSecret, initialData: VaultData): Promise<VaultSession> {
  const data = structuredClone(initialData);
  validateData(data);
  const current = await readState();
  if (current) throw new Error('Un coffre existe déjà sur cet appareil.');
  ensureFileReferences(data, {});
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const key = await derive(passphrase, salt);
  const manifest = await encryptManifest(data, key, salt);
  quota(data, manifest, {});
  const revision = await replaceStorage(undefined, manifest, {});
  return session(data, key, salt, revision);
}
export async function unlockVault(passphrase: VaultSecret): Promise<VaultSession> {
  const state = await readState();
  if (!state) throw new Error('Aucun coffre sur cet appareil.');
  const result = await decryptManifest(copy(state.manifest), passphrase);
  ensureReferenceSizes(result.data, state.fileSizes);
  const composer = await readStoredComposer(result.data, result.key, state);
  const referenced = new Set(references(result.data).keys());
  for (const draft of Object.values(composer.drafts)) for (const file of draft.files) referenced.add(file.id);
  const orphanIds = Object.keys(state.fileSizes).filter(id => !referenced.has(id));
  let revision = state.revision;
  if (orphanIds.length) {
    const fileSizes = { ...state.fileSizes };
    const changes: Record<string, undefined> = {};
    for (const id of orphanIds) { delete fileSizes[id]; changes[id] = undefined; }
    revision = await updateStorage(state.revision, state.manifest, fileSizes, changes, () => undefined);
  }
  await cleanUnreachableObjects(revision);
  return session(result.data, result.key, result.salt, revision, composer);
}

/** Restore authenticated Drive metadata; the confirmed attachments are opened on demand. */
export async function importCloudManifest(passphrase: VaultSecret, input: Uint8Array, availableRemotely: (attachment: Attachment) => boolean): Promise<VaultSession> {
  const manifest = copy(input);
  const { key, salt, data } = await decryptManifest(manifest, passphrase);
  const items = references(data);
  const fileSizes = Object.fromEntries([...items].map(([id, item]) => {
    if (!availableRemotely(item)) throw new Error('Une pièce jointe manque ou existe en double sur Drive.');
    return [id, item.storedSize];
  }));
  quotaSizes(data, manifest, fileSizes);
  const revision = await activateStagedVault(undefined, manifest, fileSizes, {}, undefined, [...items.keys()]);
  return session(data, key, salt, revision);
}
/**
 * Load, authenticate and stage one attachment at a time. The existing vault stays
 * live until a final atomic manifest switch. Aggregate size is limited by the
 * user's vault limit and device storage, not by an in-memory bundle ceiling.
 */
export async function importVaultStream(passphrase: VaultSecret, inputManifest: Uint8Array, load: (attachment: Attachment) => Promise<Uint8Array>, expectedRevision?: string | null): Promise<VaultSession> {
  return stageVault(passphrase, inputManifest, load, expectedRevision, true);
}
async function stageVault(passphrase: VaultSecret, inputManifest: Uint8Array, load: (attachment: Attachment) => Promise<Uint8Array>, expectedRevision: string | null | undefined, reuseExisting: boolean, validateBundle?: (data: VaultData) => void): Promise<VaultSession> {
  parseManifest(inputManifest);
  const manifest = copy(inputManifest);
  const current = await readState();
  if (expectedRevision !== undefined && (current?.revision ?? null) !== expectedRevision) throw conflict();
  const { key, salt, data } = await decryptManifest(manifest, passphrase);
  validateBundle?.(data);
  const items = references(data);
  const fileSizes = Object.fromEntries([...items].map(([id, item]) => [id, item.storedSize]));
  quotaSizes(data, manifest, fileSizes);
  const namespace = `stage:${crypto.randomUUID()}:`;
  const staged: string[] = [];
  const fileKeys: Record<string, string> = Object.create(null);
  try {
    for (const [id, item] of items) {
      // Immutable UUID blobs already on this device can be reused after their
      // ciphertext authenticates with the incoming vault's key.
      if (reuseExisting && current?.fileSizes[id] === item.storedSize) {
        const local = await readOneFile(id);
        if (local.state?.revision !== current.revision) throw conflict();
        if (local.bytes?.byteLength === item.storedSize) {
          try {
            const plaintext = await decryptFile(local.bytes, id, key);
            if (plaintext.byteLength === item.size) { fileKeys[id] = physicalKey(current, id); continue; }
          } catch { /* Another vault may contain this UUID; use the authenticated download. */ }
        }
      }
      const loaded = await load(structuredClone(item));
      if (!(loaded instanceof Uint8Array) || loaded.byteLength !== item.storedSize) throw new Error('Une pièce jointe cloud est manquante ou endommagée.');
      const bytes = copy(loaded);
      const plaintext = await decryptFile(bytes, id, key);
      if (plaintext.byteLength !== item.size) invalid();
      const objectKey = namespace + id;
      staged.push(objectKey);
      await stageObject(objectKey, bytes);
      fileKeys[id] = objectKey;
    }
    const revision = await activateStagedVault(current?.revision, manifest, fileSizes, fileKeys);
    return session(data, key, salt, revision);
  } catch (error) {
    // Cleanup is best effort after disk or tab failures. Unlock also sweeps
    // unreachable objects without ever deleting a live file.
    await removeObjects(staged).catch(() => undefined);
    throw storageFailure(error);
  }
}
export async function importVault(passphrase: VaultSecret, bundle: EncryptedBundle, expectedRevision?: string | null): Promise<VaultSession> {
  // Bundle imports keep the original snapshot contract. Cloud imports use the
  // streaming API directly and never allocate all attachments at once.
  if (!bundle || !(bundle.manifest instanceof Uint8Array) || !isRecord(bundle.files) || Object.keys(bundle.files).length > MAX_FILE_COUNT) invalid();
  parseManifest(bundle.manifest);
  const manifest = copy(bundle.manifest);
  const files: Record<string, Uint8Array> = Object.create(null);
  for (const [id, bytes] of Object.entries(bundle.files)) {
    if (!uuid(id) || !(bytes instanceof Uint8Array) || bytes.byteLength < 36) invalid();
    files[id] = copy(bytes);
  }
  return stageVault(passphrase, manifest, async item => files[item.id], expectedRevision, false, data => {
    // Validate the complete bundle shape before any staging writes, and always
    // authenticate supplied bytes even if this device has a valid older copy.
    ensureFileReferences(data, files);
    if (references(data).size !== Object.keys(files).length) invalid();
  });
}

async function stageBackupCopy(
  bundle: EncryptedBundle, secret: VaultSecret, destination: { id: string; owner: NonNullable<VaultData['owner']>; key: CryptoKey; salt: Uint8Array },
  current?: { data: VaultData; state: StoredState; guard: () => void },
) {
  const source = await decryptManifest(bundle.manifest, secret);
  if (!bundle.access || source.data.id !== bundle.access.vaultId ||
    (source.data.owner && source.data.owner.subject !== bundle.access.owner)) invalid();
  const original = withSpaces(source.data);
  const items = references(original);
  ensureFileReferences(original, bundle.files);
  if (items.size !== Object.keys(bundle.files).length) invalid();
  const spaceIds = new Map(original.spaces!.map(space => [space.id, crypto.randomUUID()]));
  const channelIds = new Map(original.channels.map(channel => [channel.id, crypto.randomUUID()]));
  const fileIds = new Map([...items.keys()].map(id => [id, crypto.randomUUID()]));
  const spaces = original.spaces!.map(space => ({
    ...space, id: spaceIds.get(space.id)!,
    channelOrder: space.channelOrder?.flatMap(id => channelIds.has(id) ? [channelIds.get(id)!] : []),
  }));
  const channels = original.channels.map(channel => ({
    ...channel, id: channelIds.get(channel.id)!, spaceId: spaceIds.get(channel.spaceId!)!,
  }));
  const messages = original.messages.map(message => ({
    ...message, id: crypto.randomUUID(), channelId: channelIds.get(message.channelId)!,
    attachments: message.attachments.map(item => ({ ...item, id: fileIds.get(item.id)! })),
  }));
  const existing = current ? withSpaces(current.data) : undefined;
  const incoming: VaultData = existing
    ? { ...existing, spaces: [...existing.spaces!, ...spaces],
        channels: [...existing.channels, ...channels], messages: [...existing.messages, ...messages] }
    : { id: destination.id, owner: destination.owner, version: 2, createdAt: new Date().toISOString(),
        preferences: original.preferences, spaces, channels, messages };
  validateData(incoming);
  const manifest = await encryptManifest(incoming, destination.key, destination.salt);
  const fileSizes = { ...current?.state.fileSizes };
  const remoteFiles = current?.state.remoteFiles ?? [];
  const fileKeys = current ? localFileKeys(current.state, fileSizes, new Set(remoteFiles)) : {};
  const namespace = `stage:${crypto.randomUUID()}:`;
  for (const item of items.values()) fileSizes[fileIds.get(item.id)!] = item.storedSize;
  if (Object.keys(fileSizes).length > MAX_FILE_COUNT) throw new Error('Le nombre maximal de pièces jointes est atteint.');
  quotaSizes(incoming, manifest, fileSizes);
  const staged: string[] = [];
  try {
    for (const item of items.values()) {
      const id = fileIds.get(item.id)!;
      const plaintext = await decryptFile(bundle.files[item.id], item.id, source.key);
      if (plaintext.byteLength !== item.size) invalid();
      const bytes = await encryptFile(plaintext.buffer, id, destination.key);
      current?.guard();
      const objectKey = namespace + id;
      staged.push(objectKey);
      await stageObject(objectKey, bytes);
      fileKeys[id] = objectKey;
    }
    const revision = await activateStagedVault(current?.state.revision, manifest, fileSizes, fileKeys, current?.guard, remoteFiles);
    return { incoming, revision, firstSpace: spaces[0].id };
  } catch (error) {
    await removeObjects(staged).catch(() => undefined);
    throw storageFailure(error);
  }
}

export async function importBackupCopy(
  bundle: EncryptedBundle, source: VaultSecret, destination: { id: string; owner: string; secret: Uint8Array },
): Promise<VaultSession> {
  if (await readState()) throw new Error('Un coffre existe sur cet appareil. Ouvrez-le avant d’y copier vos notes.');
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const key = await derive(destination.secret, salt);
  const result = await stageBackupCopy(bundle, source, {
    id: destination.id, owner: { provider: 'google', subject: destination.owner }, key, salt,
  });
  return session(result.incoming, key, salt, result.revision);
}
export async function clearLocalVault(): Promise<void> {
  const db = await database();
  try { const tx = db.transaction(['state', 'files'], 'readwrite'); const done = completion(tx); tx.objectStore('state').clear(); tx.objectStore('files').clear(); await done; }
  finally { db.close(); }
}

function session(initialData: VaultData, initialKey: CryptoKey, salt: Uint8Array, initialRevision: string, initialComposer?: ComposerState): VaultSession {
  let data: VaultData | null = structuredClone(initialData);
  let key: CryptoKey | null = initialKey;
  let revision = initialRevision;
  let serial: Promise<unknown> = Promise.resolve();
  let epoch = 0;
  let remoteLoader: RemoteAttachmentLoader | undefined;
  let remoteReads: Promise<unknown> = Promise.resolve();
  const pendingFiles = new Map<string, Promise<{ bytes: Uint8Array; plaintext: Uint8Array<ArrayBuffer> }>>();
  function active(): { data: VaultData; key: CryptoKey; epoch: number } {
    if (!data || !key) throw new Error('Le coffre est verrouillé.');
    return { data, key, epoch };
  }
  function check(expectedEpoch: number) { if (epoch !== expectedEpoch || !key || !data) throw new Error('Le coffre est verrouillé.'); }
  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = serial.then(operation);
    serial = result.catch(() => undefined);
    return result;
  }
  async function storage(expectedEpoch: number): Promise<StoredState> {
    const state = await readState(); check(expectedEpoch);
    if (state?.revision !== revision) throw conflict();
    return state;
  }
  async function commit(manifest: Uint8Array, fileSizes: Record<string, number>, changes: Record<string, Uint8Array | undefined>, expectedEpoch: number, composer?: ComposerUpdate) {
    check(expectedEpoch);
    const nextRevision = await updateStorage(revision, manifest, fileSizes, changes, () => check(expectedEpoch), composer);
    check(expectedEpoch);
    revision = nextRevision;
  }
  function readDraft(channelId: string, current: ReturnType<typeof active>): Promise<Draft> {
    return readComposerRecord(draftPrefix + channelId, current.data, current.key).then(parseDraft);
  }
  function encodeDraft(channelId: string, draft: Draft, current: ReturnType<typeof active>): Promise<ComposerUpdate> {
    return encodeComposer(draftPrefix + channelId, draft.text || draft.files.length ? draft : undefined, current.data, current.key);
  }
  function removeDraftAttachments(channelId: string, fileId?: string): Promise<void> {
    return enqueue(async () => {
      initialComposer = undefined;
      const current = active();
      const stored = await readDraft(channelId, current);
      if (fileId && !stored.files.some(file => file.id === fileId)) return;
      const next = fileId
        ? { ...stored, files: stored.files.filter(file => file.id !== fileId) }
        : emptyDraft();
      const state = await storage(current.epoch);
      const sizes = { ...state.fileSizes };
      const changes: Record<string, undefined> = {};
      const sent = references(current.data);
      for (const file of stored.files) {
        if (fileId && file.id !== fileId || sent.has(file.id) || !sizes[file.id]) continue;
        delete sizes[file.id];
        changes[file.id] = undefined;
      }
      const entry = await encodeDraft(channelId, next, current);
      if (Object.keys(changes).length) await commit(state.manifest, sizes, changes, current.epoch, entry);
      else await writeComposerRecord(entry, () => check(current.epoch));
    });
  }
  function persist(change: (data: VaultData) => VaultData, sentDraft?: { channelId: string; draft: Draft }): Promise<void> {
    return enqueue(async () => {
      const current = active();
      const snapshot = structuredClone(change(structuredClone(current.data)));
      validateData(snapshot);
      if (snapshot.id !== current.data.id || snapshot.createdAt !== current.data.createdAt) throw new Error('L’identité du coffre ne peut pas être modifiée.');
      const state = await storage(current.epoch);
      ensureReferenceSizes(snapshot, state.fileSizes);
      const manifest = await encryptManifest(snapshot, current.key, salt); check(current.epoch);
      quotaSizes(snapshot, manifest, state.fileSizes);
      let entry: ComposerUpdate | undefined;
      if (sentDraft) {
        initialComposer = undefined;
        const stored = await readDraft(sentDraft.channelId, current);
        const sentFiles = new Set(sentDraft.draft.files.map(file => file.id));
        entry = await encodeDraft(sentDraft.channelId, {
          text: stored.text === sentDraft.draft.text ? '' : stored.text,
          files: stored.files.filter(file => !sentFiles.has(file.id)),
        }, current);
      }
      await commit(manifest, state.fileSizes, {}, current.epoch, entry);
      data = snapshot;
    });
  }
  function fetchRemote(item: Attachment, expectedEpoch: number) {
    const previous = pendingFiles.get(item.id);
    if (previous) return previous;
    const load = remoteLoader;
    if (!load) throw new Error('Reconnectez Google Drive pour ouvrir ce fichier.');
    const checkDownload = () => {
      check(expectedEpoch);
      if (remoteLoader !== load) throw new Error('La connexion à Google Drive a changé. Réessayez.');
    };
    const job = remoteReads.then(async () => {
      checkDownload();
      const bytes = await load(item);
      checkDownload();
      if (!(bytes instanceof Uint8Array) || bytes.byteLength !== item.storedSize)
        throw new Error('Pièce jointe distante incomplète.');
      const plaintext = await decryptFile(bytes, item.id, active().key);
      if (plaintext.byteLength !== item.size) throw new Error('Pièce jointe distante endommagée.');
      await enqueue(async () => {
        checkDownload();
        const current = active();
        const state = await storage(expectedEpoch);
        const wanted = references(current.data).get(item.id);
        if (wanted?.storedSize !== item.storedSize || state.fileSizes[item.id] !== item.storedSize)
          throw new Error('Cette pièce jointe n’est plus disponible.');
        if (state.remoteFiles?.includes(item.id))
          await commit(state.manifest, state.fileSizes, { [item.id]: bytes }, expectedEpoch);
      });
      checkDownload();
      return { bytes, plaintext };
    }).finally(() => {
      if (pendingFiles.get(item.id) === job) pendingFiles.delete(item.id);
    });
    remoteReads = job.then(() => undefined, () => undefined);
    pendingFiles.set(item.id, job);
    return job;
  }
  async function readAttachment(input: Attachment | string, localOnly = false) {
    const location = await enqueue(async () => {
      const current = active();
      const item = typeof input === 'string' ? references(current.data).get(input) : input;
      if (!attachment(item)) throw new Error('Pièce jointe invalide.');
      const { state, bytes } = await readOneFile(item.id); check(current.epoch);
      if (state?.revision !== revision) throw conflict();
      if (bytes?.byteLength === item.storedSize) return { item, bytes, current };
      if (localOnly || !state.remoteFiles?.includes(item.id) || state.fileSizes[item.id] !== item.storedSize)
        throw new Error('Pièce jointe manquante.');
      return { item, current };
    });
    if (location.bytes) return { ...location, plaintext: undefined };
    const { current, item } = location;
    return { ...location, ...await fetchRemote(item, current.epoch) };
  }
  async function readFileBytes(input: Attachment) {
    const { item, bytes, plaintext: fetched, current } = await readAttachment(structuredClone(input));
    const plaintext = fetched ?? await decryptFile(bytes, item.id, current.key);
    check(current.epoch);
      if (plaintext.byteLength !== item.size) throw new Error('Pièce jointe endommagée.');
    return plaintext;
  }
  async function cacheRemoteAttachments() {
    const items = await enqueue(async () => {
      const current = active();
      const remote = new Set((await storage(current.epoch)).remoteFiles);
      return [...references(current.data).values()].filter(item => remote.has(item.id));
    });
    for (const item of items) await readAttachment(item);
  }
  return {
    get data() { return structuredClone(active().data); },
    save(nextData) {
      const snapshot = structuredClone(nextData);
      return persist(() => snapshot);
    },
    update(change, sentDraft) { return persist(change, sentDraft); },
    readComposer() {
      return enqueue(async () => {
        const current = active();
        if (initialComposer) {
          const result = initialComposer;
          initialComposer = undefined;
          return result;
        }
        const state = await storage(current.epoch);
        return readStoredComposer(current.data, current.key, state);
      });
    },
    saveSelection(selection) {
      return enqueue(async () => {
        initialComposer = undefined;
        const current = active();
        const entry = await encodeComposer(selectionKey, selection, current.data, current.key);
        await writeComposerRecord(entry, () => check(current.epoch));
      });
    },
    saveDraftText(channelId, text) {
      return enqueue(async () => {
        initialComposer = undefined;
        const current = active();
        if (!current.data.channels.some(channel => channel.id === channelId)) return;
        const draft = await readDraft(channelId, current);
        const entry = await encodeDraft(channelId, { ...draft, text }, current);
        await writeComposerRecord(entry, () => check(current.epoch));
      });
    },
    removeDraftFile(channelId, id) { return removeDraftAttachments(channelId, id); },
    discardDraft(channelId) { return removeDraftAttachments(channelId); },
    snapshot() {
      return enqueue(async () => {
        const current = active(), state = await storage(current.epoch);
        return {data: structuredClone(current.data), manifest: copy(state.manifest), revision};
      });
    },
    mergeRemote(base, remote, availableRemotely) {
      const before = structuredClone(base), incoming = structuredClone(remote);
      validateData(incoming);
      return enqueue(async () => {
        const current = active();
        if (incoming.id !== current.data.id || incoming.createdAt !== current.data.createdAt)
          throw new Error('Ces notes appartiennent à un autre coffre.');
        const state = await storage(current.epoch);
        const merged = mergeVault(before, current.data, incoming);
        validateData(merged);
        const sizes = { ...state.fileSizes };
        const remoteFiles = new Set(state.remoteFiles);
        const mergedFiles = references(merged);
        for (const id of references(current.data).keys()) {
          if (mergedFiles.has(id)) continue;
          delete sizes[id];
          remoteFiles.delete(id);
        }
        for (const item of mergedFiles.values()) {
          if (sizes[item.id] === item.storedSize) continue;
          if (!availableRemotely(item)) throw new Error('Une pièce jointe manque ou existe en double sur Drive.');
          sizes[item.id] = item.storedSize;
          remoteFiles.add(item.id);
        }
        if (Object.keys(sizes).length > MAX_FILE_COUNT) throw new Error('Le nombre maximal de pièces jointes est atteint.');
        const manifest = await encryptManifest(merged, current.key, salt); check(current.epoch);
        quotaSizes(merged, manifest, sizes);
        const keys = localFileKeys(state, sizes, remoteFiles);
        revision = await activateStagedVault(revision, manifest, sizes, keys, () => check(current.epoch), [...remoteFiles]);
        data = merged;
      });
    },
    setRemoteAttachmentLoader(load) {
      if (remoteLoader === load) return;
      remoteLoader = load;
      pendingFiles.clear();
    },
    cacheRemoteAttachments,
    addFile(file, draftChannel) {
      return enqueue(async () => {
        const current = active();
        if (draftChannel && !current.data.channels.some(channel => channel.id === draftChannel)) throw new Error('Ce salon n’existe plus.');
        if (!file || !number(file.size) || !text(file.name, 1024, false) || !text(file.type, 255)) throw new Error('Pièce jointe invalide.');
        const state = await storage(current.epoch);
        if (Object.keys(state.fileSizes).length >= MAX_FILE_COUNT) throw new Error('Le nombre maximal de pièces jointes est atteint.');
        // Check the bound before allocating or reading the file.
        if (state.manifest.byteLength + Object.values(state.fileSizes).reduce((sum, size) => sum + size, 0) + file.size + 36 > current.data.preferences.limitBytes) throw new Error('La limite de stockage du coffre est atteinte.');
        const id = crypto.randomUUID();
        const plaintext = await file.arrayBuffer(); check(current.epoch);
        if (plaintext.byteLength !== file.size) throw new Error('La taille du fichier a changé pendant sa lecture.');
        const bytes = await encryptFile(plaintext, id, current.key); check(current.epoch);
        const fileSizes = { ...state.fileSizes, [id]: bytes.byteLength };
        quotaSizes(current.data, state.manifest, fileSizes);
        const item = { id, name: file.name, mime: file.type || 'application/octet-stream', size: file.size, storedSize: bytes.byteLength };
        let entry: ComposerUpdate | undefined;
        if (draftChannel) {
          initialComposer = undefined;
          const draft = await readDraft(draftChannel, current);
          if (draft.files.length >= MAX_ATTACHMENTS_PER_MESSAGE) throw new Error('Ce message contient déjà le nombre maximal de pièces jointes.');
          entry = await encodeDraft(draftChannel, { ...draft, files: [...draft.files, item] }, current);
        }
        await commit(state.manifest, fileSizes, { [id]: bytes }, current.epoch, entry);
        return item;
      });
    },
    async readFile(input) {
      const item = structuredClone(input);
      return new Blob([await readFileBytes(item)], { type: item.mime });
    },
    readFileBytes,
    removeFile(id) {
      return enqueue(async () => {
        const current = active();
        if (!uuid(id)) throw new Error('Pièce jointe invalide.');
        if (references(current.data).has(id)) throw new Error('Retirez d’abord la pièce jointe du message avant de la supprimer.');
        const state = await storage(current.epoch);
        if (!state.fileSizes[id]) return;
        const fileSizes = { ...state.fileSizes };
        delete fileSizes[id];
        await commit(state.manifest, fileSizes, { [id]: undefined }, current.epoch);
      });
    },
    exportManifest() {
      return enqueue(async () => {
        const current = active();
        const state = await storage(current.epoch);
        return copy(state.manifest);
      });
    },
    async readEncryptedFile(id, localOnly) {
      return copy((await readAttachment(id, localOnly)).bytes);
    },
    appendBackup(bundle, secret) {
      return enqueue(async () => {
        const current = active();
        const state = await storage(current.epoch);
        const owner = current.data.owner;
        if (!owner) throw new Error('Reconnectez-vous avec Google.');
        const next = await stageBackupCopy(bundle, secret, { id: current.data.id, owner, key: current.key, salt }, {
          data: current.data, state, guard: () => check(current.epoch),
        });
        check(current.epoch);
        data = next.incoming;
        revision = next.revision;
        return next.firstSpace;
      });
    },
    async exportBundle() {
      await cacheRemoteAttachments();
      return enqueue(async () => {
        const current = active();
        const { state, files } = await readStorage(); check(current.epoch);
        if (state?.revision !== revision) throw conflict();
        const referenced: Record<string, Uint8Array> = Object.create(null);
        for (const id of references(current.data).keys()) referenced[id] = copy(files[id]);
        return { manifest: copy(state.manifest), files: referenced };
      });
    },
    storageRevision() {
      return enqueue(async () => {
        const current = active();
        await storage(current.epoch);
        return revision;
      });
    },
    usedBytes() {
      return enqueue(async () => {
        const current = active(); const state = await storage(current.epoch);
        return state.manifest.byteLength + Object.values(state.fileSizes).reduce((sum, size) => sum + size, 0);
      });
    },
    lock() { epoch += 1; key = null; data = null; remoteLoader = undefined; pendingFiles.clear(); },
  };
}
