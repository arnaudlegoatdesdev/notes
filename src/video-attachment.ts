import type { Attachment } from "./core/types";

const videoTypes: Record<string, string> = {
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm",
  ogv: "video/ogg", mkv: "video/x-matroska", avi: "video/x-msvideo",
};

export function videoMime(attachment: Pick<Attachment, "mime" | "name">): string | undefined {
  if (attachment.mime.startsWith("video/")) return attachment.mime;
  if (attachment.mime && attachment.mime !== "application/octet-stream") return undefined;
  const extension = attachment.name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
  return extension && Object.hasOwn(videoTypes, extension) ? videoTypes[extension] : undefined;
}
