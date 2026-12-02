/**
 * ai-pro.js
 * Trợ lý AI bản nâng cấp:
 *  - Mở nhanh ở mọi trang (nút nổi góc phải, phím tắt Ctrl+K), dùng chung một cuộc hội thoại.
 *  - Nhớ hội thoại (lưu trên trình duyệt), Gemini hiểu câu hỏi nối tiếp.
 *  - Luôn kèm số liệu tổng quan + báo cáo SXKD tuần làm ngữ cảnh, nên hỏi "tuần này xuất bao nhiêu hóa đơn",
 *    "có bao nhiêu dự án chậm tiến độ" cũng trả lời được, không chỉ tìm theo tên dự án.
 *  - Không có API Key: tự trả lời các câu hỏi phổ biến (tổng quan, chậm tiến độ, báo cáo tuần, hóa đơn) và tìm dự án.
 *  - Nút sao chép câu trả lời, xóa hội thoại, gợi ý câu hỏi, hiển thị bảng/tiêu đề Markdown.
 */
(function () {
    'use strict';

    const LS_HISTORY = 'ai_pro_history_v1';
    const MAX_SAVED = 40;
    const P = window.ProjectApp ? window.ProjectApp.prototype : Object.getPrototypeOf(window.app);
    const A = window.AIChatAssistant.prototype;

    const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const fmt = (n, d = 0) => (typeof n === 'number' && isFinite(n) ? n.toLocaleString('vi-VN', { maximumFractionDigits: d }) : n);

    /* ------------------------- Lịch sử hội thoại ------------------------- */

    function loadHistory() {
        try { return JSON.parse(localStorage.getItem(LS_HISTORY) || '[]'); } catch (e) { return []; }
    }
    function saveHistory(h) {
        try { localStorage.setItem(LS_HISTORY, JSON.stringify(h.slice(-MAX_SAVED))); } catch (e) { /* bỏ qua */ }
    }

    /* ------------------------- Số liệu tổng quan ------------------------- */

    function reportDay() {
        const t = new Date();
        const d = new Date(t.getFullYear(), t.getMonth(), t.getDate());
        d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7));
        return d;
    }

    function sxkdCalc(app) {
        try {
            const sheets = (app.sxkdSheets && app.sxkdSheets.baocao) ? app.sxkdSheets : (window.SXKD_SNAPSHOT && window.SXKD_SNAPSHOT.sheets);
            if (!sheets || !window.SxkdReport) return null;
            return window.SxkdReport.computeAll(sheets, reportDay());
        } catch (e) { return null; }
    }

    function overviewText(app) {
        const ps = app.projects || [];
        const delayed = ps.filter(p => p.isDelayed);
        const near = ps.filter(p => p.isNearDelayed);
        const byPmu = {};
        ps.forEach(p => { const k = (p.pmu || 'Khác').toString().trim() || 'Khác'; byPmu[k] = (byPmu[k] || 0) + 1; });
        const pmuTop = Object.entries(byPmu).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${k}: ${v}`).join(', ');
        let t = `### SỐ LIỆU TỔNG QUAN HỆ THỐNG (ngày ${new Date().toLocaleDateString('vi-VN')})\n`;
        t += `- Tổng số dự án trong danh sách: ${ps.length}; chậm tiến độ: ${delayed.length}; sắp chậm tiến độ: ${near.length}.\n`;
        t += `- Số dự án theo đơn vị QLDA: ${pmuTop}.\n`;
        const c = sxkdCalc(app);
        if (c) {
            const tong = c.data.overview[0];
            t += `\n### BÁO CÁO SXKD TUẦN ${c.week} (từ ${c.start.toLocaleDateString('vi-VN')} đến ${c.day.toLocaleDateString('vi-VN')})\n`;
            t += `- Tổng số dự án TVTK năm: ${tong[0]} dự án, TMĐT ${tong[1]} tỷ đồng; doanh thu lũy kế ${tong[2]} triệu đồng; đã phê duyệt ${tong[3]}; đã PD FS năm 2026: ${tong[4]}; đang TVTK ${tong[5]} dự án (TMĐT ${tong[6]} tỷ).\n`;
            t += `- Đã xuất hóa đơn năm: ${c.data.so_xhd || '?'} hợp đồng; đạt ${c.data.npc_raw}% kế hoạch NPC và ${c.data.npsc_raw}% kế hoạch NPSC.\n`;
            t += `- Hóa đơn xuất trong tuần: ${c.invoices.length}` + (c.invoices.length ? ` (${c.invoices.map(i => `${i.date} ${i.name}: ${fmt(i.money, 1)} triệu`).join('; ')})` : '') + '.\n';
            t += `- Khởi công/đóng điện 2026: tổng ${c.data.kcdd[0][0]} dự án, đã phê duyệt ${c.data.kcdd[0][1]}, đang thực hiện ${c.data.kcdd[0][2]}.\n`;
            if (c.logs.length) t += `- Nhật ký mới trong tuần: ${c.logs.slice(0, 15).map(l => `${l.name}: ${l.line}`).join(' | ')}\n`;
        }
        return t;
    }

    /* ------------------------- Ngữ cảnh & Gemini ------------------------- */

    const origExtract = A.extractContext;
    A.extractContext = function (query, projects, delays) {
        const matched = this.findStrictMatchingProjects(query, projects || []);
        let ctx = overviewText(window.app) + '\n';
        if (matched.length) {
            ctx += origExtract.call(this, query, projects, delays);
        } else {
            ctx += '### DỮ LIỆU DỰ ÁN LIÊN QUAN\n*Không tìm thấy dự án nào khớp đúng tên/khu vực/QLDA trong câu hỏi. Nếu câu hỏi về số liệu tổng quan hoặc báo cáo tuần, hãy trả lời từ phần số liệu tổng quan ở trên; nếu câu hỏi về một dự án cụ thể, hãy nói rõ là không tìm thấy và gợi ý người dùng gõ đúng tên dự án.*\n';
        }
        return ctx;
    };

    A.askGeminiChat = async function (history, context) {
        if (!this.hasApiKey()) throw new Error('API Key chưa được cấu hình.');
        const system = this.systemInstruction.replace(/1\. Bạn CHỈ ĐƯỢC PHÉP[^\n]*\n/, '1. Chỉ dùng dữ liệu trong phần ngữ cảnh (số liệu tổng quan, báo cáo tuần và danh sách dự án liên quan).\n') +
            '\n7. Có thể trả lời câu hỏi nối tiếp dựa vào các lượt hội thoại trước.\n8. Khi liệt kê nhiều dự án, ưu tiên trình bày dạng bảng Markdown gọn.\n\n' + context;
        const contents = history.slice(-10).map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] }));
        const models = [this.model, 'gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.5-pro', 'gemini-2.0-flash-lite'].filter((m, i, a) => a.indexOf(m) === i);
        let lastErr = null;
        const quota = [];
        for (const model of models) {
            try {
                const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(this.apiKey)}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents })
                });
                if (!res.ok) {
                    let msg = 'Lỗi không xác định.';
                    try { msg = (await res.json()).error?.message || msg; } catch (e) { /* bỏ qua */ }
                    if (res.status === 429 || /quota/i.test(msg)) { quota.push(model); lastErr = new Error(msg); continue; }
                    if (res.status === 400 && /api key/i.test(msg) || res.status === 403) throw new Error(`Lỗi xác thực API Key (${res.status}): ${msg}`);
                    lastErr = new Error(msg);
                    continue;
                }
                const data = await res.json();
                const text = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
                if (!text) throw new Error('Mô hình không trả về kết quả.');
                return text + (model !== this.model ? `\n\n---\n*Đã tự chuyển sang mô hình **${model}** do mô hình ${this.model} không khả dụng hoặc hết quota.*` : '');
            } catch (e) {
                if (e.message.startsWith('Lỗi xác thực')) throw e;
                lastErr = e;
            }
        }
        if (quota.length) throw new Error(`API Key đã hết quota miễn phí trên các mô hình: ${quota.join(', ')}. Hãy chờ vài phút hoặc dùng API Key khác.`);
        throw lastErr || new Error('Không kết nối được Gemini API.');
    };

    /* ------------------------- Trả lời cục bộ ------------------------- */

    function norm(s) { return window.app.ai.removeAccents(s || ''); }

    function localAnswer(app, query) {
        const q = norm(query);
        const c = sxkdCalc(app);
        const ps = app.projects || [];
        if (c && /(bao cao tuan|sxkd|tuan nay|trong tuan|hoa don)/.test(q)) {
            const tong = c.data.overview[0];
            let r = `### Báo cáo SXKD tuần ${c.week} (${c.start.toLocaleDateString('vi-VN')} – ${c.day.toLocaleDateString('vi-VN')})\n`;
            r += `- **Hóa đơn trong tuần:** ${c.invoices.length} hợp đồng, ${fmt(c.invoices.reduce((a, b) => a + b.money, 0))} triệu đồng\n`;
            c.invoices.forEach(i => { r += `  - ${i.date}: ${i.name} – ${fmt(i.money, 1)} triệu\n`; });
            r += `- **Lũy kế:** ${tong[0]} dự án, TMĐT ${tong[1]} tỷ, doanh thu ${tong[2]} triệu đồng, đã XHĐ ${c.data.so_xhd || '?'} hợp đồng\n`;
            r += `- **Đang thực hiện:** ${tong[5]} dự án (TMĐT ${tong[6]} tỷ)\n`;
            if (c.logs.length) {
                r += `\n**Nhật ký mới trong tuần:**\n`;
                c.logs.slice(0, 20).forEach(l => { r += `- **${l.name}**: ${l.line}\n`; });
            }
            r += `\n*Mở trang "Báo cáo SXKD tuần" để xuất file Word.*`;
            return r;
        }
        if (/(cham tien do|tre han|qua han|sap cham|vuong mac)/.test(q) && !app.ai.findStrictMatchingProjects(query, ps).some(p => !p.isDelayed && !p.isNearDelayed)) {
            const near = /sap cham/.test(q);
            const cellSafe = v => String(v || '').replace(/[|\n\r]+/g, ' ').trim();
            const list = ps.filter(p => (near ? p.isNearDelayed : p.isDelayed) && cellSafe(p.name) && !/^công trình$/i.test(cellSafe(p.name)));
            let r = `### ${near ? 'Dự án sắp chậm tiến độ' : 'Dự án chậm tiến độ'}: ${list.length} dự án\n\n| # | Dự án | QLDA | Khu vực |\n|---|---|---|---|\n`;
            list.slice(0, 40).forEach((p, i) => { r += `| ${i + 1} | ${cellSafe(p.name)} | ${cellSafe(p.pmu)} | ${cellSafe(p.area)} |\n`; });
            if (list.length > 40) r += `\n*…và ${list.length - 40} dự án khác (xem trang "Cảnh báo chậm trễ").*`;
            return r;
        }
        if (/(tong quan|tom tat|thong ke|bao nhieu du an|so lieu)/.test(q)) {
            return overviewText(app).replace(/^### /gm, '#### ');
        }
        return app.ai.localSearchEngine(query, ps);
    }

    /* ------------------------- Markdown ------------------------- */

    P.simpleMarkdownToHtml = function (md) {
        const inline = s => esc(s)
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
            .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
            .replace(/`([^`]+)`/g, '<code>$1</code>')
            .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
        const lines = String(md || '').replace(/\r/g, '').split('\n');
        let html = '', list = null, i = 0;
        const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
        while (i < lines.length) {
            const line = lines[i];
            if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
                closeList();
                const row = l => l.trim().replace(/^\||\|$/g, '').split('|').map(x => x.trim());
                html += '<div class="md-table-wrap"><table class="md-table"><thead><tr>' + row(line).map(h => `<th>${inline(h)}</th>`).join('') + '</tr></thead><tbody>';
                i += 2;
                while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
                    html += '<tr>' + row(lines[i]).map(c => `<td>${inline(c)}</td>`).join('') + '</tr>';
                    i++;
                }
                html += '</tbody></table></div>';
                continue;
            }
            let m;
            if ((m = line.match(/^(#{1,4})\s+(.*)$/))) { closeList(); html += `<h4 class="md-h">${inline(m[2])}</h4>`; }
            else if (/^\s*---+\s*$/.test(line)) { closeList(); html += '<hr>'; }
            else if ((m = line.match(/^\s*[-*+]\s+(.*)$/))) { if (list !== 'ul') { closeList(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(m[1])}</li>`; }
            else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { if (list !== 'ol') { closeList(); html += '<ol>'; list = 'ol'; } html += `<li>${inline(m[1])}</li>`; }
            else if (!line.trim()) { closeList(); }
            else { closeList(); html += `<p>${inline(line)}</p>`; }
            i++;
        }
        closeList();
        return html;
    };

    /* ------------------------- Giao diện chat ------------------------- */

    P.appendMessageBubble = function (sender, text, opts = {}) {
        const container = document.getElementById('chat-messages-container');
        if (!container) return;
        const empty = container.querySelector('.chat-empty');
        if (empty) empty.remove();
        const div = document.createElement('div');
        div.className = `message ${sender}-msg`;
        const body = opts.html ? text : (sender === 'user' ? esc(text).replace(/\n/g, '<br>') : this.simpleMarkdownToHtml(text));
        div.innerHTML = `
            <div class="avatar"><i class="fa-solid ${sender === 'user' ? 'fa-user' : 'fa-robot'}"></i></div>
            <div class="bubble-wrap">
                <div class="bubble">${body}</div>
                ${sender === 'ai' && !opts.html ? '<div class="bubble-actions"><button class="bubble-action" title="Sao chép"><i class="fa-regular fa-copy"></i> Sao chép</button></div>' : ''}
            </div>`;
        const copyBtn = div.querySelector('.bubble-action');
        if (copyBtn) copyBtn.addEventListener('click', () => {
            const done = () => { copyBtn.innerHTML = '<i class="fa-solid fa-check"></i> Đã chép'; setTimeout(() => { copyBtn.innerHTML = '<i class="fa-regular fa-copy"></i> Sao chép'; }, 1500); };
            if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => {}); else done();
        });
        container.appendChild(div);
        container.scrollTop = container.scrollHeight;
    };

    P.appendLoadingBubble = function () {
        const container = document.getElementById('chat-messages-container');
        const id = 'loading-' + Date.now();
        const div = document.createElement('div');
        div.id = id;
        div.className = 'message ai-msg';
        div.innerHTML = '<div class="avatar"><i class="fa-solid fa-robot"></i></div><div class="bubble-wrap"><div class="bubble typing"><span></span><span></span><span></span></div></div>';
        container.appendChild(div);
        container.scrollTop = container.scrollHeight;
        return id;
    };

    P.renderChatEmpty = function () {
        const container = document.getElementById('chat-messages-container');
        if (!container) return;
        container.innerHTML = `
            <div class="chat-empty">
                <div class="chat-empty-icon"><i class="fa-solid fa-wand-magic-sparkles"></i></div>
                <h3>Trợ lý dự án TVTK 110kV</h3>
                <p>Hỏi bằng tiếng Việt về tiến độ, vướng mắc, doanh thu, hóa đơn hay báo cáo tuần. ${this.ai.hasApiKey() ? 'Đang dùng Gemini.' : 'Chưa có API Key: trợ lý trả lời bằng tìm kiếm cục bộ.'}</p>
                <div class="chat-empty-chips">
                    ${['Tóm tắt báo cáo SXKD tuần này', 'Các dự án chậm tiến độ', 'Tuần này xuất bao nhiêu hóa đơn?', 'Dự án Từ Sơn đang vướng gì?', 'Các dự án ở Quảng Ninh', 'Số liệu tổng quan'].map(q => `<button class="preset-chip" data-prompt="${esc(q)}">${esc(q)}</button>`).join('')}
                </div>
            </div>`;
        container.querySelectorAll('.preset-chip').forEach(ch => ch.addEventListener('click', () => this.sendPrompt(ch.getAttribute('data-prompt'))));
    };

    P.sendPrompt = function (q) {
        const input = document.getElementById('chat-input-box');
        input.value = q;
        this.handleSendMessage();
    };

    P.restoreChat = function () {
        const h = loadHistory();
        this.chatHistory = h;
        if (!h.length) { this.renderChatEmpty(); return; }
        const container = document.getElementById('chat-messages-container');
        container.innerHTML = '';
        h.forEach(m => this.appendMessageBubble(m.role === 'user' ? 'user' : 'ai', m.text));
    };

    P.clearChat = function () {
        this.chatHistory = [];
        saveHistory([]);
        this.renderChatEmpty();
    };

    P.handleSendMessage = async function () {
        const input = document.getElementById('chat-input-box');
        const query = input.value.trim();
        if (!query || this.chatBusy) return;
        input.value = '';
        input.style.height = '';
        this.chatHistory = this.chatHistory || loadHistory();
        this.appendMessageBubble('user', query);
        this.chatHistory.push({ role: 'user', text: query });
        this.chatBusy = true;
        const sendBtn = document.getElementById('btn-send-message');
        if (sendBtn) sendBtn.disabled = true;
        const loadingId = this.appendLoadingBubble();
        try {
            let answer;
            if (this.ai.hasApiKey()) {
                const ctx = this.ai.extractContext(query, this.projects, this.delays);
                answer = await this.ai.askGeminiChat(this.chatHistory, ctx);
            } else {
                answer = localAnswer(this, query);
            }
            this.removeLoadingBubble(loadingId);
            this.appendMessageBubble('ai', answer);
            this.chatHistory.push({ role: 'model', text: answer });
            saveHistory(this.chatHistory);
        } catch (e) {
            this.removeLoadingBubble(loadingId);
            this.chatHistory.pop();
            this.appendMessageBubble('ai', `<div class="chat-error"><i class="fa-solid fa-triangle-exclamation"></i> ${esc(e.message)}</div><p>Kiểm tra API Key, mạng internet, hoặc xóa API Key để dùng tìm kiếm cục bộ.</p>`, { html: true });
        } finally {
            this.chatBusy = false;
            if (sendBtn) sendBtn.disabled = false;
            input.focus();
        }
    };

    /* ------------------------- Cửa sổ nổi ------------------------- */

    P.openChatDock = function (open) {
        const dock = document.getElementById('ai-dock');
        const ws = document.getElementById('chat-workspace');
        const home = document.getElementById('chat-workspace-home');
        const onTab = document.getElementById('tab-ai-chat').classList.contains('active');
        if (open && !onTab) {
            document.getElementById('ai-dock-body').appendChild(ws);
            dock.classList.add('open');
            setTimeout(() => document.getElementById('chat-input-box').focus(), 50);
        } else {
            dock.classList.remove('open');
            home.appendChild(ws);
        }
        const c = document.getElementById('chat-messages-container');
        c.scrollTop = c.scrollHeight;
    };

    const origSwitch = P.switchTab;
    P.switchTab = function (tabId) {
        origSwitch.call(this, tabId);
        const fab = document.getElementById('ai-fab');
        if (tabId === 'ai-chat') {
            this.openChatDock(false);
            if (fab) fab.style.display = 'none';
            setTimeout(() => document.getElementById('chat-input-box').focus(), 50);
        } else if (fab) {
            fab.style.display = '';
        }
    };

    const origUpdateApi = P.updateApiStatus;
    P.updateApiStatus = function (hasKey) {
        origUpdateApi.call(this, hasKey);
        const m = document.getElementById('chat-mode-label');
        if (m) m.innerHTML = hasKey ? `<span class="dot dot-live"></span> Gemini · ${esc(this.ai.model)}` : '<span class="dot"></span> Tìm kiếm cục bộ (chưa có API Key)';
    };

    const origSetup = P.setupEventListeners;
    P.setupEventListeners = function () {
        origSetup.call(this);
        const input = document.getElementById('chat-input-box');
        input.addEventListener('input', () => { input.style.height = ''; input.style.height = Math.min(input.scrollHeight, 160) + 'px'; });
        document.getElementById('btn-clear-chat').addEventListener('click', () => { if (confirm('Xóa toàn bộ hội thoại?')) this.clearChat(); });
        document.getElementById('ai-fab').addEventListener('click', () => this.openChatDock(true));
        document.getElementById('ai-dock-close').addEventListener('click', () => this.openChatDock(false));
        document.getElementById('ai-dock-expand').addEventListener('click', () => { this.openChatDock(false); this.switchTab('ai-chat'); });
        document.addEventListener('keydown', e => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                const dock = document.getElementById('ai-dock');
                if (document.getElementById('tab-ai-chat').classList.contains('active')) input.focus();
                else this.openChatDock(!dock.classList.contains('open'));
            } else if (e.key === 'Escape' && document.getElementById('ai-dock').classList.contains('open')) {
                this.openChatDock(false);
            }
        });
        this.restoreChat();
    };
})();
