import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { readJson, writeJson } from "./files";
import type { Attachment } from "./types";

export const attachmentLimit = 12 * 1024 * 1024;
export const attachmentCount = 5;
const draftLimit = 30 * 1024 * 1024;
const attachmentId = /^[a-f0-9-]{36}$/;
const hashBytes = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

export function attachmentName(name: string) {
  return path.basename(name).replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 64) || "附件";
}

export function loadSelectedFile(file: string) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const meta = fs.fstatSync(fd);
    if (!meta.isFile() || !meta.size || meta.size > attachmentLimit) throw new Error("请选择 12 MB 以内的非空文件。");
    const bytes = Buffer.alloc(meta.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!count) throw new Error("文件正在变化，请重新添加。");
      offset += count;
    }
    return bytes;
  } finally { fs.closeSync(fd); }
}

function imageMime(bytes: Buffer) {
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (bytes.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (/^GIF8[79]a$/.test(bytes.subarray(0, 6).toString("ascii"))) return "image/gif";
}

export class Attachments {
  private readonly directory: string;
  private readonly listPath: string;

  constructor(taskDirectory: string) {
    this.directory = path.join(taskDirectory, ".client", "attachments");
    this.listPath = path.join(taskDirectory, ".client", "attachment-draft.json");
  }

  private directoryReady(create = false) {
    const parent = path.dirname(this.directory);
    for (const directory of [parent, this.directory]) {
      if (create) {
        try { fs.mkdirSync(directory, { mode: 0o700 }); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
      }
      if (!fs.existsSync(directory)) return false;
      if (!fs.lstatSync(directory).isDirectory()) throw new Error("附件目录无效，请检查对话文件夹。");
    }
    return true;
  }

  draft() {
    if (!this.directoryReady()) return [];
    return readJson<Attachment[]>(this.listPath) ?? [];
  }

  add(items: Array<{ name: string; bytes: Buffer }>) {
    const draft = this.draft();
    if (!items.length) return;
    if (draft.length + items.length > attachmentCount) throw new Error("一次最多添加 5 个附件。");
    if (items.some(item => !item.bytes.length || item.bytes.length > attachmentLimit))
      throw new Error("每个附件须为 12 MB 以内的非空文件。");
    if (items.reduce((size, item) => size + item.bytes.length, draft.reduce((n, file) => n + file.size, 0)) > draftLimit)
      throw new Error("附件总大小不能超过 30 MB。");
    this.directoryReady(true);
    const created: Attachment[] = [];
    try {
      for (const item of items) {
        const ref: Attachment = { id: randomUUID(), name: attachmentName(item.name), size: item.bytes.length,
          sha256: hashBytes(item.bytes), image: imageMime(item.bytes) };
        const fd = fs.openSync(this.filePath(ref), "wx", 0o600);
        created.push(ref);
        try { fs.writeFileSync(fd, item.bytes); }
        finally { fs.closeSync(fd); }
      }
      writeJson(this.listPath, [...draft, ...created]);
    } catch (error) {
      for (const file of created) fs.rmSync(this.filePath(file), { force: true });
      throw error;
    }
  }

  detach(id: string, retained: boolean) {
    const draft = this.draft();
    const item = draft.find(file => file.id === id);
    if (!item) return;
    writeJson(this.listPath, draft.filter(file => file.id !== id));
    if (!retained) fs.rmSync(this.filePath(item), { force: true });
  }

  clearDraft() {
    if (this.directoryReady()) writeJson(this.listPath, []);
  }

  filePath(ref: Attachment) {
    if (!attachmentId.test(ref.id)) throw new Error("附件标识无效。");
    return path.join(this.directory, ref.id + "-" + attachmentName(ref.name));
  }

  read(ref: Attachment) {
    try {
      if (!this.directoryReady()) throw new Error("附件目录无效。");
      const bytes = loadSelectedFile(this.filePath(ref));
      if (bytes.length !== ref.size || hashBytes(bytes) !== ref.sha256) throw new Error("附件内容发生了变化。");
      return bytes;
    } catch { throw new Error("附件已移动或被修改：" + ref.name); }
  }

  stage(ref: Attachment, workspace: string, index: number) {
    const target = path.join(workspace, "附件-" + (index + 1) + "-" + attachmentName(ref.name));
    const expected = this.read(ref);
    try { fs.writeFileSync(target, expected, { flag: "wx", mode: 0o600 }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !loadSelectedFile(target).equals(expected))
        throw new Error("临时附件已变化：" + ref.name);
    }
    return { name: path.basename(target), path: target, image: ref.image };
  }
}
