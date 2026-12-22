import { canRenderInWorker, renderJob } from "./render";
import type {
  CodecOptions,
  EncodedImage,
  EncodeInput,
  EncodeResponse,
  OutputFormat,
  RenderJob,
} from "./types";

/**
 * 编码 Worker 池的主执行绪代理。
 *
 * - Worker **延迟建立**：第一次真的要编码时才开，水合本身不会多出执行绪与网路请求。
 * - 一个 Worker 同时只做一张：编码是同步的 wasm 呼叫，塞两张进同一个 Worker 不会更快，
 *   只会让记忆体膨胀。要快就是多开几个 Worker，数量由呼叫端依核心数与图片大小决定。
 * - 取消靠直接终止 Worker：wasm 跑到一半没有别的办法停下来。
 */

/** 使用者主动取消。呼叫端要跟真正的编码失败分开处理。 */
export class EncodeCancelledError extends Error {
  constructor() {
    super("已取消");
    this.name = "EncodeCancelledError";
  }
}

export interface EncodeTask {
  format: OutputFormat;
  options: CodecOptions;
  job: RenderJob;
  /** 连同编码前的画面一起回传，压缩对比用。 */
  keepSource?: boolean;
  /** 只取消这一张；整批取消用 cancelEncoding。 */
  signal?: AbortSignal;
  /** 排队结束、真的开始处理时呼叫。 */
  onStart?: () => void;
}

interface PendingTask extends EncodeTask {
  id: number;
  resolve: (result: EncodedImage) => void;
  reject: (error: Error) => void;
}

interface Slot {
  worker: Worker;
  current: PendingTask | null;
}

let nextId = 1;
let concurrency = 1;
let slots: Slot[] = [];
let queue: PendingTask[] = [];

function removeSlot(slot: Slot): void {
  slot.worker.terminate();
  slots = slots.filter((candidate) => candidate !== slot);
}

/** 这个位置的工作结束了，腾出来接下一张。 */
function settle(slot: Slot, finish: (task: PendingTask) => void): void {
  const task = slot.current;
  if (!task) return;
  slot.current = null;
  finish(task);
  pump();
}

function createSlot(): Slot {
  const worker = new Worker(new URL("./codecWorker.ts", import.meta.url), {
    type: "module",
    name: "image-editor-codec",
  });
  const slot: Slot = { worker, current: null };

  worker.addEventListener("message", (event: MessageEvent<EncodeResponse>) => {
    const message = event.data;
    if (slot.current?.id !== message.id) return;
    settle(slot, (task) => {
      if (message.ok) {
        task.resolve({
          buffer: message.buffer,
          width: message.width,
          height: message.height,
          source: message.source,
        });
      } else {
        task.reject(new Error(message.error));
      }
    });
  });

  worker.addEventListener("error", (event) => {
    // Worker 整个挂掉时不会再有回覆，手上这张必须主动 reject；其他 Worker 不受影响
    removeSlot(slot);
    settle(slot, (task) => task.reject(new Error(event.message || "編碼器載入失敗")));
  });

  slots.push(slot);
  return slot;
}

async function prepareInput(job: RenderJob): Promise<EncodeInput> {
  if (canRenderInWorker(job.watermark)) return { kind: "job", job };
  const pixels = await renderJob(job);
  // ImageData 的 buffer 型别是 ArrayBufferLike，这里复制成确定的 ArrayBuffer 才能 transfer
  const buffer =
    pixels.data.buffer instanceof ArrayBuffer
      ? pixels.data.buffer
      : new Uint8ClampedArray(pixels.data).buffer;
  return { kind: "pixels", width: pixels.width, height: pixels.height, buffer };
}

async function start(slot: Slot, task: PendingTask): Promise<void> {
  slot.current = task;
  try {
    task.onStart?.();
    const input = await prepareInput(task.job);
    // 等待期间可能已经被取消，这个 Worker 也可能已经终止
    if (slot.current !== task) return;
    slot.worker.postMessage(
      {
        id: task.id,
        format: task.format,
        options: task.options,
        input,
        keepSource: task.keepSource,
      },
      input.kind === "pixels" ? [input.buffer] : [],
    );
  } catch (error) {
    if (slot.current !== task) return;
    settle(slot, () => task.reject(error instanceof Error ? error : new Error(String(error))));
  }
}

function pump(): void {
  while (queue.length > 0) {
    if (slots.filter((slot) => slot.current !== null).length >= concurrency) return;
    const slot = slots.find((candidate) => candidate.current === null) ?? createSlot();
    const task = queue.shift();
    if (!task) return;
    void start(slot, task);
  }
}

/** 同时最多编几张。只影响之后才开始的工作。 */
export function setEncodeConcurrency(value: number): void {
  concurrency = Math.max(1, Math.floor(value));
}

/** 取消单独一张：还在排队就移出队列，正在编就终止那个 Worker。已经结束的不受影响。 */
function abortTask(task: PendingTask): void {
  if (queue.includes(task)) {
    queue = queue.filter((candidate) => candidate !== task);
    task.reject(new EncodeCancelledError());
    return;
  }
  const slot = slots.find((candidate) => candidate.current === task);
  if (!slot) return;
  removeSlot(slot);
  settle(slot, () => task.reject(new EncodeCancelledError()));
}

/** 排进队列，轮到时从原始档案一路做到编码完成。 */
export function encodeImage(task: EncodeTask): Promise<EncodedImage> {
  return new Promise((resolve, reject) => {
    if (task.signal?.aborted) {
      reject(new EncodeCancelledError());
      return;
    }
    const pending: PendingTask = { ...task, id: nextId++, resolve, reject };
    task.signal?.addEventListener("abort", () => abortTask(pending), { once: true });
    queue.push(pending);
    pump();
  });
}

/**
 * 取消所有排队中与进行中的工作，对应的 promise 会以 EncodeCancelledError 失败。
 *
 * 一定要 reject：只把 Worker 收掉的话，还在等的呼叫端永远等不到结果，画面就会卡在
 * 「處理中」。
 */
export function cancelEncoding(): void {
  const cancelled = queue;
  queue = [];
  for (const slot of slots) {
    if (!slot.current) continue;
    cancelled.push(slot.current);
    slot.current = null;
    removeSlot(slot);
  }
  for (const task of cancelled) task.reject(new EncodeCancelledError());
}

/** 收掉多余的闲置 Worker，把 wasm 占的记忆体还给浏览器。整批做完后呼叫。 */
export function trimCodecWorkers(keep = 1): void {
  for (const slot of slots.filter((candidate) => candidate.current === null).slice(keep)) {
    removeSlot(slot);
  }
}

/** 取消全部工作并收掉所有 Worker。清空清单或离开页面时呼叫。 */
export function disposeCodecWorkers(): void {
  cancelEncoding();
  trimCodecWorkers(0);
}
