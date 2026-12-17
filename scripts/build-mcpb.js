// Builds build/fuzzy-atlas.mcpb: the "Fuzzy Atlas" extension for the Claude desktop app.
// It's packed with Anthropic's official MCPB tool, which also checks the manifest.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const ext = path.join(root, 'claude-extension');
const pkg = require(path.join(root, 'package.json'));
const { TOOLS } = require(path.join(ext, 'server', 'index.js'));

// keep the extension's version in step with the app
const serverFile = path.join(ext, 'server', 'index.js');
const src = fs.readFileSync(serverFile, 'utf8').replace(/const VERSION = '[^']*';/, `const VERSION = '${pkg.version}';`);
fs.writeFileSync(serverFile, src);

const manifest = {
  manifest_version: '0.3',
  name: 'fuzzy-atlas',
  display_name: 'Fuzzy Atlas',
  version: pkg.version,
  description: 'Lets Claude use your Fuzzy Atlas browser: open pages, read them, click, type and take screenshots.',
  long_description: 'Connects Claude to the Fuzzy Atlas web browser on this computer. Claude can list your tabs, open websites, read pages, click buttons and links, type into forms, scroll, take screenshots and search your history and bookmarks. You see a glow around the page while Claude works and can press Stop at any time. Claude never types passwords or card details, and can\'t see private windows. Everything stays on this computer: the extension talks to Fuzzy Atlas over a private local connection.',
  author: { name: 'Fuzzy Atlas', url: 'https://github.com/skibidireager-debug/fuzzy-atlas' },
  homepage: 'https://github.com/skibidireager-debug/fuzzy-atlas',
  repository: { type: 'git', url: 'https://github.com/skibidireager-debug/fuzzy-atlas' },
  icon: 'icon.png',
  server: {
    type: 'node',
    entry_point: 'server/index.js',
    mcp_config: { command: 'node', args: ['${__dirname}/server/index.js'], env: {} },
  },
  tools: TOOLS.map((t) => ({ name: t.name, description: t.description })),
  keywords: ['browser', 'web', 'fuzzy atlas', 'automation'],
  license: 'MIT',
  compatibility: { platforms: ['darwin', 'win32'], runtimes: { node: '>=18.0.0' } },
};
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

const bin = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'mcpb.cmd' : 'mcpb');
const out = path.join(root, 'build', 'fuzzy-atlas.mcpb');
fs.mkdirSync(path.dirname(out), { recursive: true });
execFileSync(bin, ['validate', path.join(ext, 'manifest.json')], { stdio: 'inherit', shell: process.platform === 'win32' });
execFileSync(bin, ['pack', ext, out], { stdio: 'inherit', shell: process.platform === 'win32' });
console.log('Built', out, fs.statSync(out).size, 'bytes');
