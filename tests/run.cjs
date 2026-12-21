'use strict';
const { readdirSync } = require('node:fs');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');

const suites = readdirSync(__dirname).filter(name => /^check(?:-.*)?[.]cjs$/.test(name)).sort();
for (const suite of suites) {
  execFileSync(process.execPath, [join(__dirname, suite)], { stdio: 'inherit' });
}
console.log('Passed ' + suites.length + ' offline suites.');
