const PICKER_STORAGE_KEY = "visualAutomationPendingPick";
const PICKER_OVERLAY_ID = "__web_automation_picker_overlay__";
const PICKER_LABEL_ID = "__web_automation_picker_label__";
let pickerState = null;

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "PING_AUTOMATION_BUILDER") {
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === "RUN_AUTOMATION_SCRIPT") {
    runAutomation(message.payload)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "START_ELEMENT_PICKER") {
    startElementPicker(message.payload);
    sendResponse({ ok: true });
    return false;
  }

  return false;
});

async function runAutomation(payload) {
  const steps = Array.isArray(payload) ? payload : payload?.steps;
  const runConfig = payload?.runConfig || { repeatMode: "once", repeatCount: 1 };
  const branchMap = buildBranchMap(payload?.branches || []);

  if (!Array.isArray(steps)) {
    throw new Error("Invalid workflow payload.");
  }

  const logs = [];
  await executeWorkflowRuns(steps, logs, runConfig, branchMap);

  return {
    url: window.location.href,
    title: document.title,
    completedAt: new Date().toISOString(),
    logs
  };
}

async function executeWorkflowRuns(steps, logs, runConfig, branchMap) {
  const repeatMode = runConfig.repeatMode || "once";
  const repeatCount = Math.max(1, Number(runConfig.repeatCount) || 1);
  const stepDelayMs = Math.max(0, Number(runConfig.stepDelayMs) || 0);
  const maxRuns = repeatMode === "count" ? repeatCount : repeatMode === "infinite" ? Number.POSITIVE_INFINITY : 1;

  let runIndex = 0;
  while (runIndex < maxRuns) {
    runIndex += 1;
    logs.push(`第 ${runIndex} 轮开始。`);
    const result = await executeSteps(steps, logs, branchMap, `第 ${runIndex} 轮`, { stepDelayMs });
    logs.push(`第 ${runIndex} 轮结束。`);
    if (result?.control === "stop") {
      return result;
    }
    if (repeatMode === "once") {
      break;
    }
  }

  return { control: "continue" };
}

async function executeSteps(steps, logs, branchMap, contextLabel = "主流程", runConfig = {}) {
  const stepDelayMs = Math.max(0, Number(runConfig.stepDelayMs) || 0);
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    const label = `${contextLabel} 步骤 ${index + 1}`;

    if (!step || typeof step !== "object") {
      throw new Error(`${label} 不是有效对象。`);
    }

    if (stepDelayMs > 0) {
      logs.push(`${label} 全局延迟 ${stepDelayMs}ms。`);
      await sleep(stepDelayMs);
    }

    logs.push(`开始 ${label}：${step.action}`);
    const result = await executeStep(step, logs, branchMap, label, runConfig);

    if (result?.detail) {
      logs.push(`完成 ${label}：${result.detail}`);
    } else {
      logs.push(`完成 ${label}`);
    }

    if (result?.control === "stop") {
      markRemainingStepsSkipped(steps, index + 1, logs, contextLabel);
      logs.push("流程已停止。");
      return result;
    }
  }

  return { control: "continue" };
}

async function executeStep(step, logs, branchMap, label, runConfig = {}) {
  switch (step.action) {
    case "wait":
      await sleep(Number(step.ms) || 0);
      return { control: "continue", detail: `等待 ${Number(step.ms) || 0}ms` };
    case "click":
      clickElement(requireElement(step.selector));
      return { control: "continue", detail: `点击 ${step.selector}` };
    case "type":
      typeIntoElement(requireElement(step.selector), step.text ?? "", Boolean(step.clear));
      return { control: "continue", detail: `向 ${step.selector} 输入文本` };
    case "waitFor":
      await waitForSelector(step.selector, Number(step.timeout) || 5000);
      return { control: "continue", detail: `等待 ${step.selector} 出现` };
    case "ifExists": {
      const evaluation = evaluateCondition(step);
      const matched = evaluation.matched;
      logs.push(evaluation.logMessage);
      if (matched) {
        const result = await handleIfMatched(step, logs, branchMap, label, runConfig);
        return {
          control: result?.control || "continue",
          detail: "条件满足"
        };
      }
      if (!matched) {
        const result = await handleIfMissing(step, logs, branchMap, label, runConfig);
        return {
          control: result?.control || "continue",
          detail: "条件不满足"
        };
      }
      return { control: "continue", detail: "条件已检查" };
    }
    case "branch":
      return executeBranch(step.branchId, logs, branchMap, label, runConfig);
    case "log":
      logs.push(step.message || "");
      return { control: "continue", detail: "已写入日志" };
    default:
      throw new Error(`不支持的动作：${step.action}`);
  }
}

