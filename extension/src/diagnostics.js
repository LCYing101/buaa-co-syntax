'use strict';
var fs = require('fs');
var rules = require('./rules');

function classify(message, severity) {
    var m;
    function result(kind, text, hints) { return { kind: 'icarus-' + kind, displayMessage: text, hints: hints || {} }; }
    if ((m = /^parameter\s+[`'“]+([^`'”]+)[`'”]+\s+(?:was\s+)?not found in\s+[`'“]+([^`'”]+)[`'”]+/i.exec(message))) {
        return result('unknown-parameter', '未知参数：实例 ' + m[2] + ' 没有可覆盖的参数 ' + m[1] + '。请核对模块的 parameter 声明。', { list: 'parameters', name: m[1], instance: m[2].split('.').pop() });
    }
    if ((m = /^cannot override localparam\s+[`']([^`']+)[`']\s+in\s+[`']([^`']+)[`']/i.exec(message))) {
        return result('localparam-override', '不可覆盖的局部参数：' + m[2] + ' 中的 ' + m[1] + ' 是 localparam。', { list: 'parameters', name: m[1], instance: m[2].split('.').pop() });
    }
    if ((m = /^ignoring (\d+) extra parameter override\(s\) for instance '([^']+)' of module '([^']+)' which expects (\d+) parameter/i.exec(message))) {
        return result('parameter-count', '参数过多：实例 ' + m[2] + ' 最多允许 ' + m[4] + ' 个位置参数，编译器忽略了 ' + m[1] + ' 个。', { list: 'parameters', excess: +m[4], instance: m[2], module: m[3] });
    }
    if ((m = /^a reference to a net or variable \([`']([^`']+)[`']\) is not allowed in a constant expression/i.exec(message))) {
        return result('constant-expression', '需要常量表达式：不能在此处使用信号或变量 ' + m[1] + '。参数覆盖应使用常量或参数。', { identifier: m[1], parameterReference: true });
    }
    if (/syntax error in parameter value assignment list/i.test(message)) {
        return result('parameter-syntax', '实例参数列表语法错误：请检查参数值、逗号和括号。', { list: 'parameters', syntax: true, summary: true });
    }
    if ((m = /^port\s+[`'“]+([^`'”]+)[`'”]+\s+is not a port of\s+(.+?)\.?$/i.exec(message))) {
        return result('unknown-port', '未知端口：实例 ' + m[2] + ' 没有端口 ' + m[1] + '。请核对模块的端口声明。', { list: 'ports', name: m[1], instance: m[2] });
    }
    if ((m = /^port\s+[`'“]+([^`'”]+)[`'”]+\s+already bound/i.exec(message))) {
        return result('duplicate-port', '重复连接：端口 ' + m[1] + ' 在同一实例中连接了多次。', { list: 'ports', name: m[1], duplicate: true });
    }
    if ((m = /^wrong number of ports\. Expecting (at most )?(\d+), got (\d+)/i.exec(message))) {
        return result('port-count', '端口数量不符：' + (m[1] ? '最多允许 ' : '需要 ') + m[2] + ' 个，实际连接了 ' + m[3] + ' 个。', { list: 'ports', excess: +m[3] > +m[2] ? +m[2] : undefined });
    }
    if ((m = /^port\s+(\d+)\s+\(([^)]+)\) of module (\S+) expects (\d+) bit\(s\), given (\d+)/i.exec(message))) {
        return result('port-width', '端口位宽不符：模块 ' + m[3] + ' 的端口 ' + m[2] + ' 需要 ' + m[4] + ' 位，实际连接了 ' + m[5] + ' 位。', { list: 'ports', name: m[2], index: +m[1] - 1, module: m[3], expression: true });
    }
    if ((m = /^instantiating module (\S+) with dangling input port (\d+) \(([^)]+)\) floating/i.exec(message))) {
        return result('floating-port', '输入端口未连接：模块 ' + m[1] + ' 的输入 ' + m[3] + ' 悬空。', { list: 'ports', name: m[3], index: +m[2] - 1, module: m[1] });
    }
    if ((m = /^unknown module type:\s*(.+)$/i.exec(message))) {
        return result('unknown-module', '找不到模块 ' + m[1] + '。请检查模块名，并确认定义该模块的文件在检查范围内。', { module: m[1] });
    }
    if (/syntax error in instance port expression/i.test(message)) {
        return result('instance-port-syntax', '实例端口连接语法错误：请检查连接表达式、逗号和括号。', { list: 'ports', syntax: true, summary: true });
    }
    if (/invalid port connection expression/i.test(message)) {
        return result('port-expression', '端口连接表达式无效：请检查括号内的信号或表达式。', { list: 'ports', syntax: true, expression: true });
    }
    if (/invalid module instantiation/i.test(message)) {
        return result('invalid-instance', '模块实例化语法错误：请检查模块名、实例名、参数和端口列表。', { syntax: true, summary: true });
    }
    if (/errors? in port declarations/i.test(message)) { return result('port-declaration', '端口声明有误：请检查方向、位宽和分隔符。'); }
    if (/^syntax error\b/i.test(message)) { return result('syntax', 'Verilog 语法错误：请检查此处及上一项的分号、逗号和括号。', { syntax: true }); }
    if (/^malformed statement\b/i.test(message)) { return result('invalid-statement', '无效语句：请检查表达式及语句结束符。'); }
    if (/^invalid module item\b/i.test(message)) { return result('invalid-module-item', '模块内存在无效的声明或语句。'); }
    if ((m = /^implicit definition of wire\s+['`]+([^'`]+)['`]+/i.exec(message))) {
        return result('implicit-wire', '隐式连线：' + m[1] + ' 未声明，编译器将其视为 wire。请检查拼写或补充声明。', { identifier: m[1] });
    }
    if ((m = /^Port\s+(\S+)\s+of\s+(.+?)\s+has no drivers/i.exec(message))) {
        return result('undriven', '实例 ' + m[2] + ' 的端口 ' + m[1] + ' 没有驱动。请检查连线或赋值。');
    }
    if ((m = /^Signal\s+(.+?)\s+has no drivers/i.exec(message))) {
        return result('undriven', '信号 ' + m[1] + ' 没有驱动。请检查连线或赋值。');
    }
    if ((m = /^unable to bind (?:wire\/reg\/memory|parameter)\s+(.+?)\s+in\s+(.+)$/i.exec(message))) {
        return result('unresolved-name', '标识符无法解析：在 ' + m[2] + ' 中找不到 ' + m[1] + '。请检查声明和作用域。');
    }
    if ((m = /^include file\s+(.+?)\s+not found\.?$/i.exec(message))) {
        return result('missing-include', '找不到 include 文件 ' + m[1] + '。请检查文件名和 include 搜索目录。');
    }
    return result(severity === 'warning' ? 'other-warning' : 'other-error', 'Icarus ' + (severity === 'warning' ? '警告' : '错误') + '（未分类）：' + message);
}

