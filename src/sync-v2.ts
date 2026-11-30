import { assertVaultOwner } from "./auth";
import type { CloudConnection, CloudFile, CloudQuota } from "./cloud";
import type { Attachment, VaultData } from "./core/types";
import {
  hasVault,
  importCloudManifest,
  inspectManifest,
  sealManifest,
  type VaultSecret,
  type VaultSession,
} from "./core/vault";
import { readSyncState, writeSyncState } from "./sync-state";
import { mergeVault } from "./merge";
import { transferAttachments } from "./attachment-transfers";
export { markDirty, readSyncState, writeSyncState } from "./sync-state";
const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const pattern = new RegExp(
  `^n-(${uuid})--(root|${uuid}(?:--${uuid}){0,2})\\.notes$`,
);
export interface Version {
  id: string;
  parents: string[];
  file: CloudFile;
}
export function history(files: CloudFile[]): Map<string, Version> {
  const versions = files.flatMap((file) => {
    const m = file.name.match(pattern);
    return m
      ? [{ id: m[1], parents: m[2] === "root" ? [] : m[2].split("--"), file }]
      : [];
  });
  const graph = new Map(versions.map((v) => [v.id, v]));
  if (graph.size !== versions.length)
    throw new Error("Un instantané existe en double sur Drive.");
  const done = new Set<string>();
  for (const version of versions) {
    const stack: [string, boolean][] = [[version.id, false]],
      visiting = new Set<string>();
    while (stack.length) {
      const [id, exit] = stack.pop()!;
      if (exit) {
        visiting.delete(id);
        done.add(id);
        continue;
      }
      if (done.has(id)) continue;
      if (visiting.has(id)) throw new Error("Historique Notes invalide.");
      const node = graph.get(id);
      if (!node) throw new Error("Un instantané Notes manque sur Drive.");
      visiting.add(id);
      stack.push([id, true]);
      for (const parent of node.parents) stack.push([parent, false]);
    }
  }
  return graph;
}
export function findHeads(files: CloudFile[]): Version[] {
  return headsOf(history(files));
}
function headsOf(graph: Map<string, Version>): Version[] {
  const parents = new Set([...graph.values()].flatMap((v) => v.parents));
  return [...graph.values()]
    .filter((v) => !parents.has(v.id))
    .sort((a, b) => a.id.localeCompare(b.id));
}
export function findHead(files: CloudFile[]): Version | null {
  return findHeads(files)[0] || null;
}
function ancestors(
  graph: Map<string, Version>,
  id: string,
): Map<string, number> {
  const result = new Map<string, number>(),
    queue: [string, number][] = [[id, 0]];
  for (let i = 0; i < queue.length; i++) {
    const [node, depth] = queue[i];
    if (result.has(node)) continue;
    result.set(node, depth);
    for (const parent of graph.get(node)?.parents || [])
      queue.push([parent, depth + 1]);
  }
  return result;
}
export function commonAncestor(
  graph: Map<string, Version>,
  ids: string[],
): string {
  const distances = ids.map((id) => ancestors(graph, id));
  const common = [...distances[0]]
    .filter(([id]) => distances.every((d) => d.has(id)))
    .map(([id]) => ({
      id,
      distance: Math.max(...distances.map((d) => d.get(id)!)),
    }));
  common.sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
  if (!common[0])
    throw new Error(
      "Drive contient des historiques distincts. Votre copie locale est conservée.",
    );
  return common[0].id;
}
const refs = (data: VaultData) =>
  new Map(
    data.messages.flatMap((m) => m.attachments.map((a) => [a.id, a] as const)),
  );
