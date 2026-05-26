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
    createStep("ifExists"),
    createStep("type"),
    createStep("waitFor"),
    createStep("click")
  ]
};

sampleState.steps[0].selector = "button.accept, .accept-btn";
sampleState.steps[0].thenAction = "click";
sampleState.steps[0].thenSelector = "button.accept, .accept-btn";
sampleState.steps[0].elseAction = "log";
sampleState.steps[0].elseMessage = "没有找到接受按钮，继续执行。";
sampleState.steps[1].selector = "input[type='text']";
sampleState.steps[1].text = "Hello from extension";
sampleState.steps[2].selector = "button[type='submit']";
sampleState.steps[2].timeout = 5000;
sampleState.steps[3].selector = "button[type='submit']";

let state = { steps: [] };

function createStep(action) {
  const id = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

  switch (action) {
    case "click":
      return { id, action, selector: "" };
    case "type":
      return { id, action, selector: "", text: "", clear: true };
    case "wait":
      return { id, action, ms: 1000 };
    case "waitFor":
      return { id, action, selector: "", timeout: 5000 };
    case "ifExists":
      return {
        id,
        action,
        selector: "",
        thenAction: "click",
        thenSelector: "",
        thenText: "",
        thenMs: 1000,
        thenMessage: "",
        elseAction: "log",
        elseSelector: "",
        elseText: "",
        elseMs: 1000,
        elseMessage: "元素不存在，跳过。"
      };
    case "log":
      return { id, action, message: "" };
    default:
      return { id, action: "log", message: "" };
  }
}

function normalizeStep(step) {
  return { ...createStep(step.action || "log"), ...step };
}

function setStatus(label, variant) {
  statusBadge.textContent = label;
  statusBadge.className = `badge ${variant}`;
}

function setOutput(value) {
  output.textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0];
}

async function loadState() {
  const result = await chrome.storage.local.get([STORAGE_KEY, PICKER_KEY]);
  const stored = result[STORAGE_KEY];
  state = stored?.steps?.length
    ? { steps: stored.steps.map(normalizeStep) }
    : structuredClone(sampleState);

  if (result[PICKER_KEY]?.selector) {
    applyPickedSelector(result[PICKER_KEY]);
    await chrome.storage.local.remove(PICKER_KEY);
  }
}

async function persistState() {
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
}

function render() {
  if (!state.steps.length) {
    stepsContainer.innerHTML = '<div class="empty-state">还没有步骤。先选择一个动作，再点“添加步骤”。</div>';
    return;
  }

  stepsContainer.innerHTML = "";

  state.steps.forEach((step, index) => {
    const node = stepTemplate.content.firstElementChild.cloneNode(true);
    node.dataset.stepId = step.id;
    node.querySelector(".step-index").textContent = `步骤 ${index + 1}`;
    node.querySelector(".action-select").value = step.action;
    node.querySelector(".fields").append(...buildFields(step));
    stepsContainer.appendChild(node);
  });
}

function buildFields(step) {
  switch (step.action) {
    case "click":
      return [selectorField(step, "selector")];
    case "type":
      return [
        selectorField(step, "selector"),
        textField(step, "text", "输入内容"),
        checkboxField(step, "clear", "输入前清空原值")
      ];
    case "wait":
      return [numberField(step, "ms", "等待时间（毫秒）", 0)];
    case "waitFor":
      return [
        selectorField(step, "selector"),
        numberField(step, "timeout", "超时时间（毫秒）", 0)
      ];
    case "ifExists":
      return [
        selectorField(step, "selector", "判断目标"),
        branchGroup(step, "then", "条件成立时"),
        branchGroup(step, "else", "条件不成立时")
      ];
    case "log":
      return [textAreaField(step, "message", "日志内容")];
    default:
      return [];
  }
}

