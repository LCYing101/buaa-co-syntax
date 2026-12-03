# BUAA-CO-VerilogSyntax 发布说明

Marketplace 扩展 ID 为 `LCYing.BUAA-CO-VerilogSyntax`，平台为 `win32-x64`。使用具有 `LCYing` 发布者权限的账号发布。 [Marketplace 发布者后台](https://marketplace.visualstudio.com/manage)

## 构建

用 Python 3.10 或更新版本及 Node.js 22 或更新版本构建。命令用 Microsoft `@vscode/vsce` 生成可上传版本。首次打包需要访问 npm。

```powershell
python build.py --toolchain-vsix buaa-co-syntax-1.3.0.vsix --marketplace
```

- `dist/buaa-co-verilogsyntax-win32-x64-1.3.3.vsix` 是 Marketplace 上传文件。
- `dist/buaa-co-verilogsyntax-1.3.3-offline.zip` 是机房离线安装包。
- `offline-kit/buaa-co-verilogsyntax-1.3.3.vsix` 可直接从 VS Code 安装。`extension-sha256.json` 列出打包前各文件的 SHA-256，构建日志列出每个生成文件的 SHA-256。

用 README 中的测试命令验证源码。在 Windows x64 上用独立 VS Code 配置验证实际发布包。若机房仍用 VS Code 1.75.1，也在该版本上执行一次宿主回归。

```powershell
$CodeExe = "$env:LOCALAPPDATA\Programs\Microsoft VS Code\Code.exe"
$Vsix = "dist/buaa-co-verilogsyntax-win32-x64-1.3.3.vsix"
python tests/run_host.py clean-133 $CodeExe --vsix $Vsix
```

## 第三方对应源码

下面的命令根据工具链索引下载七个源归档，校验文件长度和 SHA-256，并加入 BUAA CO Toolkit v1.5.16 的 UTF-8 manifest 与修改脚本。

```powershell
python third-party/iverilog/bundle_sources.py
```

在 GitHub 上为这次版本创建 Release，将离线安装 ZIP 和 `dist/iverilog-corresponding-sources.zip` 一起上传。若 MSYS2 镜像缺少历史归档，可先从上游 v1.5.16 发布附件下载对应文件，再给脚本传入 `--archives-dir`。公开发布前，用未登录的浏览器验证源码附件可下载。 [对应源码索引](third-party/iverilog/CORRESPONDING_SOURCES.json) · [上游 v1.5.16 Release](https://github.com/stone926/BUAA-CO-Toolkit/releases/tag/v1.5.16)

## 上架

1. 在 `LCYing` 发布者后台，首次上架选择 **New extension → Visual Studio Code**，上传 `dist/buaa-co-verilogsyntax-win32-x64-1.3.3.vsix`。后续版本从 `BUAA-CO-VerilogSyntax` 条目的 **Update** 上传，并提高版本号。 [Marketplace 发布者后台](https://marketplace.visualstudio.com/manage)
2. 等 Marketplace 完成验证，确认条目可见性为公开。退出登录后打开扩展页，在 Windows x64 的桌面版 VS Code 中搜索 `LCYing.BUAA-CO-VerilogSyntax` 并安装。核对版本、平台和「离线检查工具自检」。 [扩展页面](https://marketplace.visualstudio.com/items?itemName=LCYing.BUAA-CO-VerilogSyntax)

[Microsoft 扩展发布文档](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)
