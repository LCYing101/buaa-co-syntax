'use strict';

var assert = require('assert');
var changes = require('../extension/src/line-changes');
assert.deepStrictEqual(changes('a\n\nb\n', '\r\n   a\r\n\t b\r\n  \r\n'), []);
assert.deepStrictEqual(changes('', '\n\t \n'), []);
assert.deepStrictEqual(changes('a\nb\nc', 'a\n\n   extra\nb\nchanged'), [
    { rows: [2], removed: 0, line: 2 },
    { rows: [4], removed: 1, line: 4 }
]);
assert.deepStrictEqual(changes('a\nremove\nb', 'a\n\t\nb'), [{ rows: [], removed: 1, line: 2 }]);
assert.deepStrictEqual(changes('a\nremove', 'a\n\n'), [{ rows: [], removed: 1, line: 0 }]);
assert.deepStrictEqual(changes('remove', '\n \n'), [{ rows: [], removed: 1, line: null }]);
assert.deepStrictEqual(changes('assign a = " x";', 'assign a = "x";'), [{ rows: [0], removed: 1, line: 0 }]);
assert.deepStrictEqual(changes('start\nx\ny\nz\nend', 'start\ny\nz\nx\nend'), [
    { rows: [], removed: 1, line: 1 }, { rows: [3], removed: 0, line: 3 }
]);
console.log('PASS 8 line change cases');