async function handleIfMatched(step, logs, branchMap, label, runConfig = {}) {
  if (Array.isArray(step.then)) {
    return executeSteps(step.then, logs, branchMap, `${label} Then`, runConfig);
  }

  const action = step.thenAction || "click";

  if (action === "click") {
    clickElement(requireElement(step.selector));
    logs.push("条件满足，点击条件目标。");
    return { control: "continue" };
  }

  if (action === "type") {
    typeIntoElement(requireElement(step.selector), step.thenText ?? "", Boolean(step.clear));
    logs.push("条件满足，向条件目标输入文本。");
    return { control: "continue" };
  }

  if (action === "wait") {
    const delay = Number(step.thenMs) || 0;
    logs.push(`条件满足，等待 ${delay}ms。`);
    await sleep(delay);
    return { control: "continue" };
  }

  if (action === "log") {
    logs.push(step.thenMessage || "条件满足。");
    return { control: "continue" };
  }

  if (action === "branch") {
    logs.push(`条件满足，跳转到分支 ${step.thenBranchId || "(空)"}。`);
    return executeBranch(step.thenBranchId, logs, branchMap, `${label} Then`, runConfig);
  }

  return { control: "continue" };
}

async function handleIfMissing(step, logs, branchMap, label, runConfig = {}) {
  const elseConfig = Array.isArray(step.else) ? { action: "next" } : step.else || { action: "next" };
  const action = step.elseAction || elseConfig.action || "next";

  if (action === "stop") {
    logs.push("条件不满足，停止流程。");
    return { control: "stop" };
  }

  if (action === "retry") {
    const delay = Number(step.elseRetryDelay ?? elseConfig.delay) || 1000;
    logs.push(`条件不满足，${delay}ms 后重试。`);
    await sleep(delay);
    return executeStep(step, logs, branchMap, label, runConfig);
  }

  if (action === "branch") {
    const branchId = step.elseBranchId || elseConfig.branchId;
    logs.push(`条件不满足，跳转到分支 ${branchId || "(空)"}。`);
    return executeBranch(branchId, logs, branchMap, `${label} Else`, runConfig);
  }

  logs.push("条件不满足，继续下一步。");
  return { control: "continue" };
}

function buildBranchMap(branches) {
  const branchMap = new Map();
  for (const branch of branches) {
    if (!Array.isArray(branch?.steps)) {
      continue;
    }

    const branchId = typeof branch.id === "string" ? branch.id.trim() : "";
    const branchName = typeof branch.name === "string" ? branch.name.trim() : "";

    if (branchId) {
      branchMap.set(branchId, branch.steps);
    }

    // Backward compatibility: some saved workflows may store branch names
    // instead of branch ids in condition jump fields.
    if (branchName) {
      branchMap.set(branchName, branch.steps);
    }
  }
  return branchMap;
}

