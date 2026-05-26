const stepsContainer = document.getElementById("stepsContainer");
const addActionSelect = document.getElementById("addActionSelect");
const addStepButton = document.getElementById("addStepButton");
const runButton = document.getElementById("runButton");
const saveButton = document.getElementById("saveButton");
const resetButton = document.getElementById("resetButton");
const output = document.getElementById("output");
const statusBadge = document.getElementById("statusBadge");
const stepTemplate = document.getElementById("stepTemplate");

const STORAGE_KEY = "visualAutomationBuilderState";
const PICKER_KEY = "visualAutomationPendingPick";

const sampleState = {
  steps: [
    {
      id: createId(),
      name: "处理接受按钮",
      collapsed: false,
      action: "ifExists",
      selector: "button.accept, .accept-btn",
      thenAction: "click",
      thenText: "",
      thenMs: 1000,
      thenMessage: "",
      elseAction: "log",
      elseText: "",
      elseMs: 1000,
      elseMessage: "没有找到接受按钮，继续执行。"
    },
    {
      id: createId(),
      name: "输入文本",
      collapsed: false,
      action: "type",
      selector: "input[type='text']",
      text: "Hello from extension",
      clear: true
    },
    {
      id: createId(),
      name: "等待提交按钮",
      collapsed: false,
      action: "waitFor",
      selector: "button[type='submit']",
      timeout: 5000
    },
    {
      id: createId(),
      name: "点击提交",
      collapsed: false,
      action: "click",
      selector: "button[type='submit']"
    }
  ]
};

let state = { steps: [] };

function createId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

function createStep(action) {
  const id = createId();
  const base = {
    id,
    name: "",
    collapsed: false,
    action
  };

  switch (action) {
    case "click":
      return { ...base, selector: "" };
    case "type":
      return { ...base, selector: "", text: "", clear: true };
    case "wait":
      return { ...base, ms: 1000 };
    case "waitFor":
      return { ...base, selector: "", timeout: 5000 };
    case "ifExists":
      return {
        ...base,
        selector: "",
        thenAction: "click",
        thenText: "",
        thenMs: 1000,
        thenMessage: "",
        elseAction: "log",
        elseText: "",
        elseMs: 1000,
        elseMessage: "没有找到元素，跳过。"
      };
    case "log":
      return { ...base, message: "" };
    default:
      return { ...base, action: "log", message: "" };
  }
}

function normalizeStep(step) {
  return {
    ...createStep(step.action || "log"),
    ...step,
    name: step.name || "",
    collapsed: Boolean(step.collapsed)
  };
}

function setStatus(label, variant) {
  statusBadge.textContent = label;
  statusBadge.className = `badge ${variant}`;
}

function setOutput(value) {
  output.textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function canInspectTab(tab) {
  return Boolean(tab?.id && tab.url && /^https?:|^file:/i.test(tab.url));
}

async function ensureContentScript(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "PING_AUTOMATION_BUILDER" });
  } catch (_error) {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"]
    });
  }
}

async function loadState() {
  const result = await chrome.storage.local.get([STORAGE_KEY, PICKER_KEY]);
  const stored = result[STORAGE_KEY];
  state = stored?.steps?.length
    ? { steps: stored.steps.map(normalizeStep) }
    : structuredClone(sampleState);

  if (result[PICKER_KEY]) {
    await handlePickerStorage(result[PICKER_KEY], true);
  }
}

async function persistState() {
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
}

function render() {
  if (!state.steps.length) {
    stepsContainer.innerHTML = '<div class="empty-state">还没有步骤。先选择一个动作，再添加你的第一个步骤。</div>';
    return;
  }

  stepsContainer.innerHTML = "";

  state.steps.forEach((step, index) => {
    const node = stepTemplate.content.firstElementChild.cloneNode(true);
    node.dataset.stepId = step.id;
    node.classList.toggle("collapsed", step.collapsed);
    node.querySelector(".step-index").textContent = `步骤 ${index + 1} · ${actionLabel(step.action)}`;
    node.querySelector(".step-name-input").value = step.name || "";
    node.querySelector(".step-summary").textContent = buildStepSummary(step);
    node.querySelector(".toggle-collapse").textContent = step.collapsed ? "展开" : "折叠";
    node.querySelector(".fields").append(...buildFields(step));
    stepsContainer.appendChild(node);
  });
}

