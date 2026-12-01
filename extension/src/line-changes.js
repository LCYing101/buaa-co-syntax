'use strict';

function codeLines(text) {
    var lines = [];
    text.split(/\r\n|\n|\r/).forEach(function (line, row) {
        if (line.trim()) { lines.push({ text: line.trimStart(), row: row }); }
    });
    return lines;
}

function changes(original, current) {
    var before = codeLines(original), after = codeLines(current);
    var start = 0, endBefore = before.length, endAfter = after.length;
    while (start < endBefore && start < endAfter && before[start].text === after[start].text) { start++; }
    while (endBefore > start && endAfter > start && before[endBefore - 1].text === after[endAfter - 1].text) {
        endBefore--; endAfter--;
    }
    var oldCount = endBefore - start, newCount = endAfter - start;
    if (!oldCount && !newCount) { return []; }

    var stride = newCount + 1, lengths;
    if (oldCount && newCount) {
        lengths = new Uint32Array((oldCount + 1) * stride);
        for (var i = oldCount - 1; i >= 0; i--) {
            for (var j = newCount - 1; j >= 0; j--) {
                var cell = i * stride + j;
                lengths[cell] = before[start + i].text === after[start + j].text ?
                    1 + lengths[cell + stride + 1] : Math.max(lengths[cell + stride], lengths[cell + 1]);
            }
        }
    }
    var result = [], removed = 0, rows = [], old = 0, next = 0;
    function finish() {
        if (rows.length || removed) {
            var adjacent = after[start + next] || after[start + next - 1];
            result.push({ rows: rows, removed: removed, line: rows.length ? rows[0] : adjacent ? adjacent.row : null });
        }
        rows = []; removed = 0;
    }
    while (old < oldCount || next < newCount) {
        if (old < oldCount && next < newCount && before[start + old].text === after[start + next].text) {
            finish(); old++; next++;
        } else if (old < oldCount && (next === newCount || lengths[(old + 1) * stride + next] >= lengths[old * stride + next + 1])) {
            removed++; old++;
        } else {
            rows.push(after[start + next].row); next++;
        }
    }
    finish();
    return result;
}

module.exports = changes;