async function executeBranch(branchId, logs, branchMap, label = "Branch", runConfig = {}) {
  const targetBranchKey = typeof branchId === "string" ? branchId.trim() : "";

  if (!targetBranchKey) {
    logs.push("分支跳转已跳过：分支 ID 为空。");
    return { control: "continue" };
  }

  const steps = branchMap.get(targetBranchKey);
  if (!steps) {
    logs.push(`分支跳转已跳过：未找到分支 ${targetBranchKey}。`);
    return { control: "continue" };
  }

  logs.push(`进入分支 ${targetBranchKey}。`);
  const result = await executeSteps(steps, logs, branchMap, `分支 ${targetBranchKey}`, runConfig);
  logs.push(`离开分支 ${targetBranchKey}。`);
  return {
    control: result?.control || "continue",
    detail: `${label} 跳转到分支 ${targetBranchKey}`
  };
}

function markRemainingStepsSkipped(steps, startIndex, logs, contextLabel) {
  for (let index = startIndex; index < steps.length; index += 1) {
    const step = steps[index];
    if (!step || typeof step !== "object") {
      continue;
    }
    logs.push(`跳过 ${contextLabel} 步骤 ${index + 1}：${step.action}`);
  }
}

function evaluateCondition(step) {
  const conditionType = step.conditionType || "exists";

  if (conditionType === "text") {
    return evaluateTextCondition(step);
  }

  if (conditionType === "number") {
    return evaluateNumberCondition(step);
  }

  if (!step.selector) {
    return {
      matched: false,
      logMessage: "存在性判断：选择器为空"
    };
  }

  const matched = Boolean(document.querySelector(step.selector));
  return {
    matched,
    logMessage: `存在性判断 ${step.selector}：${matched ? "满足" : "不满足"}`
  };
}

function evaluateTextCondition(step) {
  if (!step.selector) {
    return {
      matched: false,
      logMessage: "文本判断：选择器为空"
    };
  }

  const element = document.querySelector(step.selector);
  if (!element) {
    return {
      matched: false,
      logMessage: `文本判断 ${step.selector}：未找到元素`
    };
  }

  const actualText = extractElementText(element);
  const expectedText = String(step.expectedText ?? "");
  const operator = step.textOperator || "contains";
  let matched = false;

  if (operator === "equals") {
    matched = actualText === expectedText;
  } else if (operator === "notEquals") {
    matched = actualText !== expectedText;
  } else if (operator === "startsWith") {
    matched = actualText.startsWith(expectedText);
  } else if (operator === "endsWith") {
    matched = actualText.endsWith(expectedText);
  } else {
    matched = actualText.includes(expectedText);
  }

  return {
    matched,
    logMessage: `文本判断 ${step.selector}：实际“${actualText}”，比较方式“${operator}”，目标“${expectedText}”，结果${matched ? "满足" : "不满足"}`
  };
}

function evaluateNumberCondition(step) {
  if (!step.selector) {
    return {
      matched: false,
      logMessage: "数字判断：选择器为空"
    };
  }

  const element = document.querySelector(step.selector);
  if (!element) {
    return {
      matched: false,
      logMessage: `数字判断 ${step.selector}：未找到元素`
    };
  }

  const actualText = extractElementText(element);
  const actualNumber = extractFirstNumber(actualText);
  const expectedNumber = Number(step.expectedNumber) || 0;
  const operator = step.numberOperator || ">=";

  if (actualNumber === null) {
    return {
      matched: false,
      logMessage: `数字判断 ${step.selector}：在“${actualText}”中未找到数字`
    };
  }

  let matched = false;
  if (operator === ">") {
    matched = actualNumber > expectedNumber;
  } else if (operator === ">=") {
    matched = actualNumber >= expectedNumber;
  } else if (operator === "==") {
    matched = actualNumber === expectedNumber;
  } else if (operator === "<=") {
    matched = actualNumber <= expectedNumber;
  } else if (operator === "<") {
    matched = actualNumber < expectedNumber;
  }

  return {
    matched,
    logMessage: `数字判断 ${step.selector}：实际 ${actualNumber}，比较方式 ${operator}，目标 ${expectedNumber}，结果${matched ? "满足" : "不满足"}`
  };
}

