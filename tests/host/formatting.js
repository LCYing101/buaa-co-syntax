'use strict';
var assert = require('assert'), fs = require('fs'), path = require('path'), vscode = require('vscode');

async function run(folder, checks) {
    var formatConfig = vscode.workspace.getConfiguration('editor');
    await formatConfig.update('defaultFormatter', 'lcying-local.p4-offline-syntax', vscode.ConfigurationTarget.Workspace);
    await formatConfig.update('autoIndent', 'full', vscode.ConfigurationTarget.Workspace);
    var file = path.join(folder, 'formatting-scratch.v');
    fs.writeFileSync(file, 'module scratch;\nalways @(*) begin\ncase (d)\n0: q = 0;\nendcase\nend\nchild u(\n.clk(clk),\n.q(q)\n);\nendmodule\n');
    var document = await vscode.workspace.openTextDocument(file);
    var editor = await vscode.window.showTextDocument(document);
    editor.options = { tabSize: 4, insertSpaces: true };
    assert.strictEqual(document.languageId, 'verilog');
    var offered = await vscode.commands.executeCommand('vscode.executeFormatDocumentProvider', document.uri, { tabSize: 4, insertSpaces: true });
    assert(offered && offered.length, 'formatter is available for Verilog');
    await vscode.commands.executeCommand('editor.action.formatDocument');
    for (var i = 0; i < 50 && document.lineAt(1).text === 'always @(*) begin'; i++) {
        await new Promise(function (resolve) { setTimeout(resolve, 100); });
    }
    assert.deepStrictEqual(document.getText().split(/\r?\n/), [
        'module scratch;', '    always @(*) begin', '        case (d)', '            0: q = 0;',
        '        endcase', '    end', '    child u(', '        .clk(clk),', '        .q(q)', '    );', 'endmodule', ''
    ]);
    checks.push('VS Code Format Document indents nested Verilog blocks and port connections');

    async function enterAt(line, col, expected, label) {
        var position = new vscode.Position(line, col);
        editor.selection = new vscode.Selection(position, position);
        await vscode.commands.executeCommand('type', { text: '\n' });
        for (var i = 0; i < 25 && editor.selection.active.character !== expected; i++) {
            await new Promise(function (resolve) { setTimeout(resolve, 80); });
        }
        assert.strictEqual(editor.selection.active.line, line + 1, label);
        assert.strictEqual(editor.selection.active.character, expected, label + ': ' + JSON.stringify(document.lineAt(line + 1).text));
    }
    await enterAt(6, document.lineAt(6).text.length, 8, 'module instance list');
    await enterAt(2, document.lineAt(2).text.length, 12, 'case body');
    await enterAt(1, document.lineAt(1).text.length, 8, 'begin block');
    checks.push('typing Enter indents begin, case, and module instances in the actual editor');
    await document.save();

    var sv = await vscode.workspace.openTextDocument({ language: 'systemverilog', content: 'module sv;\nalways_comb begin\nq = d;\nend\nendmodule' });
    var svEdits = await vscode.commands.executeCommand('vscode.executeFormatDocumentProvider', sv.uri, { tabSize: 2, insertSpaces: true });
    assert(svEdits.some(function (e) { return e.range.start.line === 2 && e.newText === '    '; }));
    checks.push('formatter is offered for SystemVerilog and honors indentation settings');
}
exports.run = run;
