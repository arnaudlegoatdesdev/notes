import type { Attachment } from "./core/types";
import { isDesktop } from "./desktop";

export type DownloadProgress =
  | { phase: "choosing" | "preparing" }
  | { phase: "writing"; percent: number };

const CHUNK_SIZE = 1024 * 1024;

export async function saveAttachment(
  { name, size, mime }: Attachment,
  load: () => Promise<Uint8Array<ArrayBuffer> | undefined>,
  report: (progress: DownloadProgress) => void,
): Promise<"saved" | "started" | "cancelled"> {
  async function prepare() {
    report({ phase: "preparing" });
    const bytes = await load();
    if (!bytes) throw new Error("Ce fichier n’est plus disponible.");
    return bytes;
  }

  if (isDesktop) {
    report({ phase: "choosing" });
    const { invoke } = await import("@tauri-apps/api/core");
    let id: string | undefined;
    try {
      id = await invoke<string | null>("begin_attachment_download", { name, size }) ?? undefined;
      if (!id) return "cancelled";

      const bytes = await prepare();
      if (bytes.byteLength !== size) throw new Error("Cette pièce jointe est incomplète.");
      let percent = 0;
      report({ phase: "writing", percent });
      for (let offset = 0; offset < size; offset += CHUNK_SIZE) {
        const end = Math.min(offset + CHUNK_SIZE, size);
        await invoke("append_attachment_download", bytes.slice(offset, end).buffer, {
          headers: { "X-Notes-Download": id },
        });
        const next = Math.min(99, Math.floor(end / size * 100));
        if (next !== percent) {
          percent = next;
          report({ phase: "writing", percent });
        }
      }
      await invoke("finish_attachment_download", { id });
      id = undefined;
      return "saved";
    } catch (error) {
      throw typeof error === "string" ? new Error(error) : error;
    } finally {
      if (id) await invoke("cancel_attachment_download", { id }).catch(() => {});
    }
  }

  const bytes = await prepare();
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  // A browser download does not expose disk-write completion to the page.
  return "started";
}
