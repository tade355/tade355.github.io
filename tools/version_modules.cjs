// Keep a release's module graph consistent when browsers cache older JS files.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
function versionHtml(html, files, version, hashes = {}) {
  if (!version || !/^[a-zA-Z0-9._-]+$/.test(version)) throw new Error('Supply a release version using letters, numbers, dots, underscores or hyphens.');
  const entry = /<script\b[^>]*type="module"[^>]*src="(?:\.\/)?js\/main\.js(?:\?[^"]*)?"[^>]*><\/script>/g;
  if ((html.match(entry) || []).length !== 1) throw new Error('Expected exactly one ERP main module entry. No files changed.');
  const imports = Object.fromEntries([...files].sort().map(file => [file, `${file}?release=${hashes[file]||version}`]));
  html = html.replace(/\s*<script type="importmap" id="releaseModules">[\s\S]*?<\/script>/g, '');
  html = html.replace(/\s*<meta name="emagrims-release" content="[^"]*">/g, '');
  html = html.replace('<title>', `<meta name="emagrims-release" content="${version}">\n  <title>`);
  return html.replace(entry, `<script type="importmap" id="releaseModules">${JSON.stringify({ imports })}</script>\n  <script type="module" src="js/main.js?release=${hashes['./js/main.js']||version}"></script>`);
}

if (require.main === module) {
  const root = path.resolve(__dirname, '../erp');
  fs.writeFileSync(path.join(root,'js/dataRequirements.js'),require('./page_data_requirements.cjs').generate());
  const files = [];
  function walk(dir) { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (entry.name.endsWith('.js') && !entry.name.endsWith('.test.js')) files.push('./' + path.relative(root, file).split(path.sep).join('/'));
  } }
  walk(path.join(root, 'js'));
  const index = path.join(root, 'index.html');
  const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex').slice(0,16);
  const hashes=Object.fromEntries(files.map(file=>[file,hash(file)]));
  let html=versionHtml(fs.readFileSync(index,'utf8'),files,process.argv[2],hashes);
  html=html.replace(/href="(css\/[^"?]+\.css)(?:\?[^\"]*)?"/g,(_,file)=>`href="${file}?release=${hash(file)}"`);
  // Fetch the static startup graph in parallel instead of waiting for each
  // import-depth round trip. Deferred views and ancillary features stay lazy.
  html=html.replace(/\s*<link rel="modulepreload" data-erp-core[^>]*>/g,'');
  const seen=new Set();
  function preload(file){if(seen.has(file)||!fs.existsSync(path.join(root,file)))return;seen.add(file);const s=fs.readFileSync(path.join(root,file),'utf8');for(const m of s.matchAll(/\bimport\s+(?:[^;'"\n]+?\s+from\s+)?['"]([^'"]+)['"]/g))if(m[1].startsWith('.'))preload(path.posix.normalize(path.posix.join(path.posix.dirname(file),m[1])));}
  preload('js/main.js');
  const links=[...seen].filter(f=>f!=='js/main.js').map(file=>`<link rel="modulepreload" data-erp-core href="${file}${hashes['./'+file]?'?release='+hashes['./'+file]:''}">`).join('\n  ');
  html=html.replace('</script>\n  <script type="module"', '</script>\n  '+links+'\n  <script type="module"');
  fs.writeFileSync(index,html);
  console.log(`Versioned ${files.length} runtime modules for ${process.argv[2]}.`);
}

module.exports = { versionHtml };