function buildFields(step) {
  const common = [actionField(step)];

  switch (step.action) {
    case "click":
      return [...common, selectorField(step, "selector")];
    case "type":
      return [
        ...common,
        selectorField(step, "selector"),
        textField(step, "text", "输入内容"),
        checkboxField(step, "clear", "输入前先清空原值")
      ];
    case "wait":
      return [...common, numberField(step, "ms", "等待时间（毫秒）", 0)];
    case "waitFor":
      return [
        ...common,
        selectorField(step, "selector"),
        numberField(step, "timeout", "超时时间（毫秒）", 0)
      ];
    case "ifExists":
      return [
        ...common,
        selectorField(step, "selector", "条件目标选择器"),
        branchGroup(step, "then", "满足条件时"),
        branchGroup(step, "else", "不满足条件时")
      ];
    case "log":
      return [...common, textAreaField(step, "message", "日志内容")];
    default:
      return common;
  }
}

function actionField(step) {
  return fieldBlock(
    "步骤动作",
    `
      <select class="action-select" data-field="action">
        <option value="click" ${step.action === "click" ? "selected" : ""}>点击元素</option>
        <option value="type" ${step.action === "type" ? "selected" : ""}>输入文本</option>
        <option value="wait" ${step.action === "wait" ? "selected" : ""}>等待时间</option>
        <option value="waitFor" ${step.action === "waitFor" ? "selected" : ""}>等待元素出现</option>
        <option value="ifExists" ${step.action === "ifExists" ? "selected" : ""}>条件判断</option>
        <option value="log" ${step.action === "log" ? "selected" : ""}>日志说明</option>
      </select>
    `
  );
}

function selectorField(step, field, label = "目标选择器") {
  return fieldBlock(
    label,
    `
      <div class="field-inline">
        <input data-field="${field}" value="${escapeAttr(step[field] || "")}" placeholder="例如：button.submit">
        <button type="button" class="picker-button" data-pick-field="${field}">网页选取</button>
      </div>
      <p class="step-tip">点击“网页选取”后，切回网页并单击目标元素。</p>
    `
  );
}

function numberField(step, field, label, min) {
  return fieldBlock(
    label,
    `<input type="number" min="${min}" data-field="${field}" value="${Number(step[field] ?? 0)}">`
  );
}

function textField(step, field, label) {
  return fieldBlock(
    label,
    `<input data-field="${field}" value="${escapeAttr(step[field] || "")}" placeholder="请输入内容">`
  );
}

function textAreaField(step, field, label) {
  return fieldBlock(
    label,
    `<textarea data-field="${field}" placeholder="请输入内容">${escapeHtml(step[field] || "")}</textarea>`
  );
}

function checkboxField(step, field, label) {
  return fieldBlock(
    "选项",
    `
      <label class="checkbox">
        <input type="checkbox" data-field="${field}" ${step[field] ? "checked" : ""}>
        <span>${label}</span>
      </label>
    `
  );
}

function branchGroup(step, prefix, title) {
  const actionKey = `${prefix}Action`;
  const textKey = `${prefix}Text`;
  const msKey = `${prefix}Ms`;
  const messageKey = `${prefix}Message`;
  const action = step[actionKey];

  let extraField = "";

  if (action === "type") {
    extraField = `
      <div class="field">
        <label>输入内容</label>
        <input data-field="${textKey}" value="${escapeAttr(step[textKey] || "")}" placeholder="请输入内容">
      </div>
      <p class="step-tip">分支中的输入动作会作用在上面的条件目标元素上。</p>
    `;
  }

  if (action === "wait") {
    extraField = `
      <div class="field">
        <label>等待时间（毫秒）</label>
        <input type="number" min="0" data-field="${msKey}" value="${Number(step[msKey] ?? 1000)}">
      </div>
    `;
  }

  if (action === "log") {
    extraField = `
      <div class="field">
        <label>日志内容</label>
        <textarea data-field="${messageKey}" placeholder="请输入说明">${escapeHtml(step[messageKey] || "")}</textarea>
      </div>
    `;
  }

  if (action === "click") {
    extraField = '<p class="step-tip">分支中的点击动作会直接点击上面的条件目标元素。</p>';
  }

  return fieldBlock(
    title,
    `
      <div class="field">
        <label>分支动作</label>
        <select data-field="${actionKey}">
          <option value="click" ${action === "click" ? "selected" : ""}>点击条件目标</option>
          <option value="type" ${action === "type" ? "selected" : ""}>向条件目标输入文本</option>
          <option value="wait" ${action === "wait" ? "selected" : ""}>等待时间</option>
          <option value="log" ${action === "log" ? "selected" : ""}>写入日志</option>
        </select>
      </div>
      ${extraField}
    `
  );
}