async function hash(bytes: Uint8Array): Promise<string> {
  return [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)),
    ),
  ]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
}
async function accountKey(conn: CloudConnection): Promise<string> {
  if (!conn.account.trim()) throw new Error("Compte Drive non identifié.");
  return hash(
    new TextEncoder().encode(
      `${conn.provider}\0${conn.account.trim().toLowerCase()}`,
    ),
  );
}
function totalBytes(files: CloudFile[]): number {
  let total = 0;
  for (const f of files) {
    if (
      !Number.isSafeInteger(f.size) ||
      f.size < 0 ||
      !Number.isSafeInteger(total + f.size)
    )
      throw new Error("Taille Drive invalide.");
    total += f.size;
  }
  return total;
}
function attachmentIndex(files: CloudFile[]): Map<string, CloudFile[]> {
  const index = new Map<string, CloudFile[]>();
  for (const file of files) {
    if (!file.name.startsWith("blob-")) continue;
    const found = index.get(file.name);
    if (found) found.push(file);
    else index.set(file.name, [file]);
  }
  return index;
}

function attachmentEntry(index: Map<string, CloudFile[]>, item: Attachment) {
  const found = index.get(`blob-${item.id}.flion`);
  return found?.length === 1 && found[0].size === item.storedSize ? found[0] : undefined;
}

type DriveAttachments = {
  connection: CloudConnection;
  index?: Map<string, CloudFile[]>;
  listing?: Promise<Map<string, CloudFile[]>>;
  verified?: boolean;
};
const driveAttachments = new WeakMap<VaultSession, DriveAttachments>();

/** Bind lazy file reads to the active connection. Metadata sync refreshes the index. */
export function bindDriveAttachments(session: VaultSession, conn?: CloudConnection | null, index?: Map<string, CloudFile[]>): void {
  if (!conn) {
    driveAttachments.delete(session);
    session.setRemoteAttachmentLoader();
    return;
  }
  const previous = driveAttachments.get(session);
  if (previous?.connection === conn) {
    if (index) previous.index = index;
    return;
  }
  const binding: DriveAttachments = { connection: conn, index };
  driveAttachments.set(session, binding);
  session.setRemoteAttachmentLoader(async (item) => {
    if (!binding.verified) {
      const state = readSyncState();
      if (!state || state.vaultId !== session.data.id || state.accountKey !== await accountKey(conn))
        throw new Error("Reconnectez le compte Drive d’origine.");
      binding.verified = true;
    }
    if (driveAttachments.get(session) !== binding) throw new Error("La connexion à Google Drive a changé. Réessayez.");
    const entry = binding.index && attachmentEntry(binding.index, item);
    if (entry) return conn.read(entry.id, item.storedSize);
    binding.listing ??= conn.list().then(attachmentIndex).then(next => {
      binding.index = next;
      return next;
    }).finally(() => { binding.listing = undefined; });
    const found = attachmentEntry(await binding.listing, item);
    if (!found) throw new Error("Une pièce jointe manque ou existe en double sur Drive.");
    if (driveAttachments.get(session) !== binding) throw new Error("La connexion à Google Drive a changé. Réessayez.");
    return conn.read(found.id, item.storedSize);
  });
}
function reader(
  conn: CloudConnection,
  graph: Map<string, Version>,
  secret: VaultSecret,
  owner: string,
  vaultId?: string,
) {
  const cache = new Map<
    string,
    Promise<{ data: VaultData; manifest: Uint8Array }>
  >();
  return (id: string) => {
    if (!cache.has(id))
      cache.set(
        id,
        (async () => {
          const v = graph.get(id);
          if (!v || v.file.size < 52 || v.file.size > 16 * 1024 ** 2)
            throw new Error("Instantané Drive invalide.");
          const manifest = await conn.read(v.file.id);
          if (manifest.byteLength !== v.file.size)
            throw new Error("Instantané Drive incomplet.");
          const data = await inspectManifest(secret, manifest);
          assertVaultOwner(data, owner);
          if (vaultId && data.id !== vaultId)
            throw new Error("Drive contient un autre espace Notes.");
          return { data, manifest };
        })(),
      );
    return cache.get(id)!;
  };
}
export async function openCloudVault(
  conn: CloudConnection,
  secret: VaultSecret,
  owner: string,
  vaultId?: string,
): Promise<VaultSession> {
  if (await hasVault())
    throw new Error(
      "Une copie existe déjà. Synchronisez-la ou exportez-la avant de la remplacer.",
    );
  const files = await conn.list(),
    graph = history(files),
    head = headsOf(graph)[0];
  if (!head)
    throw new Error(
      "La première synchronisation n’est pas encore terminée. Réessayez depuis votre ordinateur.",
    );
  const remote = await reader(conn, graph, secret, owner, vaultId)(head.id);
  const account = await accountKey(conn), manifestHash = await hash(remote.manifest);
  const index = attachmentIndex(files);
  const next = await importCloudManifest(
    secret,
    remote.manifest,
    item => !!attachmentEntry(index, item),
  );
  writeSyncState({
    provider: conn.provider,
    accountKey: account,
    vaultId: next.data.id,
    head: head.id,
    manifestHash,
    dirty: false,
  });
  bindDriveAttachments(next, conn, index);
  return next;
}
/** Immutable snapshots with merge parents keep simultaneous commits recoverable. */
export class SyncFailure extends Error {
  constructor(
    error: unknown,
    readonly session: VaultSession,
  ) {
    super(
      error instanceof Error ? error.message : "Synchronisation indisponible.",
      { cause: error },
    );
  }
}
type TransferProgress = (done: number, total: number) => void;

