'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vscode = require('vscode');

async function run(folder, checks, waitFor) {
    var uri = vscode.Uri.file(path.join(folder, 'src', 'mips.v'));
    var document = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(document);
    var original = document.getText();
    var toggle = 'p4Syntax.toggleInstructionMode';
    assert.strictEqual(await vscode.commands.executeCommand(toggle), true);
    assert.strictEqual(await vscode.commands.executeCommand(toggle), false);
    var edit = new vscode.WorkspaceEdit();
    edit.insert(uri, new vscode.Position(0, 0), '\n// mips test edit while closed\n');
    assert(await vscode.workspace.applyEdit(edit));
    assert(document.isDirty);
    assert.strictEqual(fs.readFileSync(uri.fsPath, 'utf8'), original);
    assert.strictEqual(await vscode.commands.executeCommand(toggle), true);
    checks.push('toggle command opens and closes while an unsaved edit remains in the editor');
    await vscode.commands.executeCommand('actions.find');
    await vscode.commands.executeCommand('closeFindWidget');
    await vscode.commands.executeCommand('p4Syntax.compareInstructionBaseline');
    var snapshot;
    await waitFor(function () {
        snapshot = vscode.workspace.textDocuments.find(function (doc) { return doc.uri.scheme === 'buaa-co-syntax-baseline'; });
        return !!snapshot;
    }, 'baseline virtual document');
    assert.strictEqual(snapshot.getText(), original);
    assert(document.getText().includes('// mips test edit while closed'));
    checks.push('built-in Find opens and the real diff editor receives the unchanged baseline and dirty buffer');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await vscode.window.showTextDocument(document);
    edit = new vscode.WorkspaceEdit();
    edit.replace(uri, new vscode.Range(new vscode.Position(0, 0), document.positionAt(document.getText().length)), original);
    assert(await vscode.workspace.applyEdit(edit));
    assert.strictEqual(await vscode.commands.executeCommand(toggle), false);
}

exports.run = run;
