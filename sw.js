/* 复习站的离线缓存（由 tools/build-offline.js 生成，请不要手改；版本 14f8045a48cb-exam1）。
   整个网站只有 index.html 一个页面文件。装好之后，页面和图标都从本机的缓存里取，不依赖网络。
   内容更新时版本号会变：新版本在后台下载、核对无误之后，下次打开就换成新的；旧版本的缓存随后删掉。 */
'use strict';
const VERSION = '14f8045a48cb-exam1';
const FILES = ["index.html","manifest.webmanifest","icon-180.png","icon-192.png","icon-512.png"];
const SCOPE = new URL(self.registration.scope);
/* 缓存的名字里带着"装在哪个文件夹"：同一个网址下放了两份（比如新旧两个版本各占一个文件夹），各管各的，互不删除。
   文件夹的地址先编码再放进名字——编码之后里面不会再有"|"，按前缀认"是不是我的"就不会认错
   （否则文件夹名字里本身带"|"的另一份安装，会被当成这一份的旧版本删掉）。 */
const PREFIX = 'gsoe9210|' + encodeURIComponent(SCOPE.href) + '|';
const CACHE = PREFIX + VERSION;
const TYPES = { html: 'text/html; charset=utf-8', webmanifest: 'application/manifest+json', png: 'image/png' };

/* 这一页是不是和本文件同一次打包出来的安装版：读页面里那一行打包标记，逐项对。
   （不能只在整页里找版本号这几个字——旧页面的注释里碰巧出现同样的字，就会被当成新版本。） */
function sameBuild(html) {
  const found = html.match(/window\.GSOE_BUILD = (\{[^}]*\});/g);
  /* 正好一处才认。出现两处（比如前面多了一段写着别的版本的注释），分不清哪个是真的，就按对不上处理 */
  if (!found || found.length !== 1) return false;
  try { const build = JSON.parse(found[0].slice(found[0].indexOf('{'), -1)); return build.offline === true && build.kind === 'app' && build.version === VERSION; }
  catch (e) { return false; }
}

async function complete(cache) {
  for (const file of FILES) if (!(await cache.match(file))) return false;
  return true;
}

/* 取齐、读完、核对过，才往缓存里放。
   · 每个文件一拿到就把内容整个读进来（blob）。不能"先等五个文件的答复都到了再读内容"：
     用 Chrome 和一台回 Cache-Control: no-store 的测试服务器实测，那样写的时候安装 20 秒都没有完成（第五个文件一直没有被取走）；
     改成拿到就读完之后正常。"没人读的大文件把连接占住"是和这个现象相符的解释，没有单独去证实。
   · 放进缓存的是用读到的内容重新做的答复，只带内容类型（服务器发来的别的头——缓存策略、安全策略之类——都不带进缓存。
     这一套文件用不到它们；哪天托管方靠这些头来做事，这里要重新考虑）。这样两件事都不用再操心：
     答复是经过转向才拿到的（有的网站空间会把 index.html 转到文件夹地址，浏览器不许拿这种答复去应答页面打开）；
     答复带着缓存不肯收的头（Vary: *）。
   · 核对不过、哪个文件没取到：缓存里原有的东西一点不动。
   · 最后往缓存里放的那几步如果中途失败（比如空间满了）：这个版本以前没装过，就把放了一半的缓存删掉；
     以前装过，留下的每一个文件也都是同一版本的内容。 */
async function precache() {
  const got = await Promise.all(FILES.map(async file => {
    /* cache: 'reload'——直接向服务器要，不拿浏览器普通缓存里可能过期的文件充数 */
    const response = await fetch(new Request(file, { cache: 'reload' }));
    if (!response.ok) throw new Error(file + ' 没取到（' + response.status + '）');
    return { file: file, body: await response.blob(), type: response.headers.get('Content-Type') || TYPES[file.split('.').pop()] || '' };
  }));
  /* 服务器上的文件可能只换了一半（先换了这个文件，页面还是旧的；或者中间隔着一层还没更新的缓存）。
     页面对不上就不装：旧版本照常用着，下次打开时再来取一遍。否则会把旧页面当成新版本存起来，以后再也不换。 */
  const page = got.find(item => item.file === 'index.html');
  if (!sameBuild(await page.body.text())) throw new Error('index.html 和 sw.js 不是同一个版本（' + VERSION + '）');
  const existed = (await caches.keys()).indexOf(CACHE) >= 0;
  const cache = await caches.open(CACHE);
  try {
    for (const item of got) await cache.put(item.file, new Response(item.body, { status: 200, headers: item.type ? { 'Content-Type': item.type } : {} }));
  } catch (e) { if (!existed) await caches.delete(CACHE); throw e; }
}

/* 同一时间只做一遍（安装时、页面来问时都可能触发；两遍同时做只会把同样的文件重复下载一次） */
let filling = null;
function fill() {
  if (!filling) filling = precache().then(() => { filling = null; }, error => { filling = null; throw error; });
  return filling;
}

self.addEventListener('install', event => {
  event.waitUntil(fill().then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    /* 只清理这一份安装自己的旧版本 */
    for (const key of await caches.keys()) {
      if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== SCOPE.origin || url.pathname.indexOf(SCOPE.pathname) !== 0) return;
  const rest = url.pathname.slice(SCOPE.pathname.length);
  /* 只管自己的东西：打开这个文件夹本身或它的 index.html（地址后面带参数也算），以及上面列出的那几个文件。
     这个文件夹里别的地址一概不插手——那可能是放在子文件夹里的另一个网站。 */
  const opening = request.mode === 'navigate' && (rest === '' || rest === 'index.html');
  if (!opening && FILES.indexOf(rest) < 0) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(opening ? 'index.html' : rest);
    if (hit) return hit;
    try { return await fetch(request); }
    catch (e) { return new Response('离线状态下没有这个文件。', { status: 504, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }); }
  })());
});

/* 页面来问："离线内容真的存齐了吗？"——"这个文件在运行"不等于"缓存是齐的"（缓存可能被浏览器单独清掉，也可能少了一个文件）。
   少了就当场重新取一整套；取不上就照实回答。 */
self.addEventListener('message', event => {
  const port = event.ports && event.ports[0];
  if (!port || !event.data || event.data.type !== 'gsoe-ensure') return;
  event.waitUntil((async () => {
    let ok = false;
    try {
      ok = await complete(await caches.open(CACHE));
      if (!ok) { await fill(); ok = await complete(await caches.open(CACHE)); }
    } catch (e) { ok = false; }
    port.postMessage({ ok: ok, version: VERSION });
  })());
});
