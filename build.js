// Builds the website into dist/ from content/site.json and media/.
const fs = require('fs'), path = require('path'), sharp = require('sharp');
const root = __dirname, out = path.join(root, 'dist');
const site = JSON.parse(fs.readFileSync(path.join(root, 'content/site.json'), 'utf8'));
const base = (process.env.SITE_URL || '').replace(/\/$/, '');
const warn = m => console.log('::warning::' + m);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const paras = (s, c = '') => String(s ?? '').split(/\n\s*\n/).filter(x => x.trim()).map(x => `<p${c}>${esc(x.trim()).replace(/\n/g, '<br>')}</p>`).join('');
const slug = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const list = x => (Array.isArray(x) ? x : x ? [x] : []);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'img'), { recursive: true });
fs.cpSync(path.join(root, 'assets'), path.join(out, 'assets'), { recursive: true });

// Finds an uploaded file; returns null (and a warning) instead of breaking the site.
function find(p) {
  if (!p) return null;
  let name = String(p).replace(/^\/?media\//, '');
  try { name = decodeURIComponent(name); } catch {}
  const full = path.join(root, 'media', name);
  if (!full.startsWith(path.join(root, 'media') + path.sep) || !fs.existsSync(full)) { warn(`File not found, skipped: ${p}`); return null; }
  return { name, full };
}
const done = {};
async function picture(p) {
  if (done[p] !== undefined) return done[p];
  const f = find(p);
  if (!f) return (done[p] = null);
  try {
    const id = slug(f.name.replace(/\.\w+$/, '')) + '-' + require('crypto').createHash('md5').update(fs.readFileSync(f.full)).digest('hex').slice(0, 6);
    const meta = await sharp(f.full).rotate().toBuffer({ resolveWithObject: true });
    const { width: w, height: h } = meta.info, sizes = [...new Set([480, 960, 1920].map(x => Math.min(x, w)))];
    for (const s of sizes) await sharp(f.full).rotate().resize({ width: s }).webp({ quality: 84 }).toFile(path.join(out, 'img', `${id}-${s}.webp`));
    done[p] = { w, h, id, sizes, big: `img/${id}-${sizes.at(-1)}.webp`, set: sizes.map(s => `img/${id}-${s}.webp ${s}w`).join(', ') };
  } catch (e) { warn(`Could not read image ${p}: ${e.message}`); done[p] = null; }
  return done[p];
}
const caption = i => i.title || i.caption ? `<figcaption>${i.title ? `<b>${esc(i.title)}</b>` : ''}${i.caption ? `<span>${esc(i.caption)}</span>` : ''}</figcaption>` : '';
async function figure(i, sizes) {
  const p = await picture(i.image);
  if (!p) return '';
  return `<figure style="--r:${(p.w / p.h).toFixed(3)}"><button type="button" data-full="${p.big}"><img src="img/${p.id}-${p.sizes[0]}.webp" srcset="${p.set}" sizes="${sizes}" width="${p.w}" height="${p.h}" alt="${esc(i.alt || i.title || i.caption)}" loading="lazy"></button>${caption(i)}</figure>`;
}
const LAYOUTS = {
  grid4: ['g4', '(max-width:820px) 46vw, 23vw'], grid3: ['g3', '(max-width:820px) 46vw, 31vw'], grid2: ['g2', '(max-width:820px) 92vw, 46vw'],
  strip: ['g5', '(max-width:820px) 64vw, 18vw'], collage: ['cols', '(max-width:820px) 46vw, 31vw'],
  flyers: ['g3k', '(max-width:820px) 92vw, 31vw'], full: ['one', '92vw'], row: ['jr', '(max-width:820px) 50vw, 28vw'],
};
const BLOCKS = {
  async gallery(b) {
    const [cls, sizes] = LAYOUTS[b.layout] || LAYOUTS.grid3;
    const figs = (await Promise.all(list(b.images).map(i => figure(i, sizes)))).join('');
    const tile = b.tile_title ? `<div class="tile"><h3>${esc(b.tile_title)}</h3>${paras(b.tile_text)}</div>` : '';
    if (!figs && !tile) return '';
    return `${b.heading ? `<h3 class="sub">${esc(b.heading)}</h3>` : ''}<div class="${cls}${b.outline ? ' outline' : ''}">${tile}${figs}</div>`;
  },
  async feature(b) {
    const figs = (await Promise.all(list(b.images).slice(0, 2).map(i => figure(i, '(max-width:820px) 92vw, 40vw')))).filter(Boolean);
    const n = ['none', 'two', ''][figs.length];
    return `<div class="split ${n}${b.image_side === 'left' ? '' : ' '}">${b.image_side === 'left' ? figs.join('') : ''}<div>${b.heading ? `<h3>${esc(b.heading)}</h3>` : ''}${paras(b.text)}${paras(b.note, ' class="note"')}</div>${b.image_side === 'left' ? '' : figs.join('')}</div>`;
  },
  async video(b) {
    const vids = await Promise.all(list(b.videos).map(async v => {
      const yt = String(v.youtube || '').match(/(?:youtu\.be\/|v=|shorts\/|embed\/|live\/)([\w-]{11})/);
      if (yt) return `<figure${/shorts\//.test(v.youtube) ? ' class="tall"' : ''}><iframe src="https://www.youtube-nocookie.com/embed/${yt[1]}" title="${esc(v.title || 'Video')}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>${caption(v)}</figure>`;
      if (v.youtube) warn(`Not a YouTube link, skipped: ${v.youtube}`);
      const f = find(v.file);
      if (!f) return '';
      const name = slug(f.name.replace(/\.\w+$/, '')) + path.extname(f.name).toLowerCase();
      fs.mkdirSync(path.join(out, 'video'), { recursive: true });
      fs.copyFileSync(f.full, path.join(out, 'video', name));
      const cover = v.cover ? await picture(v.cover) : null;
      return `<figure><video src="video/${name}" controls playsinline preload="metadata"${cover ? ` poster="${cover.big}"` : ''} aria-label="${esc(v.title || 'Video')}"></video>${caption(v)}</figure>`;
    }));
    const html = vids.join('');
    return html ? `${b.heading ? `<h3 class="sub">${esc(b.heading)}</h3>` : ''}<div class="${b.layout === 'full' ? 'one' : b.layout === 'grid2' ? 'g2' : 'g3k'}">${html}</div>` : '';
  },
  async text(b) { return `${b.heading ? `<h3 class="sub">${esc(b.heading)}</h3>` : ''}<div class="lead">${paras(b.text)}</div>`; },
};

(async () => {
  const used = {}, nav = [], body = [];
  for (const s of list(site.sections)) {
    if (s.hidden || !s.title) continue;
    let id = slug(s.menu || s.title) || 'section';
    used[id] = (used[id] || 0) + 1;
    if (used[id] > 1 || id === 'contact') id += '-' + (used[id] + 1);
    nav.push(`<a href="#${id}">${esc(s.menu || s.title)}</a>`);
    const stats = list(s.stats).filter(x => x.number);
    let html = `<header class="sh"><div><h2 id="${id}">${esc(s.title)}</h2>${s.role ? `<p class="role">${esc(s.role)}</p>` : ''}</div><div class="lead">${paras(s.intro)}</div></header>`;
    if (stats.length) html += `<dl class="stats">${stats.map(x => `<div><dt>${esc(x.label)}</dt><dd>${esc(x.number)}</dd></div>`).join('')}</dl>`;
    for (const b of list(s.blocks)) html += BLOCKS[b.type] ? await BLOCKS[b.type](b) : '';
    body.push(`<section${s.dark ? ' class="dark"' : ''}>${html}</section>`);
  }
  const [first, ...rest] = String(site.name || '').split(' '), title = `${esc(site.name)} | ${esc(site.job_title)}`;
  const share = site.share_image ? find(site.share_image) : null;
  if (share) await sharp(share.full).rotate().resize({ width: 1200 }).jpeg({ quality: 84 }).toFile(path.join(out, 'share.jpg'));
  fs.writeFileSync(path.join(out, 'index.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><meta name="description" content="${esc(site.description)}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${esc(site.description)}"><meta property="og:type" content="website">${base ? `<meta property="og:url" content="${base}/">` : ''}${share ? `<meta property="og:image" content="${base ? base + '/' : ''}share.jpg"><meta name="twitter:card" content="summary_large_image">` : ''}
<link rel="stylesheet" href="assets/style.css"></head><body>
<nav aria-label="Main">${nav.join('')}<a href="#contact">Contact</a></nav>
<main><div class="hero"><h1>${esc(first)} <span>${esc(rest.join(' '))}</span></h1><div><h3>${esc(site.job_title)}</h3>${paras(site.tagline)}</div></div>
${body.join('\n')}</main>
<footer id="contact"><h2>${esc(site.contact_heading || 'Contact')}</h2>${site.email ? `<a href="mailto:${esc(site.email)}">${esc(site.email)}</a>` : ''}${list(site.links).filter(l => /^https?:\/\//.test(l.url || '')).map(l => `<a href="${esc(l.url)}">${esc(l.label || l.url)}</a>`).join('')}</footer>
<dialog aria-label="Larger image"><button type="button">Close</button><img alt=""></dialog>
<script>const d=document.querySelector('dialog'),i=d.querySelector('img');document.querySelectorAll('[data-full]').forEach(b=>b.onclick=()=>{i.src=b.dataset.full;i.alt=b.firstElementChild.alt;d.showModal()});d.onclick=e=>{if(e.target!==i)d.close()}</script>
</body></html>`);
  console.log(`Built ${body.length} sections, ${Object.values(done).filter(Boolean).length} images.`);
})().catch(e => { console.error(e); process.exit(1); });
