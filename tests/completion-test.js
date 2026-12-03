'use strict';
var assert=require('assert'),fs=require('fs'),path=require('path'),core=require('../extension/src/completion'),decode=require('../extension/src/rules').decode;
var checks=[];function test(name,f){f();checks.push(name);console.log('PASS '+name);}
var target='module ALU #(parameter integer WIDTH=32, DEPTH=4)(input [WIDTH-1:0] a,b, output reg [WIDTH-1:0] y); localparam PRIVATE=1; endmodule';
var modules=core.parse(target,'ALU.v').modules;
function ask(s,mods,options){var offset=s.indexOf('|');s=s.replace('|','');return core.proposals(s,offset,'mips.v',mods || modules,options);}
test('ANSI grouped ports and overridable parameters; localparam excluded',function(){assert.deepStrictEqual(modules[0].ports.map(function(p){return p.name;}),['a','b','y']);assert.deepStrictEqual(modules[0].parameters.map(function(p){return p.name;}),['WIDTH','DEPTH']);});
test('non-ANSI port ordering and reg redeclaration preserve direction',function(){var m=core.parse('module M(a,y);output y;reg y; input [7:0] a;endmodule','M.v').modules[0];assert.deepStrictEqual(m.ports.map(function(p){return p.name;}),['a','y']);assert.strictEqual(m.ports[1].direction,'output');});
test('signals/constants limited to current module and comments do not declare symbols',function(){var p=ask('module other;wire secret;endmodule module mips(input clk); parameter [31:0] Add=1,Sub=2; wire [31:0] a,b; // wire fake;\n assign a=|; endmodule');var labels=p.map(function(x){return x.label;});['clk','Add','Sub','a','b'].forEach(function(s){assert(labels.indexOf(s)>=0);});assert(labels.indexOf('secret')<0 && labels.indexOf('fake')<0);});
test('unsaved/unfinished module still supplies symbols',function(){assert(ask('module mips;reg ready;always @(*) begin ready=|').some(function(p){return p.label==='ready';}));});
test('directive bodies cannot create fake modules/declarations',function(){var p=core.parse('`define BAD module fake; wire bogus; endmodule\nmodule mips;wire good;endmodule','m.v');assert.strictEqual(p.modules.length,1);assert.strictEqual(p.modules[0].name,'mips');});
test('comments and strings suppress suggestions',function(){assert.strictEqual(ask('module mips; // AL|').length,0);assert.strictEqual(ask('module mips; initial $display("AL|");endmodule').length,0);assert.strictEqual(ask('module mips; /* AL|').length,0);});
test('module template uses declared port order and matches local names only',function(){var p=ask('module mips;wire a;\n AL|\nendmodule').filter(function(p){return p.label==='ALU';})[0];assert(p && /\.a\(\$\{2:a\}\)/.test(p.insert));assert(/\.b\(\$\{3:\}\)/.test(p.insert));assert(!/#\(/.test(p.insert));});
test('parameter variant and collision-free instance name',function(){var p=ask('module mips;wire u_ALU;\n AL|\nendmodule').filter(function(p){return p.label==='ALU #(...)';})[0];assert(p.insert.indexOf('.WIDTH(${1:32})')>=0);assert(p.insert.indexOf('u_ALU_2')>=0);assert(p.insert.indexOf('PRIVATE')<0);});
test('named port completion omits used ports and inserts no extra dot',function(){var p=ask('module mips;wire b; ALU u(.a(0), .b|);endmodule');assert.deepStrictEqual(p.map(function(p){return p.label;}),['b','y']);assert.strictEqual(p[0].insert,'b(${1:b})');});
test('named parameter completion excludes localparam and used overrides',function(){var p=ask('module mips;ALU #(.WIDTH(16), .D|) u();endmodule');assert.deepStrictEqual(p.map(function(p){return p.label;}),['DEPTH']);});
test('within port expression offer local symbols, not target ports',function(){var p=ask('module mips;wire source;ALU u(.a(sou|));endmodule');assert(p.some(function(p){return p.label==='source';}));assert(!p.some(function(p){return p.kind==='field';}));});
test('module templates suppressed in expressions and switches work',function(){assert(!ask('module mips;wire a;assign a=AL|;endmodule').some(function(p){return p.kind==='module';}));assert.strictEqual(ask('module mips;wire a;\n |\nendmodule',modules,{signals:false,modules:false}).length,0);});
test('duplicate module definitions are not guessed',function(){var both=modules.concat(core.parse(target,'duplicate.v').modules);assert(!ask('module mips;\n AL|\nendmodule',both).some(function(p){return p.kind==='module';}));});
test('dollar signs in legal identifiers are escaped in snippet text',function(){var m=core.parse('module ALU$1(input a$2);endmodule','special.v').modules[0];var s=core.snippet(m,null,false);assert(s.indexOf('ALU\\$1')>=0);assert(s.indexOf('.a\\$2(')>=0);});
test('real GBK CPU symbols and every module interface',function(){var root=process.env.P4_TEST_PROJECT;if(!root){return;}var ms=[];fs.readdirSync(path.join(root,'src')).filter(function(f){return /\.v$/.test(f);}).forEach(function(f){var s=decode(fs.readFileSync(path.join(root,'src',f)));ms=ms.concat(core.parse(s,f).modules);});assert.strictEqual(ms.length,10);ms.forEach(function(m){assert(m.ports.length>0,m.name);assert(m.ports.every(function(p){return ['input','output','inout'].indexOf(p.direction)>=0;}));});var ctrl=ms.filter(function(m){return m.name==='ctrl';})[0];assert(ctrl.symbols.some(function(s){return s.name==='Type';}));assert(ctrl.parameters.some(function(s){return s.name==='Add';}));});
test('nested includes contribute guarded parameters only where visible', function () {
    var headers = {
        'first.vh': '\x60ifndef FIRST\n\x60define FIRST\n\x60include "second.vh"\n\x60endif\n',
        'second.vh': '\x60include "first.vh"\n// 地址上界\nlocalparam LIMIT = 8;\n\x60ifdef MISSING\nparameter DISABLED = 1;\n\x60endif\n'
    };
    function readInclude(from, name) { return { file: name, text: headers[name] }; }
    var code = 'module other;\nlocalparam PRIVATE = 1;\nendmodule\n' +
        'module current;\n\x60include "first.vh"\n\x60include "first.vh"\nwire x = LIMIT;\nendmodule';
    var offset = code.lastIndexOf('LIMIT') + 'LIMIT'.length;
    var items = core.proposals(code, offset, 'current.v', [], {}, readInclude);
    assert.strictEqual(items.filter(function (item) { return item.label==='LIMIT' && item.kind==='constant'; }).length, 1);
    assert(!items.some(function (item) { return item.label==='PRIVATE' || item.label==='DISABLED'; }));
    assert.strictEqual(core.meaning(code, offset, 'current.v', readInclude).description, '地址上界');
});

test('hover prefers same-line comments and resolves shadowed constants in their scope', function () {
    var code = 'module counter;\r\n// 外层默认值\r\nlocalparam logic LIMIT = 6; // 本地上界\r\n' +
        'if (1) begin : inner\r\n/* 内层上界 */\r\nlocalparam LIMIT = 4;\r\nwire x = LIMIT;\r\nend\r\n' +
        'wire y = LIMIT;\r\nwire simple;\r\nendmodule';
    function hover(reference, name) {
        var offset = code.indexOf(reference) + reference.indexOf(name) + name.length;
        return core.meaning(code, offset, 'counter.sv');
    }
    assert.strictEqual(hover('x = LIMIT', 'LIMIT').description, '内层上界');
    assert.strictEqual(hover('y = LIMIT', 'LIMIT').description, '本地上界');
    assert.strictEqual(hover('wire simple', 'simple'), undefined);
    assert.strictEqual(core.meaning(code, code.indexOf('本地上界'), 'counter.sv'), undefined);
});

test('module instances and ports resolve descriptions from their declared module', function () {
    var source = '/* Counts in units of four. */\nmodule Counter #(parameter STEP=4)(\ninput Enable // Advance one step\n);\nendmodule';
    var targets = core.parse(source, 'Counter.v').modules;
    var code = 'module host;\nCounter #(.STEP(2)) u_counter(.Enable(1));\nendmodule';
    function hint(name) {
        return core.meaning(code, code.indexOf(name) + name.length, 'host.v', undefined, function () { return targets; });
    }
    assert.strictEqual(hint('Counter').description, 'Counts in units of four.');
    assert.strictEqual(hint('u_counter').description, 'Counts in units of four.');
    assert.strictEqual(hint('Enable').description, 'Advance one step');
});

test('P7 source comments take priority over course descriptions', function () {
    var code = 'module CPU(input [5:0] HWInt, output macroscopic_pc, output m_inst_addr);\n' +
        'parameter EXC_ADEL=4, CP0_EPC=14, PCM_ERET=4;\nwire F_AdEL;\n' +
        'wire D_Flush; // 自定义冲刷说明\nendmodule';
    function hint(name) { return core.meaning(code, code.indexOf(name) + name.length, 'CPU.v').description; }
    assert.match(hint('F_AdEL'), /取指地址/);
    assert.match(hint('EXC_ADEL'), /地址异常/);
    assert.strictEqual(hint('D_Flush'), '自定义冲刷说明');
    var unrelated = 'module CPU; wire F_AdEL; parameter EXC_ADEL=1; endmodule';
    assert.strictEqual(core.meaning(unrelated, unrelated.indexOf('EXC_ADEL'), 'CPU.v'), undefined);
});

fs.writeFileSync(path.join(__dirname,'completion-results.json'),JSON.stringify({passed:true,checks:checks},null,2));