var identifier = /^(?:[A-Za-z_$][\w$]*|\\[^\s]+)$/;
var reserved = new Set(('module macromodule endmodule input output inout wire reg logic bit int integer time real event parameter localparam specify ' +
    'function task begin end if else for foreach case while repeat always always_comb always_ff always_latch initial assign return generate ' +
    'class interface program package typedef import final assert cover property sequence').split(/\s+/));
function id(token) { return token && identifier.test(token.text) && !reserved.has(token.text); }
function range(token) { return { line: token.line, column: token.column, endColumn: token.column + token.text.length }; }
function list(tokens, begin) {
    var close = { '(': ')', '[': ']', '{': '}' }, stack = [')'], start = begin + 1, entries = [], issues = [];
    function entry(end) {
        if (end > start) {
            var named = tokens[start].text === '.' && id(tokens[start + 1]);
            entries.push({ tokens: tokens.slice(start, end), name: named ? tokens[start + 1] : null });
        } else { entries.push({ tokens: [], name: null }); }
    }
    for (var j = begin + 1; j < tokens.length && j - begin < 10000; j++) {
        var t = tokens[j], text = t.text;
        if (text === ';' || text === 'endmodule') { return null; }
        if (stack.length === 1 && text === ',') { entry(j); start = j + 1; continue; }
        if (stack.length === 1 && text === '.' && j > start && tokens[j - 1].text === ')' && tokens[start].text === '.' && id(tokens[start + 1]) && id(tokens[j + 1]) && tokens[j + 2] && tokens[j + 2].text === '(') {
            issues.push({ token: t, anchor: t, kind: 'missing-comma', text: '缺少逗号：此连接前需要用逗号与上一项分隔。' });
            entry(j); start = j;
        }
        if (close[text]) { stack.push(close[text]); continue; }
        if (text === ')' || text === ']' || text === '}') {
            if (stack.pop() !== text) { return null; }
            if (!stack.length) {
                if (j > start || entries.length) { entry(j); }
                if (tokens[j - 1] && tokens[j - 1].text === ',' && entries.length > 1 && entries[entries.length - 2].name) {
                    issues.push({ token: tokens[j - 1], anchor: t, kind: 'trailing-comma', text: '多余的逗号：命名连接列表的最后一项后不能保留逗号。' });
                }
                return { entries: entries, issues: issues, begin: tokens[begin], end: t, next: j + 1 };
            }
        }
    }
    return null;
}

