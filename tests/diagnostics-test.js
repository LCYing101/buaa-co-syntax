'use strict';
var assert = require('assert'), fs = require('fs'), path = require('path');
var engine = require('../extension/src/engine');
var diagnostic = require('../extension/src/diagnostics');
var extension = path.resolve(__dirname, '..', 'extension');
var root = fs.mkdtempSync(path.join(__dirname, 'fixtures', 'diagnostics-'));
var file = path.join(root, 'mips.v');
var checks = [];

async function check(label, instance, kind, marked, message, options) {
    options = options || {};
    var source = '`timescale 1ns/1ps\nmodule mips(input clk, reset);\n' + instance + '\nendmodule\n' +
        'module child #(parameter WIDTH=1, SIZE=2, localparam LP=1)(input clk, reset); endmodule\n';
    fs.writeFileSync(file, source);
    var result = await engine.compile(extension, root, { sourceDirectories: ['.'], topModule: 'mips', standard: '2012',
        rules: { undrivenSignals: false, assignmentStyle: false, duplicateCase: false } }).promise;
    var matches = result.diagnostics.filter(function (d) { return d.kind === 'icarus-' + kind; });
    assert.strictEqual(matches.length, 1, JSON.stringify(result.diagnostics) + '\n' + result.stderr);
    var d = matches[0], lines = source.split('\n');
    assert.strictEqual(d.file, file);
    assert.strictEqual(lines[d.line].slice(d.column, d.endColumn), marked, label);
    assert(message.test(d.displayMessage), d.displayMessage);
    assert.strictEqual(d.severity, options.warning ? 'warning' : 'error', label);
    if (options.line !== undefined) { assert.strictEqual(d.line + 1, options.line, label); }
    if (options.only) { assert.strictEqual(result.diagnostics.length, 1, JSON.stringify(result.diagnostics)); }
    checks.push(label);
}

async function run() {
    await check('unknown port among same-line instances', 'child good(.clk(clk), .reset(reset)); child bad(.typo(clk), .reset(reset));', 'unknown-port', 'typo', /未知端口.*bad.*typo/);
    await check('duplicate port marks second connection', 'child u(\n\t.clk(clk),\n\t.clk(reset));', 'duplicate-port', 'clk', /重复连接/, { line: 5 });
    await check('unknown parameter marks exact name', 'child #(\n\t.WIDTH(1), .MISSING(4)\n) u(.clk(clk), .reset(reset));', 'unknown-parameter', 'MISSING', /未知参数.*MISSING/);
    await check('localparam cannot be overridden', 'child #(.LP(4)) u(.clk(clk), .reset(reset));', 'localparam-override', 'LP', /局部参数/);
    await check('extra positional parameter', 'child #(1, 2, 7) u(.clk(clk), .reset(reset));', 'parameter-count', '7', /参数过多/, { warning: true });
    await check('nonconstant override marks signal inside expression', 'child #(.WIDTH(clk)) u(.clk(clk), .reset(reset));', 'constant-expression', 'clk', /常量表达式/);
    await check('invalid override marks parameter value', 'child #(\n .WIDTH(??)\n) u(.clk(clk), .reset(reset));', 'parameter-expression', '??', /参数值语法错误/, { only: true });
    await check('missing delimiter marks next connection', 'child u(\n .clk(clk)\n .reset(reset)\n);', 'missing-comma', '.', /缺少逗号/, { line: 5, only: true });
    await check('trailing delimiter before closing line marks comma', 'child u(\n .clk(clk),\n .reset(reset),\n);', 'trailing-comma', ',', /多余的逗号/, { line: 5, only: true });
    await check('invalid connection expression avoids duplicate generic error', 'child u(\n .clk(clk),\n .reset(??)\n);', 'port-expression', '??', /端口连接表达式/, { only: true });
    await check('width mismatch stays a warning without a phantom error', 'child u(\n .clk(4\'b0000), .reset(reset)\n);', 'port-width', "4'b0000", /位宽不符.*1 位.*4 位/, { warning: true, only: true });

    var explicit = engine.parseDiagnostics(file + ':4:7: error: unexpected test message\n', root);
    var enriched = diagnostic.enrich(explicit, root)[0];
    assert.deepStrictEqual([enriched.line, enriched.column, enriched.kind], [3, 6, 'icarus-other-error']);
    assert(/未分类.*unexpected test message/.test(enriched.displayMessage));
    checks.push('explicit column preserved; unfamiliar error retains original text');
    fs.writeFileSync(path.join(__dirname, 'diagnostics-results.json'), JSON.stringify({ passed: true, checks: checks }, null, 2));
    checks.forEach(function (label) { console.log('PASS ' + label); });
}

run().catch(function (error) { console.error(error.stack); process.exitCode = 1; });
