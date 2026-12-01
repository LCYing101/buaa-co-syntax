'use strict';
// Small token/statement parser, not regex matching over Verilog source. The input
// is ivlpp output with `line directives: inactive branches and macros are handled
// by the same preprocessor as the compiler. Unknown expressions are not guessed.
var path = require('path');
var TextDecoder = require('util').TextDecoder;
var ZERO = BigInt(0), ONE = BigInt(1), MAX_WIDTH = 4096;

function decode(buffer) {
    // File names emitted by ivlpp are UTF-8, while individual source files may
    // contain GBK comments. Decode lines independently to preserve both.
    return buffer.toString('latin1').split('\n').map(function (line) {
        var bytes = Buffer.from(line, 'latin1');
        try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
        catch (_) { return new TextDecoder('gbk').decode(bytes); }
    }).join('\n');
}

function tokenize(source, root) {
    var tokens = [], file = path.join(root, 'unknown.v'), row = 0, block = false;
    source.split(/\r?\n/).forEach(function (line) {
        var directive = !block && /^\s*`line\s+(\d+)\s+"(.*)"\s+\d+/.exec(line);
        if (directive) {
            // ivlpp writes Windows backslashes literally in file names.
            file = path.resolve(root, directive[2].replace(/\\"/g, '"'));
            row = Number(directive[1]) - 1; return;
        }
        var column = 0;
        while (column < line.length) {
            if (block) {
                var finish = line.indexOf('*/', column);
                if (finish < 0) { break; }
                column = finish + 2; block = false; continue;
            }
            var rest = line.slice(column), match;
            if (/^\s/.test(rest)) { column++; continue; }
            if (rest.slice(0, 2) === '//') { break; }
            if (rest.slice(0, 2) === '/*') { block = true; column += 2; continue; }
            if (rest[0] === '`') { break; } // compiler directives, e.g. `timescale
            match = /^(?:"(?:\\.|[^"\\])*"|\\[^\s]+|(?:\d[\d_]*)?\s*'[sS]?[bBoOdDhH]\s*[0-9a-fA-F_xXzZ?]+|'[01xXzZ]|\d[\d_]*|[a-zA-Z_$][\w$]*|===|!==|>>>|<<<|==|!=|<=|>=|&&|\|\||<<|>>|\*\*|\+:|-:|\+\+|--|.)/.exec(rest);
            var text = match[0];
            tokens.push({ text: text.replace(/\s/g, text[0] === '"' ? '$&' : ''), file: file, line: row, column: column });
            column += text.length;
        }
        row++;
    });
    return tokens;
}

function mask(width) { return (ONE << BigInt(width)) - ONE; }
function vector(value, width, signed) {
    if (!Number.isInteger(width) || width < 1 || width > MAX_WIDTH) { return null; }
    return { value: value & mask(width), width: width, signed: !!signed };
}
function resize(value, width, sign) {
    if (!value) { return null; }
    var number = value.value;
    if (width > value.width && sign && (number & (ONE << BigInt(value.width - 1)))) {
        number |= mask(width) ^ mask(value.width);
    }
    return vector(number, width, value.signed);
}
function signedValue(v) {
    return v.signed && (v.value & (ONE << BigInt(v.width - 1))) ? v.value - (ONE << BigInt(v.width)) : v.value;
}
function literal(text) {
    var m = /^(\d[\d_]*)?'([sS]?)([bBoOdDhH])([\da-fA-F_xXzZ?]+)$/.exec(text);
    if (m) {
        var digits = m[4].replace(/_/g, ''), base = m[3].toLowerCase();
        if (/[xz?]/i.test(digits)) { return null; }
        var prefix = { b: '0b', o: '0o', d: '', h: '0x' }[base];
        try {
            var number = BigInt(prefix + digits);
            return vector(number, m[1] ? Number(m[1].replace(/_/g, '')) : Math.max(32, number.toString(2).length), !!m[2]);
        } catch (_) { return null; }
    }
    if (/^\d[\d_]*$/.test(text)) {
        var n = BigInt(text.replace(/_/g, '')); return vector(n, Math.max(32, n.toString(2).length + 1), true);
    }
    return null;
}

