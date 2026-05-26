# Web Automation Builder

一个最小可用的 Chrome Manifest V3 插件，用来在当前网页执行简单自动化脚本。

## 已支持能力

- `wait`: 等待指定毫秒数
- `click`: 按 CSS 选择器点击元素
- `type`: 向 `input` 或 `textarea` 输入文本
- `waitFor`: 等待某个元素出现
- `ifExists`: 按元素是否存在执行条件分支
- `log`: 写入运行日志

## 项目结构

- `manifest.json`: Chrome 插件配置
- `popup.html` / `popup.css` / `popup.js`: 插件弹窗界面
- `content.js`: 注入网页的脚本执行器

## 本地加载

1. 打开 Chrome
2. 进入 `chrome://extensions/`
3. 打开右上角的开发者模式
4. 点击“加载已解压的扩展程序”
5. 选择目录 `F:\Code\chrome-web-automation-extension`

## 示例脚本

```json
{
  "steps": [
    { "action": "wait", "ms": 1000 },
    {
      "action": "ifExists",
      "selector": "button.accept, .accept-btn",
      "then": [
        { "action": "click", "selector": "button.accept, .accept-btn" },
        { "action": "wait", "ms": 800 }
      ],
      "else": [
        { "action": "log", "message": "没有找到接受按钮，继续执行。" }
      ]
    },
    {
      "action": "type",
      "selector": "input[type='text']",
      "text": "Hello from extension",
      "clear": true
    },
    { "action": "waitFor", "selector": "button[type='submit']", "timeout": 5000 },
    { "action": "click", "selector": "button[type='submit']" }
  ]
}
```

## 下一步建议

如果你要把它继续做强，可以继续加这些能力：

- `ifTextContains`
- `loop`
- `extractText`
- `openUrl`
- `pressKey`
- 可视化流程编辑器
- 多脚本模板管理
