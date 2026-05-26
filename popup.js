const workflowManager = document.getElementById("workflowManager");
const importInput = document.getElementById("importInput");
const stepsContainer = document.getElementById("stepsContainer");
const branchesContainer = document.getElementById("branchesContainer");
const runSettings = document.getElementById("runSettings");
const addActionSelect = document.getElementById("addActionSelect");
const addStepButton = document.getElementById("addStepButton");
const addBranchButton = document.getElementById("addBranchButton");
const runButton = document.getElementById("runButton");
const saveButton = document.getElementById("saveButton");
const resetButton = document.getElementById("resetButton");
const output = document.getElementById("output");
const statusBadge = document.getElementById("statusBadge");
const stepTemplate = document.getElementById("stepTemplate");
const branchTemplate = document.getElementById("branchTemplate");

const APP_STORAGE_KEY = "visualAutomationBuilderAppState";
const PICKER_KEY = "visualAutomationPendingPick";

let appState = {
  currentWorkflowId: "",
  workflows: []
};

function createId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

function createDefaultWorkflowData() {
  return {
    runConfig: { repeatMode: "once", repeatCount: 1, stepDelayMs: 0 },
    steps: [
      {
        id: createId(),
        name: "判断余额是否足够",
        collapsed: false,
        action: "ifExists",
        conditionType: "number",
        selector: ".price",
        textOperator: "contains",
        expectedText: "",
        numberOperator: ">=",
        expectedNumber: 100,
        thenAction: "branch",
        thenBranchId: "branch-success",
        thenText: "",
        thenMs: 1000,
        thenMessage: "",
        elseAction: "branch",
        elseBranchId: "branch-fallback",
        elseRetryDelay: 1000
      }
    ],
    branches: [
      {
        id: "branch-success",
        name: "余额足够",
        collapsed: false,
        steps: [
          {
            id: createId(),
            name: "点击购买",
            collapsed: false,
            action: "click",
            selector: "button.buy"
          }
        ]
      },
      {
        id: "branch-fallback",
        name: "余额不足",
        collapsed: false,
        steps: [
          {
            id: createId(),
            name: "记录提示",
            collapsed: false,
            action: "log",
            message: "余额不足，未执行购买。"
          }
        ]
      }
    ]
  };
}

function createWorkflow(name = "未命名流程", data = null) {
  return {
    id: createId(),
    name,
    updatedAt: new Date().toISOString(),
    data: normalizeWorkflowData(data || createDefaultWorkflowData())
  };
}

function createBranch() {
  return {
    id: `branch-${createId()}`,
    name: "",
    collapsed: false,
    steps: []
  };
}

