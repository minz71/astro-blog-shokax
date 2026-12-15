import { For, Show, createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js";
import type { JSX } from "solid-js";
import { createStore, produce } from "solid-js/store";

import {
  MAX_TRIALS,
  atLeastOnce,
  binomialPmf,
  distributionAroundMode,
  trialsForConfidence,
} from "@/toolkit/gacha/binomial";
import type { DistributionBar } from "@/toolkit/gacha/binomial";
import { splitDistributionTail } from "@/toolkit/gacha/distributionTail";
import { calculateExpectation } from "@/toolkit/gacha/expectation";
import {
  formatCount,
  formatDecimal,
  formatMoney,
  formatProbability,
  formatRatio,
} from "@/toolkit/gacha/format";
import { PRIZE_JSON_PROMPT, parsePrizeImport, serializePrizes } from "@/toolkit/gacha/prizeJson";
import { percentTotals } from "@/toolkit/gacha/probabilitySum";
import {
  DEFAULT_STATE,
  MAX_AMOUNT,
  MAX_PRIZES,
  MIN_PROBABILITY_PERCENT,
  clearState,
  clonePrize,
  cloneState,
  createPrize,
  loadState,
  saveState,
} from "@/toolkit/gacha/state";
import type { DistColumns, GachaState } from "@/toolkit/gacha/state";

import GachaSimulator from "./GachaSimulator";
import { prefersReducedMotion } from "@/toolkit/ui/motion";

/** 分布表固定给 13 列：够看出形状与累积的走势，又不会在 n 很大时把 DOM 塞爆。 */
const DISTRIBUTION_ROWS = 13;

interface DistColumnSpec {
  key: keyof DistColumns;
  label: string;
  hint: string;
  pick: (row: DistributionBar) => number;
}

/** 分布表可以勾选的三个机率栏位，顺序就是表格里由左到右的顺序。 */
const DIST_COLUMNS: readonly DistColumnSpec[] = [
  { key: "pmf", label: "P(X = k)", hint: "恰好", pick: (row) => row.probability },
  { key: "atMost", label: "P(X ≤ k)", hint: "最多", pick: (row) => row.atMost },
  { key: "atLeast", label: "P(X ≥ k)", hint: "至少", pick: (row) => row.atLeast },
];

/**
 * 复制到剪贴簿。
 *
 * 先走非同步的 Clipboard API，失败再退回 execCommand。后者虽然已经标为 deprecated，
 * 但前者在非安全内容、或使用者拒绝权限时会直接丢例外，那时唯一还能用的就是它。
 * 两条路都不通就回 false，让呼叫端老实告诉使用者复制失败。
 */
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* 往下试 execCommand */
  }

  try {
    const scratch = document.createElement("textarea");
    scratch.value = text;
    // 放在画面外而不是 display:none：隐藏的元素选取不了，复制会静默失败。
    scratch.style.position = "fixed";
    scratch.style.left = "-9999px";
    document.body.append(scratch);
    scratch.select();
    const ok = document.execCommand("copy");
    scratch.remove();
    return ok;
  } catch {
    return false;
  }
}

interface GuardedNumberInput {
  ref: (element: HTMLInputElement) => void;
  onFocus: () => void;
  onInput: () => void;
  onBlur: () => void;
  onBeforeInput: (event: InputEvent) => void;
  /** 打进来的值低于下限（例如负数）时为 true，失焦后复原。 */
  belowMin: () => boolean;
}

interface GuardedNumberOptions {
  value: () => number;
  min: number;
  max: number;
  integer?: boolean;
  onCommit: (value: number) => void;
  /** 使用者打了低于下限的值（夹紧之前）时通知一次，让呼叫端给提示。 */
  onBelowMin?: (typed: number) => void;
  /** 失焦、栏位已同步成正规化后的值之后呼叫。 */
  onBlurred?: () => void;
}

/**
 * 会夹紧、但不会把使用者打到一半的字吃掉的数字输入。
 *
 * 关键是刻意**不用** `value={...}` 这种响应式绑定，而是自己拿 ref 写 DOM，并且
 * 「聚焦期间一律不回写」。两个理由，都是实测踩出来的：
 *
 * - 夹紧会跟输入打架：使用者要打一个小数就必然经过中间状态，若当下把值夹掉再写回
 *   input，游标会跳、已打的字会被吃掉。
 * - `type="number"` 会把打到一半的字正规化：打「0.」时 Chrome 的 `value` 已经回报
 *   `"0"`（`validity.badInput` 还是 false），照着写回去等于把使用者的小数点删掉，
 *   接下来打的每个数字都会接到整数位上，`0.05` 会变成 `50`。
 *
 * 所以聚焦期间画面完全交给浏览器，夹紧后的值只往外送去算结果；失焦时才把栏位同步
 * 成正规化后的值，让使用者看到系统实际采用的数字。
 */
