import { describe, expect, it, vi } from "vitest";
import {
  CLICK_EFFECT_STORAGE_KEY,
  isClickEffectAvailable,
  isClickEffectEnabled,
  markClickEffectAvailable,
  onClickEffectChange,
  setClickEffectEnabled,
} from "./clickEffect";

function createWin(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(CLICK_EFFECT_STORAGE_KEY, initial);
  // 只实作 clickEffect.ts 用到的成员；node 环境没有真的 Window
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  const win = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    },
  }) as unknown as Window;
  return { win, data };
}

describe("clickEffect", () => {
  it("预设开启，只有记成 off 才关闭", () => {
    expect(isClickEffectEnabled(createWin().win)).toBe(true);
    expect(isClickEffectEnabled(createWin("off").win)).toBe(false);
  });

  it("关闭时记 off，重新开启时清掉储存值，并派发事件", () => {
    const { win, data } = createWin();
    const listener = vi.fn();
    const stop = onClickEffectChange(listener, win);

    setClickEffectEnabled(win, false);
    expect(data.get(CLICK_EFFECT_STORAGE_KEY)).toBe("off");
    expect(listener).toHaveBeenLastCalledWith(false);

    setClickEffectEnabled(win, true);
    expect(data.has(CLICK_EFFECT_STORAGE_KEY)).toBe(false);
    expect(listener).toHaveBeenLastCalledWith(true);

    stop();
    setClickEffectEnabled(win, false);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("其他分页切换时通知", () => {
    const { win, data } = createWin();
    const listener = vi.fn();
    onClickEffectChange(listener, win);

    data.set(CLICK_EFFECT_STORAGE_KEY, "off");
    win.dispatchEvent(Object.assign(new Event("storage"), { key: CLICK_EFFECT_STORAGE_KEY }));
    expect(listener).toHaveBeenCalledWith(false);
  });

  it("插件 runtime 标记后才视为可用", () => {
    const { win } = createWin();
    expect(isClickEffectAvailable(win)).toBe(false);
    markClickEffectAvailable(win);
    expect(isClickEffectAvailable(win)).toBe(true);
  });
});