function createStep(action) {
  const base = { id: createId(), name: "", collapsed: false, action };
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
        thenBranchId: "",
        thenText: "",
        thenMs: 1000,
        thenMessage: "",
        elseAction: "next",
        elseBranchId: "",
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

function normalizeBranch(branch) {
  return {
    id: branch.id || `branch-${createId()}`,
    name: branch.name || "",
    collapsed: Boolean(branch.collapsed),
    steps: Array.isArray(branch.steps) ? branch.steps.map(normalizeStep) : []
  };
}

function normalizeRunConfig(runConfig) {
  return {
    repeatMode: runConfig?.repeatMode || "once",
    repeatCount: Math.max(1, Number(runConfig?.repeatCount) || 1),
    stepDelayMs: Math.max(0, Number(runConfig?.stepDelayMs) || 0)
  };
}

function normalizeWorkflowData(data) {
  return {
    runConfig: normalizeRunConfig(data?.runConfig),
    steps: Array.isArray(data?.steps) ? data.steps.map(normalizeStep) : [],
    branches: Array.isArray(data?.branches) ? data.branches.map(normalizeBranch) : []
  };
}

function normalizeAppState(raw) {
  const workflows = Array.isArray(raw?.workflows)
    ? raw.workflows.map((workflow) => ({
        id: workflow.id || createId(),
        name: workflow.name || "未命名流程",
        updatedAt: workflow.updatedAt || new Date().toISOString(),
        data: normalizeWorkflowData(workflow.data)
      }))
    : [];

  if (!workflows.length) {
    const initial = createWorkflow("示例流程", createDefaultWorkflowData());
    return { currentWorkflowId: initial.id, workflows: [initial] };
  }

  const currentWorkflowId = workflows.some((workflow) => workflow.id === raw?.currentWorkflowId)
    ? raw.currentWorkflowId
    : workflows[0].id;

  return { currentWorkflowId, workflows };
}

function getCurrentWorkflow() {
  return appState.workflows.find((workflow) => workflow.id === appState.currentWorkflowId) || null;
}

function getCurrentData() {
  return getCurrentWorkflow()?.data || null;
}

function touchWorkflow(workflow) {
  workflow.updatedAt = new Date().toISOString();
}

function shouldDelayRerender(target) {
  return Boolean(target?.dataset?.composing === "true");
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

async function loadAppState() {
  const result = await chrome.storage.local.get([APP_STORAGE_KEY, PICKER_KEY]);
  appState = normalizeAppState(result[APP_STORAGE_KEY]);

  if (result[PICKER_KEY]) {
    await handlePickerStorage(result[PICKER_KEY], true);
  }
}

async function persistAppState() {
  await chrome.storage.local.set({ [APP_STORAGE_KEY]: appState });
}

function render() {
  renderWorkflowManager();
  renderRunSettings();

  const data = getCurrentData();
  if (!data) {
    return;
  }

  renderStepList(stepsContainer, data.steps, "main");
  renderBranches(data.branches);
}

function renderWorkflowManager() {
  const workflow = getCurrentWorkflow();
  const options = appState.workflows
    .map((item) => `<option value="${escapeAttr(item.id)}" ${item.id === appState.currentWorkflowId ? "selected" : ""}>${escapeHtml(item.name)}</option>`)
    .join("");

  workflowManager.innerHTML = `
    <div class="field">
      <label>当前流程</label>
      <select data-workflow-field="currentWorkflowId">${options}</select>
    </div>
    <div class="field">
      <label>流程名称</label>
      <input data-workflow-field="workflowName" value="${escapeAttr(workflow?.name || "")}" placeholder="请输入流程名称">
    </div>
    <div class="workflow-actions">
      <button type="button" id="newWorkflowButton" class="primary">新建流程</button>
      <button type="button" id="duplicateWorkflowButton">另存为副本</button>
      <button type="button" id="deleteWorkflowButton" class="danger">删除流程</button>
    </div>
    <div class="workflow-actions">
      <button type="button" id="importWorkflowButton">导入流程</button>
      <button type="button" id="exportWorkflowButton">导出流程</button>
    </div>
  `;
}

function renderRunSettings() {
  const data = getCurrentData();
  if (!data) {
    return;
  }

  const { repeatMode, repeatCount, stepDelayMs } = data.runConfig;
  runSettings.innerHTML = `
    <div class="field">
      <label>重复执行</label>
      <select data-run-field="repeatMode">
        <option value="once" ${repeatMode === "once" ? "selected" : ""}>只执行一次</option>
        <option value="count" ${repeatMode === "count" ? "selected" : ""}>固定次数重复</option>
        <option value="infinite" ${repeatMode === "infinite" ? "selected" : ""}>无限重复</option>
      </select>
    </div>
    <div class="field">
      <label>全局步骤延迟（毫秒）</label>
      <input type="number" min="0" step="100" data-run-field="stepDelayMs" value="${stepDelayMs}">
    </div>
    ${
      repeatMode === "count"
        ? `<div class="field">
            <label>重复次数</label>
            <input type="number" min="1" data-run-field="repeatCount" value="${repeatCount}">
          </div>`
        : ""
    }
  `;
}

function renderStepList(container, steps, scope, branchId = "") {
  if (!steps.length) {
    container.innerHTML = '<div class="empty-state">还没有步骤。</div>';
    return;
  }

  container.innerHTML = "";
  steps.forEach((step, index) => {
    const node = stepTemplate.content.firstElementChild.cloneNode(true);
    node.dataset.stepId = step.id;
    node.dataset.scope = scope;
    if (branchId) {
      node.dataset.branchId = branchId;
    }
    node.classList.toggle("collapsed", step.collapsed);
    node.querySelector(".step-index").textContent = `${scope === "main" ? "主流程" : "分支"}步骤 ${index + 1} · ${actionLabel(step.action)}`;
    node.querySelector(".step-name-input").value = step.name || "";
    node.querySelector(".toggle-collapse").textContent = step.collapsed ? "展开" : "折叠";
    node.querySelector(".fields").append(...buildStepFields(step));
    container.appendChild(node);
  });
}

function renderBranches(branches) {
  if (!branches.length) {
    branchesContainer.innerHTML = '<div class="empty-state">还没有分支。你可以先新增分支，再让条件判断跳转到它。</div>';
    return;
  }

  branchesContainer.innerHTML = "";
  branches.forEach((branch, index) => {
    const node = branchTemplate.content.firstElementChild.cloneNode(true);
    node.dataset.branchId = branch.id;
    node.classList.toggle("collapsed", branch.collapsed);
    node.querySelector(".branch-index").textContent = `分支 ${index + 1}`;
    node.querySelector(".branch-name-input").value = branch.name;
    node.querySelector(".toggle-branch-collapse").textContent = branch.collapsed ? "展开" : "折叠";
    renderStepList(node.querySelector(".branch-steps"), branch.steps, "branch", branch.id);
    branchesContainer.appendChild(node);
  });
}

function buildStepFields(step) {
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
      fields.push(branchActionGroup(step, "then", "满足条件时"));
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
  }

  return blocks;
}

function branchActionGroup(step, prefix, title) {
  const actionKey = `${prefix}Action`;
  const branchKey = `${prefix}BranchId`;
  const textKey = `${prefix}Text`;
  const msKey = `${prefix}Ms`;
  const messageKey = `${prefix}Message`;
  const action = step[actionKey];
  let extraField = "";

  if (action === "branch") {
    extraField = branchSelectField(branchKey, step[branchKey], "跳转分支");
  } else if (action === "type") {
    extraField = `<div class="field"><label>输入内容</label><input data-field="${textKey}" value="${escapeAttr(step[textKey] || "")}" placeholder="请输入内容"></div>`;
  } else if (action === "wait") {
    extraField = numberField(step, msKey, "等待时间（毫秒）", 0).outerHTML;
  } else if (action === "log") {
    extraField = textAreaField(step, messageKey, "日志内容").outerHTML;
  }

  return fieldBlock(
    title,
    `
      <div class="field">
        <label>处理方式</label>
        <select data-field="${actionKey}">
          <option value="click" ${action === "click" ? "selected" : ""}>点击条件目标</option>
          <option value="type" ${action === "type" ? "selected" : ""}>向条件目标输入文本</option>
          <option value="wait" ${action === "wait" ? "selected" : ""}>等待时间</option>
          <option value="log" ${action === "log" ? "selected" : ""}>写入日志</option>
          <option value="branch" ${action === "branch" ? "selected" : ""}>跳转到分支</option>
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
    extraField = `<div class="field"><label>重试延迟（毫秒）</label><input type="number" min="0" data-field="elseRetryDelay" value="${Number(step.elseRetryDelay ?? 1000)}"></div>`;
  } else if (action === "branch") {
    extraField = branchSelectField("elseBranchId", step.elseBranchId, "跳转分支");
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
          <option value="branch" ${action === "branch" ? "selected" : ""}>跳转到分支</option>
        </select>
      </div>
      ${extraField}
    `
  );
}

function branchSelectField(field, value, label) {
  const data = getCurrentData();
  const options = data?.branches?.length
    ? data.branches.map((branch) => `<option value="${escapeAttr(branch.id)}" ${branch.id === value ? "selected" : ""}>${escapeHtml(branch.name || branch.id)}</option>`).join("")
    : '<option value="">暂无分支</option>';

  return `<div class="field"><label>${label}</label><select data-field="${field}">${options}</select></div>`;
}

function numberField(step, field, label, min) {
  return fieldBlock(label, `<input type="number" min="${min}" data-field="${field}" value="${Number(step[field] ?? 0)}">`);
}

function textField(step, field, label) {
  return fieldBlock(label, `<input data-field="${field}" value="${escapeAttr(step[field] || "")}" placeholder="请输入内容">`);
}

function textAreaField(step, field, label) {
  return fieldBlock(label, `<textarea data-field="${field}" placeholder="请输入内容">${escapeHtml(step[field] || "")}</textarea>`);
}

function checkboxField(step, field, label) {
  return fieldBlock("选项", `<label class="checkbox"><input type="checkbox" data-field="${field}" ${step[field] ? "checked" : ""}><span>${label}</span></label>`);
}

function fieldBlock(label, innerHtml) {
  const wrapper = document.createElement("div");
  wrapper.className = "field";
  wrapper.innerHTML = `<label>${label}</label>${innerHtml}`;
  return wrapper;
}

function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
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

function findStepCollection(scope, branchId) {
  const data = getCurrentData();
  if (!data) {
    return null;
  }
  if (scope === "branch") {
    const branch = data.branches.find((item) => item.id === branchId);
    return branch?.steps || null;
  }
  return data.steps;
}

function updateWorkflowName(name, options = {}) {
  const workflow = getCurrentWorkflow();
  if (!workflow) {
    return;
  }
  workflow.name = name || "未命名流程";
  touchWorkflow(workflow);
  void persistAppState();
  if (options.render !== false) {
    render();
  }
}

function switchWorkflow(id) {
  if (appState.workflows.some((workflow) => workflow.id === id)) {
    appState.currentWorkflowId = id;
    void persistAppState();
    render();
    setStatus("空闲", "idle");
    setOutput("已切换流程。");
  }
}

function addWorkflow() {
  const workflow = createWorkflow(`流程 ${appState.workflows.length + 1}`);
  appState.workflows.push(workflow);
  appState.currentWorkflowId = workflow.id;
  void persistAppState();
  render();
  setStatus("已保存", "success");
  setOutput("已新建流程。");
}

function duplicateWorkflow() {
  const current = getCurrentWorkflow();
  if (!current) {
    return;
  }
  const workflow = createWorkflow(`${current.name}-副本`, structuredClone(current.data));
  appState.workflows.push(workflow);
  appState.currentWorkflowId = workflow.id;
  void persistAppState();
  render();
  setStatus("已保存", "success");
  setOutput("已创建流程副本。");
}

function deleteWorkflow() {
  if (appState.workflows.length <= 1) {
    setStatus("错误", "error");
    setOutput("至少需要保留一个流程。");
    return;
  }
  appState.workflows = appState.workflows.filter((workflow) => workflow.id !== appState.currentWorkflowId);
  appState.currentWorkflowId = appState.workflows[0].id;
  void persistAppState();
  render();
  setStatus("已保存", "success");
  setOutput("已删除当前流程。");
}

function updateStep(scope, branchId, stepId, field, value, options = {}) {
  const steps = findStepCollection(scope, branchId);
  const step = steps?.find((item) => item.id === stepId);
  const workflow = getCurrentWorkflow();
  if (!step || !workflow) {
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

  touchWorkflow(workflow);
  void persistAppState();
  if (options.render !== false) {
    render();
  }
}

function updateRunConfig(field, value) {
  const data = getCurrentData();
  const workflow = getCurrentWorkflow();
  if (!data || !workflow) {
    return;
  }
  if (field === "repeatCount") {
    data.runConfig[field] = Math.max(1, Number(value) || 1);
  } else if (field === "stepDelayMs") {
    data.runConfig[field] = Math.max(0, Number(value) || 0);
  } else {
    data.runConfig[field] = value;
  }
  touchWorkflow(workflow);
  void persistAppState();
  render();
}

function addStepToScope(scope, action, branchId = "") {
  const steps = findStepCollection(scope, branchId);
  const workflow = getCurrentWorkflow();
  if (!steps || !workflow) {
    return;
  }
  steps.push(createStep(action));
  touchWorkflow(workflow);
  void persistAppState();
  render();
}

function moveStep(scope, branchId, stepId, direction) {
  const steps = findStepCollection(scope, branchId);
  const workflow = getCurrentWorkflow();
  const index = steps?.findIndex((item) => item.id === stepId) ?? -1;
  const targetIndex = index + direction;
  if (!steps || !workflow || index < 0 || targetIndex < 0 || targetIndex >= steps.length) {
    return;
  }
  const [item] = steps.splice(index, 1);
  steps.splice(targetIndex, 0, item);
  touchWorkflow(workflow);
  void persistAppState();
  render();
}

function deleteStep(scope, branchId, stepId) {
  const steps = findStepCollection(scope, branchId);
  const workflow = getCurrentWorkflow();
  if (!steps || !workflow) {
    return;
  }
  const index = steps.findIndex((item) => item.id === stepId);
  if (index >= 0) {
    steps.splice(index, 1);
    touchWorkflow(workflow);
    void persistAppState();
    render();
  }
}

function toggleStepCollapsed(scope, branchId, stepId) {
  const steps = findStepCollection(scope, branchId);
  const workflow = getCurrentWorkflow();
  const step = steps?.find((item) => item.id === stepId);
  if (!step || !workflow) {
    return;
  }
  step.collapsed = !step.collapsed;
  touchWorkflow(workflow);
  void persistAppState();
  render();
}

function addBranch() {
  const data = getCurrentData();
  const workflow = getCurrentWorkflow();
  if (!data || !workflow) {
    return;
  }
  data.branches.push(createBranch());
  touchWorkflow(workflow);
  void persistAppState();
  render();
}

function updateBranch(branchId, field, value, options = {}) {
  const data = getCurrentData();
  const workflow = getCurrentWorkflow();
  const branch = data?.branches.find((item) => item.id === branchId);
  if (!branch || !workflow) {
    return;
  }
  branch[field] = value;
  touchWorkflow(workflow);
  void persistAppState();
  if (options.render !== false) {
    render();
  }
}

function toggleBranchCollapsed(branchId) {
  const data = getCurrentData();
  const workflow = getCurrentWorkflow();
  const branch = data?.branches.find((item) => item.id === branchId);
  if (!branch || !workflow) {
    return;
  }
  branch.collapsed = !branch.collapsed;
  touchWorkflow(workflow);
  void persistAppState();
  render();
}

function deleteBranch(branchId) {
  const data = getCurrentData();
  const workflow = getCurrentWorkflow();
  if (!data || !workflow) {
    return;
  }
  data.branches = data.branches.filter((item) => item.id !== branchId);
  data.steps.forEach((step) => clearDeletedBranchReferences(step, branchId));
  data.branches.forEach((branch) => branch.steps.forEach((step) => clearDeletedBranchReferences(step, branchId)));
  touchWorkflow(workflow);
  void persistAppState();
  render();
}

function clearDeletedBranchReferences(step, branchId) {
  if (step.thenBranchId === branchId) {
    step.thenBranchId = "";
    step.thenAction = "log";
  }
  if (step.elseBranchId === branchId) {
    step.elseBranchId = "";
    step.elseAction = "next";
  }
}

async function startPicker(scope, branchId, stepId, field) {
  const tab = await getActiveTab();
  if (!canInspectTab(tab)) {
    throw new Error("请先打开一个普通的 http、https 或本地 file 网页，再进行元素选取。");
  }
  await ensureContentScript(tab.id);
  await chrome.storage.local.set({
    [PICKER_KEY]: { status: "pending", scope, branchId, stepId, field, tabId: tab.id }
  });
  await chrome.tabs.sendMessage(tab.id, {
    type: "START_ELEMENT_PICKER",
    payload: { scope, branchId, stepId, field }
  });
}

async function handlePickerStorage(selection, initialLoad = false) {
  if (!selection?.status) {
    return;
  }
  if (selection.status === "picked" && selection.selector) {
    updateStep(selection.scope || "main", selection.branchId || "", selection.stepId, selection.field, selection.selector);
    setStatus("已选取", "success");
    setOutput(`已选中的选择器：${selection.selector}`);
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
  const workflow = getCurrentWorkflow();
  return workflow ? structuredClone(workflow.data) : createDefaultWorkflowData();
}

function exportCurrentWorkflowPayload() {
  const workflow = getCurrentWorkflow();
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    workflow: {
      id: workflow?.id || createId(),
      name: workflow?.name || "未命名流程",
      data: serializeState()
    }
  };
}

async function exportWorkflow() {
  const workflow = getCurrentWorkflow();
  if (!workflow) {
    return;
  }
  const payload = exportCurrentWorkflowPayload();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${workflow.name || "workflow"}.json`;
  link.click();
  URL.revokeObjectURL(url);
  setStatus("已保存", "success");
  setOutput("已导出当前流程。");
}

async function importWorkflowFromFile(file) {
  const text = await file.text();
  const parsed = JSON.parse(text);
  const rawWorkflow = parsed?.workflow || parsed;
  const imported = createWorkflow(rawWorkflow?.name || file.name.replace(/\.json$/i, ""), rawWorkflow?.data || rawWorkflow);
  appState.workflows.push(imported);
  appState.currentWorkflowId = imported.id;
  await persistAppState();
  render();
  setStatus("已保存", "success");
  setOutput("已导入流程。");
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

addStepButton.addEventListener("click", () => {
  addStepToScope("main", addActionSelect.value);
  setStatus("空闲", "idle");
});

addBranchButton.addEventListener("click", () => {
  addBranch();
  setStatus("空闲", "idle");
});

saveButton.addEventListener("click", async () => {
  const workflow = getCurrentWorkflow();
  if (workflow) {
    touchWorkflow(workflow);
    await persistAppState();
    setStatus("已保存", "success");
    setOutput("当前流程已保存。");
  }
});

resetButton.addEventListener("click", async () => {
  const workflow = getCurrentWorkflow();
  if (!workflow) {
    return;
  }
  workflow.data = normalizeWorkflowData(createDefaultWorkflowData());
  touchWorkflow(workflow);
  await persistAppState();
  render();
  setStatus("空闲", "idle");
  setOutput("已恢复示例流程。");
});

runButton.addEventListener("click", async () => {
  try {
    await persistAppState();
    await runScript();
  } catch (error) {
    setStatus("错误", "error");
    setOutput(error.message);
  }
});

workflowManager.addEventListener("input", (event) => {
  const target = event.target;
  if (target.dataset.workflowField === "workflowName") {
    updateWorkflowName(target.value, { render: !shouldDelayRerender(target) });
  }
});

workflowManager.addEventListener("change", (event) => {
  const target = event.target;
  if (target.dataset.workflowField === "currentWorkflowId") {
    switchWorkflow(target.value);
  }
});

workflowManager.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button) {
    return;
  }

  try {
    if (button.id === "newWorkflowButton") {
      addWorkflow();
      return;
    }
    if (button.id === "duplicateWorkflowButton") {
      duplicateWorkflow();
      return;
    }
    if (button.id === "deleteWorkflowButton") {
      deleteWorkflow();
      return;
    }
    if (button.id === "importWorkflowButton") {
      importInput.click();
      return;
    }
    if (button.id === "exportWorkflowButton") {
      await exportWorkflow();
      return;
    }
  } catch (error) {
    setStatus("错误", "error");
    setOutput(error.message);
  }
});

importInput.addEventListener("change", async () => {
  const [file] = importInput.files || [];
  if (!file) {
    return;
  }

  try {
    await importWorkflowFromFile(file);
  } catch (error) {
    setStatus("错误", "error");
    setOutput(`导入失败：${error.message}`);
  } finally {
    importInput.value = "";
  }
});

runSettings.addEventListener("input", (event) => {
  const target = event.target;
  if (target.dataset.runField) {
    updateRunConfig(target.dataset.runField, target.value);
  }
});

runSettings.addEventListener("change", (event) => {
  const target = event.target;
  if (target.dataset.runField) {
    updateRunConfig(target.dataset.runField, target.value);
  }
});

document.body.addEventListener("input", (event) => {
  const target = event.target;
  const stepCard = target.closest(".step-card");
  const branchCard = target.closest(".branch-card");

  if (target.dataset.branchField && branchCard) {
    updateBranch(branchCard.dataset.branchId, target.dataset.branchField, target.value, {
      render: !shouldDelayRerender(target)
    });
    return;
  }

  if (target.dataset.field && stepCard) {
    const value = target.type === "checkbox" ? target.checked : target.value;
    updateStep(
      stepCard.dataset.scope || "main",
      stepCard.dataset.branchId || "",
      stepCard.dataset.stepId,
      target.dataset.field,
      value,
      { render: !shouldDelayRerender(target) }
    );
  }
});

document.body.addEventListener("compositionstart", (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
    event.target.dataset.composing = "true";
  }
});

document.body.addEventListener("compositionend", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
    return;
  }

  delete target.dataset.composing;

  const stepCard = target.closest(".step-card");
  const branchCard = target.closest(".branch-card");

  if (target.dataset.workflowField === "workflowName") {
    updateWorkflowName(target.value, { render: true });
    return;
  }

  if (target.dataset.branchField && branchCard) {
    updateBranch(branchCard.dataset.branchId, target.dataset.branchField, target.value, { render: true });
    return;
  }

  if (target.dataset.field && stepCard) {
    const value = target.type === "checkbox" ? target.checked : target.value;
    updateStep(
      stepCard.dataset.scope || "main",
      stepCard.dataset.branchId || "",
      stepCard.dataset.stepId,
      target.dataset.field,
      value,
      { render: true }
    );
  }
});

document.body.addEventListener("change", (event) => {
  const target = event.target;
  const stepCard = target.closest(".step-card");
  const branchCard = target.closest(".branch-card");

  if (target.dataset.branchField && branchCard) {
    updateBranch(branchCard.dataset.branchId, target.dataset.branchField, target.value);
    return;
  }

  if (target.dataset.field && stepCard) {
    updateStep(stepCard.dataset.scope || "main", stepCard.dataset.branchId || "", stepCard.dataset.stepId, target.dataset.field, target.value);
  }
});

document.body.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button) {
    return;
  }

  const stepCard = button.closest(".step-card");
  const branchCard = button.closest(".branch-card");

  try {
    if (button.classList.contains("toggle-collapse") && stepCard) {
      toggleStepCollapsed(stepCard.dataset.scope || "main", stepCard.dataset.branchId || "", stepCard.dataset.stepId);
      return;
    }
    if (button.classList.contains("move-up") && stepCard) {
      moveStep(stepCard.dataset.scope || "main", stepCard.dataset.branchId || "", stepCard.dataset.stepId, -1);
      return;
    }
    if (button.classList.contains("move-down") && stepCard) {
      moveStep(stepCard.dataset.scope || "main", stepCard.dataset.branchId || "", stepCard.dataset.stepId, 1);
      return;
    }
    if (button.classList.contains("delete-step") && stepCard) {
      deleteStep(stepCard.dataset.scope || "main", stepCard.dataset.branchId || "", stepCard.dataset.stepId);
      return;
    }
    if (button.classList.contains("picker-button") && stepCard) {
      await persistAppState();
      await startPicker(stepCard.dataset.scope || "main", stepCard.dataset.branchId || "", stepCard.dataset.stepId, button.dataset.pickField);
      setStatus("选取中", "running");
      setOutput("元素选取模式已开启。请切回网页并点击目标元素。");
      return;
    }
    if (button.classList.contains("toggle-branch-collapse") && branchCard) {
      toggleBranchCollapsed(branchCard.dataset.branchId);
      return;
    }
    if (button.classList.contains("delete-branch") && branchCard) {
      deleteBranch(branchCard.dataset.branchId);
      return;
    }
    if (button.classList.contains("add-branch-step") && branchCard) {
      const action = branchCard.querySelector(".branch-action-select").value;
      addStepToScope("branch", action, branchCard.dataset.branchId);
    }
  } catch (error) {
    setStatus("错误", "error");
    setOutput(error.message);
  }
});

chrome.storage.onChanged.addListener(async (changes, areaName) => {
  if (areaName === "local" && changes[PICKER_KEY]) {
    await handlePickerStorage(changes[PICKER_KEY].newValue);
  }
});

loadAppState().then(() => {
  render();
  setStatus("空闲", "idle");
  setOutput("准备就绪。你可以保存多个流程，并导入或导出流程。");
});
