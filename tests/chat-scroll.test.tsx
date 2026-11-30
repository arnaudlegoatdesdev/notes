// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useChatScroll } from "../src/chat-scroll";
import type { Message } from "../src/core/types";

afterEach(cleanup);

function note(id: string): Message {
  return { id, channelId: "general", text: id, createdAt: "2026-11-30T08:00:00Z", attachments: [], pinned: false };
}

function Chat({ messages }: { messages: Message[] }) {
  const { conversation, newCount, followSentMessage, jumpToLatest, onConversationScroll } = useChatScroll({
    channelId: "general", showingChat: true, screenKey: "messages:general", messages,
  });
  return <>
    <section aria-label="Messages" ref={conversation} onScroll={onConversationScroll} />
    {newCount > 0 && <button onClick={jumpToLatest}>{newCount} nouveaux</button>}
    <button onClick={() => followSentMessage("general")}>Envoyer</button>
  </>;
}

it("keeps the reading position for sync changes and follows an explicitly sent message", () => {
  const first = note("a"), second = note("b");
  const { rerender } = render(<Chat messages={[first, second]} />);
  const panel = screen.getByRole("region", { name: "Messages" });
  Object.defineProperties(panel, {
    scrollHeight: { value: 1000, configurable: true },
    clientHeight: { value: 240, configurable: true },
  });
  panel.scrollTop = 180;
  fireEvent.scroll(panel);

  rerender(<Chat messages={[{ ...first, text: "modifié" }, second]} />);
  expect(panel.scrollTop).toBe(180);
  expect(screen.queryByText("1 nouveaux")).toBeNull();

  const third = note("c");
  rerender(<Chat messages={[first, second, third]} />);
  expect(panel.scrollTop).toBe(180);
  expect(screen.getByText("1 nouveaux")).toBeTruthy();

  fireEvent.click(screen.getByText("Envoyer"));
  rerender(<Chat messages={[first, second, third, note("d")]} />);
  expect(panel.scrollTop).toBe(1000);
  expect(screen.queryByText("1 nouveaux")).toBeNull();
});
