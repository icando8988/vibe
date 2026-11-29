/**
 * 로컬 파일 저장소 — 개발 서버(시험용 관리자 모드)와 담당 세션 CLI가 함께 쓴다. 운영에서는 쓰지 않는다.
 * 기본 위치는 저장소 밖(~/.vibe-dev-docs/store.json). 프로세스 사이 동시 쓰기는 잠금 파일(wx)로 직렬화하고,
 * 임시 파일에 쓴 뒤 rename으로 바꿔 끼워 중간 상태가 읽히지 않게 한다.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DevDocsError, type DevEvent } from "./model";
import { applyOps, emptyData, readFromData, type DevDocsStore, type Op, type StoreData } from "./store";

export function defaultFileStorePath(): string {
  return process.env.DEV_DOCS_LOCAL_STORE || path.join(os.homedir(), ".vibe-dev-docs", "store.json");
}

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export class FileStore implements DevDocsStore {
  readonly kind = "file" as const;
  readonly file: string;
  constructor(file: string = defaultFileStorePath()) {
    this.file = file;
  }

  private load(): StoreData {
    let raw: string;
    try {
      raw = fs.readFileSync(this.file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return emptyData();
      throw new DevDocsError("source_unavailable", "작업 원본 파일을 읽을 수 없습니다.");
    }
    try {
      const d = JSON.parse(raw) as StoreData;
      if (!Array.isArray(d.projects) || !Array.isArray(d.tasks) || !Array.isArray(d.requests) || !Array.isArray(d.events)) throw new Error("shape");
      return d;
    } catch {
      throw new DevDocsError("source_unavailable", "작업 원본 파일 형식이 올바르지 않습니다.");
    }
  }

  private withLock<T>(fn: () => T): T {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const lock = `${this.file}.lock`;
    let fd: number | null = null;
    for (let i = 0; i < 200 && fd === null; i++) {
      try {
        fd = fs.openSync(lock, "wx");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        // 10초 넘은 잠금은 비정상 종료로 보고 걷어낸다.
        try {
          if (Date.now() - fs.statSync(lock).mtimeMs > 10_000) fs.rmSync(lock, { force: true });
        } catch {
          /* 다른 프로세스가 먼저 풀었다 */
        }
        sleep(25);
      }
    }
    if (fd === null) throw new DevDocsError("source_unavailable", "작업 원본이 잠겨 있습니다. 잠시 뒤 다시 시도해 주세요.");
    try {
      return fn();
    } finally {
      fs.closeSync(fd);
      fs.rmSync(lock, { force: true });
    }
  }

  private read() {
    return readFromData(this.load());
  }
  async listProjects() {
    return this.read().listProjects();
  }
  async listTasks(p: string) {
    return this.read().listTasks(p);
  }
  async listRequests(p: string) {
    return this.read().listRequests(p);
  }
  async listEvents(p: string, e?: DevEvent["entity"], id?: string) {
    return this.read().listEvents(p, e, id);
  }
  async findEventByKey(p: string, k: string) {
    return this.read().findEventByKey(p, k);
  }

  async commit(projectId: string, ops: readonly Op[]) {
    this.withLock(() => {
      const data = this.load();
      applyOps(data, projectId, ops);
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 1), "utf8");
      fs.renameSync(tmp, this.file);
    });
  }
}
