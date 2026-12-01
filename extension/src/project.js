'use strict';
var fs = require('fs');
var path = require('path');
var defaults = require('../templates/project-settings.json');

function plan(config) {
    return Object.keys(defaults).map(function (key) {
        var info = config.inspect(key) || {};
        var current = info.workspaceFolderValue !== undefined ? info.workspaceFolderValue : info.workspaceValue;
        var value = defaults[key];
        return { key: key, current: current, value: value, action: current === undefined ? 'add' : JSON.stringify(current) === JSON.stringify(value) ? 'keep' : 'conflict' };
    });
}

async function apply(vscode, folder, log, confirm) {
    if (!folder) {
        vscode.window.showWarningMessage('请先打开 包含 src 的 CPU 工程文件夹。');
        return { outcome: 'no-workspace' };
    }
    var root = folder.uri.fsPath;
    var src = path.join(root, defaults['p4Syntax.sourceDirectories'][0]);
    try {
        if (!fs.statSync(src).isDirectory()) { throw new Error('src is not a directory'); }
    } catch (error) {
        vscode.window.showWarningMessage('未找到可用的源码目录：' + src + '。请先准备 src，再应用 工程配置。');
        return { outcome: 'no-source' };
    }
    var configForFolder = function () { return vscode.workspace.getConfiguration(undefined, folder.uri); };
    var changes = plan(configForFolder());
    var additions = changes.filter(function (change) { return change.action === 'add'; });
    log.appendLine('\n工程配置预览：' + root);
    changes.forEach(function (change) {
        var chosen = JSON.stringify(change.value);
        log.appendLine(change.key + ': ' + (change.action === 'add' ? '将新增 ' + chosen : change.action === 'keep' ? '已设置 ' + chosen : '保留原值 ' + JSON.stringify(change.current) + '（模板为 ' + chosen + '）'));
    });
    log.show(true);
    if (!additions.length) {
        vscode.window.showInformationMessage('没有需要补写的配置；请查看日志里的现有值。');
        return { outcome: 'no-changes', plan: changes };
    }
    var details = additions.map(function (change) { return change.key + ' = ' + JSON.stringify(change.value); }).join('\n');
    var accepted = confirm ? await confirm(root, changes) : await vscode.window.showInformationMessage(
        '为此工程补齐 ' + additions.length + ' 项 工程配置？',
        { modal: true, detail: root + '\n\n' + details + '\n\n已有设置保持原样；完整预览见输出面板。' }, '应用缺失项') === '应用缺失项';
    if (!accepted) { return { outcome: 'cancelled', plan: changes }; }
    var target = vscode.workspace.workspaceFile ? vscode.ConfigurationTarget.WorkspaceFolder : vscode.ConfigurationTarget.Workspace;
    var written = [];
    try {
        for (var i = 0; i < additions.length; i++) {
            var change = additions[i];
            var config = configForFolder();
            var now = config.inspect(change.key) || {};
            if (now.workspaceValue !== undefined || now.workspaceFolderValue !== undefined) { continue; }
            await config.update(change.key, change.value, target);
            written.push(change.key);
        }
    } catch (error) {
        log.appendLine('工程配置写入中断；已补写：' + JSON.stringify(written) + '；原因：' + error.message);
        vscode.window.showErrorMessage('工程配置写入未完成，请查看输出日志。');
        return { outcome: 'failed', plan: changes, written: written };
    }
    log.appendLine('工程配置已补写：' + JSON.stringify(written));
    vscode.window.showInformationMessage('工程配置已补写 ' + written.length + ' 项，请运行“BUAA CO Syntax: 检查 Verilog 工程”核对。');
    return { outcome: 'applied', plan: changes, written: written };
}

module.exports = { apply: apply };
