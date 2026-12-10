#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const publishDir = path.join(projectRoot, 'dist');
const files = [
  'index.html',
  'geom-demo.html',
  'app.js',
  'styles.css',
  'service-worker.js'
];
const directories = ['assets', 'pwa'];

if (!publishDir.startsWith(projectRoot + path.sep)) {
  throw new Error('Refusing to write build output outside the project root.');
}

for (const entry of [...files, ...directories]) {
  if (!fs.existsSync(path.join(projectRoot, entry))) {
    throw new Error(`Required Netlify publish input is missing: ${entry}`);
  }
}

fs.rmSync(publishDir, { recursive: true, force: true });
fs.mkdirSync(publishDir, { recursive: true });

for (const file of files) {
  fs.copyFileSync(path.join(projectRoot, file), path.join(publishDir, file));
}
for (const directory of directories) {
  fs.cpSync(path.join(projectRoot, directory), path.join(publishDir, directory), {
    recursive: true
  });
}

console.log(`Built static STUDING PWA into ${path.relative(projectRoot, publishDir)}.`);