function fieldBlock(label, innerHtml) {
  const wrapper = document.createElement("div");
  wrapper.className = "field";
  wrapper.innerHTML = `<label>${label}</label>${innerHtml}`;
  return wrapper;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeAttr(value) {
  return escapeHtml(value).replaceAll('"', "&quot;");
}

function actionLabel(action) {
  return {
    click: "点击元素",
    type: "输入文本",
    wait: "等待时间",
    waitFor: "等待元素出现",
    ifExists: "条件判断",
    log: "日志说明"
  }[action] || action;
}

function buildStepSummary(step) {
  const title = step.name || "未命名步骤";

  if (step.action === "click") {
    return `${title} · 点击 ${step.selector || "未选择元素"}`;
  }
  if (step.action === "type") {
    return `${title} · 向 ${step.selector || "未选择元素"} 输入文本`;
  }
  if (step.action === "wait") {
    return `${title} · 等待 ${Number(step.ms) || 0} 毫秒`;
  }
  if (step.action === "waitFor") {
    return `${title} · 等待 ${step.selector || "未选择元素"} 出现`;
  }
  if (step.action === "ifExists") {
    return `${title} · 判断 ${step.selector || "未选择元素"} 是否存在`;
  }
  if (step.action === "log") {
    return `${title} · ${step.message || "写入日志"}`;
  }
  return title;
}

function updateStep(stepId, field, value) {
  const step = state.steps.find((item) => item.id === stepId);
  if (!step) {
    return;
  }

  if (field === "action") {
    const replacement = createStep(value);
    replacement.id = step.id;
    replacement.name = step.name;
    replacement.collapsed = step.collapsed;
    Object.assign(step, replacement);
  } else {
    step[field] = value;
  }

  persistState();
  render();
}

function moveStep(stepId, direction) {
  const index = state.steps.findIndex((item) => item.id === stepId);
  const targetIndex = index + direction;
  if (index < 0 || targetIndex < 0 || targetIndex >= state.steps.length) {
    return;
  }

  const [item] = state.steps.splice(index, 1);
  state.steps.splice(targetIndex, 0, item);
  persistState();
  render();
}

function deleteStep(stepId) {
  state.steps = state.steps.filter((item) => item.id !== stepId);
  persistState();
  render();
}

function toggleStepCollapsed(stepId) {
  const step = state.steps.find((item) => item.id === stepId);
  if (!step) {
    return;
  }

  step.collapsed = !step.collapsed;
  persistState();
  render();
}

async function startPicker(stepId, field) {
  const tab = await getActiveTab();

  if (!canInspectTab(tab)) {
    throw new Error("请先打开一个普通的 http、https 或本地 file 网页，再进行元素选取。");
  }

  await ensureContentScript(tab.id);
  await chrome.storage.local.set({
    [PICKER_KEY]: {
      status: "pending",
      stepId,
      field,
      tabId: tab.id,
      startedAt: new Date().toISOString()
    }
  });

  await chrome.tabs.sendMessage(tab.id, {
    type: "START_ELEMENT_PICKER",
    payload: { stepId, field }
  });
}

async function handlePickerStorage(selection, initialLoad = false) {
  if (!selection?.status) {
    return;
  }

  if (selection.status === "picked" && selection.selector) {
    const step = state.steps.find((item) => item.id === selection.stepId);
    if (step && selection.field) {
      step[selection.field] = selection.selector;
      await persistState();
      render();
      setStatus("已选取", "success");
      setOutput(`已选中的选择器：${selection.selector}`);
    }
  } else if (selection.status === "cancelled") {
    setStatus("空闲", "idle");
    setOutput("已取消元素选取。");
  } else if (!initialLoad && selection.status === "pending") {
    setStatus("选取中", "running");
    setOutput("元素选取模式已开启。请切回网页并点击目标元素。");
  }

  if (selection.status !== "pending") {
    await chrome.storage.local.remove(PICKER_KEY);
  }
}

function serializeState() {
  return {
    steps: state.steps.map((step) => {
      if (step.action === "ifExists") {
        return {
          action: "ifExists",
          selector: step.selector,
          then: [serializeBranch(step, "then")],
          else: [serializeBranch(step, "else")]
        };
      }

      const base = { action: step.action };
      if ("selector" in step) {
        base.selector = step.selector;
      }
      if ("text" in step) {
        base.text = step.text;
      }
      if ("clear" in step) {
        base.clear = step.clear;
      }
      if ("ms" in step) {
        base.ms = Number(step.ms) || 0;
      }
      if ("timeout" in step) {
        base.timeout = Number(step.timeout) || 0;
      }
      if ("message" in step) {
        base.message = step.message;
      }
      return base;
    })
  };
}

function serializeBranch(step, prefix) {
  const action = step[`${prefix}Action`];

  if (action === "click") {
    return {
      action: "click",
      selector: step.selector
    };
  }

  if (action === "type") {
    return {
      action: "type",
      selector: step.selector,
      text: step[`${prefix}Text`],
      clear: true
    };
  }

  if (action === "wait") {
    return {
      action: "wait",
      ms: Number(step[`${prefix}Ms`]) || 0
    };
  }

  return {
    action: "log",
    message: step[`${prefix}Message`] || ""
  };
}

async function runScript() {
  const tab = await getActiveTab();
  if (!canInspectTab(tab)) {
    throw new Error("请先打开一个普通网页，再运行流程。");
  }

  await ensureContentScript(tab.id);

  const payload = serializeState();
  setStatus("运行中", "running");
  setOutput("正在将流程发送到当前页面...");

  const response = await chrome.tabs.sendMessage(tab.id, {
    type: "RUN_AUTOMATION_SCRIPT",
    payload
  });

  if (!response) {
    throw new Error("页面没有返回结果，请刷新网页后重试。");
  }

  if (!response.ok) {
    throw new Error(response.error || "流程执行失败。");
  }

  setStatus("成功", "success");
  setOutput(response.result);
}

addStepButton.addEventListener("click", async () => {
  state.steps.push(createStep(addActionSelect.value));
  await persistState();
  render();
  setStatus("空闲", "idle");
});

saveButton.addEventListener("click", async () => {
  await persistState();
  setStatus("已保存", "success");
  setOutput("流程已保存到 chrome.storage.local。");
});

resetButton.addEventListener("click", async () => {
  state = structuredClone(sampleState);
  await persistState();
  render();
  setStatus("空闲", "idle");
  setOutput("已恢复示例流程。");
});

runButton.addEventListener("click", async () => {
  try {
    await persistState();
    await runScript();
  } catch (error) {
    setStatus("错误", "error");
    setOutput(error.message);
  }
});

stepsContainer.addEventListener("input", (event) => {
  const target = event.target;
  const stepId = target.closest(".step-card")?.dataset.stepId;
  if (!stepId || !target.dataset.field) {
    return;
  }

  const value = target.type === "checkbox" ? target.checked : target.value;
  updateStep(stepId, target.dataset.field, value);
});

stepsContainer.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  const card = event.target.closest(".step-card");
  const stepId = card?.dataset.stepId;

  if (!button || !stepId) {
    return;
  }

  try {
    if (button.classList.contains("toggle-collapse")) {
      toggleStepCollapsed(stepId);
      return;
    }
    if (button.classList.contains("move-up")) {
      moveStep(stepId, -1);
      return;
    }
    if (button.classList.contains("move-down")) {
      moveStep(stepId, 1);
      return;
    }
    if (button.classList.contains("delete-step")) {
      deleteStep(stepId);
      return;
    }
    if (button.dataset.pickField) {
      await persistState();
      await startPicker(stepId, button.dataset.pickField);
      setStatus("选取中", "running");
      setOutput("元素选取模式已开启。请切回网页并点击目标元素。");
    }
  } catch (error) {
    setStatus("错误", "error");
    setOutput(error.message);
  }
});

stepsContainer.addEventListener("change", (event) => {
  const target = event.target;
  const stepId = target.closest(".step-card")?.dataset.stepId;
  if (!stepId || !target.dataset.field) {
    return;
  }

  if (target.dataset.field === "action") {
    updateStep(stepId, "action", target.value);
    return;
  }

  updateStep(stepId, target.dataset.field, target.value);
});

chrome.storage.onChanged.addListener(async (changes, areaName) => {
  if (areaName !== "local" || !changes[PICKER_KEY]) {
    return;
  }

  await handlePickerStorage(changes[PICKER_KEY].newValue);
});

loadState().then(() => {
  render();
  setStatus("空闲", "idle");
  setOutput("准备就绪。先添加步骤，再用“网页选取”直接获取页面元素。");
});
