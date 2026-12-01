'use strict';
// No npm dependencies; compatible with the Node runtime in VS Code 1.40.
var fs = require('fs');
var path = require('path');
var childProcess = require('child_process');
var os = require('os');
var rules = require('./rules');
var compilerDiagnostics = require('./diagnostics');
var excluded = ['.git', '.co', '.vscode', 'node_modules', 'isim', 'iseconfig', '_xmsgs', 'offline_tools', 'offline-kit', 'dist', 'build'];

function key(file) {
    var resolved = path.resolve(file);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function collectSources(root, directories, includeHeaders) {
    directories = directories || ['src'];
    var files = [], visited = {}, selected = [], seenFiles = {};
    function walk(folder) {
        if (visited[key(folder)]) { return; }
        visited[key(folder)] = true;
        fs.readdirSync(folder).sort().forEach(function (name) {
            if (excluded.indexOf(name.toLowerCase()) >= 0) { return; }
            var full = path.join(folder, name), stat = fs.lstatSync(full);
            if (stat.isSymbolicLink()) { return; }
            if (stat.isDirectory()) { walk(full); }
            else if ((includeHeaders ? /\.(v|vh|sv|svh)$/i : /\.(v|sv)$/i).test(name) && !seenFiles[key(full)]) {
                files.push(full); seenFiles[key(full)] = true;
            }
        });
    }
    (directories || ['src']).forEach(function (directory) {
        if (typeof directory !== 'string' || !directory.trim()) { throw new Error('源码目录不能为空。'); }
        var absolute = path.resolve(root, directory), relative = path.relative(root, absolute);
        if (relative === '..' || relative.indexOf('..' + path.sep) === 0 || path.isAbsolute(relative)) {
            throw new Error('源码目录必须位于当前工程内：' + directory);
        }
        if (!fs.existsSync(absolute)) {
            if (directories.length === 1 && directory === 'src') { absolute = root; }
            else { throw new Error('源码目录不存在：' + directory); }
        }
        if (!fs.statSync(absolute).isDirectory()) { throw new Error('不是源码目录：' + directory); }
        selected.push(absolute); walk(absolute);
    });
    return { files: files, directories: selected };
}

function parseDiagnostics(output, root) {
    var diagnostics = [], seen = {};
    output.split(/\r?\n/).forEach(function (line) {
        // Greedy filename supports Windows drive letters and colons in the message.
        var match = /^(.*?):(\d+)(?::(\d+))?:\s*(.*)$/.exec(line.trim());
        // A bare colon starts an explanatory continuation, kept in the raw log.
        if (!match || /^:\s/.test(match[4])) { return; }
        var message = match[4], severity = /^warning\s*:/i.test(message) ? 'warning' : 'error';
        var file = path.isAbsolute(match[1]) ? match[1] : path.resolve(root, match[1]);
        message = message.replace(/^(?:error|warning)\s*:\s*/i, '');
        var item = { file: file, line: Math.max(0, Number(match[2]) - 1), column: Math.max(0, Number(match[3] || 1) - 1), severity: severity, message: message, hasColumn: match[3] !== undefined };
        var identity = JSON.stringify(item);
        if (!seen[identity]) { diagnostics.push(item); seen[identity] = true; }
    });
    return diagnostics;
}

function compile(extensionRoot, projectRoot, options) {
    options = options || {};
    if (process.platform !== 'win32' || process.arch !== 'x64') { throw new Error('内置工具链要求 Windows x64。'); }
    var source = collectSources(projectRoot, options.sourceDirectories || ['src']);
    if (!source.files.length) { throw new Error('源码目录中没有 .v/.sv 文件。'); }
    var standard = String(options.standard || '2005');
    if (['2001', '2005', '2005-sv', '2009', '2012'].indexOf(standard) < 0) { throw new Error('不支持的 Verilog 标准。'); }
    var vendor = path.join(extensionRoot, 'vendor', 'iverilog', 'win32-x64');
    var bin = path.join(vendor, 'bin'), executable = path.join(bin, 'iverilog.exe');
    // Icarus invokes its own backends through a shell. Keep that internal prefix
    // relative and space-free, even when the extension directory contains spaces.
    var enabledRules = Object.assign({ undrivenSignals: true, assignmentStyle: true, duplicateCase: true }, options.rules || {});
    // The stock null target does not run nodangle, so -Wfloating-nets alone
    // silently does nothing. Our target adds that native pass before null.tgt.
    var args = ['-B', path.join('lib', 'ivl'), '-g' + standard, '-t', enabledRules.undrivenSignals ? 'p4lint' : 'null', '-Wall', '-Wno-sensitivity-entire-array'];
    if (enabledRules.undrivenSignals) { args.push('-Wfloating-nets'); }
    if (options.topModule) {
        if (!/^[A-Za-z_][\w$]*$/.test(options.topModule)) { throw new Error('顶层模块名无效。'); }
        args.push('-s', options.topModule);
    }
    var includes = [projectRoot].concat(source.directories, source.files.map(function (file) { return path.dirname(file); }));
    (options.includeDirectories || []).forEach(function (folder) { includes.push(path.resolve(projectRoot, folder)); });
    var seenIncludes = {};
    includes.forEach(function (folder) {
        if (!seenIncludes[key(folder)]) { args.push('-I', folder); seenIncludes[key(folder)] = true; }
    });
    var compilerOptions = args.slice();
    args = args.concat(source.files);
    if (!fs.existsSync(executable)) { throw new Error('内置 iverilog.exe 缺失，请重新安装 VSIX。'); }
    var env = Object.assign({}, process.env);
    // On Windows environment keys are case-insensitive; don't introduce duplicate Path/PATH keys.
    var pathKey = Object.keys(env).filter(function (name) { return name.toLowerCase() === 'path'; })[0] || 'PATH';
    env[pathKey] = bin + path.delimiter + (env[pathKey] || '');
    var child, timedOut = false, cancelled = false, outputExceeded = false, settled = false;
    var deadline = Date.now() + Math.min(120, Math.max(1, Number(options.timeoutSeconds) || 15)) * 1000;
    function terminate() {
        if (child && child.pid && child.exitCode === null) {
            // Stop the compiler's preprocessor/backend too, never an unrelated process.
            var killer = childProcess.spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
            killer.on('error', function () { child.kill(); });
        }
    }
    function run(exe, command, limit) { return new Promise(function (resolve, reject) {
        if (cancelled) { resolve({ code: null, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }); return; }
        child = childProcess.spawn(exe, command, { cwd: vendor, env: env, windowsHide: true, shell: false });
        var stdout = [], stderr = [], length = 0;
        var timer = setTimeout(function () { timedOut = true; terminate(); }, Math.max(1, deadline - Date.now()));
        function append(channel, data) {
            length += data.length;
            if (length > limit) { outputExceeded = true; terminate(); return; }
            if (channel === 'stdout') { stdout.push(data); } else { stderr.push(data); }
        }
        child.stdout.on('data', function (data) { append('stdout', data); });
        child.stderr.on('data', function (data) { append('stderr', data); });
        child.on('error', function (error) {
            clearTimeout(timer); reject(error);
        });
        child.on('close', function (code) {
            clearTimeout(timer); resolve({ code: code, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr) });
        });
    }); }
    var promise = (async function () {
        var compiled = await run(executable, args, 2 * 1024 * 1024);
        var stdout = compiled.stdout.toString('utf8'), stderr = compiled.stderr.toString('utf8');
        var diagnostics = parseDiagnostics(stderr + '\n' + stdout, projectRoot);
        if (compiled.code === 0 && !timedOut && !cancelled && !outputExceeded && (enabledRules.undrivenSignals || enabledRules.assignmentStyle || enabledRules.duplicateCase)) {
            var temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'p4-rules-'));
            var configFile = path.join(temporary, 'defines.txt'), sourceFile = path.join(temporary, 'sources.txt');
            var harnessFile = path.join(temporary, 'external_inputs.v');
            try {
                // Same include order/built-in macro as iverilog -g2005 -t null.
                // ivlpp -L provides original file/line mappings through includes.
                var config = ['D:__ICARUS__=1'];
                Object.keys(seenIncludes).forEach(function (folder) { config.push('I:' + folder); });
                config.push('I:' + path.join(vendor, 'lib', 'ivl', 'include'), 'relative include:false');
                fs.writeFileSync(configFile, config.join('\n') + '\n', 'utf8');
                fs.writeFileSync(sourceFile, source.files.join('\n') + '\n', 'utf8');
                var processed = await run(path.join(vendor, 'lib', 'ivl', 'ivlpp.exe'), ['-L', '-F' + configFile, '-f' + sourceFile], 8 * 1024 * 1024);
                if (processed.code !== 0 && !timedOut && !cancelled && !outputExceeded) {
                    throw new Error('附加规则预处理失败：' + processed.stderr.toString('utf8'));
                }
                if (!timedOut && !cancelled && !outputExceeded) {
                    var expanded = rules.decode(processed.stdout);
                    var inputs = enabledRules.undrivenSignals && options.topModule ? rules.topInputs(expanded, projectRoot, options.topModule) : [];
                    if (inputs.length) {
                        // Root inputs are supplied by the real testbench/board.
                        // Give only those nets an external driver during static
                        // checking. Native nexus analysis still checks internal
                        // connections, including ports of child instances.
                        var harness = '__p4_external_' + path.basename(temporary).replace(/\W/g, '_');
                        var body = inputs.map(function (name) { return 'assign ' + options.topModule + '.' + name + " = 1'bx;"; }).join('\n');
                        fs.writeFileSync(harnessFile, '`timescale 1ns/1ps\nmodule ' + harness + ';\n' + body + '\nendmodule\n', 'ascii');
                        compiled = await run(executable, compilerOptions.concat(['-s', harness], source.files, [harnessFile]), 2 * 1024 * 1024);
                        stdout = compiled.stdout.toString('utf8'); stderr = compiled.stderr.toString('utf8');
                        diagnostics = parseDiagnostics(stderr + '\n' + stdout, projectRoot);
                    }
                    if (compiled.code === 0 && !timedOut && !cancelled && !outputExceeded) {
                        diagnostics = diagnostics.concat(rules.analyze(expanded, projectRoot, enabledRules));
                    }
                }
            } finally {
                [configFile, sourceFile, harnessFile].forEach(function (file) { if (fs.existsSync(file)) { fs.unlinkSync(file); } });
                fs.rmdirSync(temporary);
            }
        }
        return { code: compiled.code, stdout: stdout, stderr: stderr, diagnostics: compilerDiagnostics.enrich(diagnostics, projectRoot), files: source.files, executable: executable, cwd: vendor, args: args, timedOut: timedOut, cancelled: cancelled, outputExceeded: outputExceeded };
    })();
    promise.then(function () { settled = true; }, function () { settled = true; });
    return { promise: promise, cancel: function () { if (!settled) { cancelled = true; terminate(); } } };
}

module.exports = { compile: compile, collectSources: collectSources, parseDiagnostics: parseDiagnostics, key: key };
