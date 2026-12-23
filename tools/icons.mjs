// Renders every icon size from tools/icon.svg, and packs the emoji list. Run: node tools/icons.mjs
import sharp from 'sharp';
import fs from 'node:fs';
const svg = fs.readFileSync('tools/icon.svg', 'utf8');
const out = (s, size, file) => sharp(Buffer.from(s), { density: 300 }).resize(size, size).png({ compressionLevel: 9 }).toFile('public/' + file);
// Maskable: full-bleed background, mark shrunk into the safe circle Android may crop to.
const full = svg.replace('rx="116"', '').replace('<g id="mark">', '<g id="mark" transform="translate(256 256) scale(.78) translate(-256 -262)">');
// Badge: Android shows only the shape, so it is a plain white cut-out.
const badge = svg.replace(/<rect id="bg"[^>]*>/, '').replace(/fill="#\w+"/g, 'fill="#fff"');
fs.writeFileSync('public/icon.svg', svg);
await Promise.all([out(svg, 192, 'icon-192.png'), out(svg, 512, 'icon-512.png'), out(full, 512, 'icon-maskable.png'), out(full, 180, 'apple-touch-icon.png'), out(badge, 96, 'badge.png')]);
const groups = JSON.parse(fs.readFileSync('node_modules/unicode-emoji-json/data-by-group.json', 'utf8'));
const list = (Array.isArray(groups) ? groups : Object.entries(groups).map(([name, emojis]) => ({ name, emojis }))).map(g => [g.name, g.emojis.map(e => [e.emoji, e.name, Number(e.emoji_version)])]);
fs.writeFileSync('src/emoji.json', JSON.stringify(list));
console.log(list.map(g => g[0] + ' ' + g[1].length).join(', '), fs.statSync('src/emoji.json').size);
