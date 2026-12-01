'use strict';

var blocks = {
    module: 'endmodule', macromodule: 'endmodule', begin: 'end',
    case: 'endcase', casex: 'endcase', casez: 'endcase',
    function: 'endfunction', task: 'endtask', generate: 'endgenerate',
    fork: 'join', specify: 'endspecify', interface: 'endinterface', package: 'endpackage', program: 'endprogram'
};
var brackets = { '(': ')', '[': ']', '{': '}' };
var endWords = 'end|endmodule|endcase|endfunction|endtask|endgenerate|join(?:_any|_none)?|endspecify|endinterface|endpackage|endprogram';
var openingDeclarations = 'module|macromodule|function|task|generate|specify|interface|package|program';
var directives = /^\s*`(define|undef|undefineall|include|timescale|default_nettype|resetall|celldefine|endcelldefine|ifdef|ifndef|elsif|else|endif|line|pragma|begin_keywords|end_keywords|unconnected_drive|nounconnected_drive)\b/;
var singleBody = new Set(['if', 'for', 'foreach', 'while', 'repeat', 'always', 'always_comb', 'always_ff', 'always_latch', 'initial', 'forever']);
var withoutCondition = new Set(['else', 'initial', 'forever', 'always', 'always_comb', 'always_ff', 'always_latch']);
var expressionTail = /^(?:,|=|<=|\?|\+|-|\*|\/|\|\||&&|&|\||\^|~\^|\^~|<<|>>|<<<|>>>)$/;

// Only structural tokens matter. Keep comments, string contents and macro names
// out of the block parser; a directive's continuation is opaque to the formatter.
function lex(line, state) {
    var parts = [], j = 0;
    var pattern = /[ \t\r]+|\/\/|\/\*|"|\\\S+|`[\w$]+|[\w$]+|<<<|>>>|<<|>>|<=|>=|\|\||&&|~\^|\^~|[^]/gy;
    while (j < line.length) {
        if (state.comment) {
            var close = line.indexOf('*/', j);
            if (close < 0) { break; }
            j = close + 2;
            state.comment = false;
            continue;
        }
        if (state.string) {
            if (line[j] === '"') { state.string = false; }
            else if (line[j] === '\\') { j++; }
            j++;
            continue;
        }
        pattern.lastIndex = j;
        var word = pattern.exec(line)[0];
        j = pattern.lastIndex;
        if (word === '//') { break; }
        if (word === '/*') { state.comment = true; }
        else if (!/^\s/.test(word)) {
            parts.push(word);
            if (word === '"') { state.string = true; }
        }
    }
    return parts;
}

function sig(stack) { return JSON.stringify(stack); }
function isBracketEnd(token) { return token === ')' || token === ']' || token === '}'; }
function endOf(token) { return /^join(?:_any|_none)?$/.test(token) ? 'join' : token; }
function isEnd(token) { return endOf(token) === 'join' || /^(?:end|endmodule|endcase|endfunction|endtask|endgenerate|endspecify|endinterface|endpackage|endprogram)$/.test(token); }
function top(stack) { return stack[stack.length - 1]; }

function opensSingleBody(words) {
    var i = words[0] === 'else' && words[1] === 'if' ? 1 : 0, start = words[i];
    if (words.length === i + 1) { return withoutCondition.has(start); }
    if (!singleBody.has(start)) { return false; }
    var j = i + 1;
    if (words[j] === '@') { j++; if (words[j] === '*' && j === words.length - 1) { return true; } }
    if (words[j] !== '(') { return false; }
    var depth = 0;
    for (; j < words.length; j++) {
        if (words[j] === '(') { depth++; }
        if (words[j] === ')' && --depth === 0) { return j === words.length - 1; }
    }
    return false;
}

