# BUAA-CO-VerilogSyntax

适用于 Windows x64 上的 Verilog 和 SystemVerilog 工程，提供离线语法检查、补全、格式化和拓展指令改动标记，可用于北航计算机组成实验。

## 安装

在 VS Code 扩展视图中搜索 `LCYing.BUAA-CO-VerilogSyntax`，或打开 [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=LCYing.BUAA-CO-VerilogSyntax) 查看安装入口。

离线安装包见 [GitHub Releases](https://github.com/LCYing101/buaa-co-syntax/releases)。解压后运行 `install.cmd`，或在 VS Code 中运行「扩展: 从 VSIX 安装…」并选择包内的 VSIX。

1.3.2 面向 Windows 10/11 x64 桌面版 VS Code 1.61 及以上版本，在受信任的本地工作区运行。包内包含 Icarus，运行扩展无需单独安装 Node.js、Python、Java 或 Icarus。

## 拓展指令模式

- 点击状态栏“拓展模式”按钮，或在 Verilog/SystemVerilog 编辑区按 `Ctrl+Alt+Shift+I`。
- 新增和修改行共用行号旁的蓝色竖条，删除以相邻行的三角标记表示。空行、换行符差异和纯行首缩进不计入改动。
- 关闭模式期间继续跟踪相对基线的改动。状态栏“改动文件”可跳转到改动块或打开原版对照。
- 插件首次识别工程时，以磁盘上的已保存文件建立该工程的基线。已经修改过代码时，运行“BUAA-CO-VerilogSyntax: 选择原版工程作为基线”。
- 保存文件时进行语法检查。正文继续使用 VS Code 的查找命中高亮。

每份 Verilog 工程应单独打开为工作区文件夹。更多功能见 [扩展说明](extension/README.md) 和 [安装说明](offline-kit/安装说明.md)。

## 构建与测试

需要 Python 3.10 或更新版本。从仓库中的 [1.3.0 离线包](buaa-co-syntax-1.3.0-offline.zip) 解压 `buaa-co-syntax-1.3.0.vsix`，再用 `--toolchain-vsix` 指定它的位置。

```powershell
python build.py --toolchain-vsix C:/path/to/buaa-co-syntax-1.3.0.vsix
```

生成的 VSIX、安装脚本和设置模板位于 `offline-kit`，离线安装 ZIP 位于 `dist`。Node.js 源码测试如下。

```powershell
node tests/line-changes-test.js
node tests/completion-test.js
node tests/formatting-test.js
```

Windows x64 下，构建后还可以运行调用内置 Icarus 的回归。

```powershell
node tests/diagnostics-test.js
node tests/engine-test.js
node tests/rules-test.js
```

`tests/run_host.py` 可使用独立的 VS Code 配置执行宿主回归。调用方式见 `python tests/run_host.py --help`。

Marketplace 打包和公开发布步骤见 [发布说明](RELEASING.md)。

## 许可证

扩展自身 JavaScript 和文档采用 [MIT 许可证](LICENSE.txt)。内置 Icarus 及运行库沿用各自许可证，来源、对应源码和修改说明见 [第三方说明](THIRD_PARTY_NOTICES.md)。
