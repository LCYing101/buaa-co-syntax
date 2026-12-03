'use strict';
var assert=require('assert'),vscode=require('vscode'),fs=require('fs'),path=require('path');
exports.run=async function(document,folder,checks){
    async function replace(text){var edit=new vscode.WorkspaceEdit();edit.replace(document.uri,new vscode.Range(new vscode.Position(0, 0), document.positionAt(document.getText().length)),text);await vscode.workspace.applyEdit(edit);}
    async function ask(text){var marker=text.indexOf('|');await replace(text.replace('|',''));var result=await vscode.commands.executeCommand('vscode.executeCompletionItemProvider',document.uri,document.positionAt(marker));return result.items;}
    var target=path.join(folder,'src/CompletionTarget.v');
    var header=path.join(folder,'src/review_constants.vh');
    fs.writeFileSync(target,'module CompletionTarget #(parameter WIDTH=8)(input a,b,output y);assign y=a&b;endmodule\n');
    try{
        var items=await ask('module mips(input clk);parameter Add=1;wire new_signal;assign new_signal=|;endmodule');
        assert(items.some(function(i){return i.label==='new_signal' && /^BUAA-CO-VerilogSyntax/.test(i.detail || '');}));assert(items.some(function(i){return i.label==='Add' && i.kind===vscode.CompletionItemKind.Constant;}));
        checks.push('unsaved document supplies signal/parameter completion through real VS Code API');
        fs.writeFileSync(header,'localparam SHARED_LIMIT=8; // saved text\n');
        var headerDocument=await vscode.workspace.openTextDocument(vscode.Uri.file(header));
        var headerEdit=new vscode.WorkspaceEdit();
        headerEdit.replace(headerDocument.uri,new vscode.Range(headerDocument.positionAt(0),headerDocument.positionAt(headerDocument.getText().length)),
            '// 头文件里的新说明\nlocalparam SHARED_LIMIT=12;\n');
        assert(await vscode.workspace.applyEdit(headerEdit));
        var withInclude='module mips;\n\x60include "review_constants.vh"\nwire hit = SHARED_LIMIT|;\nendmodule';
        items=await ask(withInclude);
        var shared=items.find(function (item) { return item.label==='SHARED_LIMIT'; });
        assert(shared && shared.kind===vscode.CompletionItemKind.Constant && shared.detail.includes('12'));
        var hovers=await vscode.commands.executeCommand('vscode.executeHoverProvider',document.uri,document.positionAt(withInclude.indexOf('|')));
        assert(hovers.some(function (hover) {
            return hover.contents.some(function (content) { return (content.value || content).includes('头文件里的新说明'); });
        }));
        checks.push('completion and hover use unsaved include declarations at the end of the identifier');
        items=await ask('module mips;wire a;\n CompletionT|\nendmodule');
        var instance=items.filter(function(i){return i.label==='CompletionTarget';})[0];assert(instance && instance.insertText instanceof vscode.SnippetString);assert(instance.insertText.value.indexOf('.a(${2:a})')>=0);
        await replace('module mips;wire a;\n \nendmodule');
        await vscode.window.showTextDocument(document);vscode.window.activeTextEditor.selection=new vscode.Selection(new vscode.Position(1,1),new vscode.Position(1,1));
        await vscode.window.activeTextEditor.insertSnippet(instance.insertText);
        assert(document.getText().indexOf('CompletionTarget u_CompletionTarget (')>=0);assert(document.getText().indexOf('.a(a)')>=0);
        checks.push('cross-file module completion inserts actual named-port snippet and editable tabstops');
        items=await ask('module mips;wire b;CompletionTarget u(.a(0), .b|);endmodule');
        var ports=items.filter(function(i){return /CompletionTarget/.test(i.detail || '');});assert(ports.some(function(i){return i.label==='b';}));assert(!ports.some(function(i){return i.label==='a';}));
        checks.push('named-port completion excludes connected ports');
        items=await ask('module mips;CompletionTarget #(.W|) u();endmodule');assert(items.some(function(i){return i.label==='WIDTH';}));
        items=await ask('module mips; // CompletionT|');assert(!items.some(function(i){return /^BUAA-CO-VerilogSyntax/.test(i.detail || '') || /CompletionTarget/.test(i.detail || '');}));
        checks.push('named-parameter completion and comment suppression');
        var config=vscode.workspace.getConfiguration('p4Syntax',document.uri);
        await config.update('completion.signals',false,vscode.ConfigurationTarget.Workspace);await config.update('completion.modules',false,vscode.ConfigurationTarget.Workspace);
        items=await ask('module mips;wire new_signal;\n |\nendmodule');assert(!items.some(function(i){return /^BUAA-CO-VerilogSyntax/.test(i.detail || '');}));
        await config.update('completion.signals',true,vscode.ConfigurationTarget.Workspace);await config.update('completion.modules',true,vscode.ConfigurationTarget.Workspace);
        fs.unlinkSync(target);items=await ask('module mips;\n CompletionT|\nendmodule');assert(!items.some(function(i){return i.label==='CompletionTarget';}));
        checks.push('completion switches and deleted-file index invalidation');
    }finally{
        if(fs.existsSync(target)){fs.unlinkSync(target);}
        if(fs.existsSync(header)){fs.unlinkSync(header);}
        await replace("module mips;wire a;assign a=1'b0;endmodule\n");
        await document.save();
    }
};