// Produce line-prefix edits only, leaving the document's text, EOLs and existing
// horizontal alignment inside a statement alone. Unknown block shapes fail closed.
function indentEdits(text, options) {
    var lines = text.split(/\r\n|\n/), edits = [], stack = [], branches = [];
    var state = { comment: false, string: false }, macro = false, continuation = false;
    var unit = options.insertSpaces ? ' '.repeat(options.tabSize) : '\t';
    for (var row = 0; row < lines.length; row++) {
        var line = lines[row], body = line.replace(/^\uFEFF/, ''), directive;
        if (macro) { macro = /\\$/.test(line); continue; }
        if (!state.comment && !state.string && (directive = directives.exec(body))) {
            var name = directive[1];
            if (name === 'pragma' && /\bprotect\b/.test(body)) { return []; }
            macro = /\\$/.test(line);
            if (name === 'ifdef' || name === 'ifndef') {
                branches.push({ start: sig(stack), continuation: continuation, end: null, hasElse: false });
            } else if (name === 'elsif' || name === 'else' || name === 'endif') {
                var branch = top(branches), finish = sig(stack);
                if (!branch || (branch.end !== null && branch.end !== finish) || continuation !== branch.continuation) { return []; }
                branch.end = finish;
                if (name === 'endif') {
                    if (!branch.hasElse && finish !== branch.start) { return []; }
                    branches.pop();
                } else {
                    if (branch.hasElse) { return []; }
                    branch.hasElse = name === 'else';
                    stack = JSON.parse(branch.start);
                }
            }
            continue;
        }

        var protectedLine = state.comment || state.string;
        var words = lex(body, state), first = words[0], last = words[words.length - 1];
        if (first && Object.prototype.hasOwnProperty.call(blocks, first) && top(stack) && top(stack).statement) { stack.pop(); }
        var before = stack.length, depth = before, endCount = 0;
        while (isBracketEnd(words[endCount]) || isEnd(words[endCount])) {
            if (stack[depth - 1] && stack[depth - 1].statement) { depth--; }
            if (!stack[depth - 1] || stack[depth - 1].close !== endOf(words[endCount])) { return []; }
            depth--; endCount++;
        }
        // The parentheses in a module header are already one level below the
        // module line. Its closing `);` belongs at the module line's indentation.
        var withinHeader = depth > 0 && stack.slice(0, depth).some(function (frame) { return frame.header; });
        if (withinHeader && (endCount || !stack[depth - 1].header || first === ';')) { depth--; }
        var hanging = continuation && !endCount && !(top(stack) && top(stack).statement);
        if (hanging && !(top(stack) && top(stack).delimiter)) { depth++; }
        if (!protectedLine && /[^ \t]/.test(body)) {
            var indent = /^[ \t]*/.exec(body)[0], wanted = unit.repeat(depth);
            // Keep deliberate hanging alignment in a continued declaration/value.
            var columns = indent.split('').reduce(function (n, c) { return c === '\t' ? n + options.tabSize - (n % options.tabSize) : n + 1; }, 0);
            if (!(hanging && columns > depth * options.tabSize) && indent !== wanted) {
                var bom = line[0] === '\uFEFF' ? 1 : 0;
                edits.push({ line: row, start: bom, end: bom + indent.length, text: wanted });
            }
        }

        for (var i = 0; i < words.length; i++) {
            var word = words[i], frame = top(stack);
            if (Object.prototype.hasOwnProperty.call(brackets, word)) {
                stack.push({ close: brackets[word], delimiter: true });
            } else if (isBracketEnd(word)) {
                if (!frame || frame.close !== word) { return []; }
                stack.pop();
            } else if (isEnd(word)) {
                while (top(stack) && top(stack).statement) { stack.pop(); }
                if (!top(stack) || top(stack).close !== endOf(word)) { return []; }
                stack.pop();
            } else if (Object.prototype.hasOwnProperty.call(blocks, word) && !(frame && frame.delimiter)) {
                // `disable fork;` and `wait fork;` refer to existing processes.
                if (word === 'fork' && /^(?:wait|disable)$/.test(words[i - 1] || '')) { continue; }
                // SystemVerilog interface ports and prototypes need a fuller parser.
                if ((word === 'task' || word === 'function') && /^(?:extern|pure|import|export)$/.test(first)) { continue; }
                stack.push({ close: blocks[word], header: /^(?:module|macromodule|interface|program)$/.test(word) });
            } else if (word === ';') {
                while (top(stack) && top(stack).statement) { stack.pop(); }
                if (top(stack) && top(stack).header) { top(stack).header = false; }
            }
        }
        if (words.length) {
            var current = top(stack), caseLabel = current && current.close === 'endcase' && last === ':' && words.indexOf('?') === -1;
            if (caseLabel || opensSingleBody(words)) { stack.push({ statement: true }); }
            continuation = !(top(stack) && top(stack).statement) &&
                (expressionTail.test(last) && (last !== ',' || !(top(stack) && top(stack).delimiter)) ||
                (last === ':' && !caseLabel && (continuation || words.indexOf('?') !== -1)));
        }
    }
    return branches.length ? [] : edits;
}