function caseValue(label, resolve, contextWidth, contextSigned) {
    var value = evaluate(expression(label), resolve, contextWidth, contextSigned);
    if (value) { return { bits: value.value.toString(2).padStart(value.width, '0'), width: value.width, signed: value.signed }; }
    if (label.length !== 1) { return null; }
    var match = /^(\d+)'([sS]?)([bBoOhH])([0-9a-fA-F_xXzZ?]+)$/.exec(label[0].text.replace(/_/g, ''));
    if (!match) { return null; }
    var width = Number(match[1]), group = { b: 1, o: 3, h: 4 }[match[3].toLowerCase()];
    if (width < 1 || width > MAX_WIDTH) { return null; }
    var bits = '';
    for (var i = 0; i < match[4].length; i++) {
        var digit = match[4][i].toLowerCase();
        bits += /[xz?]/.test(digit) ? (digit === '?' ? 'z' : digit).repeat(group) : parseInt(digit, Math.pow(2, group)).toString(2).padStart(group, '0');
    }
    var fill = /^[xz]/.test(bits) ? bits[0] : '0';
    return { bits: bits.padStart(width, fill).slice(-width), width: width, signed: !!match[2] };
}

var precedence = { '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '===': 6, '!==': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, '<<': 8, '>>': 8, '>>>': 8, '<<<': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10 };
function expression(tokens) {
    var i = 0;
    function parse(min) {
        var token = tokens[i++], left;
        if (!token) { throw new Error('incomplete'); }
        var t = token.text;
        if (t === '(') { left = parse(0); if (!tokens[i] || tokens[i++].text !== ')') { throw new Error('paren'); } }
        else if (['+', '-', '~', '!'].indexOf(t) >= 0) { left = { op: 'unary' + t, a: parse(11) }; }
        else if (t === '{') {
            var items = [parse(0)], repeat = null;
            if (tokens[i] && tokens[i].text === '{') {
                repeat = items[0]; i++; items = [parse(0)];
                while (tokens[i] && tokens[i].text === ',') { i++; items.push(parse(0)); }
                if (!tokens[i] || tokens[i++].text !== '}') { throw new Error('concat'); }
            } else {
                while (tokens[i] && tokens[i].text === ',') { i++; items.push(parse(0)); }
            }
            if (!tokens[i] || tokens[i++].text !== '}') { throw new Error('concat'); }
            left = { op: 'concat', items: items, repeat: repeat };
        } else if (literal(t)) { left = { op: 'literal', v: literal(t) }; }
        else if (/^[a-zA-Z_$][\w$]*$/.test(t)) { left = { op: 'name', name: t }; }
        else { throw new Error('unsupported'); }
        while (tokens[i] && precedence[tokens[i].text] >= min) {
            var op = tokens[i++].text;
            left = { op: op, a: left, b: parse(precedence[op] + 1) };
        }
        return left;
    }
    try { var tree = parse(0); return i === tokens.length ? tree : null; } catch (_) { return null; }
}

function evaluate(tree, resolve, contextWidth, contextSigned) {
    if (!tree) { return null; }
    var op = tree.op, a, b, width, sign;
    if (op === 'literal' || op === 'name') {
        a = op === 'literal' ? tree.v : resolve(tree.name);
        if (!a || !contextWidth) { return a; }
        return Object.assign({}, resize(a, Math.max(a.width, contextWidth), a.signed && contextSigned !== false), { signed: contextSigned === undefined ? a.signed : contextSigned });
    }
    if (op === 'concat') {
        var items = tree.items.map(function (x) { return evaluate(x, resolve); });
        if (items.some(function (x) { return !x; })) { return null; }
        width = 0; var number = ZERO;
        items.forEach(function (x) { width += x.width; number = (number << BigInt(x.width)) | x.value; });
        var repetitions = tree.repeat ? evaluate(tree.repeat, resolve) : vector(ONE, 32, true);
        if (!repetitions || repetitions.value < ONE || repetitions.value > BigInt(MAX_WIDTH) || width * Number(repetitions.value) > MAX_WIDTH) { return null; }
        var concatenated = ZERO;
        for (var n = 0; n < Number(repetitions.value); n++) { concatenated = (concatenated << BigInt(width)) | number; }
        a = vector(concatenated, width * Number(repetitions.value), false);
        return contextWidth ? resize(a, Math.max(a.width, contextWidth), false) : a;
    }
    a = evaluate(tree.a, resolve);
    if (!a) { return null; }
    if (op.indexOf('unary') === 0) {
        width = Math.max(a.width, contextWidth || 0);
        sign = contextSigned === undefined ? a.signed : contextSigned;
        a = evaluate(tree.a, resolve, width, sign);
        if (op === 'unary!') { return vector(a.value === ZERO ? ONE : ZERO, 1, false); }
        return vector(op === 'unary-' ? -a.value : op === 'unary~' ? ~a.value : a.value, width, sign);
    }
    b = evaluate(tree.b, resolve); if (!b) { return null; }
    var shift = /^(<<|>>|>>>|<<<)$/.test(op), logical = precedence[op] <= 2 || precedence[op] === 6 || precedence[op] === 7;
    width = Math.max(a.width, shift ? 0 : b.width, logical ? 0 : contextWidth || 0);
    sign = !logical && contextSigned !== undefined ? contextSigned : shift ? a.signed : a.signed && b.signed;
    a = resize(evaluate(tree.a, resolve, width, sign), width, sign);
    b = shift ? b : resize(evaluate(tree.b, resolve, width, sign), width, sign);
    if (!a || !b) { return null; }
    var av = sign ? signedValue(Object.assign({}, a, { signed: true })) : a.value;
    var bv = sign ? signedValue(Object.assign({}, b, { signed: true })) : b.value;
    var value;
    switch (op) {
    case '+': value = av + bv; break;
    case '-': value = av - bv; break;
    case '*': value = av * bv; break;
    case '/': if (bv === ZERO) { return null; } value = av / bv; break;
    case '%': if (bv === ZERO) { return null; } value = av % bv; break;
    case '&': value = a.value & b.value; break;
    case '|': value = a.value | b.value; break;
    case '^': value = a.value ^ b.value; break;
    case '<<': case '<<<': case '>>': case '>>>':
        if (b.value > BigInt(MAX_WIDTH)) { return null; }
        value = op === '<<' || op === '<<<' ? a.value << b.value : (op === '>>>' && sign ? av : a.value) >> b.value; break;
    case '==': case '===': value = av === bv ? ONE : ZERO; break;
    case '!=': case '!==': value = av !== bv ? ONE : ZERO; break;
    case '<': value = av < bv ? ONE : ZERO; break;
    case '>': value = av > bv ? ONE : ZERO; break;
    case '<=': value = av <= bv ? ONE : ZERO; break;
    case '>=': value = av >= bv ? ONE : ZERO; break;
    case '&&': value = av !== ZERO && bv !== ZERO ? ONE : ZERO; break;
    case '||': value = av !== ZERO || bv !== ZERO ? ONE : ZERO; break;
    default: return null;
    }
    return vector(value, logical ? 1 : width, logical ? false : sign);
}

function split(tokens, separator) {
    var result = [], start = 0, depth = 0;
    tokens.forEach(function (t, i) {
        if (['(', '[', '{'].indexOf(t.text) >= 0) { depth++; }
        if ([')', ']', '}'].indexOf(t.text) >= 0) { depth--; }
        if (!depth && t.text === separator) { result.push(tokens.slice(start, i)); start = i + 1; }
    });
    result.push(tokens.slice(start)); return result;
}

function moduleSymbols(tokens) {
    var parameters = {}, signals = {}, ambiguous = {}, inputs = [], skip = null;
    var declarations = ['parameter', 'localparam', 'input', 'output', 'inout', 'wire', 'reg', 'logic', 'integer', 'int'];
    for (var i = 0; i < tokens.length; i++) {
        var keyword = tokens[i].text;
        if (keyword === 'function' || keyword === 'task') { skip = keyword === 'function' ? 'endfunction' : 'endtask'; }
        if (skip) { if (keyword === skip) { skip = null; } continue; }
        if (declarations.indexOf(keyword) < 0) { continue; }
        var param = keyword === 'parameter' || keyword === 'localparam';
        var signed = keyword === 'integer' || keyword === 'int', range = null;
        var j = i + 1;
        while (tokens[j] && ['wire', 'reg', 'logic', 'signed', 'unsigned', 'integer', 'int'].indexOf(tokens[j].text) >= 0) {
            if (['signed', 'integer', 'int'].indexOf(tokens[j].text) >= 0) { signed = true; } j++;
        }
        if (tokens[j] && tokens[j].text === '[') {
            var end = j + 1, d = 1;
            while (end < tokens.length && d) { if (tokens[end].text === '[') { d++; } if (tokens[end].text === ']') { d--; } end++; }
            range = split(tokens.slice(j + 1, end - 1), ':'); j = end;
        }
        while (tokens[j] && /^[a-zA-Z_$][\w$]*$/.test(tokens[j].text) && declarations.indexOf(tokens[j].text) < 0) {
            var name = tokens[j++].text, expr = [], depth = 0;
            if (keyword === 'input' && inputs.indexOf(name) < 0) { inputs.push(name); }
            // Unpacked array dimensions do not change a vector's element width.
            while (tokens[j] && tokens[j].text === '[') {
                j++; var brackets = 1;
                while (tokens[j] && brackets) { if (tokens[j].text === '[') { brackets++; } if (tokens[j].text === ']') { brackets--; } j++; }
            }
            if (tokens[j] && tokens[j].text === '=') {
                j++; var start = j;
                while (tokens[j]) {
                    var t = tokens[j].text;
                    if (!depth && [',', ';', ')'].indexOf(t) >= 0) { break; }
                    if (['(', '[', '{'].indexOf(t) >= 0) { depth++; }
                    if ([')', ']', '}'].indexOf(t) >= 0) { depth--; }
                    j++;
                }
                expr = tokens.slice(start, j);
            }
            var entry = { tree: expression(expr), range: range, signed: signed, integer: keyword === 'integer' || keyword === 'int', explicitSign: signed || !!range };
            if (param) {
                if (parameters[name]) { ambiguous[name] = true; } parameters[name] = entry;
            } else { signals[name] = entry; }
            if (!tokens[j] || tokens[j].text !== ',' || !tokens[j + 1] || declarations.indexOf(tokens[j + 1].text) >= 0) { break; }
            j++;
        }
    }
    var resolving = {}, cache = {};
    function rangeWidth(entry) {
        if (!entry.range) { return entry.integer ? 32 : 1; }
        if (entry.range.length !== 2) { return null; }
        var a = evaluate(expression(entry.range[0]), resolve), b = evaluate(expression(entry.range[1]), resolve);
        return a && b ? Number(a.value > b.value ? a.value - b.value : b.value - a.value) + 1 : null;
    }
    function resolve(name) {
        if (Object.prototype.hasOwnProperty.call(cache, name)) { return cache[name]; }
        if (!parameters[name] || resolving[name] || ambiguous[name]) { return null; }
        resolving[name] = true; var p = parameters[name], width = p.range || p.integer ? rangeWidth(p) : null;
        var value = evaluate(p.tree, resolve, width);
        if (value && width) { value = resize(value, width, value.signed); }
        if (value && p.explicitSign) { value = Object.assign({}, value, { signed: p.signed }); }
        delete resolving[name]; cache[name] = value; return value;
    }
    function selector(tokens) {
        var value = evaluate(expression(tokens), resolve);
        if (value) { return value; }
        if (tokens.length === 1 && signals[tokens[0].text]) {
            var s = signals[tokens[0].text], w = rangeWidth(s); return w ? vector(ZERO, w, s.signed) : null;
        }
        // Common P4 selector: a constant bit/part select.
        if (tokens.length >= 4 && signals[tokens[0].text] && tokens[1].text === '[' && tokens[tokens.length - 1].text === ']') {
            var parts = split(tokens.slice(2, -1), ':'), left = evaluate(expression(parts[0]), resolve);
            var right = parts[1] && evaluate(expression(parts[1]), resolve);
            if (left && (!parts[1] || right)) { return vector(ZERO, right ? Math.abs(Number(left.value - right.value)) + 1 : 1, false); }
        }
        return null;
    }
    return { resolve: resolve, selector: selector, ambiguous: Object.keys(ambiguous).length > 0, inputs: inputs };
}

function topInputs(source, root, top) {
    var tokens = tokenize(source, root);
    for (var i = 0; i < tokens.length; i++) {
        if (tokens[i].text !== 'module' || !tokens[i + 1] || tokens[i + 1].text !== top) { continue; }
        var start = i++;
        while (i < tokens.length && tokens[i].text !== 'endmodule') { i++; }
        return moduleSymbols(tokens.slice(start, i)).inputs;
    }
    return [];
}

function analyze(source, root, options) {
    options = options || {};
    var all = tokenize(source, root), diagnostics = [];
    function warn(token, code, message) {
        diagnostics.push({ file: token.file, line: token.line, column: token.column, severity: 'warning', source: 'BUAA CO Syntax 规则', code: code, message: message });
    }
    function inspect(tokens) {
        var symbols = moduleSymbols(tokens), i = 0;
        function is(t) { return tokens[i] && tokens[i].text === t; }
        function group(open, close) {
            if (!is(open)) { return []; } var start = ++i, depth = 1;
            while (i < tokens.length && depth) { if (is(open)) { depth++; } if (is(close)) { depth--; } i++; }
            return tokens.slice(start, i - 1);
        }
        function untilSemicolon() {
            var start = i, depth = 0;
            while (i < tokens.length) {
                var t = tokens[i].text;
                if (!depth && (t === ';' || t === 'end' || t === 'endcase' || t === 'endmodule')) { break; }
                if (['(', '[', '{'].indexOf(t) >= 0) { depth++; }
                if ([')', ']', '}'].indexOf(t) >= 0) { depth--; }
                i++;
            }
            var result = tokens.slice(start, i); if (is(';')) { i++; } return result;
        }
        function assignment(statement, kind) {
            if (!options.assignmentStyle || !kind || !statement.length) { return; }
            var index = 0;
            // Only accept an actual lvalue followed by an assignment operator.
            // Comparisons in conditions, calls, declarations and loop headers
            // never arrive here as assignments.
            function lvalue() {
                if (!statement[index]) { return false; }
                if (statement[index].text === '{') {
                    index++; if (!lvalue()) { return false; }
                    while (statement[index] && statement[index].text === ',') { index++; if (!lvalue()) { return false; } }
                    return statement[index] && statement[index++].text === '}';
                }
                if (!/^(?:[a-zA-Z_][\w$]*|\\\S+)$/.test(statement[index].text)) { return false; }
                index++;
                while (statement[index]) {
                    if (statement[index].text === '.') { index += 2; }
                    else if (statement[index].text === '[') {
                        var depth = 1; index++;
                        while (statement[index] && depth) { if (statement[index].text === '[') { depth++; } if (statement[index].text === ']') { depth--; } index++; }
                    } else { break; }
                }
                return true;
            }
            if (!lvalue() || !statement[index]) { return; }
            var operator = statement[index];
            if (kind === 'comb' && operator.text === '<=') {
                warn(operator, 'comb-nonblocking', '组合逻辑中使用了非阻塞赋值 <=；建议改用阻塞赋值 =，并核对赋值顺序。');
            }
            if (kind === 'seq' && operator.text === '=') {
                warn(operator, 'seq-blocking', '时序逻辑中使用了阻塞赋值 =；状态寄存器建议使用非阻塞赋值 <=。若为有意使用的临时变量，请核对。');
            }
        }
        function checkCase(selector, labels, caseKind) {
            if (!options.duplicateCase) { return; }
            var seen = {}, expressions = {}, shape = symbols.selector(selector);
            var values = labels.map(function (label) { return caseValue(label, symbols.resolve); });
            var known = !!shape && values.every(function (v) { return !!v; }) && !symbols.ambiguous;
            var width = known ? Math.max.apply(null, [shape.width].concat(values.map(function (v) { return v.width; }))) : 0;
            var signed = known && shape.signed && values.every(function (v) { return v.signed; });
            if (known) {
                values = labels.map(function (label) { return caseValue(label, symbols.resolve, width, signed); });
                if (values.some(function (v) { return !v; })) { known = false; }
            }
            labels.forEach(function (label, index) {
                if (!label.length) { return; }
                var text = label.map(function (t) { return t.text; }).join('');
                // Identical identifiers/literals remain duplicates even when a
                // parameter is overridden; never equate side-effectful calls.
                var simple = label.length === 1 && (/^[a-zA-Z_][\w$]*$/.test(text) || /^\d*'[sS]?[bBoOdDhH][\da-fA-F_xXzZ?]+$/.test(text));
                var key = known ? values[index].bits.padStart(width, signed ? values[index].bits[0] : '0') : null;
                if (key !== null && caseKind === 'casez') { key = key.replace(/z/g, '?'); }
                if (key !== null && caseKind === 'casex') { key = key.replace(/[xz]/g, '?'); }
                var previous = key !== null ? seen[key] : simple ? expressions[text] : null;
                if (previous) {
                    warn(label[0], 'duplicate-case', 'case 分支重复：' + text + ' 与 ' + previous.text + ' 相同（首次位于 ' + path.basename(previous.token.file) + ':' + (previous.token.line + 1) + '；常量按源码默认参数计算）。');
                } else {
                    var record = { text: text, token: label[0] };
                    if (key !== null) { seen[key] = record; } if (simple) { expressions[text] = record; }
                }
            });
        }
        function statement(kind) {
            if (!tokens[i]) { return; }
            var start = i, t = tokens[i].text;
            if (t === 'begin' || t === 'fork') {
                i++; if (is(':')) { i += 2; }
                while (i < tokens.length && !is('end') && !is('join') && !is('join_any') && !is('join_none') && !is('endmodule')) {
                    var before = i; statement(kind); if (i <= before) { i++; }
                }
                i++; if (is(':')) { i += 2; } return;
            }
            if (t === 'if') {
                i++; group('(', ')'); statement(kind); if (is('else')) { i++; statement(kind); } return;
            }
            if (['for', 'while', 'repeat', 'wait'].indexOf(t) >= 0) { i++; group('(', ')'); statement(kind); return; }
            if (t === 'forever') { i++; statement(kind); return; }
            if (t === '@') { i++; if (is('(')) { group('(', ')'); } else { i++; } statement(kind); return; }
            if (t === '#') { i++; if (is('(')) { group('(', ')'); } else { i++; } statement(kind); return; }
            if (['case', 'casex', 'casez'].indexOf(t) >= 0) {
                i++; var selector = group('(', ')'), labels = [];
                while (i < tokens.length && !is('endcase') && !is('endmodule')) {
                    if (is('default')) { i++; if (is(':')) { i++; } statement(kind); continue; }
                    var labelStart = i, depth = 0, ternary = 0;
                    while (i < tokens.length) {
                        var labelToken = tokens[i].text;
                        if (!depth && labelToken === ':' && !ternary) { break; }
                        if (['(', '[', '{'].indexOf(labelToken) >= 0) { depth++; }
                        if ([')', ']', '}'].indexOf(labelToken) >= 0) { depth--; }
                        if (!depth && labelToken === '?') { ternary++; }
                        if (!depth && labelToken === ':' && ternary) { ternary--; }
                        if (labelToken === 'endcase') { break; } i++;
                    }
                    labels = labels.concat(split(tokens.slice(labelStart, i), ','));
                    if (!is(':')) { break; } i++; statement(kind);
                }
                if (is('endcase')) { i++; } checkCase(selector, labels, t); return;
            }
            if (t === 'unique' || t === 'unique0' || t === 'priority') { i++; statement(kind); return; }
            if (t === ';') { i++; return; }
            assignment(untilSemicolon(), kind);
            if (i === start) { i++; }
        }
        while (i < tokens.length) {
            var keyword = tokens[i++].text;
            if (keyword === 'function' || keyword === 'task') {
                var endKeyword = keyword === 'function' ? 'endfunction' : 'endtask';
                while (i < tokens.length && !is(endKeyword)) { i++; } i++; continue;
            }
            if (['always', 'always_comb', 'always_ff', 'always_latch', 'initial'].indexOf(keyword) >= 0) {
                var kind = keyword === 'always_comb' || keyword === 'always_latch' ? 'comb' : keyword === 'always_ff' ? 'seq' : null;
                if (is('@')) {
                    i++; var event = is('(') ? group('(', ')') : [tokens[i++]];
                    if (event.some(function (t) { return t && (t.text === 'posedge' || t.text === 'negedge'); })) { kind = 'seq'; }
                    else if (event.length) { kind = 'comb'; }
                }
                statement(kind);
            }
        }
    }
    for (var i = 0; i < all.length; i++) {
        if (all[i].text !== 'module') { continue; }
        var start = i++;
        while (i < all.length && all[i].text !== 'endmodule') { i++; }
        inspect(all.slice(start, i));
    }
    return diagnostics;
}

module.exports = { analyze: analyze, decode: decode, tokenize: tokenize, topInputs: topInputs };