function createGuardedNumberInput(options: GuardedNumberOptions): GuardedNumberInput {
  const [draft, setDraft] = createSignal(String(options.value()));
  const [focused, setFocused] = createSignal(false);
  const [belowMin, setBelowMin] = createSignal(false);
  let input: HTMLInputElement | undefined;

  // 外部改动（载入存档、按重设、汇入、trials 变小把 successes 压下来）要反映到栏位上，
  // 但绝不能在使用者正在打字时插手；读 draft 走 untrack，免得自己触发自己。
  createEffect(() => {
    const next = options.value();
    if (focused()) return;
    if (untrack(() => Number.parseFloat(draft())) !== next) setDraft(String(next));
  });

  // 唯一一处写回 DOM 的地方。也依赖 focused()，所以 blur 当下会补一次同步。
  createEffect(() => {
    const next = draft();
    if (focused() || !input) return;
    if (input.value !== next) input.value = next;
  });

  return {
    ref: (element) => {
      input = element;
    },
    onFocus: () => setFocused(true),
    onInput: () => {
      if (!input) return;
      // 「1e」「-」这类还不成数字的中间状态，value 是空字串且 badInput 为 true，
      // 记成草稿只会让 blur 时同步出一个空栏位，直接跳过。
      if (input.value === "" && input.validity.badInput) return;
      setDraft(input.value);
      const parsed = Number.parseFloat(input.value);
      if (!Number.isFinite(parsed)) return;
      const tooLow = parsed < options.min;
      // 只在「刚变成过低」那一下通知，不然每打一个字就重复提示一次。
      if (tooLow && !belowMin()) options.onBelowMin?.(parsed);
      setBelowMin(tooLow);
      const clamped = Math.min(options.max, Math.max(options.min, parsed));
      options.onCommit(options.integer === true ? Math.round(clamped) : clamped);
    },
    onBlur: () => {
      setFocused(false);
      setBelowMin(false);
      setDraft(String(options.value()));
      options.onBlurred?.();
    },
    onBeforeInput: (event) => {
      // 下限 ≥ 0 的栏位直接拒收负号：type=number 本身不会拦，打进去的「-5」会一直
      // 留在栏位上，而计算早已改用 0，两边对不上。用 beforeinput 而不是 keydown：
      // 贴上、输入法、自动填入都会经过这里。漏网的负值（例如拖放）仍由 onInput 夹紧。
      if (options.min < 0) return;
      const text = (event.data ?? event.dataTransfer?.getData("text") ?? "").trim();
      if (!text.startsWith("-")) return;
      // 指数记号（1e-5）的负号不是正负号：打到「1e」时栏位是 badInput，这时放行。
      // type=number 读不到游标位置，只能靠这个状态分辨；贴上的「1e-5」不以负号开头，本来就会过。
      if (text === "-" && input?.validity.badInput) return;
      event.preventDefault();
      if (!belowMin()) options.onBelowMin?.(Number.NaN);
      // 栏位里的值没变，但提示要亮起来，直到下一次正常输入或失焦
      setBelowMin(true);
    },
    belowMin,
  };
}

interface NumberFieldProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  integer?: boolean;
  suffix?: string;
  hint?: string;
  onCommit: (value: number) => void;
}

/**
 * 手机键盘的种类。`decimal` 的数字键盘（iOS、部分 Android）没有负号键，
 * 允许负数的栏位改成不指定，让系统给带标点的数字键盘。
 */
const inputModeFor = (min: number) => (min < 0 ? undefined : "decimal");

function NumberField(props: NumberFieldProps) {
  const guarded = createGuardedNumberInput({
    value: () => props.value,
    get min() {
      return props.min;
    },
    get max() {
      return props.max;
    },
    get integer() {
      return props.integer;
    },
    onCommit: (value) => props.onCommit(value),
  });

  return (
    <label class="gct-field" for={props.id}>
      <span class="gct-field-label">{props.label}</span>
      <span class="gct-field-input">
        <input
          ref={guarded.ref}
          id={props.id}
          type="number"
          inputmode={inputModeFor(props.min)}
          min={props.min}
          max={props.max}
          step={props.step}
          onFocus={guarded.onFocus}
          onInput={guarded.onInput}
          onBlur={guarded.onBlur}
          onBeforeInput={guarded.onBeforeInput}
        />
        <Show when={props.suffix}>
          <span class="gct-field-suffix">{props.suffix}</span>
        </Show>
      </span>
      <Show when={props.hint}>
        <span class="gct-field-hint">{props.hint}</span>
      </Show>
    </label>
  );
}

interface CompactNumberInputProps {
  label: string;
  area: "prob" | "value";
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onCommit: (value: number) => void;
  onBelowMin?: (typed: number) => void;
  onBlurred?: () => void;
}

