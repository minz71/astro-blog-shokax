import { describe, expect, it, vi } from "vitest";
import { enterTopLayer, leaveTopLayer } from "./topLayer";

/** 测试环境不实现 popover，用最小替身验证属性与调用的配合 */
function createElement(showPopover?: () => void) {
  const attributes = new Map<string, string>();
  const element = {
    showPopover,
    hasAttribute: (name: string) => attributes.has(name),
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
  };
  return { attributes, element };
}

describe("enterTopLayer", () => {
  it("设置 manual popover 并打开", () => {
    const showPopover = vi.fn();
    const { attributes, element } = createElement(showPopover);
    enterTopLayer(element);
    expect(attributes.get("popover")).toBe("manual");
    expect(showPopover).toHaveBeenCalledOnce();
  });

  it("已经在 top layer 时不重复打开", () => {
    const showPopover = vi.fn();
    const { element } = createElement(showPopover);
    enterTopLayer(element);
    enterTopLayer(element);
    expect(showPopover).toHaveBeenCalledOnce();
  });

  it("浏览器不支持时不留下属性，避免元素被隐藏", () => {
    const { attributes, element } = createElement();
    enterTopLayer(element);
    expect(attributes.has("popover")).toBe(false);
  });

  it("打开失败时移除属性", () => {
    const { attributes, element } = createElement(() => {
      throw new Error("InvalidStateError");
    });
    enterTopLayer(element);
    expect(attributes.has("popover")).toBe(false);
  });
});

describe("leaveTopLayer", () => {
  it("移除 popover 属性", () => {
    const { attributes, element } = createElement(vi.fn());
    enterTopLayer(element);
    leaveTopLayer(element);
    expect(attributes.has("popover")).toBe(false);
  });
});
