'use strict';
var assert = require('assert'), fs = require('fs'), path = require('path');
var formatter = require('../extension/src/formatting');
var rules = require('../extension/src/rules');
var checks = [];
function format(text, options) {
    var lines = text.split('\n');
    formatter.indentEdits(text, options || { tabSize: 4, insertSpaces: true }).forEach(function (edit) {
        var line = lines[edit.line];
        lines[edit.line] = line.slice(0, edit.start) + edit.text + line.slice(edit.end);
    });
    return lines.join('\n');
}
function check(label, input, expected, options) {
    var result = format(input, options);
    assert.strictEqual(result, expected, label);
    assert.strictEqual(format(result, options), result, 'idempotence: ' + label);
    checks.push(label);
}

check('module header, nested blocks, and inline assignment alignment',
    'module mips(\ninput clk,\n  input reset\n  );\nalways @(posedge clk) begin // 时序\n if (reset) begin\nq    <= 0;\nend else begin\nq    <= d;\nend\n end\n endmodule\n',
    'module mips(\n    input clk,\n    input reset\n);\n    always @(posedge clk) begin // 时序\n        if (reset) begin\n            q    <= 0;\n        end else begin\n            q    <= d;\n        end\n    end\nendmodule\n');
check('multiline instance parameters, ports, and closing delimiters with tabs',
    'module m;\r\n child #(\r\n.P(3)\r\n ) u (\r\n.clk(clk),\r\n.q(q)\r\n);\r\nendmodule\r\n',
    'module m;\r\n\tchild #(\r\n\t\t.P(3)\r\n\t) u (\r\n\t\t.clk(clk),\r\n\t\t.q(q)\r\n\t);\r\nendmodule\r\n', { tabSize: 4, insertSpaces: false });
check('case item blocks and unbraced control statements',
    'module m;\nalways @(*) begin\ncase (i)\n0: begin\nif (a)\nx = 2;\nelse\nx = 1;\nend\n1:\nx = 1;\ndefault: x = 0;\nendcase\nend\nendmodule\n',
    'module m;\n  always @(*) begin\n    case (i)\n      0: begin\n        if (a)\n          x = 2;\n        else\n          x = 1;\n      end\n      1:\n        x = 1;\n      default: x = 0;\n    endcase\n  end\nendmodule\n', { tabSize: 2, insertSpaces: true });
check('Chinese block comments, strings, macros, and escaped names do not change nesting',
    '`define EXAMPLE \\\n    begin end \\\n xx;\nmodule m;\n/* 中文\n  begin endmodule }\n */\ninitial begin\n$display("endcase /* 中文 {", \\end ); // end\n`EXAMPLE\nend\nendmodule\n',
    '`define EXAMPLE \\\n    begin end \\\n xx;\nmodule m;\n    /* 中文\n  begin endmodule }\n */\n    initial begin\n        $display("endcase /* 中文 {", \\end ); // end\n        `EXAMPLE\n    end\nendmodule\n');
check('conditional alternatives format independently without moving directives',
    'module m;\n`ifdef FOO\nalways @(*) begin\nx = 0;\nend\n`else\nalways @(*) begin\nx = 1;\nend\n`endif\nendmodule\n',
    'module m;\n`ifdef FOO\n    always @(*) begin\n        x = 0;\n    end\n`else\n    always @(*) begin\n        x = 1;\n    end\n`endif\nendmodule\n');
var ambiguous = 'module m;\n`ifdef FOO\nbegin\n`endif\nendmodule';
check('ambiguous conditional structure stays unchanged', ambiguous, ambiguous);
var mismatched = 'module m;\ncase (i)\n1: x=1;\nend\nendmodule';
check('mismatched closing token stays unchanged', mismatched, mismatched);
check('hanging alignment and blank lines are preserved',
    'module m;\nlocalparam A=1,\n                  B=2;\n\nwire a;\nendmodule',
    'module m;\n    localparam A=1,\n                  B=2;\n\n    wire a;\nendmodule');
check('ternary and logical continuations retain manual alignment',
    'module m;\nassign q = a ? b :\n               c;\nassign y = (a ||\n            b);\nendmodule\n',
    'module m;\n    assign q = a ? b :\n               c;\n    assign y = (a ||\n            b);\nendmodule\n');

var sourceDirectory = process.argv[2];
if (sourceDirectory) {
    var files = fs.readdirSync(sourceDirectory).filter(function (file) { return /\.(v|sv)$/i.test(file); });
    assert(files.length > 0);
    files.forEach(function (file) {
        var text = rules.decode(fs.readFileSync(path.join(sourceDirectory, file))), formatted = format(text);
        assert.deepStrictEqual(formatted.split('\n').map(strip), text.split('\n').map(strip), file);
        assert.strictEqual(format(formatted), formatted, file);
        console.log(file + ': ' + formatter.indentEdits(text, { tabSize: 4, insertSpaces: true }).length + ' candidate indentation edits');
    });
    checks.push('project source edits change only leading whitespace and are idempotent');
}
function strip(line) { return line.replace(/^[ \t]*/, ''); }
fs.writeFileSync(path.join(__dirname, 'formatting-results.json'), JSON.stringify({ passed: true, checks: checks }, null, 2));
checks.forEach(function (label) { console.log('PASS ' + label); });
