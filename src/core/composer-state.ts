import type { Attachment } from "./types";

export interface Draft {
  text: string;
  files: Attachment[];
}

export interface ComposerSelection {
  spaceId: string;
  channelId: string;
}

export interface ComposerState {
  selection?: ComposerSelection;
  drafts: Record<string, Draft>;
}

export const draftPrefix = "composer:draft:";
export const selectionKey = "composer:selection";

export function emptyDraft(): Draft {
  return { text: "", files: [] };
}