function languageConfiguration(vscode) {
    var trail = '\\s*(?://.*)?$';
    var prefix = '(?:"(?:\\\\.|[^"\\\\])*"|/\\*.*?\\*/|/(?![/*])|[^"/])*';
    var begin = '\\bbegin(?:\\s*:\\s*[\\w$]+)?';
    var open = '(?:' + begin + '|\\bfork|[(\\[{])' + trail;
    var structure = '^(?!\\s*`)\\s*(?:' + prefix + open + '|(?:' + openingDeclarations + ')\\b(?![^/]*\\b(?:' + endWords + ')\\b)[^/]*' + trail + '|(?:unique\\s+|priority\\s+)?case[xz]?\\s*\\([^/]*\\)' + trail + ')';
    var control = '^\\s*(?:else\\s+)?(?:if|for|foreach|while|repeat|always(?:_ff|_comb|_latch)?)\\s*@?\\s*\\((?:[^()/]|\\([^()/]*\\))*\\)' + trail;
    var single = control + '|^\\s*(?:else|initial|forever|always(?:_comb|_ff|_latch)?)' + trail + '|^\\s*[\\w$\',]+\\s*:' + trail;
    return {
        indentationRules: {
            increaseIndentPattern: new RegExp(structure),
            decreaseIndentPattern: new RegExp('^\\s*(?:' + endWords + ')\\b|^\\s*[)\\]}]'),
            indentNextLinePattern: new RegExp(single),
            unIndentedLinePattern: /^\s*`(?:ifdef|ifndef|elsif|else|endif|define|include|timescale|default_nettype)\b/
        },
        onEnterRules: [
            { beforeText: /\(\s*$/, afterText: /^\s*\)/, action: { indentAction: vscode.IndentAction.IndentOutdent } },
            { beforeText: /\{\s*$/, afterText: /^\s*\}/, action: { indentAction: vscode.IndentAction.IndentOutdent } },
            { beforeText: /\[\s*$/, afterText: /^\s*\]/, action: { indentAction: vscode.IndentAction.IndentOutdent } },
            { beforeText: new RegExp(structure), afterText: /^\s*$/, action: { indentAction: vscode.IndentAction.Indent } }
        ]
    };
}

function register(vscode, context) {
    var ids = ['verilog', 'systemverilog'], config = languageConfiguration(vscode);
    var selector = ids.map(function (id) { return { language: id }; });
    function editFor(edit) { return vscode.TextEdit.replace(new vscode.Range(edit.line, edit.start, edit.line, edit.end), edit.text); }
    ids.forEach(function (id) { context.subscriptions.push(vscode.languages.setLanguageConfiguration(id, config)); });
    context.subscriptions.push(vscode.languages.registerDocumentFormattingEditProvider(selector, {
        provideDocumentFormattingEdits: function (document, options, token) {
            if (token.isCancellationRequested) { return []; }
            return indentEdits(document.getText(), options).map(editFor);
        }
    }));
    context.subscriptions.push(vscode.languages.registerOnTypeFormattingEditProvider(selector, {
        provideOnTypeFormattingEdits: function (document, position, typed, options, token) {
            if (typed !== '\n' || !position.line || token.isCancellationRequested) { return []; }
            // The built-in rules provide immediate indentation. Reconcile only
            // the new empty line against structural nesting, even with grammars
            // that give the native rules an incomplete view of the previous line.
            var line = document.lineAt(position.line).text;
            if (!/^[ \t]*$/.test(line)) { return []; }
            var text = document.getText(), offset = document.offsetAt(new vscode.Position(position.line, line.length));
            var edit = indentEdits(text.slice(0, offset) + '__p4_indent_probe;' + text.slice(offset), options)
                .filter(function (candidate) { return candidate.line === position.line; })[0];
            return edit ? [editFor(edit)] : [];
        }
    }, '\n'));
}

module.exports = { indentEdits: indentEdits, register: register };