function selectorField(step, field, label = "目标选择器") {
  return fieldBlock(
    label,
    `
      <div class="field-inline">
        <input data-field="${field}" value="${escapeAttr(step[field] || "")}" placeholder="例如：button.submit">
        <button type="button" class="picker-button" data-pick-field="${field}">网页选取</button>
      </div>
      <p class="step-tip">点击“网页选取”后，在页面中点一下目标元素即可自动填入。</p>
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
  const selectorKey = `${prefix}Selector`;
  const textKey = `${prefix}Text`;
  const msKey = `${prefix}Ms`;
  const messageKey = `${prefix}Message`;
  const action = step[actionKey];

  let extraField = "";
  if (action === "click") {
    extraField = `
      <div class="field">
        <label>分支目标选择器</label>
        <div class="field-inline">
          <input data-field="${selectorKey}" value="${escapeAttr(step[selectorKey] || "")}" placeholder="例如：button.confirm">
          <button type="button" class="picker-button" data-pick-field="${selectorKey}">网页选取</button>
        </div>
      </div>
    `;
  }
  if (action === "type") {
    extraField = `
      <div class="field">
        <label>分支目标选择器</label>
        <div class="field-inline">
          <input data-field="${selectorKey}" value="${escapeAttr(step[selectorKey] || "")}" placeholder="例如：input.search">
          <button type="button" class="picker-button" data-pick-field="${selectorKey}">网页选取</button>
        </div>
      </div>
      <div class="field">
        <label>输入内容</label>
        <input data-field="${textKey}" value="${escapeAttr(step[textKey] || "")}" placeholder="请输入内容">
      </div>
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

  return fieldBlock(
    title,
    `
      <div class="field">
        <label>执行动作</label>
        <select data-field="${actionKey}">
          <option value="click" ${action === "click" ? "selected" : ""}>点击元素</option>
          <option value="type" ${action === "type" ? "selected" : ""}>输入文本</option>
          <option value="wait" ${action === "wait" ? "selected" : ""}>等待时间</option>
          <option value="log" ${action === "log" ? "selected" : ""}>日志说明</option>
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

function updateStep(stepId, field, value) {
  const step = state.steps.find((item) => item.id === stepId);
  if (!step) {
    return;
  }

  if (field === "action") {
    const replacement = createStep(value);
    replacement.id = step.id;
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

async function startPicker(stepId, field) {
  const tab = await getActiveTab();

  if (!tab?.id) {
    throw new Error("没有找到活动标签页。");
  }

  await chrome.storage.local.set({
    [PICKER_KEY]: {
      status: "pending",
      stepId,
      field,
      tabId: tab.id
    }
  });

  await chrome.tabs.sendMessage(tab.id, {
    type: "START_ELEMENT_PICKER",
    payload: { stepId, field }
  });
}

function applyPickedSelector(selection) {
  const step = state.steps.find((item) => item.id === selection.stepId);
  if (!step || !selection.field || !selection.selector) {
    return;
  }

  step[selection.field] = selection.selector;
  persistState();
  setStatus("Picked", "success");
  setOutput(`已为步骤填入选择器：${selection.selector}`);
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
      selector: step[`${prefix}Selector`]
    };
  }
  if (action === "type") {
    return {
      action: "type",
      selector: step[`${prefix}Selector`],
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
  if (!tab?.id) {
    throw new Error("没有找到活动标签页。");
  }

  const payload = serializeState();
  setStatus("Running", "running");
  setOutput("正在发送流程到当前页面...");

  const response = await chrome.tabs.sendMessage(tab.id, {
    type: "RUN_AUTOMATION_SCRIPT",
    payload
  });

  if (!response) {
    throw new Error("页面没有返回结果，请刷新页面后重试。");
  }
  if (!response.ok) {
    throw new Error(response.error || "脚本执行失败。");
  }

  setStatus("Success", "success");
  setOutput(response.result);
}

addStepButton.addEventListener("click", async () => {
  state.steps.push(createStep(addActionSelect.value));
  await persistState();
  render();
  setStatus("Idle", "idle");
});

saveButton.addEventListener("click", async () => {
  await persistState();
  setStatus("Saved", "success");
  setOutput("可视化流程已保存到 chrome.storage.local。");
});

resetButton.addEventListener("click", async () => {
  state = structuredClone(sampleState);
  await persistState();
  render();
  setStatus("Idle", "idle");
  setOutput("已恢复示例流程。");
});

runButton.addEventListener("click", async () => {
  try {
    await persistState();
    await runScript();
  } catch (error) {
    setStatus("Error", "error");
    setOutput(error.message);
  }
});

stepsContainer.addEventListener("input", async (event) => {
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
      setStatus("Running", "running");
      setOutput("已进入网页选取模式。回到页面点击目标元素，然后重新打开插件。");
    }
  } catch (error) {
    setStatus("Error", "error");
    setOutput(error.message);
  }
});

stepsContainer.addEventListener("change", async (event) => {
  const target = event.target;
  const stepId = target.closest(".step-card")?.dataset.stepId;
  if (!stepId) {
    return;
  }

  if (target.classList.contains("action-select")) {
    updateStep(stepId, "action", target.value);
    return;
  }

  if (target.dataset.field) {
    updateStep(stepId, target.dataset.field, target.value);
  }
});

loadState().then(() => {
  render();
  setStatus("Idle", "idle");
  setOutput("准备就绪。先添加步骤，再用“网页选取”直接从页面取元素。");
});
