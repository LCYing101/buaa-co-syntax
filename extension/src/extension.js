'use strict';
var vscode = require('vscode');
var fs = require('fs');
var os = require('os');
var path = require('path');
var engine = require('./engine');
var compilerDiagnostics = require('./diagnostics');
var project = require('./project');
var instructionMode = require('./instruction-mode');
var manifest = require('../package.json');

function activate(context) {
    require('./completion').register(vscode, context);
    require('./formatting').register(vscode, context);
    var diagnostics = vscode.languages.createDiagnosticCollection('p4-offline-syntax');
    var output = vscode.window.createOutputChannel('BUAA-CO-VerilogSyntax');
    var status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 15);
    var running = {}, timers = {}, generation = {}, ownedFiles = {};
    status.text = '$(check) 语法检查'; status.tooltip = '保存 Verilog 文件自动检查；单击检查当前工程';
    status.command = 'p4Syntax.checkProject'; status.show();
    instructionMode.register(vscode, context, output);
    context.subscriptions.push(diagnostics, output, status);

    function configuration(folder) {
        var c = vscode.workspace.getConfiguration('p4Syntax', folder.uri);
        return { enabled: c.get('enabled', true), sourceDirectories: c.get('sourceDirectories', ['src']), topModule: c.get('topModule', ''), standard: c.get('standard', '2005'), includeDirectories: c.get('includeDirectories', []), timeoutSeconds: c.get('timeoutSeconds', 15), rules: { undrivenSignals: c.get('rules.undrivenSignals', true), assignmentStyle: c.get('rules.assignmentStyle', true), duplicateCase: c.get('rules.duplicateCase', true) } };
    }
    function findFolder(document) {
        return document && document.uri.scheme === 'file' ? vscode.workspace.getWorkspaceFolder(document.uri) : undefined;
    }
    function isVerilog(document) { return document.languageId === 'verilog' || document.languageId === 'systemverilog'; }
    function selectedFolder() {
        var editor = vscode.window.activeTextEditor;
        return (editor && findFolder(editor.document)) || (vscode.workspace.workspaceFolders || [])[0];
    }
    function clearOwned(id) {
        (ownedFiles[id] || []).forEach(function (file) { diagnostics.delete(vscode.Uri.file(file)); });
        ownedFiles[id] = [];
    }
    function showFailure(folder, message, files) {
        var editor = vscode.window.activeTextEditor;
        var file = editor && findFolder(editor.document) === folder && isVerilog(editor.document) ? editor.document.uri.fsPath : (files || [])[0];
        if (file) {
            var diagnostic = new vscode.Diagnostic(new vscode.Range(0, 0, 0, 1), '检查未完成：' + message + '。请运行“BUAA-CO-VerilogSyntax: 查看语法检查日志”。', vscode.DiagnosticSeverity.Error);
            diagnostic.source = 'BUAA-CO-VerilogSyntax 工具运行'; diagnostics.set(vscode.Uri.file(file), [diagnostic]);
            ownedFiles[engine.key(folder.uri.fsPath)] = [file];
        }
        status.text = '$(alert) 语法检查未完成'; status.tooltip = message;
    }
    async function check(folder, manual) {
        if (!folder) {
            if (manual) { vscode.window.showWarningMessage('请先打开 Verilog 工程文件夹。'); }
            return { skipped: true };
        }
        var id = engine.key(folder.uri.fsPath), options = configuration(folder);
        if (!manual && !options.enabled) { return { skipped: true }; }
        clearTimeout(timers[id]);
        generation[id] = (generation[id] || 0) + 1;
        var current = generation[id];
        if (running[id]) { running[id].cancel(); }
        output.appendLine('\n[' + new Date().toLocaleTimeString() + '] ' + folder.uri.fsPath);
        output.appendLine('检查已保存的磁盘文件；不运行仿真、不修改源文件。');
        if (!options.topModule && options.rules.undrivenSignals) {
            output.appendLine('未指定 p4Syntax.topModule。若顶层输入端口出现无驱动警告，可将此项设为当前工程的顶层模块名。');
        }
        status.text = '$(sync) 正在检查 Verilog';
        var operation;
        try {
            operation = engine.compile(context.extensionPath, folder.uri.fsPath, options);
            running[id] = operation;
            var result = await operation.promise;
            if (generation[id] !== current || result.cancelled) { return { cancelled: true }; }
            delete running[id]; clearOwned(id);
            output.appendLine('编译器：' + result.executable);
            output.appendLine('工作目录：' + result.cwd);
            output.appendLine('参数：' + JSON.stringify(result.args));
            output.appendLine('退出码：' + result.code);
            if (result.stdout) { output.appendLine(result.stdout); }
            if (result.stderr) { output.appendLine(result.stderr); }
            if (result.timedOut || result.outputExceeded || (result.code !== 0 && !result.diagnostics.length)) {
                showFailure(folder, result.timedOut ? '编译超时' : result.outputExceeded ? '编译器输出过多' : compilerDiagnostics.toolFailure(result.stderr, result.code), result.files);
                if (manual) { output.show(true); }
                return { failed: true, result: result };
            }
            var groups = {}, errors = 0, warnings = 0;
            result.diagnostics.forEach(function (item) {
                var severity = item.severity === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error;
                var d = new vscode.Diagnostic(new vscode.Range(item.line, item.column, item.line, item.endColumn || item.column + 1), item.displayMessage || item.message, severity);
                d.source = item.source || 'BUAA-CO-VerilogSyntax/Icarus';
                if (item.code || item.kind) { d.code = item.code || item.kind; }
                if (item.source) { output.appendLine(item.file + ':' + (item.line + 1) + ': [' + item.code + '] ' + item.message); }
                if (item.severity === 'warning') { warnings++; } else { errors++; }
                var fileKey = engine.key(item.file);
                if (!groups[fileKey]) { groups[fileKey] = { file: item.file, items: [] }; }
                groups[fileKey].items.push(d);
            });
            Object.keys(groups).forEach(function (k) {
                diagnostics.set(vscode.Uri.file(groups[k].file), groups[k].items);
                ownedFiles[id].push(groups[k].file);
            });
            if (result.code !== 0 && errors === 0) {
                showFailure(folder, '编译失败，但未能解析错误位置（' + result.code + '）', result.files);
                if (manual) { output.show(true); }
                return { failed: true, result: result };
            }
            var text = errors + ' 错误，' + warnings + ' 警告（' + result.files.length + ' 个文件）';
            status.text = (errors ? '$(error) ' : warnings ? '$(warning) ' : '$(check) ') + '语法检查 ' + errors + '/' + warnings;
            status.tooltip = text; output.appendLine(text);
            if (manual) { vscode.window.showInformationMessage('语法检查：' + text); }
            return { errors: errors, warnings: warnings, files: result.files.length };
        } catch (error) {
            if (generation[id] !== current) { return { cancelled: true }; }
            delete running[id]; clearOwned(id);
            output.appendLine('检查失败：' + error.stack);
            showFailure(folder, error.message);
            if (manual) { output.show(true); vscode.window.showErrorMessage('语法检查失败：' + error.message); }
            return { failed: true, message: error.message };
        }
    }
    function queue(document) {
        if (!isVerilog(document)) { return; }
        var folder = findFolder(document);
        if (!folder || !configuration(folder).enabled) { return; }
        var id = engine.key(folder.uri.fsPath);
        clearTimeout(timers[id]);
        // Invalidate an older run immediately, so it cannot replace the newer result.
        generation[id] = (generation[id] || 0) + 1;
        if (running[id]) { running[id].cancel(); }
        timers[id] = setTimeout(function () { check(folder, false); }, 250);
    }
    context.subscriptions.push(vscode.workspace.onDidOpenTextDocument(queue));
    context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(queue));
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(function (event) {
        if (!event.affectsConfiguration('p4Syntax')) { return; }
        (vscode.workspace.workspaceFolders || []).forEach(function (folder) {
            var id = engine.key(folder.uri.fsPath);
            clearTimeout(timers[id]); generation[id] = (generation[id] || 0) + 1;
            if (running[id]) { running[id].cancel(); }
            clearOwned(id);
            if (configuration(folder).enabled) { check(folder, false); }
        });
    }));
    context.subscriptions.push(vscode.commands.registerCommand('p4Syntax.checkProject', function () { return check(selectedFolder(), true); }));
    context.subscriptions.push(vscode.commands.registerCommand('p4Syntax.showLog', function () { output.show(true); }));
    function applyProjectConfiguration() { return project.apply(vscode, selectedFolder(), output); }
    context.subscriptions.push(vscode.commands.registerCommand('p4Syntax.applyProjectConfiguration', applyProjectConfiguration));
    // Keep the old command ID as an alias for existing keybindings.
    context.subscriptions.push(vscode.commands.registerCommand('p4Syntax.applyP5Configuration', applyProjectConfiguration));
    function reportEnvironment(workspace) {
        var root = workspace ? workspace.uri.fsPath : null;
        var effective = workspace ? configuration(workspace) : null;
        var source = null;
        if (root) {
            try {
                var collected = engine.collectSources(root, effective.sourceDirectories);
                source = { directories: collected.directories, files: collected.files.length };
            } catch (error) { source = { error: error.message }; }
        }
        var ids = ['mshr-h.VerilogHDL', 'stone926.buaa-co-toolkit'];
        var companions = ids.map(function (id) {
            var ext = vscode.extensions.getExtension(id);
            return { id: id, installed: !!ext, version: ext ? ext.packageJSON.version : null, active: ext ? ext.isActive : false };
        });
        var verilog = vscode.workspace.getConfiguration('verilog', workspace && workspace.uri);
        var ctags = verilog.get('ctags.path');
        var dirtyVerilog = vscode.workspace.textDocuments.filter(function (doc) {
            return doc.isDirty && isVerilog(doc) && (!workspace || findFolder(doc) === workspace);
        }).length;
        return {
            extension: { id: manifest.publisher + '.' + manifest.name, version: manifest.version },
            vscode: vscode.version, hostNode: process.version, runtime: process.versions,
            platform: process.platform, architecture: process.arch, workspace: root,
            configuration: effective, source: source, unsavedVerilog: dirtyVerilog,
            companions: companions, verilogLinter: verilog.get('linting.linter', null),
            ctags: { value: ctags || null, status: ctags && ctags !== 'none' ? 'configured-not-tested' : 'optional-not-configured' },
            compiler: path.join(context.extensionPath, 'vendor', 'iverilog', 'win32-x64', 'bin', 'iverilog.exe'),
            workspaceCheck: 'not-tested-by-self-test'
        };
    }
    context.subscriptions.push(vscode.commands.registerCommand('p4Syntax.selfTest', async function () {
        var report = reportEnvironment(selectedFolder());
        var folder, file;
        output.appendLine('\n离线 Verilog 自检：' + JSON.stringify(report, null, 2));
        output.appendLine('Node 为扩展宿主运行时；本插件不依赖系统 Node.js、Python 或 Java。Ctags 为可选能力。');
        var options = { sourceDirectories: ['.'], topModule: 'test' };
        try {
            folder = fs.mkdtempSync(path.join(os.tmpdir(), 'p4-lint-'));
            file = path.join(folder, 'test.v');
            fs.writeFileSync(file, 'module test; wire a; assign a=1\'b0; endmodule\n');
            var good = await engine.compile(context.extensionPath, folder, options).promise;
            fs.writeFileSync(file, 'module test; wire a; assign a=1\'b0 endmodule\n');
            var bad = await engine.compile(context.extensionPath, folder, options).promise;
            if (good.code !== 0 || bad.code === 0 || !bad.diagnostics.length) { throw new Error(good.stderr + '\n' + bad.stderr); }
            fs.writeFileSync(file, 'module test(input clk, input a, output wire y, output reg b,q,c); wire lost; assign y=lost & a; always @(*) b <= a; always @(posedge clk) q = a; always @(*) case(a) 1\'b0:c=0; 1\'d0:c=1; default:c=a; endcase endmodule\n');
            var extra = await engine.compile(context.extensionPath, folder, options).promise;
            var codes = extra.diagnostics.map(function (d) { return d.code; });
            if (extra.code !== 0 || ['comb-nonblocking', 'seq-blocking', 'duplicate-case'].some(function (code) { return codes.indexOf(code) < 0; }) || !/no driver|undriven/i.test(extra.stderr)) { throw new Error('新增规则自检失败：' + JSON.stringify(extra.diagnostics) + extra.stderr); }
            output.appendLine('工具自检通过：合法代码、漏分号、无驱动、组合/时序赋值方式、重复 case 均已验证。');
            report.compilerCheck = 'passed';
            output.show(true);
            vscode.window.showInformationMessage('BUAA-CO-VerilogSyntax 自检通过：内置编译器和规则可用，环境与工作区配置见日志。');
            return { passed: true, environment: report };
        } catch (error) {
            report.compilerCheck = 'failed';
            output.appendLine('自检失败：' + error.stack); output.show(true);
            vscode.window.showErrorMessage('BUAA-CO-VerilogSyntax 自检失败，请查看输出日志。');
            return { passed: false, environment: report };
        } finally {
            // Only delete the two paths allocated by this command.
            if (file && fs.existsSync(file)) { fs.unlinkSync(file); }
            if (folder) { fs.rmdirSync(folder); }
        }
    }));
    context.subscriptions.push({ dispose: function () {
        Object.keys(timers).forEach(function (id) { clearTimeout(timers[id]); });
        Object.keys(running).forEach(function (id) { running[id].cancel(); });
    } });
    vscode.workspace.textDocuments.forEach(queue);
    return { checkProject: function () { return check(selectedFolder(), false); } };
}

exports.activate = activate;
exports.deactivate = function () {};