function extractElementText(element) {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    return String(element.value || "").trim();
  }

  return String(element.textContent || "").trim().replace(/\s+/g, " ");
}

function extractFirstNumber(text) {
  const normalized = String(text).replace(/,/g, "");
  const match = normalized.match(/-?\d+(\.\d+)?/);
  if (!match) {
    return null;
  }

  const value = Number(match[0]);
  return Number.isFinite(value) ? value : null;
}

function requireElement(selector) {
  if (!selector) {
    throw new Error("缺少选择器。");
  }

  const element = document.querySelector(selector);
  if (!element) {
    throw new Error(`未找到元素：${selector}`);
  }

  return element;
}

function clickElement(element) {
  element.scrollIntoView({
    behavior: "smooth",
    block: "center",
    inline: "center"
  });
  element.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  element.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  element.click();
}

function typeIntoElement(element, text, clear) {
  if (!(element instanceof HTMLInputElement) && !(element instanceof HTMLTextAreaElement)) {
    throw new Error("输入动作仅支持 input 和 textarea。");
  }

  element.focus();
  if (clear) {
    element.value = "";
  }

  element.value = text;
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

function waitForSelector(selector, timeout) {
  if (!selector) {
    return Promise.reject(new Error("缺少选择器。"));
  }

  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    if (document.querySelector(selector)) {
      resolve();
      return;
    }

    const timer = window.setInterval(() => {
      if (document.querySelector(selector)) {
        window.clearInterval(timer);
        resolve();
        return;
      }

      if (Date.now() - startedAt >= timeout) {
        window.clearInterval(timer);
        reject(new Error(`等待超时：${selector}`));
      }
    }, 200);
  });
}

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function startElementPicker(payload) {
  stopElementPicker();

  const overlay = ensurePickerOverlay();
  const label = ensurePickerLabel();

  pickerState = {
    scope: payload?.scope,
    branchId: payload?.branchId,
    stepId: payload?.stepId,
    field: payload?.field,
    overlay,
    label
  };

  label.textContent = "Picker active: hover to preview, click to capture, Esc to cancel";
  overlay.style.display = "none";
  label.style.display = "block";

  document.addEventListener("mousemove", handlePickerMove, true);
  document.addEventListener("click", handlePickerClick, true);
  document.addEventListener("keydown", handlePickerKeydown, true);
}

function stopElementPicker() {
  document.removeEventListener("mousemove", handlePickerMove, true);
  document.removeEventListener("click", handlePickerClick, true);
  document.removeEventListener("keydown", handlePickerKeydown, true);

  document.getElementById(PICKER_OVERLAY_ID)?.remove();
  document.getElementById(PICKER_LABEL_ID)?.remove();

  pickerState = null;
}

function handlePickerMove(event) {
  if (!pickerState?.overlay || !pickerState?.label) {
    return;
  }

  const element = event.target instanceof Element ? event.target : null;
  if (!element || element.id === PICKER_OVERLAY_ID || element.id === PICKER_LABEL_ID) {
    return;
  }

  const rect = element.getBoundingClientRect();
  const selector = buildSelector(element);

  Object.assign(pickerState.overlay.style, {
    display: "block",
    top: `${rect.top + window.scrollY}px`,
    left: `${rect.left + window.scrollX}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`
  });

  pickerState.label.textContent = `Picking: ${selector}`;
}

async function handlePickerClick(event) {
  if (!pickerState) {
    return;
  }

  const element = event.target instanceof Element ? event.target : null;
  if (!element || element.id === PICKER_OVERLAY_ID || element.id === PICKER_LABEL_ID) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();

  const selector = buildSelector(element);

  await chrome.storage.local.set({
    [PICKER_STORAGE_KEY]: {
      status: "picked",
      scope: pickerState.scope,
      branchId: pickerState.branchId,
      stepId: pickerState.stepId,
      field: pickerState.field,
      selector,
      url: window.location.href,
      title: document.title,
      pickedAt: new Date().toISOString()
    }
  });

  stopElementPicker();
}

