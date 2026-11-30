import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { UIEvent } from "react";
import type { Message } from "./core/types";

const bottomThreshold = 72;

function isNearLatest(element: HTMLElement) {
  return element.scrollHeight - element.clientHeight - element.scrollTop <= bottomThreshold;
}

export function useChatScroll({ channelId, showingChat, screenKey, messages }: {
  channelId?: string;
  showingChat: boolean;
  screenKey: string;
  messages: Message[];
}) {
  const conversation = useRef<HTMLElement>(null);
  const previous = useRef<{ screenKey: string; element: HTMLElement; messages: Message[] } | null>(null);
  const nearLatest = useRef(true);
  const followChannel = useRef<string | undefined>(undefined);
  const unseen = useRef(new Set<string>());
  const [newCount, setNewCount] = useState(0);
  const [jumpTo, setJumpTo] = useState<{ id: string; channelId: string } | null>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);

  const scrollToLatest = (smooth = false) => {
    const element = conversation.current;
    if (!element) return;
    if (smooth && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches && element.scrollTo) {
      element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
    } else {
      element.scrollTop = element.scrollHeight;
    }
    nearLatest.current = true;
    unseen.current.clear();
    setNewCount(0);
  };

  useLayoutEffect(() => {
    const element = conversation.current;
    if (!element) {
      previous.current = null;
      return;
    }
    const old = previous.current;
    previous.current = { screenKey, element, messages };
    const switched = old?.screenKey !== screenKey || old.element !== element;

    if (jumpTo && showingChat && jumpTo.channelId === channelId) {
      const match = element.ownerDocument.getElementById(`note-${jumpTo.id}`);
      if (match && element.contains(match)) {
        element.scrollTop += match.getBoundingClientRect().top - element.getBoundingClientRect().top
          - (element.clientHeight - Math.min(match.clientHeight, element.clientHeight)) / 2;
        match.focus({ preventScroll: true });
        nearLatest.current = isNearLatest(element);
        unseen.current.clear();
        setNewCount(0);
        setHighlighted(jumpTo.id);
        setJumpTo(null);
        return;
      }
      setJumpTo(null);
    }

    if (switched) {
      followChannel.current = undefined;
      setHighlighted(null);
      if (showingChat) scrollToLatest();
      else {
        element.scrollTop = 0;
        unseen.current.clear();
        setNewCount(0);
      }
      return;
    }
    if (!showingChat || old.messages === messages) return;
    const oldIds = new Set(old.messages.map(message => message.id));
    const currentIds = new Set(messages.map(message => message.id));
    const added = messages.filter(message => !oldIds.has(message.id));
    if ((channelId !== undefined && followChannel.current === channelId) || (nearLatest.current && added.length > 0)) {
      followChannel.current = undefined;
      scrollToLatest();
      return;
    }
    for (const id of unseen.current) if (!currentIds.has(id)) unseen.current.delete(id);
    for (const message of added) unseen.current.add(message.id);
    setNewCount(unseen.current.size);
  });

  useEffect(() => {
    const element = conversation.current;
    if (!element || !showingChat || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (nearLatest.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [showingChat, screenKey]);

  useEffect(() => {
    if (!highlighted) return;
    const timer = setTimeout(() => setHighlighted(null), 2200);
    return () => clearTimeout(timer);
  }, [highlighted]);

  return {
    conversation,
    newCount,
    highlighted,
    followSentMessage: (id: string) => { followChannel.current = id; },
    jumpToMessage: (message: Message) => setJumpTo({ id: message.id, channelId: message.channelId }),
    jumpToLatest: () => {
      conversation.current?.focus({ preventScroll: true });
      scrollToLatest(true);
    },
    onConversationScroll: (event: UIEvent<HTMLElement>) => {
      if (!showingChat) return;
      nearLatest.current = isNearLatest(event.currentTarget);
      if (nearLatest.current && unseen.current.size) {
        unseen.current.clear();
        setNewCount(0);
      }
    },
  };
}
