// Posts a new Vivid release to Discord.
//  - DISCORD_CHANGELOG_WEBHOOK: public changelog post (version + notes, no download link)
//  - DISCORD_DOWNLOADS_WEBHOOK: customer-only post with the install link
//  - DOWNLOADS_MESSAGE_ID (optional): a message sent by the downloads webhook that is
//    edited in place to always show the newest installer for every product.
// Runs on GitHub Actions (Node 20+, global fetch). Reads the release from GITHUB_EVENT_PATH.

import { readFileSync } from 'node:fs';

const REPO = process.env.GITHUB_REPOSITORY || 'exetoreo/vivid-zip';
const RAW = `https://raw.githubusercontent.com/${REPO}/main`;
const SITE = 'https://vividtools.cc';

const PRODUCTS = {
  optimizer: { name: 'VividOptimizer', emoji: '⚡', file: 'VividOptimizerSetup.exe', color: 0x22c55e },
  sniffer:   { name: 'VividSniffer',   emoji: '📡', file: 'VividSnifferSetup.exe',   color: 0x3b82f6 },
  clicker:   { name: 'VividClicker',   emoji: '🖱', file: 'VividClickerSetup.exe',   color: 0xec4899 },
  guard:     { name: 'VividGuard',     emoji: '🛡', file: 'VividGuardSetup.exe',     color: 0x14b8a6 },
  // free: the public changelog post carries the download link too
  upscale:   { name: 'Vivid Upscale',  emoji: '🔍', file: 'VividUpscaleSetup.exe',   color: 0xf59e0b, free: true },
  hub:       { name: 'Vivid Hub',      emoji: '🧩', file: 'VividHubSetup.exe',       color: 0xa855f7, free: true },
};

const env = (k) => (process.env[k] || '').trim();

function parseTag(tag) {
  const m = /^([a-z]+)-v(.+)$/.exec(tag || '');
  return m && PRODUCTS[m[1]] ? { slug: m[1], version: m[2] } : null;
}

function clip(s, n) {
  s = (s || '').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

async function gh(path) {
  const r = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    headers: { Authorization: `Bearer ${env('GITHUB_TOKEN')}`, Accept: 'application/vnd.github+json' },
  });
  if (!r.ok) throw new Error(`GitHub ${path}: ${r.status}`);
  return r.json();
}

async function hook(url, method, body, query = '') {
  if (!url) return null;
  const r = await fetch(url + query, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Discord ${method} ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function latestVersions() {
  const rels = await gh('/releases?per_page=100');
  const out = {};
  for (const r of rels) {
    if (r.draft || r.prerelease) continue;
    const t = parseTag(r.tag_name);
    if (t && !out[t.slug]) out[t.slug] = { version: t.version, date: r.published_at, url: r.html_url };
  }
  return out;
}

function summaryMessage(latest) {
  const fields = Object.entries(PRODUCTS).map(([slug, p]) => {
    const l = latest[slug];
    const v = l ? `v${l.version}` : 'n/a';
    const when = l ? ` · <t:${Math.floor(new Date(l.date).getTime() / 1000)}:R>` : '';
    return {
      name: `${p.emoji} ${p.name} ${v}`,
      value: `[Download installer](${RAW}/${p.file})${when}`,
    };
  });
  return {
    embeds: [{
      title: '📥 Latest Vivid installers',
      description:
        'Always the newest version. Run the installer over your current install to update; your license stays activated.\n' +
        'VividGuard updates itself from inside the app.',
      color: 0x8b5cf6,
      fields,
      footer: { text: 'Updated automatically on every release' },
      timestamp: new Date().toISOString(),
    }],
    allowed_mentions: { parse: [] },
  };
}

async function main() {
  const event = JSON.parse(readFileSync(env('GITHUB_EVENT_PATH'), 'utf8'));
  const rel = event.release
    || (env('TAG') ? await gh(`/releases/tags/${encodeURIComponent(env('TAG'))}`) : (await gh('/releases?per_page=1'))[0])
    || {};
  const tag = rel.tag_name || env('TAG');
  const t = parseTag(tag);
  if (!t) { console.log(`Tag "${tag}" is not a product release; nothing to post.`); return; }
  const p = PRODUCTS[t.slug];
  const notes = clip(rel.body || '', 3500) || 'Bug fixes and improvements.';

  const changelogRole = env('UPDATES_ROLE_ID');
  await hook(env('DISCORD_CHANGELOG_WEBHOOK'), 'POST', {
    content: changelogRole ? `<@&${changelogRole}>` : undefined,
    embeds: [{
      title: `${p.emoji} ${p.name} ${t.version} is out`,
      description: p.free
        ? `${notes}\n\n**[⬇ Download ${p.name} ${t.version} (free)](${RAW}/${p.file})**\nProduct page: ${SITE}/tools/${t.slug}`
        : `${notes}\n\nCustomers: grab it in the downloads channel. Product page: ${SITE}/tools/${t.slug}`,
      color: p.color,
      timestamp: new Date().toISOString(),
    }],
    allowed_mentions: { roles: changelogRole ? [changelogRole] : [] },
  });
  console.log('Posted changelog.');

  const dl = env('DISCORD_DOWNLOADS_WEBHOOK');
  const customerRole = env('CUSTOMER_ROLE_ID');
  await hook(dl, 'POST', {
    content: customerRole ? `<@&${customerRole}>` : undefined,
    embeds: [{
      title: `${p.emoji} ${p.name} ${t.version}`,
      url: `${RAW}/${p.file}`,
      description: `${notes}\n\n**[⬇ Download ${p.name} ${t.version}](${RAW}/${p.file})**\nRun it over your current install to update.`,
      color: p.color,
      timestamp: new Date().toISOString(),
    }],
    allowed_mentions: { roles: customerRole ? [customerRole] : [] },
  });
  console.log('Posted download.');

  const id = env('DOWNLOADS_MESSAGE_ID');
  if (dl && id) {
    await hook(dl, 'PATCH', summaryMessage(await latestVersions()), `/messages/${id}`);
    console.log('Updated pinned downloads message.');
  }
}

// `node notify-discord.mjs --announce` posts ANNOUNCE_TITLE / ANNOUNCE_MESSAGE (and optional ANNOUNCE_IMAGE)
// to the public changelog channel only. For teasers and news that have no download.
async function announce() {
  const title = clip(env('ANNOUNCE_TITLE'), 250);
  const text = clip(env('ANNOUNCE_MESSAGE').replace(/\\n/g, '\n'), 4000); // literal "\n" typed in the form -> new line
  if (!title || !text) throw new Error('announce needs a title and a message');
  const role = env('UPDATES_ROLE_ID');
  const image = env('ANNOUNCE_IMAGE');
  await hook(env('DISCORD_CHANGELOG_WEBHOOK'), 'POST', {
    content: role ? `<@&${role}>` : undefined,
    embeds: [{
      title,
      description: text,
      color: 0x8b5cf6,
      image: /^https:\/\//.test(image) ? { url: image } : undefined,
      timestamp: new Date().toISOString(),
    }],
    allowed_mentions: { roles: role ? [role] : [] },
  });
  console.log('Posted announcement.');
}

// `node notify-discord.mjs --summary` posts a fresh summary message and prints its id (one-time setup).
if (process.argv.includes('--announce')) {
  await announce();
} else if (process.argv.includes('--summary')) {
  const msg = await hook(env('DISCORD_DOWNLOADS_WEBHOOK'), 'POST', summaryMessage(await latestVersions()), '?wait=true');
  console.log(`DOWNLOADS_MESSAGE_ID=${msg.id}`);
} else {
  await main();
}
