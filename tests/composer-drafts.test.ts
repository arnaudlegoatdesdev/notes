import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { makeAccess, keyBytes } from "../src/access";
import { createVault, selectVaultAccount, unlockVault } from "../src/core/vault";
import { createData } from "../src/seed";

function setup() {
  const data = createData();
  const account = crypto.randomUUID();
  data.owner = { provider: "google", subject: account };
  for (const name of ["Journal", "Photos"]) {
    data.channels.push({ id: crypto.randomUUID(), name, description: "", icon: "hash" });
  }
  selectVaultAccount(account);
  return { data, account, secret: keyBytes(makeAccess(account, data.id)), channels: data.channels };
}

afterEach(() => selectVaultAccount(""));

describe("encrypted device-local composer", () => {
  it("restores per-channel drafts, staged files and the selected channel after unlocking", async () => {
    const { data, account, secret, channels: [journal, photos] } = setup();
    const session = await createVault(secret, data);
    await session.saveDraftText(journal.id, "Journal privé");
    const picture = await session.addFile(new File(["image"], "photo-secrète.png", { type: "image/png" }), photos.id);
    await session.saveDraftText(photos.id, "Une photo privée");
    await session.saveSelection({ spaceId: data.id, channelId: photos.id });
    await session.addFile(new File(["abandoned"], "orphan.txt"));
    const full = await session.usedBytes();
    session.lock();

    const request = indexedDB.open(`notes-vault-v2:${account}`);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const read = db.transaction("state").objectStore("state").get(`composer:draft:${photos.id}`);
      const stored = await new Promise<Uint8Array>((resolve, reject) => {
        read.onsuccess = () => resolve(read.result);
        read.onerror = () => reject(read.error);
      });
      expect(new TextDecoder().decode(stored)).not.toMatch(/photo privée|photo-secrète/);
    } finally {
      db.close();
    }

    const reopened = await unlockVault(secret);
    expect(await reopened.readComposer()).toEqual({
      selection: { spaceId: data.id, channelId: photos.id },
      drafts: {
        [journal.id]: { text: "Journal privé", files: [] },
        [photos.id]: { text: "Une photo privée", files: [picture] },
      },
    });
    expect(await (await reopened.readFile(picture)).text()).toBe("image");
    expect(await reopened.usedBytes()).toBeLessThan(full);
    expect(Object.keys((await reopened.exportBundle()).files)).toHaveLength(0);
  });

  it("consumes a sent draft atomically and retains a newer draft in the same channel", async () => {
    const { data, secret, channels: [channel, other] } = setup();
    const session = await createVault(secret, data);
    const file = await session.addFile(new File(["attachment"], "private.txt"), channel.id);
    await session.saveDraftText(channel.id, "Précédent");
    await session.saveDraftText(other.id, "Autre salon");
    const sentDraft = { channelId: channel.id, draft: { text: "Précédent", files: [file] } };
    // A failed update must retain the whole draft and its attachment.
    await expect(session.update(current => ({ ...current, id: crypto.randomUUID() }), sentDraft)).rejects.toThrow();
    expect((await session.readComposer()).drafts[channel.id]).toEqual(sentDraft.draft);
    await session.saveDraftText(channel.id, "Nouveau");
    await session.update(current => ({
      ...current,
      messages: [{
        id: crypto.randomUUID(), channelId: channel.id, text: "Précédent",
        createdAt: new Date().toISOString(), attachments: [file], pinned: false,
      }],
    }), sentDraft);
    session.lock();

    const reopened = await unlockVault(secret);
    expect((await reopened.readComposer()).drafts).toEqual({
      [channel.id]: { text: "Nouveau", files: [] },
      [other.id]: { text: "Autre salon", files: [] },
    });
    expect(await (await reopened.readFile(file)).text()).toBe("attachment");
  });

  it("removes draft files without leaking the draft to another account", async () => {
    const { data, account, secret, channels: [channel] } = setup();
    const session = await createVault(secret, data);
    const one = await session.addFile(new File(["one"], "one.txt"), channel.id);
    const two = await session.addFile(new File(["two"], "two.txt"), channel.id);
    await session.removeDraftFile(channel.id, one.id);
    await session.saveDraftText(channel.id, "Private");
    session.lock();

    const unrelated = setup();
    const other = await createVault(unrelated.secret, unrelated.data);
    expect((await other.readComposer()).drafts).toEqual({});
    other.lock();
    selectVaultAccount(account);
    const reopened = await unlockVault(secret);
    expect((await reopened.readComposer()).drafts[channel.id]).toEqual({ text: "Private", files: [two] });
    await expect(reopened.readFile(one)).rejects.toThrow();
    await reopened.discardDraft(channel.id);
    expect((await reopened.readComposer()).drafts).toEqual({});
    await expect(reopened.readFile(two)).rejects.toThrow();
  });
});
