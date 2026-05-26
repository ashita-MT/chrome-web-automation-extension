const PICKER_STORAGE_KEY = "visualAutomationPendingPick";
const PICKER_OVERLAY_ID = "__web_automation_picker_overlay__";

let pickerState = null;

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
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

  if (!Array.isArray(steps)) {
    throw new Error("脚本格式无效，需要是 steps 数组或直接传入数组。");
  }

  const logs = [];
  await executeSteps(steps, logs);

  return {
    url: window.location.href,
    title: document.title,
    completedAt: new Date().toISOString(),
    logs
  };
}

async function executeSteps(steps, logs) {
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    const label = `Step ${index + 1}`;

    if (!step || typeof step !== "object") {
      throw new Error(`${label} 不是有效对象。`);
    }

    logs.push(`开始 ${label}: ${step.action}`);
    await executeStep(step, logs);
  }
}

async function executeStep(step, logs) {
  switch (step.action) {
    case "wait":
      await sleep(Number(step.ms) || 0);
      logs.push(`等待 ${Number(step.ms) || 0}ms`);
      return;
    case "click":
      clickElement(requireElement(step.selector));
      logs.push(`点击 ${step.selector}`);
      return;
    case "type":
      typeIntoElement(requireElement(step.selector), step.text ?? "", Boolean(step.clear));
      logs.push(`输入到 ${step.selector}`);
      return;
    case "waitFor":
      await waitForSelector(step.selector, Number(step.timeout) || 5000);
      logs.push(`等待元素出现 ${step.selector}`);
      return;
    case "ifExists": {
      const matched = Boolean(document.querySelector(step.selector));
      logs.push(`条件 ${step.selector}: ${matched ? "存在" : "不存在"}`);
      if (matched && Array.isArray(step.then)) {
        await executeSteps(step.then, logs);
      }
      if (!matched && Array.isArray(step.else)) {
        await executeSteps(step.else, logs);
      }
      return;
    }
    case "log":
      logs.push(step.message || "");
      return;
    default:
      throw new Error(`不支持的 action: ${step.action}`);
  }
}

function requireElement(selector) {
  if (!selector) {
    throw new Error("缺少 selector。");
  }

  const element = document.querySelector(selector);
  if (!element) {
    throw new Error(`未找到元素: ${selector}`);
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
    throw new Error("type 仅支持 input 或 textarea。");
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
        reject(new Error(`等待超时: ${selector}`));
      }
    }, 200);
  });
}

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function startElementPicker(payload) {
  stopElementPicker();

  pickerState = {
    stepId: payload?.stepId,
    field: payload?.field,
    overlay: ensurePickerOverlay()
  };

  document.addEventListener("mousemove", handlePickerMove, true);
  document.addEventListener("click", handlePickerClick, true);
  document.addEventListener("keydown", handlePickerKeydown, true);
}

function stopElementPicker() {
  document.removeEventListener("mousemove", handlePickerMove, true);
  document.removeEventListener("click", handlePickerClick, true);
  document.removeEventListener("keydown", handlePickerKeydown, true);

  const overlay = document.getElementById(PICKER_OVERLAY_ID);
  if (overlay) {
    overlay.remove();
  }

  pickerState = null;
}

function handlePickerMove(event) {
  if (!pickerState?.overlay) {
    return;
  }

  const element = event.target instanceof Element ? event.target : null;
  if (!element || element.id === PICKER_OVERLAY_ID) {
    return;
  }

  const rect = element.getBoundingClientRect();
  Object.assign(pickerState.overlay.style, {
    display: "block",
    top: `${rect.top + window.scrollY}px`,
    left: `${rect.left + window.scrollX}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`
  });
}

async function handlePickerClick(event) {
  if (!pickerState) {
    return;
  }

  const element = event.target instanceof Element ? event.target : null;
  if (!element || element.id === PICKER_OVERLAY_ID) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();

  const selector = buildSelector(element);
  await chrome.storage.local.set({
    [PICKER_STORAGE_KEY]: {
      status: "picked",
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
    zIndex: "2147483647",
    border: "2px solid #0e8f73",
    background: "rgba(14, 143, 115, 0.14)",
    borderRadius: "8px",
    pointerEvents: "none",
    boxShadow: "0 0 0 999999px rgba(15, 23, 42, 0.08)"
  });
  document.documentElement.appendChild(overlay);
  return overlay;
}

function buildSelector(element) {
  if (element.id && isSimpleIdentifier(element.id)) {
    return `#${cssEscape(element.id)}`;
  }

  const parts = [];
  let current = element;

  while (current && current.nodeType === Node.ELEMENT_NODE && current !== document.body) {
    let selector = current.localName;
    if (!selector) {
      break;
    }

    if (current.classList.length) {
      const classNames = Array.from(current.classList)
        .filter(isSimpleIdentifier)
        .slice(0, 2);
      if (classNames.length) {
        selector += `.${classNames.map(cssEscape).join(".")}`;
      }
    }

    const siblingIndex = nthOfTypeIndex(current);
    selector += `:nth-of-type(${siblingIndex})`;
    parts.unshift(selector);

    const combined = parts.join(" > ");
    if (document.querySelectorAll(combined).length === 1) {
      return combined;
    }

    current = current.parentElement;
  }

  return parts.join(" > ");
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

function isSimpleIdentifier(value) {
  return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(value);
}

function cssEscape(value) {
  if (window.CSS?.escape) {
    return window.CSS.escape(value);
  }
  return String(value).replace(/[^A-Za-z0-9_-]/g, "\\$&");
}