/** 奖品表里的数字栏位：没有独立的 label 元素，靠 aria-label 与栏位内后缀辨识。 */
function CompactNumberInput(props: CompactNumberInputProps) {
  const guarded = createGuardedNumberInput({
    value: () => props.value,
    get min() {
      return props.min;
    },
    get max() {
      return props.max;
    },
    onCommit: (value) => props.onCommit(value),
    onBelowMin: (typed) => props.onBelowMin?.(typed),
    onBlurred: () => props.onBlurred?.(),
  });

  return (
    <span class="gct-prize-cell" data-area={props.area}>
      <input
        ref={guarded.ref}
        type="number"
        inputmode={inputModeFor(props.min)}
        aria-label={props.label}
        aria-invalid={guarded.belowMin() ? "true" : undefined}
        min={props.min}
        max={props.max}
        step={props.step}
        onFocus={guarded.onFocus}
        onInput={guarded.onInput}
        onBlur={guarded.onBlur}
        onBeforeInput={guarded.onBeforeInput}
      />
      <Show when={props.suffix}>
        <span class="gct-prize-suffix">{props.suffix}</span>
      </Show>
    </span>
  );
}

interface StatProps {
  label: string;
  value: string;
  note?: string;
  tone?: "plain" | "good" | "bad";
}

function Stat(props: StatProps) {
  return (
    <div class="gct-stat" data-tone={props.tone ?? "plain"}>
      <span class="gct-stat-label">{props.label}</span>
      <strong class="gct-stat-value">{props.value}</strong>
      <Show when={props.note}>
        <span class="gct-stat-note">{props.note}</span>
      </Show>
    </div>
  );
}

interface ModalProps {
  title: string;
  ref: (element: HTMLDialogElement) => void;
  children: JSX.Element;
}

/**
 * 原生 `<dialog>` 的薄包装。
 *
 * 用原生元素而不是自己刻一层浮层：焦点陷阱、Esc 关闭、把背后的内容标成 inert，
 * 浏览器都已经做好了，自己重写只会做得更差。开合动画在 CSS 那边（@starting-style
 * 加上 allow-discrete），这里只负责「点到背景就关掉」——那一条原生没有。
 */
function Modal(props: ModalProps) {
  let dialog!: HTMLDialogElement;

  return (
    <dialog
      class="gct-modal"
      ref={(element) => {
        dialog = element;
        props.ref(element);
      }}
      onClick={(event) => {
        // 点在 dialog 元素本身＝点在 backdrop 上；点在内容上事件的 target 会是子元素。
        if (event.target === dialog) dialog.close();
      }}
    >
      <div class="gct-modal-body">
        <div class="gct-modal-head">
          <h4 class="gct-modal-title">{props.title}</h4>
          <button
            type="button"
            class="gct-icon-btn"
            aria-label="關閉"
            onClick={() => dialog.close()}
          >
            ×
          </button>
        </div>
        {props.children}
      </div>
    </dialog>
  );
}

