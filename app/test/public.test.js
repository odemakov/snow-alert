// The page script has no build step, so a typo only shows up as an empty list in the
// browser. Parse it here so `make test` catches it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('pb_public/app.js parses', () => {
  const file = path.join(__dirname, '..', 'pb_public', 'app.js');
  assert.doesNotThrow(() => new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file }));
});
