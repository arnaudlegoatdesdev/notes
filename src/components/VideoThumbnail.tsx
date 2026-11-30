import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import type { Attachment } from "../core/types";

const automaticPreviewBytes = 64 * 1024 * 1024;
let pendingPreview: Promise<unknown> = Promise.resolve();

async function videoFrame(source: string, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () => finish(new Error("Aperçu vidéo indisponible."));
      const abort = () => finish(signal.reason);
      const ready = () => {
        if (video.readyState >= 2 && !video.seeking) finish();
      };
      const seek = () => {
        if (Number.isFinite(video.duration) && video.duration > 0) {
          try {
            // Skip the opening frame, which is often blank.
            video.currentTime = Math.min(1, video.duration / 4);
          } catch {
            ready();
          }
        }
      };
      const timeout = setTimeout(fail, 8000);
      function finish(error?: unknown) {
        clearTimeout(timeout);
        signal.removeEventListener("abort", abort);
        video.removeEventListener("error", fail);
        video.removeEventListener("loadedmetadata", seek);
        video.removeEventListener("loadeddata", ready);
        video.removeEventListener("seeked", ready);
        if (error) reject(error);
        else resolve();
      }
      signal.addEventListener("abort", abort, { once: true });
      video.addEventListener("error", fail, { once: true });
      video.addEventListener("loadedmetadata", seek, { once: true });
      video.addEventListener("loadeddata", ready);
      video.addEventListener("seeked", ready);
      video.src = source;
    });

    if (!video.videoWidth || !video.videoHeight) throw new Error("Aperçu vidéo indisponible.");
    const scale = Math.min(1, 480 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Aperçu vidéo indisponible.");
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => blob ? resolve(blob) : reject(new Error("Aperçu vidéo indisponible.")),
        "image/jpeg",
        0.85,
      );
    });
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}

export default function VideoThumbnail({ attachment, mime, load, cache, openedVideo }: {
  attachment: Attachment;
  mime: string;
  load: (attachment: Attachment) => Promise<Blob | undefined>;
  cache: Map<string, Blob>;
  openedVideo?: string;
}) {
  const tile = useRef<HTMLDivElement>(null);
  const previewUrl = useRef("");
  const [visible, setVisible] = useState(false);
  const [preview, setPreview] = useState("");

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "120px" });
    if (tile.current) observer.observe(tile.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (previewUrl.current) return;
    const show = (image: Blob) => {
      previewUrl.current = URL.createObjectURL(image);
      setPreview(previewUrl.current);
    };
    const cached = cache.get(attachment.id);
    if (cached) {
      show(cached);
      return;
    }
    if (!openedVideo && (!visible || attachment.size > automaticPreviewBytes)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const createPreview = async () => {
      signal.throwIfAborted();
      let source = openedVideo;
      let temporaryUrl: string | undefined;
      try {
        if (!source) {
          const blob = await load(attachment);
          if (!blob || signal.aborted) return;
          temporaryUrl = URL.createObjectURL(blob.type === mime ? blob : blob.slice(0, blob.size, mime));
          source = temporaryUrl;
        }
        const image = await videoFrame(source, signal);
        if (signal.aborted) return;
        if (cache.size >= 64) {
          const oldest = cache.keys().next();
          if (!oldest.done) cache.delete(oldest.value);
        }
        cache.set(attachment.id, image);
        show(image);
      } finally {
        if (temporaryUrl) URL.revokeObjectURL(temporaryUrl);
      }
    };
    // Bound automatic loads to one video at a time. An open video already has a local URL.
    if (openedVideo) void createPreview().catch(() => {});
    else pendingPreview = pendingPreview.then(createPreview).catch(() => {});
    return () => controller.abort();
  }, [attachment, cache, load, mime, openedVideo, visible]);

  useEffect(() => () => {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = "";
  }, []);

  return (
    <div ref={tile} className="file-tile-icon video-thumbnail" aria-hidden="true">
      {preview && <img src={preview} alt="" draggable={false} />}
      <div className={preview ? "video-thumbnail-play" : undefined}><Play size={preview ? 22 : 30} /></div>
    </div>
  );
}
