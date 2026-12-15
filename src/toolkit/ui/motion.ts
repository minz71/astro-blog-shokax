/**
 * 动画偏好（减少动态效果）的唯一来源。
 *
 * 生效值写在 <html data-motion="reduce | no-preference">：
 * - 首屏由 Layout.astro <head> 的 is:inline 脚本先写入，避免进场动画先跑一轮才被关掉
 * - 之后由本模块维护：使用者在浮动工具列手动选过就存 localStorage，
 *   没选过就跟随系统的 prefers-reduced-motion，系统设定中途切换也会跟上
 *
 * 判断一律走这里：CSS 用 `:root[data-motion="reduce"]`，JS 用 prefersReducedMotion()。
 * 不要再直接读 matchMedia("(prefers-reduced-motion: reduce)")，否则手动开关管不到。
 */

export type MotionMode = "reduce" | "no-preference";

/** 与 Layout.astro 的 is:inline 脚本共用，改名时两边要一起改 */
export const MOTION_STORAGE_KEY = "shokax-motion";
/** 生效值改变时在 window 上派发，detail 为新的 MotionMode */
export const MOTION_CHANGE_EVENT = "shokax:motionchange";

const REDUCE_QUERY = "(prefers-reduced-motion: reduce)";

function isMotionMode(value: unknown): value is MotionMode {
  return value === "reduce" || value === "no-preference";
}

/** 使用者手动选过的值；没选过或读不到 storage 回 null */
export function getStoredMotion(win: Window): MotionMode | null {
  try {
    const stored = win.localStorage.getItem(MOTION_STORAGE_KEY);
    return isMotionMode(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function getSystemMotion(win: Window): MotionMode {
  return win.matchMedia?.(REDUCE_QUERY)?.matches ? "reduce" : "no-preference";
}

/** 手动选择优先，否则跟随系统 */
export function resolveMotion(win: Window): MotionMode {
  return getStoredMotion(win) ?? getSystemMotion(win);
}

export function applyMotion(doc: Document, mode: MotionMode): void {
  doc.documentElement.dataset.motion = mode;
}

/** 目前生效的值：以 <html> 上的属性为准，属性还没写入时现场解析 */
export function getMotion(doc: Document = document, win: Window = window): MotionMode {
  const current = doc.documentElement.dataset.motion;
  return isMotionMode(current) ? current : resolveMotion(win);
}

export function prefersReducedMotion(doc: Document = document, win: Window = window): boolean {
  return getMotion(doc, win) === "reduce";
}

/** 给 scrollTo / scrollIntoView 用：减少动态时直接跳，不做平滑捲动 */
export function motionScrollBehavior(
  doc: Document = document,
  win: Window = window,
): ScrollBehavior {
  return prefersReducedMotion(doc, win) ? "auto" : "smooth";
}

function commit(doc: Document, win: Window, mode: MotionMode): void {
  const previous = doc.documentElement.dataset.motion;
  applyMotion(doc, mode);
  if (previous !== mode) {
    win.dispatchEvent(new CustomEvent<MotionMode>(MOTION_CHANGE_EVENT, { detail: mode }));
  }
}

/** 手动设定并记住；之后系统设定改变不再影响，直到使用者再切换 */
export function setMotion(doc: Document, win: Window, mode: MotionMode): MotionMode {
  try {
    win.localStorage.setItem(MOTION_STORAGE_KEY, mode);
  } catch (err) {
    console.warn("[ShokaX] Unable to persist motion preference", err);
  }
  commit(doc, win, mode);
  return mode;
}

/** 清掉手动选择，改回跟随系统 */
export function clearMotion(doc: Document, win: Window): MotionMode {
  try {
    win.localStorage.removeItem(MOTION_STORAGE_KEY);
  } catch (err) {
    console.warn("[ShokaX] Unable to clear motion preference", err);
  }
  const mode = getSystemMotion(win);
  commit(doc, win, mode);
  return mode;
}

export function toggleMotion(doc: Document, win: Window): MotionMode {
  return setMotion(doc, win, getMotion(doc, win) === "reduce" ? "no-preference" : "reduce");
}

/** 订阅生效值的改变（手动切换、系统设定改变、其他分页切换），回传取消订阅函式 */
export function onMotionChange(
  callback: (mode: MotionMode) => void,
  win: Window = window,
): () => void {
  const handler = (event: Event) => {
    const mode: unknown = event instanceof CustomEvent ? event.detail : undefined;
    if (isMotionMode(mode)) callback(mode);
  };
  win.addEventListener(MOTION_CHANGE_EVENT, handler);
  return () => win.removeEventListener(MOTION_CHANGE_EVENT, handler);
}

const initialized = new WeakSet<Window>();

/**
 * 每页执行一次：校正 <html> 上的值，并开始跟随系统设定与其他分页的切换。
 * 重复呼叫不会重复挂监听。
 */
export function initMotion(doc: Document, win: Window): void {
  commit(doc, win, resolveMotion(win));

  if (initialized.has(win)) return;
  initialized.add(win);

  // 没手动选过才跟随系统；选过的话系统改变不覆盖使用者的选择
  win.matchMedia?.(REDUCE_QUERY)?.addEventListener?.("change", () => {
    if (getStoredMotion(win) === null) commit(doc, win, getSystemMotion(win));
  });

  // 其他分页按了开关，这一页同步跟上
  win.addEventListener("storage", (event) => {
    if (event.key === MOTION_STORAGE_KEY || event.key === null) {
      commit(doc, win, resolveMotion(win));
    }
  });
}
