import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  EncodeCancelledError,
  cancelEncoding,
  disposeCodecWorkers,
  encodeImage,
  setEncodeConcurrency,
  trimCodecWorkers,
} from "./codecClient";
import type { EncodeTask } from "./codecClient";
import { createDefaultEdit } from "./geometry";
import { createDefaultWatermark } from "./watermarkLayout";

/** 只记录收到什么，何时回覆由测试决定。 */
class FakeWorker extends EventTarget {
  static all: FakeWorker[] = [];
  received: { id: number }[] = [];
  terminated = false;

  constructor() {
    super();
    FakeWorker.all.push(this);
  }

  postMessage(message: { id: number }): void {
    this.received.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  reply(data: Record<string, unknown> = {}): void {
    const id = this.received.at(-1)?.id;
    this.dispatchEvent(
      new MessageEvent("message", {
        data: { id, ok: true, buffer: new ArrayBuffer(4), width: 2, height: 1, ...data },
      }),
    );
  }

  crash(): void {
    this.dispatchEvent(new Event("error"));
  }
}

const task = (onStart?: () => void): EncodeTask => ({
  format: "webp",
  options: { quality: 80, lossless: 0 },
  job: {
    kind: "single",
    source: { file: new Blob(), width: 2, height: 1, edit: createDefaultEdit() },
    watermark: createDefaultWatermark(),
    flattenBackground: null,
  },
  onStart,
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const active = () => FakeWorker.all.filter((worker) => !worker.terminated);

describe("编码 Worker 池", () => {
  beforeEach(() => {
    FakeWorker.all = [];
    vi.stubGlobal("Worker", FakeWorker);
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext() {
          return {};
        }
      },
    );
    setEncodeConcurrency(1);
  });

  afterEach(() => {
    disposeCodecWorkers();
    vi.unstubAllGlobals();
  });

  it("同时进行的数量不超过设定，做完一张才接下一张", async () => {
    setEncodeConcurrency(2);
    const started = vi.fn();
    const results = [1, 2, 3].map(() => encodeImage(task(started)));
    await flush();
    expect(FakeWorker.all).toHaveLength(2);
    expect(started).toHaveBeenCalledTimes(2);

    FakeWorker.all[0]?.reply();
    await expect(results[0]).resolves.toMatchObject({ width: 2, height: 1 });
    await flush();
    // 沿用刚空出来的 Worker，不会再开第三个
    expect(FakeWorker.all).toHaveLength(2);
    expect(started).toHaveBeenCalledTimes(3);

    FakeWorker.all[0]?.reply();
    FakeWorker.all[1]?.reply();
    await Promise.all(results);
  });

  it("取消时进行中与排队中的工作都会失败，不会永远等待", async () => {
    const results = [encodeImage(task()), encodeImage(task())];
    const settled = Promise.allSettled(results);
    await flush();
    cancelEncoding();
    for (const outcome of await settled) {
      expect(outcome.status).toBe("rejected");
      expect(outcome.status === "rejected" && outcome.reason).toBeInstanceOf(EncodeCancelledError);
    }
    expect(active()).toHaveLength(0);
  });

  it("取消之后可以立刻再处理新的图", async () => {
    const cancelled = encodeImage(task()).catch(() => "cancelled");
    await flush();
    cancelEncoding();
    await expect(cancelled).resolves.toBe("cancelled");

    const next = encodeImage(task());
    await flush();
    active()[0]?.reply();
    await expect(next).resolves.toBeDefined();
  });

  it("单张失败或 Worker 挂掉都不会堵住后面的工作", async () => {
    const outcomes = Promise.allSettled([1, 2, 3].map(() => encodeImage(task())));
    await flush();
    active()[0]?.reply({ ok: false, error: "壞掉了" });
    await flush();
    active()[0]?.crash();
    await flush();
    active()[0]?.reply();
    expect((await outcomes).map((outcome) => outcome.status)).toEqual([
      "rejected",
      "rejected",
      "fulfilled",
    ]);
  });

  it("可以只取消其中一张，其他照常完成", async () => {
    const running = new AbortController();
    const queued = new AbortController();
    const outcomes = Promise.allSettled([
      encodeImage({ ...task(), signal: running.signal }),
      encodeImage({ ...task(), signal: queued.signal }),
      encodeImage(task()),
    ]);
    await flush();
    queued.abort();
    running.abort();
    await flush();
    active()[0]?.reply();
    expect((await outcomes).map((outcome) => outcome.status)).toEqual([
      "rejected",
      "rejected",
      "fulfilled",
    ]);
  });

  it("整批做完后只留下指定数量的闲置 Worker", async () => {
    setEncodeConcurrency(3);
    const results = [1, 2, 3].map(() => encodeImage(task()));
    await flush();
    for (const worker of FakeWorker.all) worker.reply();
    await Promise.all(results);
    trimCodecWorkers();
    expect(active()).toHaveLength(1);
  });
});
