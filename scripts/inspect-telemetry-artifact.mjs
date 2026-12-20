import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';

const source = process.argv[2];

function files(root) {
  const result = [];
  for (const name of readdirSync(root, { recursive: true })) {
    const path = join(root, name);
    const stat = statSync(path);
    if (stat.isFile()) {
      const content = readFileSync(path);
      result.push({
        name,
        size: content.length,
        sha256: createHash('sha256').update(content).digest('hex'),
      });
    }
  }
  return result.sort((left, right) => left.name.localeCompare(right.name));
}

const modules = files(join(source, 'telemetry-bundle'));
const assets = files(join(source, '.open-next/assets'));
const assetTypes = new Map();
for (const asset of assets) {
  const ext = extname(asset.name) || '(none)';
  assetTypes.set(ext, (assetTypes.get(ext) ?? 0) + 1);
}
console.log(
  JSON.stringify({
    modules,
    assets: {
      files: assets.length,
      bytes: assets.reduce((total, asset) => total + asset.size, 0),
      extensions: Object.fromEntries(assetTypes),
      ignoredFile: assets.some((asset) => asset.name === '.assetsignore'),
      headers: assets.find((asset) => asset.name === '_headers')?.sha256 ?? null,
      redirects: assets.find((asset) => asset.name === '_redirects')?.sha256 ?? null,
      sha256: createHash('sha256').update(JSON.stringify(assets)).digest('hex'),
    },
  })
);
