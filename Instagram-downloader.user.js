// ==UserScript==
// @name         Instagram Album Saver
// @name:zh-CN   Instagram 图组下载助手
// @namespace    https://github.com/zhoubingyi/Instagram-downloader
// @author       zhoubingyi
// @icon         https://www.google.com/s2/favicons?sz=64&domain=instagram.com
// @version      2.0.7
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

    async function requestInfo(path) {
        try {
            const app = [...document.scripts].map(s =>
                s.textContent.match(/"(?:X-IG-App-ID|instagramWebFBAppId)"\s*:\s*"?(\d+)/)?.[1]
            ).find(Boolean) || '936619743392459';
            const response = await fetch(path, {
                credentials: 'include',
                headers: { 'X-IG-App-ID': app, Accept: 'application/json' }
            });
            if (response.ok) return await response.json();
        } catch (error) {
            console.warn('Album Saver', error);
        }
    }

    const pending = new Map();
    async function lookup(number) {
        if (!number) return;
        if (pending.has(number)) return pending.get(number);
        const task = requestInfo('/api/v1/media/' + number + '/info/').then(data => data?.items?.[0]);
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
        if (item?.video_url) return item.video_url;
        if (item?.is_video && !item.video_versions?.length) return item.video_resources?.at(-1)?.src;
        if (item?.display_url && !item.video_versions?.length && item.media_type !== 2) return item.display_url;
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

    // 在发起请求之前记录画面，避免自动播放切换后取到下一条。
    function captureStory() {
        const frames = [...document.querySelectorAll('video, img')].flatMap(node => {
            if (node.closest('header, [aria-hidden="true"]')) return [];
            const r = node.getBoundingClientRect();
            const w = Math.min(innerWidth, r.right) - Math.max(0, r.left);
            const h = Math.min(innerHeight, r.bottom) - Math.max(0, r.top);
            if (w < 100 || h < 120) return [];
            if (node.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) return [];
            const center = Math.abs((r.left + r.right - innerWidth) / 2);
            const score = (w * h) / (1 + center / innerWidth) * (node.tagName === 'VIDEO' ? 1.1 : 1);
            return [{ node, score }];
        });
        const node = frames.sort((a, b) => b.score - a.score)[0]?.node;
        let root = node?.parentElement;
        while (root && !root.querySelector('time[datetime],header')) root = root.parentElement;
        root ||= document;
        const date = root.querySelector('time[datetime]')?.dateTime;
        const author = [...root.querySelectorAll('a[href^="/"],a[href^="https://www.instagram.com/"]')]
            .map(a => a.pathname.match(/^\/([\w.]+)\/?$/)?.[1]).find(Boolean);
        const video = node?.tagName === 'VIDEO';
        const urls = [source(node), node?.querySelector('source')?.src, node?.getAttribute('src')].filter(Boolean);
        const preview = video ? node.poster : urls[0];
        const url = urls.find(x => x.startsWith('https:')) || urls[0];
        // 预览图的缓存标识有时包含单条媒体编号。
        let mediaId;
        if (preview) {
            const key = new URL(preview, location.href).searchParams.get('ig_cache_key');
            if (key) {
                try {
                    mediaId = atob(key.split('.')[0]).match(/^(\d{12,})/)?.[1];
                } catch { /* 无可用编号，继续按时间或路径匹配。 */ }
            }
        }
        const progress = [...root.querySelectorAll('[role="progressbar"]')];
        const current = progress.findIndex(el => {
            const value = Number(el.getAttribute('aria-valuenow'));
            return value > 0 && value < Number(el.getAttribute('aria-valuemax') || 100);
        });
        return { author, date, url, preview, video, mediaId, current, count: progress.length };
    }

    function matchStory(items, frame) {
        const identified = frame.mediaId && items.find(item => String(item.id || item.pk).split('_')[0] === frame.mediaId);
        if (identified) return identified;
        const paths = [frame.url, frame.preview].filter(Boolean).map(link => new URL(link, location.href).pathname);
        const matching = items.filter(item => {
            const variants = [...(item.video_versions || []), ...(item.image_versions2?.candidates || [])];
            return variants.some(v => v.url && paths.includes(new URL(v.url, location.href).pathname));
        });
        if (matching.length === 1) return matching[0];
        const time = Date.parse(frame.date) / 1000;
        const dated = items.filter(item => Math.abs(item.taken_at - time) < 1);
        if (dated.length === 1) return dated[0];
        if (frame.current >= 0 && frame.count === items.length) return items[frame.current];
        if (items.length === 1) return items[0];
    }

    // 快拍合集的 ID 和其中每一条媒体的 ID 不同。
    function selectReel(data, key) {
        const candidates = [data?.reels?.[key], data?.reel, ...(data?.reels_media || [])];
        return candidates.find(r => r?.items?.length && (!r.id || String(r.id) === key ||
            String(r.id) === key.replace(/^highlight:/, '')));
    }

    function pageReel(key) {
        // 页面首次打开时可能已带有当前合集，严格按 ID 匹配。
        for (const script of document.querySelectorAll('script[type="application/json"]')) {
            if (!script.textContent.includes(key)) continue;
            let json;
            try { json = JSON.parse(script.textContent); } catch { continue; }
            const queue = [json];
            while (queue.length) {
                const value = queue.pop();
                if (!value || typeof value !== 'object') continue;
                if (String(value.id) === key && value.items?.length && !value.has_more) return value;
                for (const child of Object.values(value)) {
                    if (child && typeof child === 'object') queue.push(child);
                }
            }
        }
    }

    async function fetchReel(key, minimum = 1) {
        const path = '/api/v1/feed/reels_media/?reel_ids=' + encodeURIComponent(key);
        const sources = [path, 'https://i.instagram.com' + path];
        if (!key.startsWith('highlight:')) sources.push('/api/v1/feed/user/' + key + '/story/');
        const complete = reel => reel && reel.items?.length >= Math.max(1, minimum, reel.media_count || 0) &&
            !reel.has_more && !reel.more_available;
        for (const url of sources) {
            const reel = selectReel(await requestInfo(url), key);
            if (complete(reel)) return reel;
        }
        const embedded = pageReel(key);
        if (complete(embedded)) return embedded;
    }

    async function storyGroup(user, id, frame) {
        const highlight = user === 'highlights';
        let key;
        if (highlight) {
            if (!/^\d+$/.test(id)) throw new Error('未找到精选合集编号');
            key = 'highlight:' + id;
        } else {
            const current = /^\d+$/.test(id) ? await lookup(id) : null;
            const owner = current?.user;
            if (owner?.username?.toLowerCase() === user.toLowerCase()) key = owner.pk_id || owner.pk || owner.id;
            if (!key) {
                const profile = await requestInfo('/api/v1/users/web_profile_info/?username=' + encodeURIComponent(user));
                key = profile?.data?.user?.id;
            }
            if (!/^\d+$/.test(key)) throw new Error('无法识别当前快拍的作者，请重新打开快拍');
        }
        const reel = await fetchReel(String(key), frame.count);
        if (!reel) throw new Error('未取得完整快拍列表，请确认已登录并刷新快拍页面后重试');
        const owner = reel.user?.username || reel.items[0].user?.username || (highlight ? frame.author : user);
        const links = [], names = [];
        for (const [i, entry] of reel.items.entries()) {
            const mediaId = String(entry.id || entry.pk || '').split('_')[0];
            let url = best(entry);
            if (!url && /^\d+$/.test(mediaId)) url = best(await lookup(mediaId));
            if (!url) throw new Error('无法读取第 ' + (i + 1) + ' 条快拍，未生成不完整的压缩包');
            links.push(url);
            names.push(downloadName(owner, entry.taken_at || entry.taken_at_timestamp));
        }
        return { name: names[0], names, links };
    }

    async function collectStory(all) {
        const [, , user, id] = location.pathname.split('/');
        const frame = captureStory();
        if (all) return storyGroup(user, id, frame);
        const highlight = user === 'highlights';
        let item, owner;
        if (highlight && /^\d+$/.test(id)) {
            const key = 'highlight:' + id;
            const reel = await fetchReel(key);
            owner = reel?.user?.username;
            item = matchStory(reel?.items || [], frame);
            if (!item && frame.mediaId) item = await lookup(frame.mediaId);
        } else if (!highlight && /^\d+$/.test(id)) {
            item = await lookup(id);
        }
        const link = best(item) || frame.url;
        if (!link || (frame.video && link.startsWith('blob:'))) {
            throw new Error('未能取得当前动态的视频或图片，请等待加载完成后暂停再试');
        }
        const author = owner || item?.user?.username || (highlight ? frame.author : user);
        return { name: downloadName(author, item?.taken_at, frame.date), links: [link] };
    }

    async function collect(scope, kind, all) {
        if (kind === 'avatar') {
            return { name: downloadName(location.pathname.split('/')[1]), links: [source(scope.querySelector('img'))] };
        }
        if (kind === 'story') return collectStory(all);
        const anchor = scope.querySelector('time')?.closest('a') ||
            scope.querySelector('a[href*="/p/"],a[href*="/reel/"]');
        const code = anchor?.pathname.match(route)?.[1] || location.pathname.match(route)?.[1];
        const number = code && decodeCode(code);
        const view = onScreen(scope);
        const fallback = source(view);
        const dots = [...scope.querySelectorAll('._acnb')];
        const pos = dots.findIndex(dot => dot.classList.length > 1);
        const selected = pos >= 0 ? pos : Math.max(0, Number(new URL(location.href).searchParams.get('img_index') || 1) - 1);
        const info = await lookup(number);
        const album = info?.carousel_media || [];
        const owner = info?.user?.username || info?.caption?.user?.username ||
            scope.querySelector('header a[href^="/"]')?.pathname.split('/')[1] ||
            (anchor?.pathname || location.pathname).match(/^\/([\w.]+)\/(?:p|reel)\//)?.[1];
        const name = downloadName(owner, info?.taken_at, scope.querySelector('time[datetime]')?.dateTime);
        const expected = Math.max(album.length, info?.carousel_media_count || 0, dots.length);
        if (all && (expected > 1 || info?.media_type === 8 || scope.querySelector('li[style*="translateX"]'))) {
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

    async function deliver({ name, names, links }, save, report) {
        if (links.some(link => !link || !/^(https:|blob:)/.test(link))) throw new Error('部分媒体地址不可用');
        if (!save) return navigate(links[0]);
        const files = [];
        for (const [i, link] of links.entries()) {
            report(`正在下载 ${i + 1} / ${links.length}`);
            const response = await fetch(link).catch(() => {
                throw new Error('第 ' + (i + 1) + ' 项网络请求失败，请重新打开页面再试');
            });
            if (!response.ok) throw new Error('第 ' + (i + 1) + ' 项下载失败 HTTP ' + response.status);
            const blob = await response.blob();
            const format = blob.type.match(/^(?:image|video)\/(\w+)/)?.[1];
            if (!format || !blob.size) throw new Error('未取得有效的图片或视频');
            const suffix = links.length > 1 ? '-' + String(i + 1).padStart(Math.max(2, String(links.length).length), '0') : '';
            const base = (names?.[i] || name) + suffix;
            files.push({ blob, name: base + '.' + (format === 'jpeg' ? 'jpg' : format) });
        }
        const packed = files.length > 1;
        if (packed) report('正在打包 ZIP…');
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

    // 状态提示独立于播放器，自动切换快拍时也能看见进度。
    const notices = document.createElement('div');
    notices.style.cssText = 'position:fixed;bottom:calc(32px + env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);z-index:2147483647;display:grid;justify-items:center;gap:8px;pointer-events:none';

    function showProgress(button, story) {
        const bar = button.parentElement;
        if (story) bar.querySelector('[role="status"]')?.remove();
        const icon = button.firstElementChild;
        const spinner = document.createElement('span');
        spinner.setAttribute('aria-hidden', 'true');
        spinner.style.cssText = 'display:inline-block;box-sizing:border-box;width:24px;height:24px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%';
        button.replaceChildren(spinner);
        button.setAttribute('aria-busy', 'true');
        button.style.cursor = 'progress';
        const notice = document.createElement('div');
        notice.setAttribute('role', 'status');
        notice.style.cssText = 'display:flex;gap:10px;align-items:center;background:#19191fee;color:white;box-shadow:0 3px 14px #0003;border-radius:24px;padding:11px 18px;white-space:nowrap;font:500 14px/20px system-ui;font-variant-numeric:tabular-nums';
        const small = spinner.cloneNode();
        small.style.width = small.style.height = '16px';
        const label = document.createElement('span');
        notice.append(small, label);
        if (story) {
            // 固定在快拍工具栏左侧，进度变化时保持按钮位置不动。
            notice.style.cssText += 'position:absolute;right:calc(100% + 6px);top:0;height:44px;box-sizing:border-box;pointer-events:none';
            bar.prepend(notice);
        } else {
            notices.append(notice);
            if (!notices.isConnected) document.body.append(notices);
        }
        for (const ring of [spinner, small]) {
            ring.animate?.([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
                { duration: 800, iterations: Infinity });
        }
        const update = text => {
            label.textContent = button.title = text;
        };
        update(story ? '正在读取快拍…' : '正在读取媒体…');
        return {
            update,
            finish(count) {
                button.replaceChildren(icon);
                button.removeAttribute('aria-busy');
                button.style.cursor = 'pointer';
                small.remove();
                label.textContent = count ? (story ? `✓ 已提交下载 · ${count} 条` : '已提交到浏览器下载') : '下载失败';
                setTimeout(() => {
                    notice.remove();
                    if (!notices.childElementCount) notices.remove();
                }, story ? 4000 : 1800);
            }
        };
    }

    function attach(root, host, kind) {
        if (!host || root.querySelector('[' + marker + '="' + kind + '"]')) return;
        const bar = document.createElement('span');
        bar.setAttribute(marker, kind);
        bar.style.cssText = 'display:inline-flex;align-items:center;gap:14px;margin:8px 0 0 16px;position:relative;z-index:999;vertical-align:middle';
        if (kind === 'story') {
            bar.style.cssText += 'position:fixed;top:76px;right:16px;z-index:2147483647;background:#111a;color:white;padding:10px 12px;border-radius:24px';
            for (const event of ['pointerdown', 'pointerup', 'touchstart', 'touchend']) {
                bar.addEventListener(event, e => e.stopPropagation());
            }
        }
        for (const save of [false, true]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.title = save ? (kind === 'story' ? '下载全部动态 (Alt+K)' : '下载整组 (Alt+K)') : '打开当前媒体 (Alt+I)';
            button.setAttribute('aria-label', button.title);
            button.style.cssText = 'display:inline-flex;border:0;background:transparent;color:inherit;cursor:pointer;margin:0;padding:0';
            button.innerHTML = save ? downloadIcon : openIcon;
            const title = button.title;
            button.onclick = async event => {
                event.stopPropagation();
                event.preventDefault();
                if (button.disabled) return;
                button.disabled = true;
                const progress = save ? showProgress(button, kind === 'story') : null;
                let downloaded = 0;
                try {
                    const batch = await collect(root, kind, save);
                    await deliver(batch, save, progress?.update);
                    downloaded = batch.links.length;
                } catch (error) {
                    alert('Instagram 图组下载助手\n' + error.message);
                } finally {
                    progress?.finish(downloaded);
                    button.disabled = false;
                    button.title = title;
                }
            };
            bar.append(button);
        }
        host.append(bar);
    }

    const savePostSelector = 'article *:not(li)>*>*>*>div:not([class])>div[role="button"]:not([style]):not([tabindex="-1"])';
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
        const storyBar = document.querySelector('[data-zy-album="story"]');
        if (location.pathname.startsWith('/stories/')) {
            if (!storyBar) attach(document.body, document.body, 'story');
            return;
        }
        // 如果快拍自动播放结束，仍在页面底部显示正在进行的任务。
        const status = storyBar?.querySelector('[role="status"]');
        if (status) {
            status.style.position = 'static';
            notices.append(status);
            if (!notices.isConnected) document.body.append(notices);
        }
        storyBar?.remove();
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
        const selector = location.pathname.startsWith('/stories/') ? '[data-zy-album="story"]' : '[' + marker + ']';
        const bars = [...document.querySelectorAll(selector)];
        const distance = bar => Math.abs(bar.getBoundingClientRect().top - innerHeight / 2);
        const bar = bars.filter(b => b.getClientRects().length).sort((a, b) => distance(a) - distance(b))[0];
        if (!bar) return;
        if (event.code === 'KeyK') bar.lastElementChild.click();
        if (event.code === 'KeyI') bar.querySelector('button').click();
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