function instances(tokens) {
    var found = [];
    for (var i = 0; i < tokens.length; i++) {
        if (!id(tokens[i]) || (i && ['module', 'macromodule', 'function', 'task', '.', '#'].indexOf(tokens[i - 1].text) !== -1)) { continue; }
        var j = i + 1, parameters = null;
        if (tokens[j] && tokens[j].text === '#' && tokens[j + 1] && tokens[j + 1].text === '(') {
            parameters = list(tokens, j + 1); if (!parameters) { continue; } j = parameters.next;
        }
        var moduleToken = tokens[i];
        while (id(tokens[j]) && tokens[j + 1] && tokens[j + 1].text === '(') {
            var ports = list(tokens, j + 1);
            if (!ports || !tokens[ports.next] || [';', ','].indexOf(tokens[ports.next].text) === -1) { break; }
            found.push({ module: moduleToken, name: tokens[j], parameters: parameters, ports: ports });
            i = ports.next;
            if (tokens[i].text !== ',') { break; }
            j = i + 1;
        }
    }
    return found;
}

function entryRange(entry, expression) {
    if (!entry || !entry.tokens.length) { return null; }
    if (entry.name && !expression) { return range(entry.name); }
    var words = entry.name ? entry.tokens.slice(3, -1) : entry.tokens;
    if (!words.length) { return entry.name ? range(entry.name) : null; }
    var end = words[words.length - 1];
    var r = range(words[0]);
    if (end.line === r.line) { r.endColumn = end.column + end.text.length; }
    return r;
}

function locate(item, hints, data) {
    if (item.hasColumn) { return null; }
    var sameLine = data.byLine.get(item.line) || [];
    if (hints.parameterReference) {
        var refs = [];
        data.instances.forEach(function (x) {
            if (!x.parameters || item.line < x.parameters.begin.line || item.line > x.parameters.end.line) { return; }
            x.parameters.entries.forEach(function (entry) {
                var expr = entry.name ? entry.tokens.slice(3, -1) : entry.tokens;
                expr.forEach(function (token) { if (token.line === item.line && token.text === hints.identifier) { refs.push(token); } });
            });
        });
        if (refs.length === 1) { return range(refs[0]); }
    }
    if (hints.identifier) {
        var identifiers = sameLine.filter(function (token) { return token.text === hints.identifier; });
        if (identifiers.length === 1) { return range(identifiers[0]); }
    }
    var candidates = data.instances.filter(function (x) {
        return x.module.line <= item.line && item.line <= x.ports.end.line &&
            (!hints.instance || x.name.text === hints.instance) && (!hints.module || x.module.text === hints.module);
    });
    if (candidates.length !== 1) { return null; }
    var instance = candidates[0], group = instance[hints.list], entries;
    if (hints.syntax) {
        var instanceKey = instance.module.line + ':' + instance.module.column + ':' + instance.name.column;
        if (hints.summary) { return Object.assign(range(instance.name), { instanceKey: instanceKey, summary: true }); }
        var groups = group ? [group] : [instance.ports, instance.parameters].filter(Boolean);
        var issues = [];
        groups.forEach(function (g) {
            g.issues.forEach(function (issue) {
                if (issue.anchor.line === item.line || issue.token.line === item.line) { issues.push(issue); }
            });
        });
        if (issues.length === 1) {
            var mark = range(issues[0].token);
            mark.instanceKey = instanceKey;
            mark.kind = 'icarus-' + issues[0].kind;
            mark.displayMessage = issues[0].text;
            return mark;
        }
        var matching = [];
        groups.forEach(function (g) {
            g.entries.forEach(function (entry) {
                if (entry.tokens.length && entry.tokens[0].line <= item.line && entry.tokens[entry.tokens.length - 1].line >= item.line) { matching.push({ entry: entry, group: g }); }
            });
        });
        if (matching.length === 1 && (matching[0].entry.name || hints.expression || matching[0].group === instance.parameters)) {
            var expression = entryRange(matching[0].entry, true);
            if (expression) {
                expression.instanceKey = instanceKey;
                if (matching[0].group === instance.parameters) {
                    expression.kind = 'icarus-parameter-expression';
                    expression.displayMessage = '参数值语法错误：请检查此参数覆盖的表达式。';
                }
                return expression;
            }
        }
        // Use Icarus's reported line if the expression cannot be narrowed down.
        return { instanceKey: instanceKey };

    }
    if (hints.module && !hints.list) { return range(instance.module); }
    if (!group) { return null; }
    if (hints.excess !== undefined) { return entryRange(group.entries[hints.excess]); }
    if (hints.name) {
        entries = group.entries.filter(function (entry) { return entry.name && entry.name.text === hints.name; });
        if (entries.length === 1 && !hints.duplicate) { return entryRange(entries[0], hints.expression); }
        if (hints.duplicate && entries.length === 2) { return entryRange(entries[1]); }
        if (!entries.length && hints.index !== undefined && group.entries.every(function (entry) { return !entry.name; })) {
            return entryRange(group.entries[hints.index], hints.expression);
        }
    }
    return null;
}

