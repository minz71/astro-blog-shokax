import { describe, expect, it, vi } from "vitest";
import {
  MOTION_STORAGE_KEY,
  clearMotion,
  getMotion,
  initMotion,
  motionScrollBehavior,
  onMotionChange,
  prefersReducedMotion,
  resolveMotion,
  setMotion,
  toggleMotion,
} from "./motion";

/** 可手动触发 change 的 matchMedia 替身 */
function createMediaQuery(initial: boolean) {
  const listeners = new Set<() => void>();
  const mq = {
    matches: initial,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
  };
  return {
    mq,
    set(matches: boolean) {
      mq.matches = matches;
      listeners.forEach((listener) => listener());
    },
  };
}

function createEnv(options: { systemReduce?: boolean; stored?: string } = {}) {
  const data = new Map<string, string>();
  if (options.stored !== undefined) data.set(MOTION_STORAGE_KEY, options.stored);

  const media = createMediaQuery(options.systemReduce ?? false);
  const target = new EventTarget();
  // 只实作 motion.ts 用到的成员；node 环境没有真的 Window/Document
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  const win = Object.assign(target, {
    localStorage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    },
    matchMedia: () => media.mq,
  }) as unknown as Window;

  const dataset: Record<string, string> = {};
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  const doc = { documentElement: { dataset } } as unknown as Document;

  return { win, doc, data, dataset, media };
}

describe("resolveMotion", () => {
  it("没手动选过时跟随系统", () => {
    expect(resolveMotion(createEnv({ systemReduce: true }).win)).toBe("reduce");
    expect(resolveMotion(createEnv({ systemReduce: false }).win)).toBe("no-preference");
  });

  it("手动选择优先于系统，包括系统要求减少时强制开启", () => {
    expect(resolveMotion(createEnv({ systemReduce: true, stored: "no-preference" }).win)).toBe(
      "no-preference",
    );
    expect(resolveMotion(createEnv({ systemReduce: false, stored: "reduce" }).win)).toBe("reduce");
  });

  it("储存值不合法时当作没选过", () => {
    expect(resolveMotion(createEnv({ systemReduce: true, stored: "garbage" }).win)).toBe("reduce");
  });

  it("localStorage 读取抛错时退回系统设定", () => {
    const { win } = createEnv({ systemReduce: true });
    Object.defineProperty(win, "localStorage", {
      get() {
        throw new Error("blocked");
      },
    });
    expect(resolveMotion(win)).toBe("reduce");
  });
});

describe("getMotion / prefersReducedMotion", () => {
  it("以 <html data-motion> 为准，不重新读系统", () => {
    const { win, doc, dataset } = createEnv({ systemReduce: false });
    dataset.motion = "reduce";
    expect(getMotion(doc, win)).toBe("reduce");
    expect(prefersReducedMotion(doc, win)).toBe(true);
    expect(motionScrollBehavior(doc, win)).toBe("auto");
  });

  it("属性还没写入时现场解析", () => {
    const { win, doc } = createEnv({ systemReduce: false });
    expect(prefersReducedMotion(doc, win)).toBe(false);
    expect(motionScrollBehavior(doc, win)).toBe("smooth");
  });
});

describe("setMotion / toggleMotion", () => {
  it("写入属性、记住选择并派发事件", () => {
    const { win, doc, data, dataset } = createEnv({ systemReduce: false });
    dataset.motion = "no-preference";
    const listener = vi.fn();
    const stop = onMotionChange(listener, win);

    expect(toggleMotion(doc, win)).toBe("reduce");
    expect(dataset.motion).toBe("reduce");
    expect(data.get(MOTION_STORAGE_KEY)).toBe("reduce");
    expect(listener).toHaveBeenCalledWith("reduce");

    expect(toggleMotion(doc, win)).toBe("no-preference");
    expect(listener).toHaveBeenLastCalledWith("no-preference");

    stop();
    toggleMotion(doc, win);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("值没变时不派发事件", () => {
    const { win, doc, dataset } = createEnv();
    dataset.motion = "reduce";
    const listener = vi.fn();
    onMotionChange(listener, win);
    setMotion(doc, win, "reduce");
    expect(listener).not.toHaveBeenCalled();
  });
});

describe("initMotion", () => {
  it("没手动选过时跟随系统设定的中途改变", () => {
    const { win, doc, dataset, media } = createEnv({ systemReduce: false });
    const listener = vi.fn();
    onMotionChange(listener, win);

    initMotion(doc, win);
    expect(dataset.motion).toBe("no-preference");

    media.set(true);
    expect(dataset.motion).toBe("reduce");
    expect(listener).toHaveBeenLastCalledWith("reduce");
  });

  it("手动选过之后，系统设定改变不覆盖使用者的选择", () => {
    const { win, doc, dataset, media } = createEnv({ systemReduce: true, stored: "no-preference" });
    initMotion(doc, win);
    expect(dataset.motion).toBe("no-preference");

    media.set(false);
    media.set(true);
    expect(dataset.motion).toBe("no-preference");
  });

  it("其他分页切换时同步", () => {
    const { win, doc, data, dataset } = createEnv({ systemReduce: false });
    initMotion(doc, win);

    data.set(MOTION_STORAGE_KEY, "reduce");
    win.dispatchEvent(Object.assign(new Event("storage"), { key: MOTION_STORAGE_KEY }));

    expect(dataset.motion).toBe("reduce");
  });

  it("重复呼叫不会重复挂监听", () => {
    const { win, doc, media } = createEnv({ systemReduce: false });
    initMotion(doc, win);
    initMotion(doc, win);

    const listener = vi.fn();
    onMotionChange(listener, win);
    media.set(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("clearMotion", () => {
  it("清掉手动选择后改回跟随系统，之后系统改变也会跟上", () => {
    const { win, doc, data, dataset, media } = createEnv({
      systemReduce: true,
      stored: "no-preference",
    });
    initMotion(doc, win);
    expect(dataset.motion).toBe("no-preference");

    expect(clearMotion(doc, win)).toBe("reduce");
    expect(data.has(MOTION_STORAGE_KEY)).toBe(false);
    expect(dataset.motion).toBe("reduce");

    media.set(false);
    expect(dataset.motion).toBe("no-preference");
  });
});
