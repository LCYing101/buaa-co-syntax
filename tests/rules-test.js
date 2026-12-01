'use strict';
var assert = require('assert'), fs = require('fs'), path = require('path');
var extension = path.resolve(__dirname, '..', 'extension'), engine = require(path.join(extension, 'src/engine'));
var root = fs.mkdtempSync(path.join(__dirname, '新增规则 中文 空格-'));
var source = path.join(root, 'mips.v'), header = path.join(root, 'rules.vh');
var checks = [];
async function check(name, body, expected, options) {
    fs.writeFileSync(source, Buffer.from(body, 'utf8'));
    var result = await engine.compile(extension, root, Object.assign({ sourceDirectories: ['.'], topModule: 'mips' }, options || {})).promise;
    assert.strictEqual(result.code, 0, name + ': ' + result.stderr);
    var actual = {};
    result.diagnostics.forEach(function (d) { if (d.code) { actual[d.code] = (actual[d.code] || 0) + 1; } });
    assert.deepStrictEqual(actual, expected, name + '\n' + JSON.stringify(result.diagnostics, null, 2));
    checks.push(name); console.log('PASS ' + name); return result;
}
async function run() {
    var r = await check('comb <=, edge-triggered =, undriven net',
        "module mips(input clk,a,output reg b,q,output y); wire lost; assign y=lost & a; always @(*) b<=a; always @(posedge clk) q=a; endmodule", { 'comb-nonblocking': 1, 'seq-blocking': 1 });
    var undrivenResult = r;
    assert(r.args.indexOf('-Wfloating-nets') >= 0);
    await check('for induction, relational <=, initial and function blocking are not style errors',
        "module mips(input clk,input [3:0] a,output reg [3:0] q); integer i; function f; input x; begin f=x; end endfunction initial q=0; always @(posedge clk) begin for(i=0;i<=3;i=i+1) if(a[i]<=1'b1) q[i]<=f(a[i]); end endmodule", {});
    await check('async reset, nested if/for/case and part-select lvalues',
        "module mips(input clk,rst,input [3:0] a,output reg [3:0] q); integer i; always @(posedge clk or negedge rst) begin if(!rst) q=0; else for(i=0;i<4;i=i+1) case(a[i]) 0:q[i]=0; default:q[i]<=1; endcase end endmodule", { 'seq-blocking': 2 });
    await check('explicit sensitivity, @*, concatenated lvalue, nested <= comparison',
        "module mips(input a,b,output reg q,r); always @(a or b) if(a<=b) {q,r}<={b,a}; else begin q=a; r=b; end endmodule", { 'comb-nonblocking': 1 });
    await check('nested case lists have independent duplicate sets',
        "module mips(input [2:0] s,t,output reg q); always @(*) case(s) 3'b001,3'd1:q=0; 3'd2:case(t) 3'd1:q=1; 3'd2:q=0; default:q=0; endcase default:q=0; endcase endmodule", { 'duplicate-case': 1 });
    await check('numeric bases and parameter aliases including expression',
        "module mips(input [31:0] s,output reg q); parameter [31:0] A=32'h1,B=A+32'd1,C=32'h2; always @(*) case(s) A:q=0; B:q=1; C:q=0; 32'b10:q=1; default:q=0; endcase endmodule", { 'duplicate-case': 2 });
    await check('localparam, concatenation and replication equal numeric constants',
        "module mips(input [7:0] s,output reg q); localparam [7:0] A={4'h2,4'h2}; always @(*) case(s) A:q=0; {2{4'h2}}:q=1; 8'h22:q=0; default:q=0; endcase endmodule", { 'duplicate-case': 2 });
    await check('selector part-select and unequal label widths',
        "module mips(input [7:0] s,output reg q); always @(*) case(s[3:0]) 4'b0001:q=0; 8'h01:q=1; default:q=0; endcase endmodule", { 'duplicate-case': 1 });
    await check('signed versus unsigned labels do not conflate -1 and 4hf',
        "module mips(input [7:0] s,output reg q); always @(*) case(s) -1:q=0; 4'hf:q=1; default:q=0; endcase endmodule", {});
    await check('signed negative aliases are compared at common case width',
        "module mips(input signed [7:0] s,output reg q); always @(*) case(s) -1:q=0; 8'shff:q=1; default:q=0; endcase endmodule", { 'duplicate-case': 1 });
    await check('case context widens arithmetic before addition, without overflow false positive',
        "module mips(input [7:0] s,output reg q); always @(*) case(s) 4'd15+4'd1:q=0; 8'd0:q=1; 8'd16:q=0; default:q=0; endcase endmodule", { 'duplicate-case': 1 });
    await check('unsigned case context propagates through unary minus',
        "module mips(input [7:0] s,output reg q); always @(*) case(s) -4'shf:q=0; 8'd1:q=1; 8'hf1:q=0; default:q=0; endcase endmodule", { 'duplicate-case': 1 });
    await check('casez identical masks across numeric bases',
        "module mips(input [7:0] s,output reg q); always @(*) casez(s) 8'b0000????:q=0; 8'h0z:q=1; default:q=0; endcase endmodule", { 'duplicate-case': 1 });
    await check('overlapping casez masks are intentionally not duplicate rules',
        "module mips(input [3:0] s,output reg q); always @(*) casez(s) 4'b0???:q=0; 4'b?0??:q=1; default:q=0; endcase endmodule", {});
    r = await check('top inputs and child ports externally driven; internal lost port still warned',
        "module child(input a,output y); assign y=a; endmodule module mips(input a,output y,z); wire lost; child connected(.a(a),.y(y)); child broken(.a(lost),.y(z)); endmodule", {});
    assert(/lost|broken/.test(r.stderr), r.stderr); assert(!/Port a of mips has no drivers|Port a of mips.connected has no drivers/.test(r.stderr), r.stderr);
    await check('string/comment syntax ignored',
        'module mips(input a,output reg q); /* always @(*) q <= a; */ initial $display("case(a) 1:q=0; 1:q=0; endcase"); always @(*) q=a; endmodule', {});
    await check('preprocessor inactive branches ignored and macros expanded',
        "`define ONE 2'b01\nmodule mips(input [1:0] s, output reg q);\n`ifdef NOT_ENABLED\nalways @(*) q<=1;\n`endif\nalways @(*) case(s) `ONE:q=0; 2'd1:q=1; default:q=0; endcase endmodule", { 'duplicate-case': 1 });
    fs.writeFileSync(header, "always @(*) q <= a;\n");
    r = await check('included rule diagnostic points to original header',
        'module mips(input a,output reg q);\n`include "rules.vh"\nendmodule', { 'comb-nonblocking': 1 });
    var included = r.diagnostics.filter(function (d) { return d.code; })[0];
    assert.strictEqual(included.file.toLowerCase(), header.toLowerCase()); assert.strictEqual(included.line, 0);
    await check('all three rule switches disabled',
        "module mips(input clk,a,output reg b,q,output y); wire lost; assign y=lost; always @(*) b<=a; always @(posedge clk) q=a; always @(*) case(a) 1'b0:b=0; 1'd0:b=1; endcase endmodule", {}, { rules: { assignmentStyle: false, duplicateCase: false, undrivenSignals: false } });
    r = await check('undriven switch removes extra warning flag',
        "module mips(output y); wire lost; assign y=lost; endmodule", {}, { rules: { undrivenSignals: false } });
    assert(r.args.indexOf('-Wfloating-nets') < 0); assert(!/no driver/i.test(r.stderr));
    var gbk = Buffer.concat([Buffer.from('// '), Buffer.from([0xd6,0xd0,0xce,0xc4]), Buffer.from('\nmodule mips(input a,output reg q);\nalways @(*) q<=a;\nendmodule\n')]);
    fs.writeFileSync(source, gbk);
    r = await engine.compile(extension, root, { sourceDirectories: ['.'], topModule: 'mips' }).promise;
    assert.strictEqual(r.code, 0, r.stderr); assert.strictEqual(r.diagnostics.filter(function (d) { return d.code === 'comb-nonblocking'; })[0].line, 2);
    assert(fs.readFileSync(source).equals(gbk));
    assert.strictEqual(r.diagnostics.filter(function (d) { return d.code; })[0].file.toLowerCase(), source.toLowerCase());
    checks.push('GBK source and UTF-8 Chinese path mappings coexist without source edits');
    console.log('PASS ' + checks[checks.length - 1]);
    var project = process.env.P4_TEST_PROJECT;
    if (project) {
        r = await engine.compile(extension, project, { sourceDirectories: ['src'], topModule: 'mips' }).promise;
        assert.strictEqual(r.code, 0, r.stderr);
        assert.strictEqual(r.diagnostics.length, 0, JSON.stringify(r.diagnostics));
        fs.writeFileSync(path.join(__dirname, 'cpu-rule-diagnostics.json'), JSON.stringify(r.diagnostics, null, 2));
        checks.push('current 10-module CPU checked with all new rules; findings recorded');
    }
    assert(/no driver|undriven/i.test(undrivenResult.stderr), 'Undriven check missing: ' + undrivenResult.stderr);
    fs.writeFileSync(path.join(__dirname, 'rules-results.json'), JSON.stringify({ passed: true, checks: checks }, null, 2));
}
run().catch(function (e) { console.error(e.stack); process.exitCode = 1; }).finally(function () {
    [source, header].forEach(function (file) { if (fs.existsSync(file)) { fs.unlinkSync(file); } }); fs.rmdirSync(root);
});
