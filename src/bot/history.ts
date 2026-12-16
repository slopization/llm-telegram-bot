import type { Message } from "grammy/types";
import type { Attachment } from "../db/repo.ts";
import { strings } from "../strings.ts";
import { type FileRef, messageFiles } from "../telegram/files.ts";
import { timeOf } from "../time.ts";

export const HISTORY_OPTIONS: readonly number[] = [0, 50, 100, 200];
export const ASK_HISTORY_DEFAULT = 100;
export const HISTORY_FILE_LIMIT = 5;
const CAPACITY = Math.max(...HISTORY_OPTIONS);
const ENTRY_CHARS = 1000;
const MEDIA_FIELDS = [
  "photo",
  "video",
  "document",
  "sticker",
  "voice",
  "audio",
  "animation",
  "video_note",
] as const;

export interface HistoryEntry {
  messageId: number;
  sender: string;
  text: string;
  media: boolean;
  files: FileRef[];
  date: number;
}

export type HistoryContent = Pick<HistoryEntry, "text" | "media" | "files">;

export interface ResolvedHistory {
  lines: string[];
  attachments: Attachment[];
}

export function nextHistoryCount(count: number): number {
  return HISTORY_OPTIONS[(HISTORY_OPTIONS.indexOf(count) + 1) % HISTORY_OPTIONS.length] ?? 0;
}

export function historyContent(message: Message): HistoryContent | undefined {
  const text = message.text ?? message.caption ?? "";
  const media = MEDIA_FIELDS.some((field) => message[field] !== undefined);
  if (text === "" && !media) return undefined;
  return { text, media, files: messageFiles(message) };
}

function line(entry: HistoryEntry, timeZone: string, body: readonly string[]): string {
  const content = [...body, entry.text].filter((part) => part !== "").join("\n");
  return `[${timeOf(entry.date * 1000, timeZone)}] ${entry.sender}: ${content}`;
}

export async function resolveHistory(
  entries: readonly HistoryEntry[],
  timeZone: string,
  download: (ref: FileRef) => Promise<Attachment | string | undefined>,
): Promise<ResolvedHistory> {
  const withFiles = new Set(
    entries.filter((entry) => entry.files.length > 0).slice(-HISTORY_FILE_LIMIT),
  );
  const attachments: Attachment[] = [];
  const lines: string[] = [];
  for (const entry of entries) {
    const body: string[] = [];
    for (const ref of withFiles.has(entry) ? entry.files : []) {
      const content = await download(ref);
      if (typeof content === "string") body.push(content);
      else if (content !== undefined) {
        attachments.push(content);
        body.push(strings.historyAttached(ref.name));
      }
    }
    if (body.length === 0 && entry.media) body.push(strings.historyMedia);
    lines.push(line(entry, timeZone, body));
  }
  return { lines, attachments };
}

function truncate(text: string): string {
  return text.length > ENTRY_CHARS ? `${text.slice(0, ENTRY_CHARS)}...` : text;
}

export class ChatHistory {
  private readonly chats = new Map<string, HistoryEntry[]>();

  record(chatId: number, threadId: number | undefined, entry: HistoryEntry): void {
    const key = `${chatId}:${threadId ?? 0}`;
    const entries = this.chats.get(key) ?? [];
    entries.push({ ...entry, text: truncate(entry.text) });
    entries.sort((a, b) => a.messageId - b.messageId);
    if (entries.length > CAPACITY) entries.splice(0, entries.length - CAPACITY);
    this.chats.set(key, entries);
  }

  edit(chatId: number, threadId: number | undefined, entry: HistoryEntry): void {
    const entries = this.chats.get(`${chatId}:${threadId ?? 0}`);
    const index = entries?.findIndex((candidate) => candidate.messageId === entry.messageId);
    if (entries === undefined || index === undefined || index < 0) return;
    entries[index] = { ...entry, text: truncate(entry.text) };
  }

  before(
    chatId: number,
    threadId: number | undefined,
    messageId: number,
    count: number,
  ): HistoryEntry[] {
    if (count <= 0) return [];
    const entries = this.chats.get(`${chatId}:${threadId ?? 0}`) ?? [];
    return entries.filter((entry) => entry.messageId < messageId).slice(-count);
  }
}