function enrich(items, root) {
    var cache = new Map();
    var enriched = items.map(function (item) {
        if (item.source) { return item; }
        var classified = classify(item.message, item.severity), mark = null, hints = classified.hints;
        if (!item.hasColumn && Object.keys(hints).length && /\.(?:s?v|s?vh)$/i.test(item.file)) {
            if (!cache.has(item.file)) {
                var data = null;
                try {
                    // Disk coordinates stay stable with tabs, GBK comments and multiline connections.
                    var source = rules.decode(fs.readFileSync(item.file)).replace(/^\uFEFF/, '');
                    var tokens = rules.tokenize(source, root);
                    var byLine = new Map();
                    tokens.forEach(function (token) {
                        if (!byLine.has(token.line)) { byLine.set(token.line, []); }
                        byLine.get(token.line).push(token);
                    });
                    data = { byLine: byLine, instances: instances(tokens) };
                } catch (_) { /* Keep the compiler location if the source cannot be read. */ }
                cache.set(item.file, data);
            }
            var data = cache.get(item.file);
            if (data) { mark = locate(item, hints, data); }
        }
        return Object.assign({}, item, { kind: classified.kind, displayMessage: classified.displayMessage }, mark || {});
    });
    var detailed = new Set(), specific = new Set(), seen = new Set();
    function scope(item) { return item.file + ':' + item.instanceKey + ':' + item.severity; }
    function location(item) { return JSON.stringify([scope(item), item.line, item.column, item.endColumn]); }
    enriched.forEach(function (item) {
        if (item.summary || !item.instanceKey) { return; }
        detailed.add(scope(item));
        if (item.kind === 'icarus-port-expression') { specific.add(location(item)); }
    });
    return enriched.filter(function (item) {
        if (item.summary && detailed.has(scope(item))) { return false; }
        if (item.kind === 'icarus-syntax' && item.instanceKey && specific.has(location(item))) { return false; }
        var key = JSON.stringify([item.file, item.line, item.column, item.endColumn, item.severity, item.displayMessage || item.message]);
        if (seen.has(key)) { return false; }
        seen.add(key); return true;
    });
}

function toolFailure(output, code) {
    var top = /unable to find the root module\s+["'`]?([^"'`\r\n]+?)["'`]?(?:\s+in the Verilog source|\r?$)/im.exec(output);
    if (top) { return '找不到顶层模块 ' + top[1] + '；请检查 p4Syntax.topModule 和源码目录'; }
    return 'Icarus 编译失败，未提供可定位的诊断（退出码 ' + code + '）';
}

module.exports = { enrich: enrich, toolFailure: toolFailure };
