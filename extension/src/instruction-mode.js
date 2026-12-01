'use strict';

var crypto = require('crypto');
var fs = require('fs');
var path = require('path');
var TextDecoder = require('util').TextDecoder;
var engine = require('./engine');
var changes = require('./line-changes');
var SCHEME = 'buaa-co-syntax-baseline';
var TOGGLE = 'p4Syntax.toggleInstructionMode';
var SHOW = 'p4Syntax.showInstructionChanges';
var COMPARE = 'p4Syntax.compareInstructionBaseline';
var IMPORT = 'p4Syntax.importInstructionBaseline';

function read(file) {
    var bytes = fs.readFileSync(file);
    if (bytes[0] === 0xff && bytes[1] === 0xfe) { return new TextDecoder('utf-16le').decode(bytes); }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) { return new TextDecoder('utf-16be').decode(bytes); }
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch (_) { return new TextDecoder('gbk').decode(bytes); }
}

function fileKey(root, file) {
    return path.relative(root, engine.key(file)).split(path.sep).join('/');
}

function register(vscode, context, output) {
    var records = new Map(), timers = new Map();
    var window = vscode.window, workspace = vscode.workspace;
    var toggle = window.createStatusBarItem(vscode.StatusBarAlignment.Left, 14);
    var summary = window.createStatusBarItem(vscode.StatusBarAlignment.Left, 13);
    toggle.command = TOGGLE;
    summary.command = SHOW;
    function gutter(asset) {
        return window.createTextEditorDecorationType({
            gutterIconPath: vscode.Uri.file(context.asAbsolutePath('media/' + asset + '.svg')),
            gutterIconSize: 'contain'
        });
    }
    var modified = gutter('modified'), removed = gutter('removed');
    var watcher = workspace.createFileSystemWatcher('**/*.{v,vh,sv,svh}');
    context.subscriptions.push(toggle, summary, modified, removed, watcher);

    function id(folder) { return engine.key(folder.uri.fsPath); }
    function currentFolder() {
        var editor = window.activeTextEditor;
        var folder = editor && workspace.getWorkspaceFolder(editor.document.uri);
        var folders = workspace.workspaceFolders || [];
        return folder || (folders.length === 1 ? folders[0] : undefined);
    }
    async function chooseFolder() {
        var folder = currentFolder();
        if (folder) { return folder; }
        var folders = workspace.workspaceFolders || [];
        if (!folders.length) {
            window.showWarningMessage('请先打开要拓展指令的工程文件夹。');
            return;
        }
        var item = await window.showQuickPick(folders.map(function (candidate) {
            return { label: candidate.name, description: candidate.uri.fsPath, folder: candidate };
        }), { placeHolder: '选择要操作的工程' });
        return item && item.folder;
    }
    function directoryList(folder) {
        return workspace.getConfiguration('p4Syntax', folder.uri).get('sourceDirectories', ['src']);
    }
    function sources(root, directories) { return engine.collectSources(root, directories, true).files; }
    function snapshot(root, directories) {
        var keyRoot = engine.key(root);
        return sources(root, directories).map(function (file) {
            return { key: fileKey(keyRoot, file), relative: path.relative(root, file), text: read(file) };
        });
    }
    function write(record, state) {
        fs.mkdirSync(path.dirname(record.storage), { recursive: true });
        var temporary = record.storage + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
        try {
            fs.writeFileSync(temporary, JSON.stringify(state), 'utf8');
            fs.renameSync(temporary, record.storage);
        } finally {
            if (fs.existsSync(temporary)) { fs.unlinkSync(temporary); }
        }
        record.state = state;
    }
    function initialize(folder) {
        var root = id(folder);
        if (records.has(root)) { return records.get(root); }
        var storage = context.storagePath;
        if (!storage) { return; }
        var record = {
            root: root, folder: folder,
            storage: path.join(storage, 'instruction-baselines', crypto.createHash('sha256').update(root).digest('hex') + '.json'),
            files: new Map(), edits: new Map()
        };
        var legacy = path.join(path.dirname(storage), 'lcying-local.p4-offline-syntax',
            'instruction-baselines', path.basename(record.storage));
        var saved = fs.existsSync(record.storage) ? record.storage : legacy;
        if (fs.existsSync(saved)) {
            record.state = JSON.parse(fs.readFileSync(saved, 'utf8'));
            if (record.state.format !== 1 || !Array.isArray(record.state.baseline)) { throw new Error('基线文件格式不受支持。'); }
            if (saved !== record.storage) { write(record, record.state); }
        } else {
            write(record, { format: 1, enabled: false, revision: Date.now(), baseline: snapshot(folder.uri.fsPath, directoryList(folder)) });
        }
        record.baseline = new Map(record.state.baseline.map(function (file) { return [file.key, file]; }));
        records.set(root, record);
        return record;
    }
    function update(record, key, file, current) {
        var original = record.baseline.get(key);
        var hunks = changes(original ? original.text : '', current);
        if (hunks.length) { record.edits.set(key, { file: file, hunks: hunks }); }
        else { record.edits.delete(key); }
    }
    function refresh(record) {
        var files = new Map();
        sources(record.folder.uri.fsPath, directoryList(record.folder)).forEach(function (file) {
            files.set(fileKey(record.root, file), file);
        });
        var documents = new Map(workspace.textDocuments.filter(function (doc) {
            return doc.uri.scheme === 'file' && workspace.getWorkspaceFolder(doc.uri) &&
                id(workspace.getWorkspaceFolder(doc.uri)) === record.root;
        }).map(function (doc) { return [fileKey(record.root, doc.uri.fsPath), doc]; }));
        var previous = record.files;
        record.files = files;
        previous.forEach(function (_, key) { if (!files.has(key) && !record.baseline.has(key)) { record.edits.delete(key); } });
        files.forEach(function (file, key) {
            var doc = documents.get(key);
            update(record, key, file, doc ? doc.getText() : read(file));
        });
        record.baseline.forEach(function (original, key) {
            if (!files.has(key)) { update(record, key, path.join(record.folder.uri.fsPath, original.relative), ''); }
        });
    }
    function redraw() {
        window.visibleTextEditors.forEach(function (editor) {
            var uri = editor.document.uri, folder = uri.scheme === 'file' && workspace.getWorkspaceFolder(uri);
            var record = folder && records.get(id(folder)), marked = [], deleted = [];
            var entry = record && record.state.enabled && record.edits.get(fileKey(record.root, uri.fsPath));
            if (entry) {
                entry.hunks.forEach(function (hunk) {
                    hunk.rows.forEach(function (row) {
                        if (row < editor.document.lineCount) { marked.push(editor.document.lineAt(row).range); }
                    });
                    if (!hunk.rows.length && hunk.line !== null && hunk.line < editor.document.lineCount) {
                        deleted.push(editor.document.lineAt(hunk.line).range);
                    }
                });
            }
            editor.setDecorations(modified, marked);
            editor.setDecorations(removed, deleted);
        });
        var folder = currentFolder(), record = folder && records.get(id(folder));
        var enabled = record && record.state.enabled;
        toggle.text = '$(diff) 拓展模式：' + (enabled ? '开' : '关');
        toggle.tooltip = '切换拓展指令模式（Ctrl+Alt+Shift+I）' + (folder ? '\n' + folder.uri.fsPath : '');
        if ((workspace.workspaceFolders || []).length) { toggle.show(); } else { toggle.hide(); }
        if (enabled) {
            summary.text = '$(list-unordered) 改动文件 ' + record.edits.size;
            summary.tooltip = '查看改动、跳到改动行或对照原版';
            summary.show();
        } else { summary.hide(); }
    }
    function report(error, interactive) {
        var message = '拓展指令模式：' + error.message;
        output.appendLine(message);
        if (interactive) { window.showErrorMessage(message); }
    }
    function load(folder) {
        var record = initialize(folder);
        if (record) { refresh(record); }
        return record;
    }
    function refreshLater(folder) {
        var root = id(folder);
        clearTimeout(timers.get(root));
        timers.set(root, setTimeout(function () {
            timers.delete(root);
            try { load(folder); redraw(); } catch (error) { report(error, false); }
        }, 100));
    }
    function fileEvent(uri) {
        var folder = workspace.getWorkspaceFolder(uri);
        if (folder) { refreshLater(folder); }
    }
    context.subscriptions.push(watcher.onDidCreate(fileEvent), watcher.onDidDelete(fileEvent), watcher.onDidChange(fileEvent));
    function documentUpdate(doc) {
        if (doc.uri.scheme !== 'file' || !/\.(v|vh|sv|svh)$/i.test(doc.uri.fsPath)) { return; }
        var folder = workspace.getWorkspaceFolder(doc.uri);
        var record = folder && records.get(id(folder));
        if (!record) { return; }
        var key = fileKey(record.root, doc.uri.fsPath);
        if (!record.files.has(key)) { return; }
        update(record, key, doc.uri.fsPath, doc.getText());
        if (record.state.enabled) { redraw(); }
    }
    context.subscriptions.push(workspace.onDidOpenTextDocument(documentUpdate));
    context.subscriptions.push(workspace.onDidChangeTextDocument(function (event) {
        if (event.contentChanges.length) { documentUpdate(event.document); }
    }));
    context.subscriptions.push(workspace.onDidCloseTextDocument(function (doc) {
        if (doc.uri.scheme === 'file' && /\.(v|vh|sv|svh)$/i.test(doc.uri.fsPath)) { fileEvent(doc.uri); }
    }));
    context.subscriptions.push(workspace.onDidChangeWorkspaceFolders(function (event) {
        event.removed.forEach(function (folder) {
            var root = id(folder);
            clearTimeout(timers.get(root)); timers.delete(root); records.delete(root);
        });
        event.added.forEach(function (folder) {
            try { load(folder); } catch (error) { report(error, false); }
        });
        redraw();
    }));
    context.subscriptions.push(workspace.onDidChangeConfiguration(function (event) {
        if (event.affectsConfiguration('p4Syntax.sourceDirectories')) {
            (workspace.workspaceFolders || []).forEach(refreshLater);
        }
    }));
    context.subscriptions.push(window.onDidChangeActiveTextEditor(redraw), window.onDidChangeVisibleTextEditors(redraw));

    context.subscriptions.push(workspace.registerTextDocumentContentProvider(SCHEME, {
        provideTextDocumentContent: function (uri) {
            if (uri.fragment === 'missing') { return ''; }
            var data = JSON.parse(uri.query), record = records.get(data.root);
            var original = record && record.baseline.get(data.key);
            return original ? original.text : '';
        }
    }));
    function compare(record, file) {
        var uri = vscode.Uri.file(file), key = fileKey(record.root, file);
        var original = uri.with({ scheme: SCHEME, query: JSON.stringify({ root: record.root, revision: record.state.revision, key: key }) });
        return vscode.commands.executeCommand('vscode.diff', original, record.files.has(key) ? uri : original.with({ fragment: 'missing' }),
            path.relative(record.folder.uri.fsPath, file) + '（原版 ↔ 当前）');
    }
    function command(name, action) {
        context.subscriptions.push(vscode.commands.registerCommand(name, async function () {
            try { return await action(); } catch (error) { report(error, true); }
        }));
    }
    command(TOGGLE, async function () {
        var folder = await chooseFolder();
        if (!folder) { return; }
        var record = load(folder);
        if (!record) { return; }
        var enabled = !record.state.enabled;
        write(record, Object.assign({}, record.state, { enabled: enabled }));
        redraw();
        return enabled;
    });
    command(IMPORT, async function () {
        var folder = await chooseFolder();
        if (!folder) { return; }
        var chosen = await window.showOpenDialog({
            canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
            openLabel: '使用此工程作为原版基线'
        });
        if (!chosen || !chosen[0]) { return; }
        var record = initialize(folder);
        if (!record) { return; }
        var baseline = snapshot(chosen[0].fsPath, directoryList(folder));
        if (!baseline.length) { throw new Error('所选原版工程没有可用的 Verilog 文件。'); }
        write(record, { format: 1, enabled: record.state.enabled, revision: Date.now(), baseline: baseline });
        record.baseline = new Map(baseline.map(function (file) { return [file.key, file]; }));
        refresh(record); redraw();
        return baseline.length;
    });
    command(COMPARE, async function () {
        var editor = window.activeTextEditor;
        if (!editor || editor.document.uri.scheme !== 'file') { return; }
        var uri = editor.document.uri, folder = workspace.getWorkspaceFolder(uri);
        var record = folder && load(folder), key = record && fileKey(record.root, uri.fsPath);
        if (record && (record.files.has(key) || record.baseline.has(key))) { return compare(record, uri.fsPath); }
        window.showInformationMessage('请先打开工程中的 Verilog 源文件。');
    });
    command(SHOW, async function () {
        var folder = await chooseFolder();
        if (!folder) { return; }
        var record = load(folder);
        if (!record) { return; }
        var items = [];
        Array.from(record.edits.values()).sort(function (a, b) { return a.file.localeCompare(b.file); }).forEach(function (entry) {
            var relative = path.relative(folder.uri.fsPath, entry.file);
            items.push({ label: '对照原版 · ' + relative, file: entry.file });
            if (!record.files.has(fileKey(record.root, entry.file))) { return; }
            entry.hunks.forEach(function (hunk) {
                items.push({
                    label: relative + (hunk.line === null ? '' : ':' + (hunk.line + 1)),
                    description: hunk.rows.length ? hunk.rows.length + ' 行改动' : '删除 ' + hunk.removed + ' 行',
                    file: entry.file, line: hunk.line === null ? 0 : hunk.line
                });
            });
        });
        if (!items.length) { window.showInformationMessage('当前工程与原版基线没有代码行差异。'); return; }
        var item = await window.showQuickPick(items, { placeHolder: '选择要跳转或对照的改动', matchOnDescription: true });
        if (!item) { return; }
        if (item.line === undefined) { return compare(record, item.file); }
        var document = await workspace.openTextDocument(vscode.Uri.file(item.file));
        var editor = await window.showTextDocument(document);
        var position = new vscode.Position(Math.min(item.line, document.lineCount - 1), 0);
        editor.selection = new vscode.Selection(position, position);
        editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    });

    (workspace.workspaceFolders || []).forEach(function (folder) {
        try { load(folder); } catch (error) { report(error, false); }
    });
    redraw();
    context.subscriptions.push({ dispose: function () { timers.forEach(clearTimeout); } });
}

module.exports = { register: register };