export async function syncVault(
  conn: CloudConnection,
  original: VaultSession,
  secret: VaultSecret,
  owner: string,
  onChange?: () => void,
  onProgress?: TransferProgress,
  refreshIdleQuota = true,
) {
  let live = original;
  let applied = false;
  try {
    return await performSync(conn, original, secret, owner, (value) => {
      live = value;
      applied = true;
      onChange?.();
    }, onProgress, refreshIdleQuota);
  } catch (error) {
    if (applied) throw new SyncFailure(error, live);
    throw error;
  }
}
async function performSync(
  conn: CloudConnection,
  original: VaultSession,
  secret: VaultSecret,
  owner: string,
  onSession: (value: VaultSession) => void,
  onProgress: TransferProgress | undefined,
  refreshIdleQuota: boolean,
): Promise<{
  session: VaultSession;
  quota: CloudQuota | null;
  changed: boolean;
  cloudBytes: number;
  pending?: boolean;
}> {
  const session = original;
  let changed = false;
  if (!driveAttachments.has(session)) bindDriveAttachments(session, conn);
  const record = async (head: string, publishedHash: string, account: string, publishedData: VaultData) => {
    const latest = await session.snapshot();
    const localHash = await hash(latest.manifest);
    const dirty = JSON.stringify(session.data) !== JSON.stringify(publishedData);
    // Equivalent manifests have distinct random IVs after an in-place merge.
    const manifestHash = dirty ? publishedHash : localHash;
    writeSyncState({provider: conn.provider, accountKey: account, vaultId: latest.data.id, head, manifestHash, dirty});
    return dirty;
  };
  for (let attempt = 0; attempt < 5; attempt++) {
    onProgress?.(0, 0);
    const snapshot = await session.snapshot();
    const {revision, manifest: localManifest, data: local} = snapshot;
    assertVaultOwner(local, owner);
    const localHash = await hash(localManifest), account = await accountKey(conn), state = readSyncState();
    if (state?.accountKey && state.accountKey !== account) throw new Error("Reconnectez le compte Drive d’origine.");
    if (state?.vaultId && state.vaultId !== local.id) throw new Error("La liaison Drive appartient à un autre espace.");
    const files = await conn.list(), graph = history(files), allHeads = headsOf(graph), heads = allHeads.slice(0, 3);
    const index = attachmentIndex(files);
    const binding = driveAttachments.get(session);
    if (binding?.connection === conn) {
      binding.index = index;
      binding.verified = true;
    }
    const read = reader(conn, graph, secret, owner, local.id), cloudBytes = totalBytes(files);
    if (!heads.length && state?.head) throw new Error("Les notes ont été supprimées sur Drive. La copie locale est conservée.");
    if (state?.head && !graph.has(state.head)) throw new Error("Un instantané manque sur Drive. La copie locale est conservée.");
    const sameHead = heads.length === 1 && heads[0].id === state?.head;
    let merged = local;
    if (heads.length && !sameHead) {
      let remote = (await read(heads[0].id)).data;
      if (heads.length > 1) {
        const base = (await read(commonAncestor(graph, heads.map((h) => h.id)))).data;
        for (const head of heads.slice(1)) remote = mergeVault(base, remote, (await read(head.id)).data);
      }
      if (state?.head) merged = mergeVault((await read(state.head)).data, local, remote);
      else {
        const roots = [...graph.values()].filter((v) => !v.parents.length);
        if (roots.length !== 1) throw new Error("Impossible de retrouver l’origine de ces notes.");
        merged = mergeVault((await read(roots[0].id)).data, local, remote);
      }
    }
    const remoteSame = sameHead ? state?.manifestHash === localHash : heads.length === 1 && JSON.stringify((await read(heads[0].id)).data) === JSON.stringify(merged);
    const localSame = JSON.stringify(merged) === JSON.stringify(local);
    const manifest = localSame ? localManifest : await sealManifest(secret, merged, localManifest);
    if (!localSame) {
      // Apply authenticated metadata without waiting for attachment downloads.
      await session.mergeRemote(local, merged, item => !!attachmentEntry(index, item));
      changed = true;
      onSession(session);
    }
    const missing: Attachment[] = [];
    for (const item of refs(merged).values()) {
      const found = index.get(`blob-${item.id}.flion`);
      if (found && !attachmentEntry(index, item)) throw new Error("Une pièce jointe Drive est endommagée ou existe en double.");
      if (!found) missing.push(item);
    }
    if (remoteSame && localSame && !missing.length) {
      const quota = refreshIdleQuota ? await conn.quota().catch(() => null) : null;
      const pending = await record(heads[0].id, localHash, account, local);
      return {session, quota, changed, cloudBytes, pending};
    }
    const required = missing.reduce((sum, item) => sum + item.storedSize, remoteSame ? 0 : manifest.byteLength);
    if (cloudBytes + required > Math.min(merged.preferences.limitBytes, session.data.preferences.limitBytes)) throw new Error("La limite Notes est atteinte. Augmentez-la dans les paramètres.");
    const quota = await conn.quota();
    if (quota?.total !== undefined && required > quota.total - quota.used) throw new Error("Google Drive est plein. Vos modifications restent enregistrées en local.");
    if (missing.length) {
      const removedLocally = new Error("Une pièce jointe a été supprimée pendant la synchronisation.");
      let uploaded = 0;
      onProgress?.(uploaded, missing.length);
      try {
        await transferAttachments(missing, async item => {
          let ciphertext: Uint8Array;
          try {
            ciphertext = await session.readEncryptedFile(item.id, true);
          } catch (error) {
            if ((await session.snapshot()).revision !== revision && !refs(session.data).has(item.id)) throw removedLocally;
            throw error;
          }
          await conn.create(`blob-${item.id}.flion`, ciphertext);
          onProgress?.(++uploaded, missing.length);
        });
      } catch (error) {
        if (error === removedLocally) return {session, quota, changed, cloudBytes, pending: true};
        throw error;
      }
    }
    const fresh = findHeads(await conn.list()).map((h) => h.id).join(",");
    if (fresh !== allHeads.map((h) => h.id).join(",")) continue;
    let head = heads[0]?.id;
    if (!remoteSame) {
      head = crypto.randomUUID();
      await conn.create(`n-${head}--${heads.length ? heads.map((h) => h.id).join("--") : "root"}.notes`, manifest);
    }
    // The baseline is the exact published snapshot, never a newer local write.
    const publishedHash = await hash(manifest);
    await record(head!, publishedHash, account, merged);
    const verified = findHeads(await conn.list()).map((h) => h.id);
    if (verified.length === 1 && verified[0] === head) {
      const latestQuota = await conn.quota().catch(() => quota);
      const size = totalBytes(await conn.list());
      const pending = await record(head!, publishedHash, account, merged);
      return {session, quota: latestQuota, changed, cloudBytes: size, pending};
    }
  }
  return {session, quota: null, changed, cloudBytes: totalBytes(await conn.list()), pending: true};
}
