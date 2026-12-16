import type { Message } from "grammy/types";
import { describe, expect, it } from "vitest";
import {
  ChatHistory,
  type HistoryEntry,
  historyContent,
  nextHistoryCount,
  resolveHistory,
} from "../../src/bot/history.ts";
import type { FileRef } from "../../src/telegram/files.ts";

function entry(messageId: number, text = `m${messageId}`): HistoryEntry {
  return { messageId, sender: "a", text, media: false, files: [], date: 0 };
}

function fileRef(name: string): FileRef {
  return { fileId: name, fileUniqueId: name, name, mime: "image/png", size: 1 };
}

function withFile(messageId: number, name: string, text = ""): HistoryEntry {
  return { ...entry(messageId, text), media: true, files: [fileRef(name)] };
}

function image(ref: FileRef) {
  return { fileUniqueId: ref.fileUniqueId, mime: ref.mime, data: Buffer.from("png") };
}

function texts(history: ChatHistory, messageId: number, count: number, threadId?: number) {
  return history.before(1, threadId, messageId, count).map((item) => item.text);
}

describe("ChatHistory", () => {
  it("returns the last messages before the given id", () => {
    const history = new ChatHistory();
    for (const id of [1, 2, 3, 4]) history.record(1, undefined, entry(id));

    expect(texts(history, 4, 2)).toEqual(["m2", "m3"]);
  });

  it("returns nothing when the count is zero", () => {
    const history = new ChatHistory();
    history.record(1, undefined, entry(1));

    expect(texts(history, 5, 0)).toEqual([]);
  });

  it("keeps messages ordered by id", () => {
    const history = new ChatHistory();
    for (const id of [1, 3, 2]) history.record(1, undefined, entry(id));

    expect(texts(history, 10, 10)).toEqual(["m1", "m2", "m3"]);
  });

  it("drops the oldest messages past 200", () => {
    const history = new ChatHistory();
    for (let id = 1; id <= 210; id++) history.record(1, undefined, entry(id));

    expect(texts(history, 300, 300)).toHaveLength(200);
    expect(texts(history, 300, 300)[0]).toBe("m11");
  });

  it("separates forum topics", () => {
    const history = new ChatHistory();
    history.record(1, 7, entry(1));
    history.record(1, undefined, entry(2));

    expect(texts(history, 10, 10, 7)).toEqual(["m1"]);
  });

  it("updates edited messages already in the buffer only", () => {
    const history = new ChatHistory();
    history.record(1, undefined, entry(1));
    history.edit(1, undefined, entry(1, "edited"));
    history.edit(1, undefined, entry(2, "unknown"));

    expect(texts(history, 10, 10)).toEqual(["edited"]);
  });

  it("truncates long messages", () => {
    const history = new ChatHistory();
    history.record(1, undefined, entry(1, "x".repeat(1500)));

    expect(texts(history, 10, 10)[0]).toBe(`${"x".repeat(1000)}...`);
  });
});

describe("history helpers", () => {
  it("cycles through off, 50, 100 and 200", () => {
    expect([0, 50, 100, 200].map(nextHistoryCount)).toEqual([50, 100, 200, 0]);
  });

  it("captures text, media and files and skips service messages", () => {
    expect(historyContent({ text: "hi" } as Message)).toEqual({
      text: "hi",
      media: false,
      files: [],
    });
    expect(historyContent({ sticker: {} } as unknown as Message)).toEqual({
      text: "",
      media: true,
      files: [],
    });
    expect(
      historyContent({ document: { file_id: "f", file_unique_id: "u" } } as unknown as Message)
        ?.files,
    ).toHaveLength(1);
    expect(historyContent({ new_chat_members: [] } as unknown as Message)).toBeUndefined();
  });
});

describe("resolveHistory", () => {
  it("formats lines with local time and labels attachments", async () => {
    const entries = [
      entry(1, "hi"),
      withFile(2, "cat.png", "look"),
      { ...entry(3, ""), media: true },
    ];

    const resolved = await resolveHistory(entries, "UTC", async (ref) => image(ref));

    expect(resolved.lines).toEqual([
      "[00:00] a: hi",
      "[00:00] a: [첨부: cat.png]\nlook",
      "[00:00] a: [미디어]",
    ]);
    expect(resolved.attachments.map((item) => item.fileUniqueId)).toEqual(["cat.png"]);
  });

  it("inlines text files", async () => {
    const resolved = await resolveHistory(
      [withFile(1, "a.txt")],
      "UTC",
      async () => "<file>x</file>",
    );

    expect(resolved.lines).toEqual(["[00:00] a: <file>x</file>"]);
  });

  it("downloads only the 5 most recent files", async () => {
    const entries = Array.from({ length: 7 }, (_, index) => withFile(index + 1, `f${index + 1}`));
    const downloaded: string[] = [];

    const resolved = await resolveHistory(entries, "UTC", async (ref) => {
      downloaded.push(ref.name);
      return image(ref);
    });

    expect(downloaded).toEqual(["f3", "f4", "f5", "f6", "f7"]);
    expect(resolved.lines[0]).toBe("[00:00] a: [미디어]");
  });

  it("falls back to the media label when a download fails", async () => {
    const resolved = await resolveHistory([withFile(1, "big.pdf")], "UTC", async () => undefined);

    expect(resolved).toEqual({ lines: ["[00:00] a: [미디어]"], attachments: [] });
  });
});
