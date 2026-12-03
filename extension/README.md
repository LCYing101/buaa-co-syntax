# BUAA-CO-VerilogSyntax

[GitHub 仓库](https://github.com/LCYing101/buaa-co-syntax) · [提交问题](https://github.com/LCYing101/buaa-co-syntax/issues)

为 Verilog 和 SystemVerilog 工程提供离线语法检查、补全、格式化与拓展指令改动标记，可用于北航计算机组成实验。适用于 Windows 10/11 x64 上的桌面版 VS Code 1.61 及以上版本。

## 开始使用

1. 用 VS Code 打开并信任 Verilog 工程所在的本地文件夹。
2. 扩展默认递归检查 `src`，没有该目录时从工程根目录查找。可在工作区设置中修改源码目录、语言标准和顶层模块。
3. 保存 Verilog 文件或运行「BUAA-CO-VerilogSyntax: 检查 Verilog 工程」。诊断显示在编辑器和「问题」面板中。

## 1.3.3 常量补全与悬停释义

- 输入常量名前缀或按 `Ctrl+Space`，可补全当前作用域的 `parameter`、`localparam`，包括通过 `` `include `` 引入的头文件声明。源文件和已打开的头文件以编辑器中的内容为准。
- 将鼠标停在常量、信号或模块名上，或把光标放在标识符末尾并运行「显示悬停」命令。扩展先读取声明同行的注释，再检查上一行的注释。
- 识别到 P7 CPU 的相关接口和常量时，缺少注释的异常处理、CP0、定时器和访存信号可显示内置释义。

机房离线安装包见 [GitHub Releases](https://github.com/LCYing101/buaa-co-syntax/releases)。若已安装 `lcying-local.p4-offline-syntax`，请禁用旧版并重载窗口。旧基线存储可访问时，新版会自动迁移对应工程的基线。

## 1.3.0 拓展指令模式

打开 Verilog 工程文件夹。首次识别工程时，插件把磁盘上已保存的 Verilog 源文件和头文件保存为该工程的原版基线。每份工程独立记录，重载窗口后沿用原版基线。如果已经动过代码，可运行「BUAA-CO-VerilogSyntax: 选择原版工程作为基线」，选择另一份原始工程。

点状态栏的「拓展模式」按钮，或在 Verilog/SystemVerilog 编辑区按 `Ctrl+Alt+Shift+I` 开关模式。模式关闭期间也会跟踪改动，重新开启时立即显示相对原版的差异。

- 新增和修改共用行号旁的蓝色竖条。删除的代码块以三角标记邻近的代码行，整份文件删除也能从列表打开对照。
- 空行、换行符差异和纯行首缩进不计为改动。修改中的内容立即参与比较，撤销后标记随之更新。
- 点状态栏「改动文件」查看列表，可跳到改动块或打开原版对照。也可以在当前文件运行「BUAA-CO-VerilogSyntax: 对照当前文件的原版」。
- 代码正文使用 VS Code 默认查找高亮，保存文件仍触发原有语法检查。

在同一个窗口操作多份工程时，应将每份工程分别加入多根工作区，或为每份工程打开独立窗口。现有 `p4Syntax.*` 设置继续适用。格式化器 ID 为 `lcying.buaa-co-verilogsyntax`。

## 1.2.4 换行缩进与文档格式化

- 在 Verilog 和 SystemVerilog 中按 Enter，可按 `module`、`begin`、`case` 和跨行参数/端口列表自动缩进。建议保持 `editor.autoIndent` 为 `full`。本扩展默认开启这两种语言的 `editor.formatOnType`，用于校正新空行的缩进。
- `Shift+Alt+F`（Windows 默认快捷键）或「格式化文档」整理当前文档的行首缩进。使用当前编辑器的空格/Tab 设置，保留注释、换行和行内手工对齐。遇到不匹配的结束结构或无法确定的条件编译结构，不改动文档。
- 共存多个格式化器时，选「使用…格式化文档」并选择本扩展。也可将 `editor.defaultFormatter` 设为 `lcying.buaa-co-verilogsyntax`。需要保存自动整理时，再启用 `editor.formatOnSave`。

## 1.2.3 中文诊断与实例定位

- Icarus 只报告实例行时，检查器在能唯一确定位置的情况下标出命名参数、端口或连接表达式。识别常见的列表逗号错误。
- 问题面板显示中文分类与错误代码。无法分类的条目保留英文原文，输出面板始终保留 Icarus 原始输出。

## 1.2.2 工程配置与环境自检

- 工作区配置与检查命令使用 `p4Syntax.*`。
- 「BUAA-CO-VerilogSyntax: 应用工程配置」预览并补齐缺失的源码目录和语言标准设置，已有工作区设置优先。模板位于 `templates/project-settings.json`。
- 「BUAA-CO-VerilogSyntax: 离线检查工具自检」在输出面板列出实测的宿主运行时、内置 Icarus、工作区有效设置以及检测到的共存插件。自检使用独立样例，当前工程可通过工程检查命令验证。
- 若顶层输入端口出现无驱动提示，可将 `p4Syntax.topModule` 设为实际顶层模块名，并在检查日志中核对编译参数。

## 1.2.1 减少预期行为提示

关闭 Icarus 的 sensitivity-entire-array 警告：always @(*) 动态读取数组时，将所有元素纳入敏感列表属于标准规定的行为。在原有 -Wall 后明确添加 -Wno-sensitivity-entire-array，不按文本过滤其它诊断，不改变 RTL 或敏感列表。

原有语法、端口、隐式 wire、索引越界、无驱动以及自定义赋值方式/重复 case 检查仍然保留。向量整体敏感的 sensitivity-entire-vector 原本不在默认 -Wall 范围，仍不启用。

其它预期行为也可能被提示，例如时序块中有意使用阻塞临时变量、通过合法隐式声明创建 wire、参数覆盖前默认值相同的 case、模块继承另一个文件的 timescale。这些情形需要结合代码判断：赋值方式检查可通过已有规则开关关闭，其余提示暂不统一隐藏，避免漏掉拼写、连接和时序问题。

## 1.2.0 信号/参数与模块实例补全

- 在 Verilog 中输入名称前缀或按 Ctrl+Space，可提示当前模块的端口、wire/reg/logic、parameter/localparam；显示声明类型、范围及初始化表达式。
- 打开或修改编辑器中的内容无需保存即可参与补全。工程内其它模块从 sourceDirectories 收集，支持 GBK 文件；其它已打开文件的未保存改动也会更新端口和参数。
- 在模块内另起一行输入模块名（例如 ALU），选择 插件的“实例化”候选，即生成完整具名端口列表；同名信号预填，其余留空，通过 Tab 逐项填写。实例名默认 u_ALU，已有同名标识符时自动加后缀。
- 有 parameter 的模块另提供 `ALU #(...)` 候选。仅 parameter 可以覆盖，localparam 不进入覆盖列表。复杂参数默认表达式可能依赖模块内部名称，此时覆盖值留空供填写。
- 在实例连接表内输入 `.` 或按 Ctrl+Space，提示尚未连接的端口；在 `#(...)` 内提示可覆盖参数。连接表达式内部仍提示当前模块信号。
- 不在注释/字符串中提供候选；不将其它模块内部变量作为当前模块信号。不同工程分别索引；重名模块不猜测实例模板。
- 可单独设置 `p4Syntax.completion.signals` 或 `p4Syntax.completion.modules` 为 false；默认均为 true，原项目 .vscode 无需修改。

编辑补全采用轻量词法和声明分析，支持常见的 ANSI、非 ANSI 端口及分组声明。常量补全识别引号形式的头文件路径和源码中定义的条件编译符号。宏替换和其他复杂语义分析由编译器处理。同名信号预填后可保存并检查位宽与连接。

设计参考了本机缓存的 BUAA CO Toolkit 1.5.16 的当前模块符号候选、具名端口/参数去重及 inst_named 片段形式；本补全实现独立编写，不携带该插件的服务器或依赖。未加入其重命名、跳转或完整语义分析功能。

为 Windows x64 上机环境准备的保存检查插件。内置 Icarus Verilog，无需联网、npm、Python、Java、管理员权限，也不需要配置编译器路径。

打开或保存 Verilog 文件时，扩展检查该工程源码目录下的全部源文件。错误显示在编辑器和「问题」面板，状态栏显示错误和警告数量。检查过程使用独立的临时文件。

默认使用 Verilog-2005，可通过 `p4Syntax.standard` 选择其他标准。将 `p4Syntax.topModule` 留空时，由 Icarus 选择根模块。默认 `src` 目录不存在时，检查工程根目录，自动跳过 `.co`、`offline_tools`、`isim` 等目录。

命令面板：

- BUAA-CO-VerilogSyntax: 检查 Verilog 工程
- BUAA-CO-VerilogSyntax: 查看语法检查日志
- BUAA-CO-VerilogSyntax: 离线检查工具自检

修改代码后需要保存，检查的是磁盘上的内容。发生工具运行错误时会显示“检查未完成”，不会伪装成检查通过。多文件工程会报告子模块中的错误。

可继续使用已有的 Verilog 插件提供高亮与代码片段。

检查能发现编译器报告的语法、模块接口、隐式连线等问题，不能替代 ISE 综合和 testbench 仿真。Icarus 与 ISE 对语言及警告的支持可能不同，最终仍需在 ISE 编译和仿真。

## 1.1.0 新增规则（默认开启）

| 规则 | 提示内容 | 单独关闭的设置 |
| --- | --- | --- |
| 无驱动 net | 原生 Icarus 网络连通分析发现没有驱动的 net/端口 | `p4Syntax.rules.undrivenSignals: false` |
| 赋值方式 | 组合 always 中的 `<=`；posedge/negedge 时序 always 中的 `=` | `p4Syntax.rules.assignmentStyle: false` |
| 重复 case | 同一 case 中重复标号、可计算的等值常量与相同通配模式 | `p4Syntax.rules.duplicateCase: false` |

新增规则显示为警告。组合块识别 `always @(*)`、`always @*`、显式电平敏感列表、`always_comb/always_latch`；时序块识别边沿敏感列表及 `always_ff`。for 循环头中的计数器赋值、条件中的 `<=` 比较、initial 和函数/任务内的赋值不会被当成赋值风格错误。时序块中有意使用的临时变量阻塞赋值仍会提示，请人工判断。

无驱动检查通过自定义目标启用 Icarus 的 nodangle 分析。指定 `p4Syntax.topModule` 时，检查器在临时文件中为顶层输入添加外部驱动，避免误报板级或 testbench 提供的时钟、复位等信号。未指定顶层时，这类外部输入仍可能出现警告。检查不保证覆盖 reg、数组或向量的所有位以及未展开的模块。

附加规则使用内置 ivlpp 展开宏和 include，跳过未启用的 ifdef 分支，沿原文件行号报告问题。支持 GBK 中文源文件及中文路径。重复 case 在模块参数的源码默认值下分析；支持常见整数常量、参数别名、算术/位运算、拼接与重复拼接，并考虑可识别的选择器位宽和有符号扩展。无法确定表达式时保守跳过；不做完整 SystemVerilog 语义分析，不检查 casez/casex 不同掩码之间的一般重叠，也不分析函数/任务内部的 case。实例覆盖参数、生成作用域等复杂情况仍需人工核对。

升级到 1.1.0 后原项目 .vscode 无需修改；保存文件或运行项目检查即可。命令“BUAA-CO-VerilogSyntax: 离线检查工具自检”同时验证编译器和三类新规则。

扩展 JavaScript 和文档采用 MIT 许可。内置 Icarus 及运行库保留各自许可证。工具链源自 BUAA CO Toolkit 1.5.16 的 MSYS2 UCRT64 快照。发布附件也列出对应源码与校验值。 [第三方组件及对应源码](https://github.com/LCYing101/buaa-co-syntax/blob/main/THIRD_PARTY_NOTICES.md)