export default function GachaCalculatorTool() {
  // client:only，所以这一行只会在浏览器跑，读存档不必等 onMount。
  const [state, setState] = createStore<GachaState>(loadState() ?? cloneState(DEFAULT_STATE));

  // cloneState 会逐一读取 store 的每个属性（含奖品列与栏位开关这两层巢状物件），
  // 因此这个 effect 依赖全部栏位，改动任何一个都会存档。只展开第一层的话，
  // 巢状物件只追踪到参照本身，列内的编辑与勾选都不会触发存档。
  createEffect(() => {
    saveState(cloneState(state));
  });

  /**
   * 机率计算的目标奖品。
   *
   * 二项分布一次只能问一个事件，所以整块机率区都只看这一列。索引再夹一次是防御性的
   * ——新增／删除／汇入与存档四条路径都已经维持 targetPrizeIndex 在范围内——但**每一
   * 处都要用同一个值**，否则画面上会同时出现两个不同的「目标」。
   */
  const targetIndex = createMemo(() =>
    Math.min(state.targetPrizeIndex, Math.max(0, state.prizes.length - 1)),
  );
  const targetName = createMemo(() => state.prizes[targetIndex()]?.name ?? "");
  const probability = createMemo(
    () => (state.prizes[targetIndex()]?.probabilityPercent ?? 0) / 100,
  );

  /** 目标次数也只能有一个来源，否则同一个画面上会出现两个不同的 k。 */
  const targetSuccesses = createMemo(() => Math.min(state.successes, state.trials));

  const headline = createMemo(() => ({
    any: atLeastOnce(state.trials, probability()),
    none: binomialPmf(state.trials, 0, probability()),
  }));

  /** 单独一颗 memo：二分搜寻比其他计算贵，不该在只改「抽取次数」时也跟着重算。 */
  const needed = createMemo(() =>
    trialsForConfidence(
      probability(),
      state.confidencePercent / 100,
      Math.max(1, targetSuccesses()),
    ),
  );

  const economics = createMemo(() =>
    calculateExpectation({
      prizes: state.prizes.map((prize) => ({
        probability: prize.probabilityPercent / 100,
        value: prize.value,
      })),
      targetIndex: targetIndex(),
      trials: state.trials,
      costPerTrial: state.costPerTrial,
    }),
  );

  const distribution = createMemo(() => {
    const rows = distributionAroundMode(state.trials, probability(), DISTRIBUTION_ROWS);
    const peak = rows.reduce((max, row) => Math.max(max, row.probability), 0);
    return { rows, peak };
  });

  /**
   * 极低机率的尾端列预设收起来：长条几乎是空的，却会把下面的模拟转蛋推得很远。
   * 展开与否只是这一次浏览的检视偏好，不进 GachaState，存档格式不必升版。
   */
  const [showTail, setShowTail] = createSignal(false);
  const tail = createMemo(() =>
    splitDistributionTail(distribution().rows, undefined, targetSuccesses()),
  );
  const shownRows = createMemo(() => (showTail() ? distribution().rows : tail().visible));

  /**
   * 机率总和与剩余：整数化加总，使用者填的 0.6 + 5.1 + 94.3 就是 100%，
   * 不会因为浮点误差显示成「> 99.9999%」或误报超过 100%。
   */
  const totals = createMemo(() => percentTotals(state.prizes.map((p) => p.probabilityPercent)));

  /** 勾选中的栏位。表头与每一列都从这里取，两边的栏位数才不会对不上。 */
  const visibleColumns = createMemo(() =>
    DIST_COLUMNS.filter((column) => state.distColumns[column.key]),
  );

  /**
   * 宽萤幕的栏宽随勾选数量变化。由 JS 组好整串 template 而不是在 CSS 里写
   * `repeat(var(--n), …)`：一栏都不勾时 repeat(0, …) 是无效值，整条宣告会被丢掉。
   */
  const distTemplate = createMemo(() =>
    ["4.5rem", "minmax(3rem, 1fr)", ...visibleColumns().map(() => "5.75rem")].join(" "),
  );

  /**
   * 「目标要值多少才不亏」有三种截然不同的答案，不能只用一个数字带过：
   *
   * - 目标机率是 0：算不出来（分母为 0），要说「算不出来」而不是印一个 0。
   * - 门槛 ≤ 0：副产物自己就超过成本了，目标值 0 也不亏。
   * - 其余：真正的门槛，已经扣掉副产物垫的部分。
   */
  const breakEven = createMemo<{ value: string; note: string; tone: "plain" | "good" }>(() => {
    const threshold = economics().breakEvenTargetValue;
    if (!Number.isFinite(threshold)) {
      return { value: "—", note: "目標機率是 0，算不出來", tone: "plain" };
    }
    if (threshold <= 0) {
      return { value: formatMoney(0), note: "其他獎品已經填平成本", tone: "good" };
    }
    return { value: formatMoney(threshold), note: "已扣掉其他獎品墊的部分", tone: "plain" };
  });

  /** 钱的部分全是 0 时把期望值整块收起来：只想看机率的人不该被一排 0 元干扰。 */
  const hasMoney = createMemo(
    // 用 !== 0 而不是 > 0：成本与价值都可以是负数，负的也是「有填钱」
    () => state.costPerTrial !== 0 || state.prizes.some((prize) => prize.value !== 0),
  );

  // 句子中间那个信心水准栏位也要同一套保护：99.9 的小数点同样会被 type=number 吃掉。
  const confidenceInput = createGuardedNumberInput({
    value: () => state.confidencePercent,
    min: 1,
    max: 99.99,
    onCommit: (value) => setState("confidencePercent", value),
  });

  // ── AI 填表与 JSON 汇入 ──

  const [importText, setImportText] = createSignal("");
  /** 汇入结果：成功与警告显示在奖品表下方，错误留在弹窗里让人当场改。 */
  /**
   * `field` 标出这则提示来自哪个栏位的负数拒收：那种提示只在使用者还在那一格时有意义，
   * 失焦后栏位已经显示 0，提示就该退场，不能一直挂到下次汇入。
   */
  const [notice, setNotice] = createSignal<{
    tone: "ok" | "warn" | "error";
    text: string;
    field?: string;
  } | null>(null);
  const [importError, setImportError] = createSignal("");

  const warnNegative = (field: string, text: string) => setNotice({ tone: "error", text, field });
  const clearNegative = (field: string) =>
    setNotice((current) => (current?.field === field ? null : current));
  const [copied, setCopied] = createSignal<"prompt" | "json" | null>(null);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  let prizeRows: HTMLDivElement | undefined;
  /**
   * 复制提示词与贴回 JSON 放在同一个弹窗：两者本来就是同一趟流程的头尾，
   * 拆成两颗按钮时使用者常常复制完就找不到贴回去的地方。
   */
  let aiDialog: HTMLDialogElement | undefined;

  onCleanup(() => clearTimeout(copiedTimer));

  const currentJson = () =>
    serializePrizes({
      prizes: state.prizes.map(clonePrize),
      targetPrizeIndex: targetIndex(),
      costPerTrial: state.costPerTrial,
    });

  const copy = (which: "prompt" | "json") => {
    const text = which === "prompt" ? PRIZE_JSON_PROMPT : currentJson();
    void copyToClipboard(text).then((ok) => {
      if (!ok) {
        // 复制失败时把内容塞进同一个弹窗的汇入框，至少使用者还能自己选取——
        // 比只丢一句「失败」有用。讯息留在弹窗里，奖品表下方被弹窗挡住看不到。
        setImportText(text);
        setImportError("瀏覽器不讓複製，內容已經放到下面的框裡，請自行全選複製。");
        return;
      }
      setCopied(which);
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => setCopied(null), 1600);
    });
  };

  const applyImport = () => {
    const result = parsePrizeImport(importText());
    if (!result.ok) {
      setImportError(result.error);
      return;
    }

    const { patch, warnings } = result;
    setState(
      produce((draft) => {
        draft.prizes = patch.prizes.map(clonePrize);
        draft.targetPrizeIndex = Math.min(
          patch.targetPrizeIndex ?? 0,
          Math.max(0, draft.prizes.length - 1),
        );
        if (patch.costPerTrial !== undefined) draft.costPerTrial = patch.costPerTrial;
      }),
    );

    setImportError("");
    aiDialog?.close();
    setNotice({
      tone: warnings.length > 0 ? "warn" : "ok",
      text: [`已匯入 ${patch.prizes.length} 列獎品。`, ...warnings].join(" "),
    });
  };

  const addPrize = () => {
    if (state.prizes.length >= MAX_PRIZES) return;
    setState("prizes", (prizes) => [...prizes, createPrize(prizes.length)]);
    // 列多了之后奖品表是一个有高度上限的卷动区，新列会落在可视范围外；
    // Solid 的更新是同步的，这时新列已经在 DOM 里，直接卷到底就看得到。
    const reduceMotion = prefersReducedMotion();
    prizeRows?.scrollTo({
      top: prizeRows.scrollHeight,
      behavior: reduceMotion ? "auto" : "smooth",
    });
  };

  /**
   * 删掉一列。
   *
   * 目标索引要跟着搬：删掉目标之前的列，后面每一列的索引都往前挪一格；删掉的正好是
   * 最后一列而它就是目标时也要退一格。少了这段，删一列会让「目标」无声地跳到另一个
   * 奖品上，而画面上其他数字全跟着变，使用者只会觉得工具在乱跳。
   */
  const removePrize = (index: number) => {
    if (state.prizes.length <= 1) return;
    setState(
      produce((draft) => {
        draft.prizes.splice(index, 1);
        if (draft.targetPrizeIndex > index || draft.targetPrizeIndex >= draft.prizes.length) {
          draft.targetPrizeIndex = Math.max(0, draft.targetPrizeIndex - 1);
        }
      }),
    );
  };

  const reset = () => {
    clearState();
    setState(cloneState(DEFAULT_STATE));
    setImportText("");
    setImportError("");
    setNotice(null);
  };

  return (
    <section class="gct" aria-label="抽卡轉蛋機率計算機">
      <fieldset class="gct-panel">
        <legend>獎品表</legend>

        <div class="gct-prizes">
          <div class="gct-prize-head" aria-hidden="true">
            <span data-area="target">目標</span>
            <span data-area="name">獎品</span>
            <span data-area="prob">機率</span>
            <span data-area="value">價值</span>
            <span data-area="remove" />
          </div>

          <div
            class="gct-prize-rows"
            ref={(element) => {
              prizeRows = element;
            }}
          >
            <For each={state.prizes}>
              {(prize, index) => (
                <div class="gct-prize" data-target={index() === targetIndex() ? "true" : "false"}>
                  <span class="gct-prize-cell" data-area="target">
                    <input
                      type="radio"
                      name="gct-target-prize"
                      aria-label={`把「${prize.name}」設為機率計算目標`}
                      checked={index() === targetIndex()}
                      onChange={() => setState("targetPrizeIndex", index())}
                    />
                  </span>

                  <span class="gct-prize-cell" data-area="name">
                    <input
                      type="text"
                      maxlength="16"
                      aria-label={`第 ${index() + 1} 列的獎品名稱`}
                      placeholder="獎品名稱"
                      value={prize.name}
                      onInput={(event) =>
                        setState("prizes", index(), "name", event.currentTarget.value)
                      }
                      onBlur={(event) =>
                        setState(
                          "prizes",
                          index(),
                          "name",
                          event.currentTarget.value.trim() || `獎品 ${index() + 1}`,
                        )
                      }
                    />
                  </span>

                  <CompactNumberInput
                    area="prob"
                    label={`「${prize.name}」的單抽機率，百分比`}
                    suffix="%"
                    value={prize.probabilityPercent}
                    min={MIN_PROBABILITY_PERCENT}
                    max={100}
                    step={0.1}
                    onCommit={(value) => setState("prizes", index(), "probabilityPercent", value)}
                    onBelowMin={() =>
                      warnNegative(
                        `prob-${index()}`,
                        `「${prize.name}」的機率不能是負數，已改以 0 計算。`,
                      )
                    }
                    onBlurred={() => clearNegative(`prob-${index()}`)}
                  />

                  <CompactNumberInput
                    area="value"
                    label={`「${prize.name}」的價值`}
                    value={prize.value}
                    // 价值可以是负数：抽到反而要倒贴的东西（占格子、要花钱处理）
                    min={-MAX_AMOUNT}
                    max={MAX_AMOUNT}
                    step={1}
                    onCommit={(value) => setState("prizes", index(), "value", value)}
                  />

                  <span class="gct-prize-cell" data-area="remove">
                    <button
                      type="button"
                      class="gct-icon-btn"
                      aria-label={`刪除「${prize.name}」`}
                      disabled={state.prizes.length <= 1}
                      onClick={() => removePrize(index())}
                    >
                      ×
                    </button>
                  </span>
                </div>
              )}
            </For>
          </div>
        </div>

        <div class="gct-prize-foot">
          <div class="gct-btn-row">
            <button
              type="button"
              class="gct-btn"
              disabled={state.prizes.length >= MAX_PRIZES}
              onClick={addPrize}
            >
              ＋ 新增獎品
            </button>
            <button
              type="button"
              class="gct-btn"
              onClick={() => {
                setCopied(null);
                setImportError("");
                aiDialog?.showModal();
              }}
            >
              AI 填表／匯入 JSON
            </button>
          </div>

          <Show
            when={!totals().overflow}
            fallback={
              <span class="gct-warn">
                機率總和已超過 100%——同一抽不可能同時中兩列，請檢查獎品表。
              </span>
            }
          >
            <span class="gct-prize-total">
              機率總和 {formatProbability(totals().totalPercent / 100)}
              <span class="gct-dim">
                ，什麼都沒中 {formatProbability(totals().residualPercent / 100)}
              </span>
            </span>
          </Show>
        </div>

        <Show when={notice()}>
          {(current) => (
            <p class="gct-status gct-appear" data-tone={current().tone}>
              {current().text}
            </p>
          )}
        </Show>
      </fieldset>

      <fieldset class="gct-panel">
        <legend>抽取設定</legend>
        <div class="gct-fields">
          <NumberField
            id="gct-trials"
            label="抽取次數"
            suffix="抽"
            value={state.trials}
            min={1}
            max={MAX_TRIALS}
            step={1}
            integer
            hint={`上限 ${formatCount(MAX_TRIALS)} 抽`}
            onCommit={(value) => {
              // 次數往下調時目標次數不能留在支撐區間外，否則 P(X=k) 會直接變成 0。
              setState({ trials: value, successes: Math.min(state.successes, value) });
            }}
          />
          <NumberField
            id="gct-successes"
            label="想中幾次"
            suffix="次"
            value={state.successes}
            min={0}
            max={state.trials}
            step={1}
            integer
            hint="分布表會標出這一列"
            onCommit={(value) => setState("successes", value)}
          />
          <NumberField
            id="gct-cost"
            label="單抽成本"
            value={state.costPerTrial}
            min={-MAX_AMOUNT}
            max={MAX_AMOUNT}
            step={1}
            hint="留 0 就只看機率"
            onCommit={(value) => setState("costPerTrial", value)}
          />
        </div>
      </fieldset>

      {/*
        两个最常被问的答案并排：「抽这么多次中的机会多大」与反过来的「要几次才够」。
        栏宽用 auto-fit，容器窄到放不下两栏（手机）时自动上下叠，不必另写断点。
      */}
      <div class="gct-answers">
        <div class="gct-headline">
          <span class="gct-headline-label">
            抽 {formatCount(state.trials)} 次，至少中 1 次「{targetName()}」的機率
          </span>
          <strong class="gct-headline-value">{formatProbability(headline().any)}</strong>
          <span class="gct-headline-note">一次都沒中：{formatProbability(headline().none)}</span>
        </div>

        <div class="gct-needed">
          <h3 class="gct-block-title">要抽幾次才夠</h3>
          <div class="gct-inline">
            <span>想要有</span>
            <input
              ref={confidenceInput.ref}
              class="gct-inline-input"
              type="number"
              inputmode="decimal"
              aria-label="信心水準百分比"
              min="1"
              max="99.99"
              step="1"
              onFocus={confidenceInput.onFocus}
              onInput={confidenceInput.onInput}
              onBlur={confidenceInput.onBlur}
            />
            <span>
              % 的把握至少中 {formatCount(Math.max(1, targetSuccesses()))} 次「{targetName()}」，
            </span>
            {/* 答案接在同一句后面，不另起一行：整句读下来才是一个完整的问答。 */}
            <Show
              when={needed()}
              fallback={
                <span class="gct-answer" data-fail="true">
                  在 {formatCount(MAX_TRIALS)} 抽以內達不到這個把握。
                </span>
              }
            >
              {(trials) => (
                <span class="gct-answer">
                  需要 <strong>{formatCount(trials())}</strong> 抽
                  <Show when={state.costPerTrial !== 0}>
                    <span class="gct-answer-extra">
                      ，折合 {formatMoney(trials() * state.costPerTrial)}
                    </span>
                  </Show>
                </span>
              )}
            </Show>
          </div>
        </div>
      </div>

      <div class="gct-block">
        <h3 class="gct-block-title">機率分布與累積分布</h3>
        <p class="gct-block-note">
          抽 {formatCount(state.trials)} 次會中幾次「{targetName()}」。
        </p>

        <div class="gct-dist-toggles" role="group" aria-label="分布表要顯示的欄位">
          <For each={DIST_COLUMNS}>
            {(column) => (
              <label class="gct-check">
                <input
                  type="checkbox"
                  checked={state.distColumns[column.key]}
                  onChange={(event) =>
                    setState("distColumns", column.key, event.currentTarget.checked)
                  }
                />
                <code>{column.label}</code>
                <span class="gct-dim">{column.hint}</span>
              </label>
            )}
          </For>
        </div>

        <div class="gct-dist" style={{ "--gct-dist-template": distTemplate() }}>
          <div class="gct-dist-head" aria-hidden="true">
            <span>中獎次數</span>
            <span />
            <For each={visibleColumns()}>{(column) => <span>{column.label}</span>}</For>
          </div>

          <ul class="gct-dist-rows" id="gct-dist-rows">
            <For each={shownRows()}>
              {(row) => (
                <li
                  class="gct-dist-row"
                  data-active={row.successes === targetSuccesses() ? "true" : "false"}
                >
                  <span class="gct-dist-key">{formatCount(row.successes)} 次</span>
                  <span class="gct-dist-track">
                    <span
                      class="gct-dist-fill"
                      style={{
                        // 以最高的那根当 100%：用绝对机率当宽度，p 很小时整排都会贴着 0。
                        width: `${
                          distribution().peak > 0
                            ? (row.probability / distribution().peak) * 100
                            : 0
                        }%`,
                      }}
                    />
                  </span>
                  <Show when={visibleColumns().length > 0}>
                    <span class="gct-dist-nums">
                      <For each={visibleColumns()}>
                        {(column) => (
                          <span
                            class={column.key === "pmf" ? "gct-dist-num" : "gct-dist-num gct-dim"}
                          >
                            <i class="gct-dist-label">{column.label}</i>
                            {formatProbability(column.pick(row))}
                          </span>
                        )}
                      </For>
                    </span>
                  </Show>
                </li>
              )}
            </For>
          </ul>

          <Show when={tail().hidden > 0}>
            <button
              type="button"
              class="gct-dist-more"
              aria-controls="gct-dist-rows"
              aria-expanded={showTail()}
              onClick={() => setShowTail((open) => !open)}
            >
              {showTail()
                ? `收合極低機率（${tail().hidden} 列）`
                : `展開剩餘極低機率（${tail().hidden} 列）`}
            </button>
          </Show>
        </div>
      </div>

      <Show when={hasMoney()}>
        <div class="gct-block gct-appear">
          <h3 class="gct-block-title">期望值</h3>
          <p class="gct-block-note">把獎品表每一列的「機率 × 價值」加起來，再乘上抽取次數。</p>

          <ul class="gct-breakdown">
            <For each={state.prizes}>
              {(prize, index) => (
                <li class="gct-breakdown-row">
                  <span class="gct-breakdown-name">
                    {prize.name}
                    <Show when={index() === targetIndex()}>
                      <span class="gct-tag">目標</span>
                    </Show>
                  </span>
                  <span class="gct-breakdown-count">
                    期望 {formatDecimal(economics().expectedCounts[index()] ?? 0)} 個
                  </span>
                  <span class="gct-breakdown-value">
                    {formatMoney((economics().expectedCounts[index()] ?? 0) * prize.value)}
                  </span>
                </li>
              )}
            </For>
          </ul>

          <div class="gct-stats">
            <Stat
              label="投入成本"
              value={formatMoney(economics().totalCost)}
              note="這個數字是確定的，不是期望"
            />
            <Stat
              label="期望獲得價值"
              value={formatMoney(economics().expectedGross)}
              note={`每抽 ${formatMoney(economics().valuePerTrial)}`}
            />
            <Stat
              label="期望淨值"
              value={formatMoney(economics().expectedNet)}
              tone={economics().expectedNet >= 0 ? "good" : "bad"}
              note={`每抽 ${formatMoney(economics().netPerTrial)}`}
            />
            <Stat
              label="回收率"
              value={formatRatio(economics().recoveryRatio)}
              tone={economics().recoveryRatio >= 1 ? "good" : "bad"}
              note="期望價值 ÷ 成本"
            />
            <Stat
              label={`平均每中一個「${targetName()}」要花`}
              value={formatMoney(economics().costPerTargetItem)}
              note="成本 ÷ 目標機率"
            />
            <Stat
              label={`「${targetName()}」要值多少才不虧`}
              value={breakEven().value}
              tone={breakEven().tone}
              note={breakEven().note}
            />
          </div>
        </div>
      </Show>

      {/* 模拟结果是一次性的，不进 GachaState：存档格式不必升版，重新整理也不该留着上次的手气。 */}
      <GachaSimulator prizes={state.prizes} targetIndex={targetIndex()} />

      {/*
        用 div 而不是 <footer>：主题的 `.post footer::before` 会给文章里每个 footer
        补一条分隔线，跟这里自己的 border-top 叠成两条。
      */}
      <div class="gct-foot">
        <button class="gct-btn" type="button" onClick={reset}>
          清除並回到預設值
        </button>
      </div>

      <Modal
        title="AI 填表／匯入 JSON"
        ref={(element) => {
          aiDialog = element;
        }}
      >
        {/*
          中文长句一律写成字串常值：JSX 文字折行时换行会变成一个空白，
          格式化工具在中文中间断行，画面上就会多出一个怪异的空格。
        */}
        <p class="gct-modal-text">
          {"官方的機率公告通常是一大張表，手打又慢又容易抄錯。把整理的工作交給 AI："}
        </p>
        <ol class="gct-steps">
          <li>{"按下面的「複製提示詞」。"}</li>
          <li>{"把提示詞連同官方的機率公告（文字或截圖都可以）一起貼給任何一個 AI。"}</li>
          <li>
            {
              "AI 會把 JSON 放在程式碼框裡，按程式碼框右上角的複製，貼到下面的框裡按「匯入」。整段回覆直接貼過來也可以，前後的說明文字和程式碼框會自動剝掉。"
            }
          </li>
        </ol>
        <div class="gct-btn-row">
          <button
            type="button"
            class="gct-btn"
            data-variant="primary"
            onClick={() => copy("prompt")}
          >
            {copied() === "prompt" ? "已複製 ✓" : "複製提示詞"}
          </button>
          <button type="button" class="gct-btn" onClick={() => copy("json")}>
            {copied() === "json" ? "已複製 ✓" : "複製目前的獎品表"}
          </button>
        </div>
        <p class="gct-modal-hint">
          {
            "「複製目前的獎品表」輸出的是同一份 JSON 格式：可以把現在這張表丟回去請 AI 接著改（例如補上每一列的價值），改完一樣貼回下面的框。"
          }
        </p>

        <p class="gct-modal-text">
          {"匯入會"}
          <strong>整張覆蓋</strong>
          {"現在的獎品表；JSON 裡有寫目標列與單抽成本的話也會一起帶入。"}
        </p>
        <textarea
          class="gct-textarea"
          rows="8"
          spellcheck={false}
          aria-label="貼上獎品表 JSON"
          placeholder={
            '{\n  "prizes": [\n    { "name": "SSR 角色", "probabilityPercent": 0.6, "value": 3000 }\n  ],\n  "targetPrizeIndex": 0,\n  "costPerTrial": 60\n}'
          }
          value={importText()}
          onInput={(event) => {
            setImportText(event.currentTarget.value);
            setImportError("");
          }}
        />
        <Show when={importError()}>
          {(message) => (
            <p class="gct-status gct-appear" data-tone="error">
              {message()}
            </p>
          )}
        </Show>
        <div class="gct-btn-row">
          <button
            type="button"
            class="gct-btn"
            disabled={importText().trim() === ""}
            onClick={applyImport}
          >
            匯入
          </button>
        </div>
        {/*
          格式规则是出错时才需要看的东西，预设收起来只留标题，免得把汇入框挤到弹窗下面。
          用原生 <details>：键盘操作与 aria-expanded 浏览器都做好了。
        */}
        <details class="gct-fold">
          <summary>匯入規則</summary>
          <div class="gct-fold-body">
            <p class="gct-modal-hint">
              {"機率欄位只認 "}
              <code>probabilityPercent</code>
              {" 與 "}
              <code>percent</code>
              {"，不收裸的 "}
              <code>probability</code>
              {
                "：0.6 到底是 0.6% 還是 60%，只有欄位名說得清楚，猜錯會讓整頁數字差一百倍而且錯得很安靜，所以缺了就直接報錯。"
              }
            </p>
            <p class="gct-modal-hint">
              {`公告超過 ${MAX_PRIZES} 個獎品時，同一級、單個機率相同的獎品可以合成一列並加上 `}
              <code>count</code>
              {
                "：機率照抄單個的，工具會自己乘上個數，名稱後面也會補上「×個數」。這樣合併不會改變期望值，只是不能再單獨把其中一個設成目標。"
              }
            </p>
            <p class="gct-modal-hint">
              {`其他不合格的地方會修正後照收，並在獎品表下方告訴你動了什麼：機率超出 0–100 會被夾住、超過 ${MAX_PRIZES} 列會被截掉、機率總和超過 100% 會跳警告。`}
            </p>
          </div>
        </details>
      </Modal>
    </section>
  );
}
