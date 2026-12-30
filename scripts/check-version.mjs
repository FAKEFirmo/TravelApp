// Fails when the places that hold the version number disagree. Part of `npm test`; rules in CHANGELOG.md.
import { readFileSync } from 'node:fs';
const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const { version } = JSON.parse(read('package.json')), lock = JSON.parse(read('package-lock.json'));
const found = {
  'package-lock.json': lock.version,
  'package-lock.json (packages)': lock.packages[''].version,
  'src-tauri/Cargo.toml': read('src-tauri/Cargo.toml').match(/^version = "(.+)"/m)?.[1],
  'src-tauri/Cargo.lock': read('src-tauri/Cargo.lock').match(/name = "little-prince"\r?\nversion = "(.+)"/)?.[1],
  'CHANGELOG.md (newest entry)': read('CHANGELOG.md').match(/^## (\d+\.\d+\.\d+)/m)?.[1],
};
const wrong = Object.entries(found).filter(([, v]) => v !== version);
if (wrong.length) { console.error(`package.json says ${version}, but:\n${wrong.map(([f, v]) => `  ${f}: ${v}`).join('\n')}`); process.exit(1); }
console.log(`version ok (${version})`);
