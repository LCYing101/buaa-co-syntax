'use strict';
var assert = require('assert'), fs = require('fs'), path = require('path');
var extension = path.resolve(__dirname, '..', 'extension');
var engine = require(path.join(extension, 'src', 'engine'));
var root = path.join(__dirname, 'fixtures', '中文 空格工程');
var src = path.join(root, 'src');
var checks = [];
function write(name, content) { fs.writeFileSync(path.join(src, name), content); }
async function compile(options) {
    return engine.compile(extension, root, Object.assign({ sourceDirectories: ['src'], topModule: 'mips' }, options || {})).promise;
}
function record(name) { checks.push(name); console.log('PASS ' + name); }
async function run() {
    assert(fs.existsSync(src), 'Fixtures must be prepared by build.py');
    var before = fs.readFileSync(path.join(src, 'ALU.v'));
    var result = await compile();
    assert.strictEqual(result.code, 0, result.stderr); assert.strictEqual(result.files.length, 2);
    assert(fs.readFileSync(path.join(src, 'ALU.v')).equals(before));
    record('GBK comments, Chinese and spaced paths, and multi-file compilation');
    var header = path.join(root, 'defs.vh');
    fs.writeFileSync(header, '`define P4_ONE 1\'b1\n');
    for (var includeName of ['defs.vh', '../defs.vh']) {
        write('ALU.v', '`include "' + includeName + '"\nmodule ALU(input a, output b); assign b=a & `P4_ONE; endmodule\n');
        result = await compile(); assert.strictEqual(result.code, 0, result.stderr);
    }
    fs.writeFileSync(path.join(src, 'ALU.v'), before); fs.unlinkSync(header);
    record('includes relative to project root and source directory');
    var original = fs.readFileSync(path.join(src, 'mips.v'));
    write('mips.v', 'module mips; wire a; assign a=1\'b0 endmodule\n');
    result = await compile(); assert.notStrictEqual(result.code, 0); assert(result.diagnostics.some(function (d) { return d.file === path.join(src, 'mips.v') && d.severity === 'error'; }));
    record('missing semicolon maps to exact file');
    write('mips.v', 'module mips; ALU a(.missing(1\'b0)); endmodule\n');
    result = await compile(); assert.notStrictEqual(result.code, 0); assert(result.diagnostics.some(function (d) { return /port/.test(d.message); }));
    record('port mismatch across module boundaries');
    write('mips.v', 'module mips; assign accidental=1\'b0; endmodule\n');
    result = await compile(); assert.strictEqual(result.code, 0); assert(result.diagnostics.some(function (d) { return d.severity === 'warning' && /accidental/.test(d.message); }));
    record('implicit wire warning retained');
    fs.writeFileSync(path.join(src, 'mips.v'), original);
    result = await compile(); assert.strictEqual(result.code, 0); assert.strictEqual(result.diagnostics.length, 0);
    record('corrected source clears compiler diagnostics');
    write('mips.v', 'module mips(input idx,input [3:0] a,output reg [3:0] y); reg [3:0] words[0:1]; always @(*) begin words[0]=a;words[1]=1;y=words[idx];end endmodule\n');
    result = await compile(); assert.strictEqual(result.code,0,result.stderr);
    assert(!result.diagnostics.some(function(d){return /sensitive to all.*array/.test(d.message);}),result.stderr);
    var native = require('child_process').spawnSync(result.executable, result.args.filter(function(arg){return arg !== '-Wno-sensitivity-entire-array';}), {cwd:result.cwd,encoding:'utf8',windowsHide:true});
    assert(/sensitive to all.*array/.test(native.stderr),native.stderr);
    fs.writeFileSync(path.join(src, 'mips.v'), original);
    record('array sensitivity noise disabled; native control confirms the fixture otherwise warns');
    result = await compile({ topModule: 'absent_top' }); assert.notStrictEqual(result.code, 0); assert(!result.diagnostics.length); assert(/root module|Unable to find/i.test(result.stderr));
    record('global compiler failure available for visible extension error');
    var parsed = engine.parseDiagnostics('C:\\中文 目录\\file.v:12: warning: one:two\nC:\\中文 目录\\file.v:13:4: error: bad\n', root);
    assert.strictEqual(parsed.length, 2); assert.strictEqual(parsed[0].line, 11); assert.strictEqual(parsed[0].severity, 'warning'); assert.strictEqual(parsed[1].column, 3);
    record('Windows drive, Chinese path, message colon, and optional column parsing');
    var rootFixture = path.join(__dirname, 'fixtures', 'flat');
    assert.strictEqual(engine.collectSources(rootFixture, ['src']).files.length, 1);
    assert.throws(function () { engine.collectSources(rootFixture, ['does-not-exist']); });
    assert.throws(function () { engine.collectSources(rootFixture, ['..']); });
    record('flat layout fallback, ignored directories, and invalid directory handling');
    var cancelled = engine.compile(extension, root, { sourceDirectories: ['src'] }); cancelled.cancel();
    result = await cancelled.promise; assert.strictEqual(result.cancelled, true);
    record('cancelled checks do not publish stale results');
    var project = process.env.P4_TEST_PROJECT;
    if (project) {
        result = await engine.compile(extension, project, { sourceDirectories: ['src'], topModule: 'mips' }).promise;
        assert.strictEqual(result.code, 0, result.stderr); assert.strictEqual(result.files.length, 10);
        record('current single_cycle CPU: all 10 source files compile');
    }
    fs.writeFileSync(path.join(__dirname, 'engine-results.json'), JSON.stringify({ passed: true, checks: checks }, null, 2));
}
run().catch(function (e) { console.error(e.stack); process.exitCode = 1; });