async function handlePickerKeydown(event) {
  if (event.key !== "Escape") {
    return;
  }

  event.preventDefault();
  await chrome.storage.local.set({
    [PICKER_STORAGE_KEY]: {
      status: "cancelled",
      cancelledAt: new Date().toISOString()
    }
  });
  stopElementPicker();
}

function ensurePickerOverlay() {
  const overlay = document.createElement("div");
  overlay.id = PICKER_OVERLAY_ID;
  Object.assign(overlay.style, {
    position: "absolute",
    zIndex: "2147483646",
    border: "2px solid #0e8f73",
    background: "rgba(14, 143, 115, 0.14)",
    borderRadius: "8px",
    pointerEvents: "none",
    boxSizing: "border-box",
    boxShadow: "0 0 0 999999px rgba(15, 23, 42, 0.08)"
  });
  document.documentElement.appendChild(overlay);
  return overlay;
}

function ensurePickerLabel() {
  const label = document.createElement("div");
  label.id = PICKER_LABEL_ID;
  Object.assign(label.style, {
    position: "fixed",
    top: "16px",
    right: "16px",
    zIndex: "2147483647",
    maxWidth: "min(520px, calc(100vw - 32px))",
    padding: "10px 12px",
    borderRadius: "12px",
    background: "rgba(15, 23, 42, 0.92)",
    color: "#f8fafc",
    font: "12px/1.4 Segoe UI, sans-serif",
    boxShadow: "0 12px 24px rgba(15, 23, 42, 0.28)",
    pointerEvents: "none"
  });
  document.documentElement.appendChild(label);
  return label;
}

function buildSelector(element) {
  if (element.id) {
    return `#${cssEscape(element.id)}`;
  }

  const attributeSelector = buildAttributeSelector(element);
  if (attributeSelector) {
    return attributeSelector;
  }

  const parts = [];
  let current = element;

  while (current && current.nodeType === Node.ELEMENT_NODE && current !== document.documentElement) {
    let selector = current.localName;
    if (!selector) {
      break;
    }

    const classNames = Array.from(current.classList).filter(Boolean).slice(0, 2);
    if (classNames.length) {
      selector += `.${classNames.map(cssEscape).join(".")}`;
    }

    const siblingIndex = nthOfTypeIndex(current);
    selector += `:nth-of-type(${siblingIndex})`;
    parts.unshift(selector);

    const combined = parts.join(" > ");
    if (isUniqueSelector(combined)) {
      return combined;
    }

    current = current.parentElement;
  }

  return parts.join(" > ");
}

function buildAttributeSelector(element) {
  const candidates = [
    ["name", element.getAttribute("name")],
    ["data-testid", element.getAttribute("data-testid")],
    ["data-test", element.getAttribute("data-test")],
    ["aria-label", element.getAttribute("aria-label")],
    ["placeholder", element.getAttribute("placeholder")]
  ];

  for (const [attr, value] of candidates) {
    if (!value) {
      continue;
    }

    const selector = `${element.localName}[${attr}="${cssEscapeAttribute(value)}"]`;
    if (isUniqueSelector(selector)) {
      return selector;
    }
  }

  return "";
}

function isUniqueSelector(selector) {
  try {
    return document.querySelectorAll(selector).length === 1;
  } catch (_error) {
    return false;
  }
}

function nthOfTypeIndex(element) {
  let index = 1;
  let sibling = element;

  while ((sibling = sibling.previousElementSibling)) {
    if (sibling.localName === element.localName) {
      index += 1;
    }
  }

  return index;
}

function cssEscape(value) {
  if (window.CSS?.escape) {
    return window.CSS.escape(value);
  }

  return String(value).replace(/[^A-Za-z0-9_-]/g, "\\$&");
}

function cssEscapeAttribute(value) {
  return String(value).replace(/["\\]/g, "\\$&");
}
