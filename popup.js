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
      conditionType: "exists",
      selector: "button.accept, .accept-btn",
      textOperator: "contains",
      expectedText: "",
      numberOperator: ">=",
      expectedNumber: 0,
      thenAction: "click",
      thenText: "",
      thenMs: 1000,
      thenMessage: "",
      elseAction: "next",
      elseRetryDelay: 1000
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
  const base = {
    id: createId(),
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
        conditionType: "exists",
        selector: "",
        textOperator: "contains",
        expectedText: "",
        numberOperator: ">=",
        expectedNumber: 0,
        thenAction: "click",
        thenText: "",
        thenMs: 1000,
        thenMessage: "",
        elseAction: "next",
        elseRetryDelay: 1000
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
  const fields = [actionField(step)];

  switch (step.action) {
    case "click":
      fields.push(selectorField(step, "selector"));
      break;
    case "type":
      fields.push(selectorField(step, "selector"));
      fields.push(textField(step, "text", "输入内容"));
      fields.push(checkboxField(step, "clear", "输入前先清空原值"));
      break;
    case "wait":
      fields.push(numberField(step, "ms", "等待时间（毫秒）", 0));
      break;
    case "waitFor":
      fields.push(selectorField(step, "selector"));
      fields.push(numberField(step, "timeout", "超时时间（毫秒）", 0));
      break;
    case "ifExists":
      fields.push(...conditionFields(step));
      fields.push(branchGroup(step, "then", "满足条件时"));
      fields.push(elseGroup(step));
      break;
    case "log":
      fields.push(textAreaField(step, "message", "日志内容"));
      break;
    default:
      break;
  }

  return fields;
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

function conditionFields(step) {
  const blocks = [
    fieldBlock(
      "判断类型",
      `
        <select data-field="conditionType">
          <option value="exists" ${step.conditionType === "exists" ? "selected" : ""}>元素是否存在</option>
          <option value="text" ${step.conditionType === "text" ? "selected" : ""}>文本比对</option>
          <option value="number" ${step.conditionType === "number" ? "selected" : ""}>数字比较</option>
        </select>
      `
    ),
    selectorField(step, "selector", "条件目标选择器")
  ];

  if (step.conditionType === "text") {
    blocks.push(
      fieldBlock(
        "文本比较方式",
        `
          <select data-field="textOperator">
            <option value="contains" ${step.textOperator === "contains" ? "selected" : ""}>包含</option>
            <option value="equals" ${step.textOperator === "equals" ? "selected" : ""}>等于</option>
            <option value="notEquals" ${step.textOperator === "notEquals" ? "selected" : ""}>不等于</option>
            <option value="startsWith" ${step.textOperator === "startsWith" ? "selected" : ""}>开头是</option>
            <option value="endsWith" ${step.textOperator === "endsWith" ? "selected" : ""}>结尾是</option>
          </select>
        `
      )
    );
    blocks.push(textField(step, "expectedText", "对比文本"));
  }

  if (step.conditionType === "number") {
    blocks.push(
      fieldBlock(
        "数字比较方式",
        `
          <select data-field="numberOperator">
            <option value=">" ${step.numberOperator === ">" ? "selected" : ""}>大于</option>
            <option value=">=" ${step.numberOperator === ">=" ? "selected" : ""}>大于等于</option>
            <option value="==" ${step.numberOperator === "==" ? "selected" : ""}>等于</option>
            <option value="<=" ${step.numberOperator === "<=" ? "selected" : ""}>小于等于</option>
            <option value="<" ${step.numberOperator === "<" ? "selected" : ""}>小于</option>
          </select>
        `
      )
    );
    blocks.push(numberField(step, "expectedNumber", "对比数字", 0));
    blocks.push(
      fieldBlock(
        "说明",
        '<p class="step-tip">会从目标元素文本中提取数字，例如“¥123.50”会提取为 123.50。</p>'
      )
    );
  }

  return blocks;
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
      <p class="step-tip">会对上面的条件目标元素执行输入。</p>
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
    extraField = '<p class="step-tip">会直接点击上面的条件目标元素。</p>';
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

function elseGroup(step) {
  const action = step.elseAction;
  let extraField = "";

  if (action === "retry") {
    extraField = `
      <div class="field">
        <label>重试延迟（毫秒）</label>
        <input type="number" min="0" data-field="elseRetryDelay" value="${Number(step.elseRetryDelay ?? 1000)}">
      </div>
      <p class="step-tip">未满足条件时，会等待这段时间后重新检查当前条件。</p>
    `;
  }

  if (action === "next") {
    extraField = '<p class="step-tip">未满足条件时，直接继续执行下一步。</p>';
  }

  if (action === "stop") {
    extraField = '<p class="step-tip">未满足条件时，立即停止整个流程。</p>';
  }

  return fieldBlock(
    "不满足条件时",
    `
      <div class="field">
        <label>处理方式</label>
        <select data-field="elseAction">
          <option value="next" ${action === "next" ? "selected" : ""}>直接进行下一步</option>
          <option value="stop" ${action === "stop" ? "selected" : ""}>停止</option>
          <option value="retry" ${action === "retry" ? "selected" : ""}>重新执行</option>
        </select>
      </div>
      ${extraField}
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

function textOperatorLabel(operator) {
  return {
    contains: "包含",
    equals: "等于",
    notEquals: "不等于",
    startsWith: "开头是",
    endsWith: "结尾是"
  }[operator] || "包含";
}

function numberOperatorLabel(operator) {
  return {
    ">": "大于",
    ">=": "大于等于",
    "==": "等于",
    "<=": "小于等于",
    "<": "小于"
  }[operator] || "大于等于";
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
    const elseLabel = {
      next: "下一步",
      stop: "停止",
      retry: `延迟 ${Number(step.elseRetryDelay) || 1000}ms 后重试`
    }[step.elseAction] || "下一步";

    if (step.conditionType === "text") {
      return `${title} · 判断 ${step.selector || "未选择元素"} 的文本${textOperatorLabel(step.textOperator)}“${step.expectedText || ""}”，未满足则${elseLabel}`;
    }
    if (step.conditionType === "number") {
      return `${title} · 判断 ${step.selector || "未选择元素"} 的数字${numberOperatorLabel(step.numberOperator)} ${Number(step.expectedNumber) || 0}，未满足则${elseLabel}`;
    }
    return `${title} · 判断 ${step.selector || "未选择元素"} 是否存在，未满足则${elseLabel}`;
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
          conditionType: step.conditionType || "exists",
          selector: step.selector,
          textOperator: step.textOperator,
          expectedText: step.expectedText,
          numberOperator: step.numberOperator,
          expectedNumber: Number(step.expectedNumber) || 0,
          then: [serializeBranch(step, "then")],
          else: serializeElse(step)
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
    return { action: "click", selector: step.selector };
  }
  if (action === "type") {
    return { action: "type", selector: step.selector, text: step[`${prefix}Text`], clear: true };
  }
  if (action === "wait") {
    return { action: "wait", ms: Number(step[`${prefix}Ms`]) || 0 };
  }
  return { action: "log", message: step[`${prefix}Message`] || "" };
}

function serializeElse(step) {
  if (step.elseAction === "retry") {
    return { action: "retry", delay: Number(step.elseRetryDelay) || 1000 };
  }
  if (step.elseAction === "stop") {
    return { action: "stop" };
  }
  return { action: "next" };
}

async function runScript() {
  const tab = await getActiveTab();
  if (!canInspectTab(tab)) {
    throw new Error("请先打开一个普通网页，再运行流程。");
  }

  await ensureContentScript(tab.id);
  setStatus("运行中", "running");
  setOutput("正在将流程发送到当前页面...");

  const response = await chrome.tabs.sendMessage(tab.id, {
    type: "RUN_AUTOMATION_SCRIPT",
    payload: serializeState()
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
