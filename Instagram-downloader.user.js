// ==UserScript==
// @name         Instagram Album Saver
// @name:zh-CN   Instagram 图组下载助手
// @namespace    https://github.com/zhoubingyi/Instagram-downloader
// @author       zhoubingyi
// @icon         https://www.google.com/s2/favicons?sz=64&domain=instagram.com
// @version      2.0.3
// @description  Save Instagram photos, videos, stories and avatars. Download carousels as one ordered ZIP.
// @description:zh-CN  一键保存 Instagram 图片、视频、头像和限时动态，多图帖子按顺序打包下载。
// @homepageURL  https://github.com/zhoubingyi/Instagram-downloader
// @supportURL   https://github.com/zhoubingyi/Instagram-downloader/issues
// @downloadURL  https://raw.githubusercontent.com/zhoubingyi/Instagram-downloader/main/Instagram-downloader.user.js
// @updateURL    https://raw.githubusercontent.com/zhoubingyi/Instagram-downloader/main/Instagram-downloader.user.js
// @match        https://www.instagram.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
    'use strict';

    // 从帖子的短码直接计算媒体编号，避免请求另一份帖子 HTML。
    function decodeCode(code) {
        const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
        let result = 0n;
        for (const char of code) {
            const digit = digits.indexOf(char);
            if (digit < 0) throw new Error('帖子链接无效');
            result = result * 64n + BigInt(digit);
        }
        return String(result);
    }

    const pending = new Map();
    async function lookup(number) {
        if (!number) return;
        if (pending.has(number)) return pending.get(number);
        const task = (async () => {
            const app = [...document.scripts].map(s =>
                s.textContent.match(/"(?:X-IG-App-ID|instagramWebFBAppId)"\s*:\s*"?(\d+)/)?.[1]
            ).find(Boolean) || '936619743392459';
            const res = await fetch('/api/v1/media/' + number + '/info/', {
                headers: { 'X-IG-App-ID': app, Accept: 'application/json' }
            });
            if (res.ok) return (await res.json()).items?.[0];
        })().catch(e => console.warn('Album Saver', e));
        pending.set(number, task);
        try { return await task; }
        finally { pending.delete(number); }
    }

    const route = /\/(?:p|reel)\/([\w-]+)/;
    const source = node => node?.currentSrc || node?.src;
    function onScreen(scope) {
        const candidates = [...scope.querySelectorAll('video, img')].filter(el => !el.closest('header'));
        const area = el => {
            const box = el.getBoundingClientRect();
            return Math.max(0, Math.min(innerWidth, box.right) - Math.max(0, box.left)) *
                Math.max(0, Math.min(innerHeight, box.bottom) - Math.max(0, box.top));
        };
        return candidates.sort((a, b) => area(b) - area(a))[0];
    }

    function best(item) {
        const variants = item?.media_type === 2 || item?.video_versions?.length ?
            item.video_versions : item?.image_versions2?.candidates;
        return variants?.slice().sort((a, b) => b.width - a.width)[0]?.url;
    }

    // 优先使用原帖发布时间，按浏览器所在时区显示。
    function downloadName(username, timestamp, datetime) {
        const owner = username?.replace(/[^a-zA-Z0-9._]/g, '') || 'unknown';
        const published = Number(timestamp) * 1000;
        const date = new Date(published || Date.parse(datetime) || Date.now());
        const pad = value => String(value).padStart(2, '0');
        const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('');
        const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join('');
        return `Instagram-${owner}-${day}_${time}`;
    }

    async function collect(scope, kind, all) {
        if (kind === 'avatar') {
            return { name: downloadName(location.pathname.split('/')[1]), links: [source(scope.querySelector('img'))] };
        }
        const story = kind === 'story';
        const anchor = scope.querySelector('time')?.closest('a') ||
            scope.querySelector('a[href*="/p/"],a[href*="/reel/"]');
        const code = anchor?.pathname.match(route)?.[1] || location.pathname.match(route)?.[1];
        const storyId = location.pathname.match(/^\/stories\/(?!highlights\/)[^/]+\/(\d+)/)?.[1];
        const number = story ? storyId : code && decodeCode(code);
        const view = onScreen(scope);
        const fallback = source(view);
        const dots = [...scope.querySelectorAll('._acnb')];
        const pos = dots.findIndex(dot => dot.classList.length > 1);
        const selected = pos >= 0 ? pos : Math.max(0, Number(new URL(location.href).searchParams.get('img_index') || 1) - 1);
        const info = await lookup(number);
        const album = info?.carousel_media || [];
        const owner = info?.user?.username || info?.caption?.user?.username ||
            scope.querySelector('header a[href^="/"]')?.pathname.split('/')[1] ||
            (story ? location.pathname.match(/^\/stories\/(?!highlights\/)([^/]+)/)?.[1] :
                (anchor?.pathname || location.pathname).match(/^\/([\w.]+)\/(?:p|reel)\//)?.[1]);
        const name = downloadName(owner, info?.taken_at, scope.querySelector('time[datetime]')?.dateTime);
        const expected = Math.max(album.length, info?.carousel_media_count || 0, dots.length);
        if (all && !story && (expected > 1 || info?.media_type === 8 || scope.querySelector('li[style*="translateX"]'))) {
            if (expected >= 2 && album.length === expected) return { name, links: album.map(best) };
            const slots = new Map();
            for (const li of scope.querySelectorAll('li[style*="translateX"]')) {
                const dx = new DOMMatrix(getComputedStyle(li).transform).m41;
                if (li.clientWidth) slots.set(Math.round(Math.abs(dx) / li.clientWidth), source(li.querySelector('video') || li.querySelector('img')));
            }
            if (expected < 2 || slots.size !== expected) throw new Error('无法确认完整图组，请打开帖子详情页重试');
            return { name, links: Array.from({ length: expected }, (_, i) => slots.get(i)) };
        }
        return { name, links: [best(album.length ? album[selected] : info) || fallback] };
    }

    function navigate(href, filename) {
        const a = document.createElement('a');
        if (filename) a.download = filename;
        else { a.target = '_blank'; a.rel = 'noopener'; }
        a.href = href;
        a.click();
    }

    async function deliver({ name, links }, save, report) {
        if (links.some(link => !link || !/^(https:|blob:)/.test(link))) throw new Error('部分媒体地址不可用');
        if (!save) return navigate(links[0]);
        const files = [];
        for (const [i, link] of links.entries()) {
            report((i + 1) + '/' + links.length);
            const response = await fetch(link);
            if (!response.ok) throw new Error('下载失败 HTTP ' + response.status);
            const blob = await response.blob();
            const format = blob.type.match(/^(?:image|video)\/(\w+)/)?.[1];
            if (!format || !blob.size) throw new Error('未取得有效的图片或视频');
            const base = links.length === 1 ? name : name + '-' + String(i + 1).padStart(2, '0');
            files.push({ blob, name: base + '.' + (format === 'jpeg' ? 'jpg' : format) });
        }
        const packed = files.length > 1;
        const href = URL.createObjectURL(packed ? await makeZip(files) : files[0].blob);
        navigate(href, packed ? name + '.zip' : files[0].name);
        setTimeout(() => URL.revokeObjectURL(href), 60000);
    }

    // 无压缩 ZIP，媒体内容按原字节保存。
    async function makeZip(files) {
        const table = Uint32Array.from({ length: 256 }, (_, n) => {
            for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
            return n;
        });
        const data = [], directory = [];
        let offset = 0, directorySize = 0;
        for (const { name, blob } of files) {
            const path = new TextEncoder().encode(name);
            if (offset + blob.size + path.length + 30 > 0xffffffff) throw new Error('图组超过 ZIP 大小限制');
            let crc = 0xffffffff;
            const bytes = new Uint8Array(await blob.arrayBuffer());
            for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ table[(crc ^ bytes[i]) & 255];

            const local = new DataView(new ArrayBuffer(30));
            local.setUint32(0, 0x04034b50, true);
            local.setUint16(4, 20, true);
            local.setUint16(6, 0x800, true); // UTF-8
            local.setUint16(12, 33, true); // DOS epoch
            local.setUint32(14, ~crc, true);
            local.setUint32(18, blob.size, true);
            local.setUint32(22, blob.size, true);
            local.setUint16(26, path.length, true);
            data.push(local, path, blob);

            const entry = new DataView(new ArrayBuffer(46));
            entry.setUint32(0, 0x02014b50, true);
            entry.setUint16(4, 20, true);
            new Uint8Array(entry.buffer, 6, 26).set(new Uint8Array(local.buffer, 4));
            entry.setUint32(42, offset, true);
            directory.push(entry, path);
            directorySize += 46 + path.length;
            offset += 30 + path.length + blob.size;
        }
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true);
        end.setUint16(8, files.length, true);
        end.setUint16(10, files.length, true);
        end.setUint32(12, directorySize, true);
        end.setUint32(16, offset, true);
        return new Blob([...data, ...directory, end], { type: 'application/zip' });
    }

    // 为动态加载的内容添加工具栏。
    const marker = 'data-zy-album';
    const downloadIcon = '<svg aria-hidden="true" width="24" height="24" viewBox="0 0 477.867 477.867" fill="currentColor"><path d="M443.733,307.2c-9.426,0-17.067,7.641-17.067,17.067v102.4c0,9.426-7.641,17.067-17.067,17.067H68.267 c-9.426,0-17.067-7.641-17.067-17.067v-102.4c0-9.426-7.641-17.067-17.067-17.067s-17.067,7.641-17.067,17.067v102.4 c0,28.277,22.923,51.2,51.2,51.2H409.6c28.277,0,51.2-22.923,51.2-51.2v-102.4C460.8,314.841,453.159,307.2,443.733,307.2z"/><path d="M335.947,295.134c-6.614-6.387-17.099-6.387-23.712,0L256,351.334V17.067C256,7.641,248.359,0,238.933,0 s-17.067,7.641-17.067,17.067v334.268l-56.201-56.201c-6.78-6.548-17.584-6.36-24.132,0.419c-6.388,6.614-6.388,17.099,0,23.713 l85.333,85.333c6.657,6.673,17.463,6.687,24.136,0.031c0.01-0.01,0.02-0.02,0.031-0.031l85.333-85.333 C342.915,312.486,342.727,301.682,335.947,295.134z"/></svg>';
    const openIcon = '<svg aria-hidden="true" width="24" height="24" viewBox="0 0 482.239 482.239" fill="currentColor"><path d="m465.016 0h-344.456c-9.52 0-17.223 7.703-17.223 17.223v86.114h-86.114c-9.52 0-17.223 7.703-17.223 17.223v344.456c0 9.52 7.703 17.223 17.223 17.223h344.456c9.52 0 17.223-7.703 17.223-17.223v-86.114h86.114c9.52 0 17.223-7.703 17.223-17.223v-344.456c0-9.52-7.703-17.223-17.223-17.223zm-120.56 447.793h-310.01v-310.01h310.011v310.01zm103.337-103.337h-68.891v-223.896c0-9.52-7.703-17.223-17.223-17.223h-223.896v-68.891h310.011v310.01z"/></svg>';

    function attach(root, host, kind) {
        if (!host || root.querySelector('[' + marker + ']')) return;
        const bar = document.createElement('span');
        bar.setAttribute(marker, kind);
        bar.style.cssText = 'display:inline-flex;align-items:center;gap:14px;margin:8px 0 0 16px;position:relative;z-index:999;vertical-align:middle';
        if (kind === 'story') bar.style.color = 'white';
        for (const save of [false, true]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.title = save ? '下载整组 (Alt+K)' : '打开当前媒体 (Alt+I)';
            button.setAttribute('aria-label', button.title);
            button.style.cssText = 'display:inline-flex;border:0;background:transparent;color:inherit;cursor:pointer;margin:0;padding:0';
            button.innerHTML = save ? downloadIcon : openIcon;
            const title = button.title;
            button.onclick = async event => {
                event.stopPropagation();
                event.preventDefault();
                button.disabled = true;
                button.style.opacity = '0.5';
                try {
                    const batch = await collect(root, kind, save);
                    await deliver(batch, save, text => button.title = text);
                } catch (error) {
                    alert('Instagram 图组下载助手\n' + error.message);
                } finally {
                    button.disabled = false;
                    button.title = title;
                    button.style.opacity = '';
                }
            };
            bar.append(button);
        }
        host.append(bar);
    }

    const savePostSelector = 'article *:not(li)>*>*>*>div:not([class])>div[role="button"]:not([style]):not([tabindex="-1"])';
    const playSvgPathSelector = 'path[d="M5.888 22.5a3.46 3.46 0 0 1-1.721-.46l-.003-.002a3.451 3.451 0 0 1-1.72-2.982V4.943a3.445 3.445 0 0 1 5.163-2.987l12.226 7.059a3.444 3.444 0 0 1-.001 5.967l-12.22 7.056a3.462 3.462 0 0 1-1.724.462Z"]';
    const pauseSvgPathSelector = 'path[d="M15 1c-3.3 0-6 1.3-6 3v40c0 1.7 2.7 3 6 3s6-1.3 6-3V4c0-1.7-2.7-3-6-3zm18 0c-3.3 0-6 1.3-6 3v40c0 1.7 2.7 3 6 3s6-1.3 6-3V4c0-1.7-2.7-3-6-3z"]';

    // 信息流沿用原版收藏按钮的挂载点，详情页按收藏图标定位。
    function postHost(post) {
        const anchors = post.querySelectorAll(savePostSelector);
        const bookmark = post.querySelector(
            'svg polygon[points="20 21 12 13.44 4 21 4 3 20 3 20 21"], ' +
            'svg path[d^="M20 22a.999.999"], svg[aria-label="Save"], svg[aria-label="Remove"], ' +
            'svg[aria-label="收藏"], svg[aria-label="取消收藏"], svg[aria-label="保存"]'
        )?.closest('svg');
        if (post.matches('article') && anchors.length) {
            const last = anchors[anchors.length - 1];
            if (!bookmark || last.contains(bookmark)) return last;
        }
        if (bookmark) return bookmark.parentElement?.parentElement;
        return post.querySelector('section:has(svg)');
    }

    function scan() {
        if (location.pathname.startsWith('/stories/')) {
            for (const header of document.querySelectorAll('section header')) {
                const control = header.querySelector(playSvgPathSelector + ',' + pauseSvgPathSelector)?.closest('svg');
                const host = control?.parentElement?.parentElement?.parentElement?.parentElement;
                attach(header.closest('section'), host || header, 'story');
            }
            return;
        }
        const posts = [...document.querySelectorAll('article')];
        const main = document.querySelector('main');
        if (!posts.length && main && route.test(location.pathname)) posts.push(main);
        for (const post of posts) {
            if (!post.querySelector('[' + marker + ']')) attach(post, postHost(post), 'post');
        }
        const profile = document.querySelector('main > header, main header:has(h2):not(article header)');
        if (profile?.querySelector('img') && !profile.closest('article')) {
            const circle = profile.querySelector('section svg circle');
            const host = circle?.parentElement?.parentElement?.parentElement;
            attach(profile, host || profile.querySelector('section') || profile, 'avatar');
        }
    }

    document.addEventListener('keydown', event => {
        if (!event.altKey || event.repeat || event.target.isContentEditable || event.target.matches?.('input,textarea')) return;
        const bars = [...document.querySelectorAll('[' + marker + ']')];
        const distance = bar => Math.abs(bar.getBoundingClientRect().top - innerHeight / 2);
        const bar = bars.filter(b => b.getClientRects().length).sort((a, b) => distance(a) - distance(b))[0];
        if (!bar) return;
        if (event.code === 'KeyK') bar.lastElementChild.click();
        if (event.code === 'KeyI') bar.firstElementChild.click();
        if (event.code === 'KeyJ' || event.code === 'KeyL') {
            const scope = bar.closest('article,main');
            const prev = event.code === 'KeyJ';
            scope?.querySelector(prev ? 'button[aria-label="Previous"],button[aria-label="返回"],._9zm0' :
                'button[aria-label="Next"],button[aria-label="下一步"],._9zm2')?.click();
        }
    });
    let scheduled = false;
    new MutationObserver(() => {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => { scheduled = false; scan(); });
    }).observe(document.body, { childList: true, subtree: true });
    scan();
})();
