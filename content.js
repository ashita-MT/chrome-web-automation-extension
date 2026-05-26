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

  if (!Array.isArray(steps)) {
    throw new Error("Invalid workflow payload.");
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
      throw new Error(`${label} is not a valid object.`);
    }

    logs.push(`Start ${label}: ${step.action}`);
    await executeStep(step, logs);
  }
}

async function executeStep(step, logs) {
  switch (step.action) {
    case "wait":
      await sleep(Number(step.ms) || 0);
      logs.push(`Wait ${Number(step.ms) || 0}ms`);
      return;
    case "click":
      clickElement(requireElement(step.selector));
      logs.push(`Click ${step.selector}`);
      return;
    case "type":
      typeIntoElement(requireElement(step.selector), step.text ?? "", Boolean(step.clear));
      logs.push(`Type into ${step.selector}`);
      return;
    case "waitFor":
      await waitForSelector(step.selector, Number(step.timeout) || 5000);
      logs.push(`Wait for ${step.selector}`);
      return;
    case "ifExists": {
      const matched = Boolean(document.querySelector(step.selector));
      logs.push(`Condition ${step.selector}: ${matched ? "found" : "not found"}`);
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
      throw new Error(`Unsupported action: ${step.action}`);
  }
}

function requireElement(selector) {
  if (!selector) {
    throw new Error("Missing selector.");
  }

  const element = document.querySelector(selector);
  if (!element) {
    throw new Error(`Element not found: ${selector}`);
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
    throw new Error("Type only supports input and textarea.");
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
        reject(new Error(`Timed out waiting for: ${selector}`));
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
