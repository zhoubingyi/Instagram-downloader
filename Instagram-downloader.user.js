// ==UserScript==
// @name         Instagram Album Saver
// @name:zh-CN   Instagram 图组下载助手
// @namespace    https://github.com/zhoubingyi/Instagram-downloader
// @author       zhoubingyi
// @icon         https://www.google.com/s2/favicons?sz=64&domain=instagram.com
// @version      2.0.1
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

    async function collect(scope, kind, all) {
        if (kind === 'avatar') {
            return { name: location.pathname.split('/')[1], links: [source(scope.querySelector('img'))] };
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
        const owner = info?.user?.username || scope.querySelector('header a')?.pathname.split('/')[1] || 'Instagram';
        const name = owner + '-' + (story ? storyId || Date.now() : code || Date.now());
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
            const base = links.length === 1 ? name : String(i + 1).padStart(2, '0') + '-' + name;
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
    function attach(root, host, kind) {
        if (!host || root.querySelector('[' + marker + ']')) return;
        const bar = document.createElement('span');
        bar.setAttribute(marker, kind);
        bar.style.cssText = 'display:inline-flex;align-items:center;gap:6px;margin:4px 8px;position:relative;z-index:5';
        for (const save of [false, true]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.title = save ? '下载整组 (Alt+K)' : '打开当前媒体 (Alt+I)';
            button.style.cssText = 'border:0;background:transparent;color:inherit;cursor:pointer;font:600 15px system-ui;padding:6px';
            const label = save ? '↓ 下载' : '↗';
            button.textContent = label;
            button.onclick = async event => {
                event.stopPropagation();
                event.preventDefault();
                button.disabled = true;
                button.textContent = '…';
                try {
                    const batch = await collect(root, kind, save);
                    await deliver(batch, save, text => button.textContent = text);
                } catch (error) {
                    alert('Instagram 图组下载助手\n' + error.message);
                } finally {
                    button.disabled = false;
                    button.textContent = label;
                }
            };
            bar.append(button);
        }
        host.append(bar);
    }

    function scan() {
        if (location.pathname.startsWith('/stories/')) {
            for (const header of document.querySelectorAll('section header')) {
                attach(header.closest('section'), header, 'story');
            }
            return;
        }
        const posts = [...document.querySelectorAll('article')];
        const main = document.querySelector('main');
        if (!posts.length && main && route.test(location.pathname)) posts.push(main);
        for (const post of posts) {
            const host = post.querySelector('section:has(svg), header') || post.querySelector('time')?.parentElement?.parentElement;
            attach(post, host, 'post');
        }
        const profile = document.querySelector('main > header, main header:has(h2):not(article header)');
        if (profile?.querySelector('img') && !profile.closest('article')) attach(profile, profile.querySelector('section') || profile, 'avatar');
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
