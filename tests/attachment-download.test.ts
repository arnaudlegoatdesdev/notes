import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveAttachment, type DownloadProgress } from "../src/attachment-download";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../src/desktop", () => ({ isDesktop: true }));

const size = 600 * 1000 * 1000;
const attachment = { id: "test", name: "vacances.mp4", size, storedSize: size + 36, mime: "video/mp4" };
const chunkSize = 1024 * 1024;

describe("desktop attachment download", () => {
  beforeEach(() => { invoke.mockReset(); });

  it("asks for a destination before reading, then transfers a 600 MB file in bounded chunks", async () => {
    let written = 0;
    const events: string[] = [];
    const chunk = new Uint8Array(chunkSize);
    const bytes = {
      byteLength: size,
      slice(start: number, end: number) {
        expect(start).toBe(written);
        return end - start === chunkSize ? chunk : new Uint8Array(end - start);
      },
    } as Uint8Array<ArrayBuffer>;
    const load = vi.fn(async () => {
      events.push("read");
      return bytes;
    });
    const report = vi.fn((progress: DownloadProgress) => events.push(progress.phase));
    invoke.mockImplementation(async (command, payload, options) => {
      switch (command) {
        case "begin_attachment_download":
          events.push("pick");
          expect(payload).toEqual({ name: attachment.name, size });
          return "download-id";
        case "append_attachment_download":
          expect(payload).toBeInstanceOf(ArrayBuffer);
          expect(payload.byteLength).toBeLessThanOrEqual(chunkSize);
          expect(options.headers["X-Notes-Download"]).toBe("download-id");
          written += payload.byteLength;
          return;
        case "finish_attachment_download":
          expect(written).toBe(size);
          expect(payload).toEqual({ id: "download-id" });
          events.push("finish");
          return;
        default:
          throw new Error(command);
      }
    });

    await expect(saveAttachment(attachment, load, report)).resolves.toBe("saved");
    expect(events.slice(0, 5)).toEqual(["choosing", "pick", "preparing", "read", "writing"]);
    expect(events.at(-1)).toBe("finish");
    expect(report).toHaveBeenLastCalledWith({ phase: "writing", percent: 99 });
    expect(invoke).toHaveBeenCalledTimes(Math.ceil(size / chunkSize) + 2);
  });

  it("skips reading when the save dialog is cancelled", async () => {
    invoke.mockResolvedValueOnce(null);
    const load = vi.fn();
    await expect(saveAttachment(attachment, load, vi.fn())).resolves.toBe("cancelled");
    expect(load).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("cancels the temporary file after a write failure and reports the native error", async () => {
    invoke.mockResolvedValueOnce("download-id").mockRejectedValueOnce("Disque plein.").mockResolvedValueOnce(undefined);
    const load = async () => new Uint8Array([1]);
    await expect(saveAttachment({ ...attachment, size: 1 }, load, vi.fn())).rejects.toThrow("Disque plein.");
    expect(invoke).toHaveBeenLastCalledWith("cancel_attachment_download", { id: "download-id" });
  });
});
