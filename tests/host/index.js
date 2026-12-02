'use strict';
var assert = require('assert'), fs = require('fs'), path = require('path');
var vscode = require('vscode');
function delay(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
async function waitFor(predicate, label) {
    for (var i = 0; i < 100; i++) { if (predicate()) { return; } await delay(100); }
    throw new Error('Timeout: ' + label);
}
async function run() {
    var checks = [], folder = vscode.workspace.workspaceFolders[0].uri.fsPath;
    var extension = vscode.extensions.getExtension('LCYing.BUAA-CO-VerilogSyntax');
    assert(extension); await extension.activate();
    var selfTest = await vscode.commands.executeCommand('p4Syntax.selfTest'); assert.strictEqual(selfTest.passed, true);
    checks.push('embedded compiler self-test inside real extension host');
    assert.strictEqual(selfTest.environment.extension.version, extension.packageJSON.version);
    assert.strictEqual(selfTest.environment.hostNode, process.version);
    assert.strictEqual(selfTest.environment.vscode, vscode.version);
    assert.strictEqual(selfTest.environment.configuration.topModule, 'mips');
    assert.strictEqual(selfTest.environment.workspaceCheck, 'not-tested-by-self-test');
    assert(fs.existsSync(selfTest.environment.compiler));
    assert.strictEqual(selfTest.environment.compilerCheck, 'passed');
    assert.strictEqual(selfTest.environment.source.files, 2);
    await vscode.commands.executeCommand('p4Syntax.showLog');
    checks.push('environment report uses actual host versions and existing workspace configuration');
    await require('./instruction-mode').run(folder, checks, waitFor);
    var workspaceFolder = vscode.workspace.workspaceFolders[0];
    var getProjectCfg = function () { return vscode.workspace.getConfiguration('p4Syntax', workspaceFolder.uri); };
    await getProjectCfg().update('sourceDirectories', ['keep-existing'], vscode.ConfigurationTarget.Workspace);
    var project = require(path.join(extension.extensionPath, 'src', 'project.js'));
    var log = vscode.window.createOutputChannel('project configuration test');
    try {
        var declined = await project.apply(vscode, workspaceFolder, log, function () { return false; });
        assert.strictEqual(declined.outcome, 'cancelled');
        assert.strictEqual(getProjectCfg().inspect('standard').workspaceValue, undefined);
        checks.push('declining the project configuration preview leaves settings unchanged');
        var applied = await project.apply(vscode, workspaceFolder, log, function (root, plan) {
            assert.strictEqual(root, folder);
            assert.deepStrictEqual(plan.map(function (item) { return item.action; }), ['conflict', 'add']);
            return true;
        });
        assert.deepStrictEqual(applied.written, ['p4Syntax.standard']);
        assert.deepStrictEqual(getProjectCfg().get('sourceDirectories'), ['keep-existing']);
        assert.strictEqual(getProjectCfg().get('topModule'), 'mips');
        assert.strictEqual(vscode.workspace.getConfiguration('files', workspaceFolder.uri).get('encoding'), 'utf8');
        assert.strictEqual(getProjectCfg().inspect('standard').workspaceValue, '2005');
        var repeated = await vscode.commands.executeCommand('p4Syntax.applyProjectConfiguration');
        assert.strictEqual(repeated.outcome, 'no-changes');
        checks.push('project settings merge adds missing keys, preserves conflicts and is repeatable');
    } finally {
        log.dispose();
        await getProjectCfg().update('sourceDirectories', ['src'], vscode.ConfigurationTarget.Workspace);
    }

    var uri = vscode.Uri.file(path.join(folder, 'src', 'mips.v'));
    var document = await vscode.workspace.openTextDocument(uri); await vscode.window.showTextDocument(document);
    var result = await vscode.commands.executeCommand('p4Syntax.checkProject'); assert.strictEqual(result.errors, 0);
    checks.push('manual project check');
    var edit = new vscode.WorkspaceEdit(); edit.replace(uri, new vscode.Range(new vscode.Position(0, 0), document.positionAt(document.getText().length)), 'module mips; wire a; assign a=1\'b0 endmodule\n');
    await vscode.workspace.applyEdit(edit); await document.save();
    await waitFor(function () { return vscode.languages.getDiagnostics(uri).some(function (d) { return d.source === 'BUAA-CO-VerilogSyntax/Icarus' && d.severity === vscode.DiagnosticSeverity.Error; }); }, 'save diagnostics');
    checks.push('save triggers actual Problems diagnostics');
    var badInstance = 'module mips; wire b;\n  ALU u_alu (\n    .bad_port(1\'b0), .b(b)\n  );\nendmodule\n';
    edit = new vscode.WorkspaceEdit(); edit.replace(uri, new vscode.Range(new vscode.Position(0, 0), document.positionAt(document.getText().length)), badInstance);
    await vscode.workspace.applyEdit(edit); await document.save();
    await waitFor(function () {
        return vscode.languages.getDiagnostics(uri).some(function (d) {
            return d.source === 'BUAA-CO-VerilogSyntax/Icarus' && d.severity === vscode.DiagnosticSeverity.Error && d.code === 'icarus-unknown-port' &&
                d.range.start.line === 2 && document.getText(d.range) === 'bad_port' && /未知端口.*bad_port/.test(d.message);
        });
    }, 'Chinese error at the unknown port name');
    checks.push('Problems highlights the exact unknown port name with a Chinese message and error code');
    edit = new vscode.WorkspaceEdit(); edit.replace(uri, new vscode.Range(new vscode.Position(0, 0), document.positionAt(document.getText().length)), 'module mips; wire a; assign a=1\'b0; endmodule\n');
    await vscode.workspace.applyEdit(edit); await document.save();
    await waitFor(function () { return !vscode.languages.getDiagnostics(uri).some(function (d) { return d.source === 'BUAA-CO-VerilogSyntax/Icarus'; }); }, 'clear diagnostics');
    checks.push('saving corrected code removes stale errors');
    var config = vscode.workspace.getConfiguration('p4Syntax', vscode.Uri.file(folder));
    await config.update('topModule', 'missing_top', vscode.ConfigurationTarget.Workspace);
    result = await vscode.commands.executeCommand('p4Syntax.checkProject'); assert.strictEqual(result.failed, true);
    assert(vscode.languages.getDiagnostics(uri).some(function (d) { return d.source === 'BUAA-CO-VerilogSyntax 工具运行'; }));
    checks.push('compiler failure cannot silently appear as success');
    await config.update('topModule', 'mips', vscode.ConfigurationTarget.Workspace);
    result = await vscode.commands.executeCommand('p4Syntax.checkProject'); assert.strictEqual(result.errors, 0);
    assert.strictEqual(vscode.languages.getDiagnostics(uri).filter(function (d) { return d.source === 'BUAA-CO-VerilogSyntax 工具运行'; }).length, 0);
    checks.push('recovery clears tool errors');
    edit = new vscode.WorkspaceEdit();
    edit.replace(uri, new vscode.Range(new vscode.Position(0, 0), document.positionAt(document.getText().length)), "module mips(input clk,a,output reg q,r,c,output y); wire lost; assign y=lost & a; always @(*) q<=a; always @(posedge clk) r=a; always @(*) case(a) 1'b0:c=0; 1'd0:c=1; default:c=a; endcase endmodule\n");
    await vscode.workspace.applyEdit(edit); await document.save();
    await waitFor(function () {
        var d = vscode.languages.getDiagnostics(uri), codes = d.map(function (x) { return x.code; });
        return ['comb-nonblocking', 'seq-blocking', 'duplicate-case'].every(function (c) { return codes.indexOf(c) >= 0; }) && d.some(function (x) { return x.code === 'icarus-undriven' && /没有驱动/.test(x.message); });
    }, 'new rule diagnostics on save');
    assert(vscode.languages.getDiagnostics(uri).every(function (d) { return d.severity === vscode.DiagnosticSeverity.Warning; }));
    checks.push('save shows all three new rule categories as warnings with diagnostic codes');
    await config.update('rules.undrivenSignals', false, vscode.ConfigurationTarget.Workspace);
    await config.update('rules.assignmentStyle', false, vscode.ConfigurationTarget.Workspace);
    await config.update('rules.duplicateCase', false, vscode.ConfigurationTarget.Workspace);
    result = await vscode.commands.executeCommand('p4Syntax.checkProject');
    assert.strictEqual(result.errors, 0); assert.strictEqual(result.warnings, 0);
    assert.strictEqual(vscode.languages.getDiagnostics(uri).length, 0);
    checks.push('rule configuration changes remove disabled diagnostics');
    await config.update('rules.undrivenSignals', true, vscode.ConfigurationTarget.Workspace);
    await config.update('rules.assignmentStyle', true, vscode.ConfigurationTarget.Workspace);
    await config.update('rules.duplicateCase', true, vscode.ConfigurationTarget.Workspace);
    edit = new vscode.WorkspaceEdit(); edit.replace(uri, new vscode.Range(new vscode.Position(0, 0), document.positionAt(document.getText().length)), "module mips(input clk,a,output reg q,r); always @(*) q=a; always @(posedge clk) r<=a; endmodule\n");
    await vscode.workspace.applyEdit(edit); await document.save();
    result = await vscode.commands.executeCommand('p4Syntax.checkProject');
    assert.strictEqual(result.errors, 0); assert.strictEqual(result.warnings, 0);
    assert.strictEqual(vscode.languages.getDiagnostics(uri).length, 0);
    checks.push('correcting code with rules enabled clears all new warnings');
    await require('./completion').run(document, folder, checks);
    edit = new vscode.WorkspaceEdit(); edit.replace(uri,new vscode.Range(new vscode.Position(0, 0), document.positionAt(document.getText().length)),'module mips(input idx,input [3:0] a,output reg [3:0] y);reg [3:0] b[0:1];always @(*) begin b[0]=a;b[1]=1;y=b[idx];end endmodule\n');
    await vscode.workspace.applyEdit(edit); await document.save();
    result = await vscode.commands.executeCommand('p4Syntax.checkProject');
    assert.strictEqual(result.errors,0);assert.strictEqual(result.warnings,0);
    checks.push('array-wide sensitivity information does not appear as a warning');
    await require('./formatting').run(folder, checks);
    fs.writeFileSync(path.join(folder, 'host-results.json'), JSON.stringify({ passed: true, vscode: vscode.version, node: process.version, version: extension.packageJSON.version, extensionPath: extension.extensionPath, companions: selfTest.environment.companions, checks: checks }, null, 2));
    console.log('BUAA_CO_SYNTAX_HOST_PASS ' + vscode.version + ' ' + checks.length);
}
exports.run = run;
