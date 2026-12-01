# BUAA CO Syntax

面向北航计算机组成实验的 Windows x64 VS Code 扩展，提供离线 Verilog 语法检查、补全、格式化和拓展指令改动标记。

## 安装

[VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=LCYing.p4-offline-syntax) 当前为私有条目，已获授权的账号可以访问。

需要离线安装时，可以下载仓库中的 [1.3.0 离线安装包](buaa-co-syntax-1.3.0-offline.zip)，解压后运行 `install.cmd`。也可以在 VS Code 中执行“扩展：从 VSIX 安装”，选择包内的 `buaa-co-syntax-1.3.0.vsix`，然后重载窗口。

包内包含 Icarus，运行扩展无需单独安装 Node.js、Python、Java 或 Icarus。支持 Windows 10/11 x64，已在 VS Code 1.75.1 和 1.148.0 中验证。

## 拓展指令模式

- 点击状态栏“拓展模式”按钮，或在 Verilog/SystemVerilog 编辑区按 `Ctrl+Alt+Shift+I`。
- 新增和修改行共用行号旁的蓝色竖条，删除以相邻行的三角标记表示。空行、换行符差异和纯行首缩进不计入改动。
- 关闭模式期间继续跟踪相对基线的改动。状态栏“改动文件”可跳转到改动块或打开原版对照。
- 插件首次识别工程时，以磁盘上的已保存文件建立该工程的基线。已经修改过代码时，运行“BUAA CO Syntax: 选择原版工程作为基线”。
- 保存文件时进行语法检查。正文继续使用 VS Code 的查找命中高亮。

每份题目工程应单独打开为工作区文件夹。更多功能见 [扩展说明](extension/README.md) 和 [安装说明](offline-kit/安装说明.md)。

## 构建与测试

需要 Python 3.10+。先解压离线安装包，用包内 VSIX 提供对应版本的工具链。

```powershell
python build.py --toolchain-vsix C:/path/to/buaa-co-syntax-1.3.0.vsix
```

生成的 VSIX、安装脚本和设置模板位于 `offline-kit`。运行源码测试还需要 Node.js。构建后可执行下列命令。

```powershell
node tests/line-changes-test.js
node tests/completion-test.js
node tests/diagnostics-test.js
node tests/formatting-test.js
node tests/engine-test.js
node tests/rules-test.js
```

`tests/run_host.py` 可使用独立的 VS Code 配置执行宿主回归。调用方式见 `python tests/run_host.py --help`。

## 许可证

扩展自身 JavaScript 和文档采用 [MIT 许可证](LICENSE.txt)。内置 Icarus 及运行库沿用各自许可证，来源、对应源码和修改说明见 [第三方说明](THIRD_PARTY_NOTICES.md)。
