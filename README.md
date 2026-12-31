# Loom · macOS 多智能体接力客户端

让 Gemini、Claude 和 Codex 在同一个项目里接手彼此的工作。你可以把需求交给一个模型起草，让另一个模型检查遗漏，确认方案后再执行。在同一个窗口查看每一步的对话、进度和结果。

例如，想为一个项目加上搜索功能，可以让起草者先列出涉及的文件和实现方案，让核对者检查空结果、中文输入和旧数据兼容性，最后把确认过的修改交给执行者。

## 本地试用

使用 macOS、Node.js 24 和 npm。首次运行需要下载 Electron。

```sh
npm ci
npm test
npm start -- --simulate
```

模拟模式适合先体验接力流程。使用真实模型时，先安装并登录所需的 Antigravity 和 Codex 客户端，再运行 `npm start`，在设置中核对可用模型和项目目录。模型可用性和费用取决于各自的账号。真实任务可读写选定项目，建议先用示例目录试跑。

## 打包与开发

运行 `npm run package:mac` 生成本地签名的应用。若未找到 Electron.app，可将 ELECTRON_DIST 指向对应版本的 Electron.app。打包需要 macOS 命令行开发工具。

- [架构说明](ARCHITECTURE.md)
- [界面设计](DESIGN.md)
- [测试用例](tests/)

本项目采用 MIT 许可。字体和图标的第三方许可见 ui 目录。
