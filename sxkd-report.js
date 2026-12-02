/**
 * sxkd-report.js
 * Báo cáo SXKD tuần – phần "* Tư vấn thiết kế ĐTXD lưới điện 110/220 kV".
 *
 * Mở file Word mẫu của phòng (mặc định: bản tuần 48), cập nhật số liệu từ Google Sheets
 * (sheet "Báo Cáo", "Đã XHĐ", "Các DA Đang thực hiện", "Các DA KC.ĐĐ2026") rồi tải về .docx.
 * Chỉ sửa từ mục 110kV trở xuống theo các quy tắc của công cụ tao_bao_cao.py; các phần khác
 * (trung hạ áp, thí nghiệm, công nợ...) giữ nguyên như file mẫu.
 */
(function () {
    'use strict';

    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const XML_NS = 'http://www.w3.org/XML/1998/namespace';
    const HEAD_110 = '* Tư vấn thiết kế ĐTXD lưới điện 110';

    const SHEETS = {
        baocao: ['Báo Cáo', 'Báo cáo'],
        xhd: ['Đã XHĐ'],
        dth: ['Các DA Đang thực hiện'],
        kcdd: ['Các DA KC.ĐĐ2026', 'Các DA KC.ĐĐ 2026']
    };

    /* ----------------------------- Đọc sheet ----------------------------- */

    function fmtNumberVN(v, z) {
        let fmt = (z || 'General').split(';')[0];
        if (window.XLSX && XLSX.SSF && fmt !== 'General' && XLSX.SSF.is_date(fmt)) {
            const d = XLSX.SSF.parse_date_code(v);
            if (d) return `${String(d.d).padStart(2, '0')}/${String(d.m).padStart(2, '0')}/${d.y}`;
        }
        if (fmt === 'General' || !/[0#]/.test(fmt)) {
            const s = String(Math.round(v * 1e10) / 1e10);
            return s.replace('.', ',');
        }
        const pctFmt = fmt.includes('%');
        const m = fmt.match(/\.([0#]+)/);
        const dec = m ? m[1].length : 0;
        const val = pctFmt ? v * 100 : v;
        const grouping = /#,##|0,0/.test(fmt);
        let out = val.toLocaleString('vi-VN', {
            minimumFractionDigits: m ? m[1].replace(/#/g, '').length : 0,
            maximumFractionDigits: dec,
            useGrouping: grouping
        });
        return out + (pctFmt ? '%' : '');
    }

    function cellText(cell) {
        if (!cell) return '';
        if (cell.t === 'n') return fmtNumberVN(cell.v, cell.z);
        if (cell.t === 'd' && cell.v instanceof Date) {
            const d = cell.v;
            return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
        }
        if (cell.t === 'b') return cell.v ? 'TRUE' : 'FALSE';
        if (cell.t === 'e') return cell.w || '';
        return cell.v == null ? '' : String(cell.v);
    }

    /** Đọc một sheet thành mảng 2 chiều chuỗi, luôn bắt đầu từ ô A1 (giống get_values). */
    function sheetRows(ws) {
        if (!ws || !ws['!ref']) return [];
        const range = XLSX.utils.decode_range(ws['!ref']);
        const rows = [];
        for (let r = 0; r <= range.e.r; r++) {
            const row = [];
            let last = -1;
            for (let c = 0; c <= range.e.c; c++) {
                const t = cellText(ws[XLSX.utils.encode_cell({ r, c })]);
                row.push(t);
                if (t !== '') last = c;
            }
            rows.push(row.slice(0, last + 1));
        }
        return rows;
    }

    function extractSheets(workbook) {
        const out = {};
        for (const [key, names] of Object.entries(SHEETS)) {
            const name = workbook.SheetNames.find(n => names.includes(n.trim()));
            if (name) out[key] = sheetRows(workbook.Sheets[name]);
        }
        return out;
    }

    const cell = (rows, r, c) => {
        const row = rows[r] || [];
        return String(row[c] == null ? '' : row[c]).trim();
    };

    function findRow(rows, label, start = 0) {
        for (let i = start; i < rows.length; i++) if (cell(rows, i, 1) === label) return i;
        throw new Error(`Không tìm thấy dòng "${label}" trong sheet Báo Cáo`);
    }

    function readSheet(rows) {
        const d = {};
        const r = findRow(rows, 'Tổng');
        d.overview = [r, r + 1, r + 2].map(i => [2, 3, 4, 5, 6, 7, 8].map(c => cell(rows, i, c)));
        d.npc_raw = cell(rows, r, 10);
        d.npsc_raw = cell(rows, r, 11);
        for (const row of rows) {
            const t = (row || []).filter(x => x).join(' ');
            let m = t.match(/dự kiến doanh thu ([\d.,]+) tỷ.*?kế hoạch Công ty giao năm \d+ là ([\d.,]+) tỷ/);
            if (m) { d.dt_du_kien = m[1]; d.kh_cty = m[2]; }
            m = t.match(/Đã XHĐ năm \d+ là (\d+)/);
            if (m) d.so_xhd = m[1];
        }
        const k = findRow(rows, 'Tổng KC. ĐĐ 2026');
        d.kcdd = [k, k + 1, k + 2, k + 3].map(i => [2, 3, 4, 5].map(c => cell(rows, i, c)));
        const p = findRow(rows, 'Tổng', k);
        d.progress = [p, p + 1, p + 2, p + 3].map(i => [2, 3, 4, 5, 6, 7].map(c => cell(rows, i, c)));
        return d;
    }

    /* ----------------------------- Tiện ích ----------------------------- */

    const DATE_RE = /(\d{1,2})\/(\d{1,2})\/(\d{2,4})/;

    function parseDate(s) {
        const m = DATE_RE.exec(s || '');
        if (!m) return null;
        let [d, mo, y] = m.slice(1).map(Number);
        if (y < 100) y += 2000;
        const dt = new Date(y, mo - 1, d);
        if (dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
        return dt;
    }

    const dayOnly = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    const inRange = (d, a, b) => d && d >= a && d <= b;
    const ddmm = d => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    const ddmmyyyy = d => `${ddmm(d)}/${d.getFullYear()}`;

    function isoWeek(d) {
        const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
        const day = t.getUTCDay() || 7;
        t.setUTCDate(t.getUTCDate() + 4 - day);
        const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
        return Math.ceil(((t - y0) / 86400000 + 1) / 7);
    }

    /** "1.389.761.573" hoặc "1389761573,5" -> triệu đồng */
    function moneyTrieu(s) {
        const v = parseFloat(String(s || '').replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.'));
        return isNaN(v) ? 0 : v / 1e6;
    }

    const fmtVN = (x, dec = 0) => x.toLocaleString('vi-VN', { minimumFractionDigits: dec, maximumFractionDigits: dec });

    /** 112,3607 -> '112,4'; 97,989 -> '98' (kiểu phòng: 1 chữ số thập phân, bỏ ',0') */
    function pct1(s) {
        const v = parseFloat(String(s).replace(',', '.'));
        if (isNaN(v)) return s;
        const t = v.toFixed(1);
        return t.endsWith('.0') ? t.slice(0, -2) : t.replace('.', ',');
    }

    const pad2 = s => (/^\d+$/.test(String(s).trim()) ? String(parseInt(s, 10)).padStart(2, '0') : null);
    const normKey = s => String(s || '').replace(/[^\p{L}\p{N}_]+/gu, ' ').trim().toLowerCase();
    const escapeHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

    function headerIndex(rows, pred) {
        for (let i = 0; i < Math.min(rows.length, 10); i++) if ((rows[i] || []).some(pred)) return i;
        return -1;
    }

    function dthColumns(rows) {
        const h = headerIndex(rows, x => String(x).trim() === 'Công trình');
        if (h < 0) return null;
        const hdr = rows[h].map(x => String(x).trim());
        const ci = hdr.indexOf('Công trình');
        const li = hdr.findIndex(x => x.startsWith('Nhật ký'));
        return li < 0 ? null : { h, ci, li };
    }

    function xhdCount(xhd) {
        if (xhd && xhd.length > 1 && /^\d+$/.test(cell(xhd, 1, 2))) return cell(xhd, 1, 2);
        return null;
    }

    function weekInvoices(xhd, start, end) {
        if (!xhd) return [];
        const h = xhd.findIndex(r => r && String(r[0]).trim() === 'STT');
        if (h < 0) return [];
        return xhd.slice(h + 1)
            .filter(r => r && r.length > 14 && String(r[2]).trim())
            .filter(r => inRange(parseDate(r[14]), start, end))
            .map(r => ({ name: String(r[2]).trim(), money: moneyTrieu(r[13]), date: String(r[14]).trim() }));
    }

    /** Các dòng nhật ký có ngày trong tuần: [{name, line}] */
    function weekLogs(sheets, start, end) {
        const out = [];
        const add = (rows, ci, li, from) => {
            for (const r of rows.slice(from)) {
                if (!r || r.length <= li || !String(r[ci] || '').trim()) continue;
                for (const line of String(r[li]).split('\n')) {
                    if (inRange(parseDate(line), start, end)) out.push({ name: String(r[ci]).trim(), line: line.trim() });
                }
            }
        };
        if (sheets.dth) {
            const c = dthColumns(sheets.dth);
            if (c) add(sheets.dth, c.ci, c.li, c.h + 1);
        }
        if (sheets.kcdd) add(sheets.kcdd, 4, 13, 1);
        return out;
    }

    /** Danh sách mục 1.2 (Kết quả công việc trong tuần) tự sinh */
    function weekItems(sheets, start, end) {
        const items = [];
        const inv = weekInvoices(sheets.xhd, start, end);
        if (inv.length) {
            const total = inv.reduce((a, b) => a + b.money, 0);
            items.push(`Xuất hóa đơn ${String(inv.length).padStart(2, '0')} Hợp đồng với giá trị ${fmtVN(total)} triệu đồng.`);
        }
        const c = sheets.dth && dthColumns(sheets.dth);
        if (c) {
            for (const r of sheets.dth.slice(c.h + 1)) {
                if (!r || r.length <= c.li) continue;
                for (const line of String(r[c.li]).split('\n')) {
                    if (inRange(parseDate(line), start, end)) {
                        const text = line.trim().replace(/^[-+*\s]*(Ngày\s*)?/, '');
                        items.push(`${String(r[c.ci]).trim()}: ${text}`);
                    }
                }
            }
        }
        return items;
    }

    /* ----------------------------- DOCX (XML) ----------------------------- */

    const kids = (el, name) => Array.from(el.childNodes).filter(n => n.nodeType === 1 && n.namespaceURI === W && n.localName === name);

    function runText(r) {
        let s = '';
        for (const n of r.childNodes) {
            if (n.nodeType !== 1) continue;
            if (n.localName === 't') s += n.textContent;
            else if (n.localName === 'tab') s += '\t';
            else if (n.localName === 'br' || n.localName === 'cr') s += '\n';
            else if (n.localName === 'noBreakHyphen') s += '-';
        }
        return s;
    }

    function pText(p) {
        let s = '';
        for (const n of p.childNodes) {
            if (n.nodeType !== 1) continue;
            if (n.localName === 'r') s += runText(n);
            else if (n.localName === 'hyperlink') kids(n, 'r').forEach(r => { s += runText(r); });
        }
        return s;
    }

    function setRunText(r, text) {
        const doc = r.ownerDocument;
        Array.from(r.childNodes).forEach(n => { if (!(n.nodeType === 1 && n.localName === 'rPr')) r.removeChild(n); });
        const parts = String(text).split(/(\t|\n)/);
        for (const part of parts) {
            if (part === '') continue;
            if (part === '\t') r.appendChild(doc.createElementNS(W, 'w:tab'));
            else if (part === '\n') r.appendChild(doc.createElementNS(W, 'w:br'));
            else {
                const t = doc.createElementNS(W, 'w:t');
                t.setAttributeNS(XML_NS, 'xml:space', 'preserve');
                t.textContent = part;
                r.appendChild(t);
            }
        }
    }

    function setText(p, text) {
        const runs = kids(p, 'r');
        if (!runs.length) {
            const r = p.ownerDocument.createElementNS(W, 'w:r');
            p.appendChild(r);
            setRunText(r, text);
            return;
        }
        setRunText(runs[0], text);
        runs.slice(1).forEach(r => setRunText(r, ''));
    }

    /** Thay thế lần xuất hiện đầu tiên; repl là hàm (m, ...groups) => chuỗi */
    function sub(p, re, repl) {
        const old = pText(p);
        const nw = old.replace(re, repl);
        if (nw !== old) { setText(p, nw); return true; }
        return false;
    }

    class Table {
        constructor(tbl) { this.el = tbl; }
        get nCols() { const g = kids(this.el, 'tblGrid')[0]; return g ? kids(g, 'gridCol').length : 0; }
        get rows() { return kids(this.el, 'tr'); }
        cells(tr) {
            const out = [];
            for (const tc of kids(tr, 'tc')) {
                const pr = kids(tc, 'tcPr')[0];
                const gs = pr && kids(pr, 'gridSpan')[0];
                const n = gs ? parseInt(gs.getAttributeNS(W, 'val') || gs.getAttribute('w:val'), 10) || 1 : 1;
                for (let i = 0; i < n; i++) out.push(tc);
            }
            return out;
        }
        cell(r, c) { return this.cells(this.rows[r])[c]; }
    }

    const cellPars = tc => kids(tc, 'p');
    const tcText = tc => cellPars(tc).map(pText).join('\n');

    function addParAfter(proto, text) {
        const el = proto.cloneNode(true);
        proto.parentNode.insertBefore(el, proto.nextSibling);
        setText(el, text);
        return el;
    }

    function setCell(tc, text) {
        const lines = String(text).split('\n');
        let pars = cellPars(tc);
        if (!pars.length) {
            const p = tc.ownerDocument.createElementNS(W, 'w:p');
            tc.appendChild(p);
            pars = [p];
        }
        lines.forEach((line, i) => {
            if (i < pars.length) setText(pars[i], line);
            else addParAfter(cellPars(tc).slice(-1)[0], line);
        });
        pars.slice(lines.length).forEach(p => setText(p, ''));
    }

    function findTable(tables, pred, label) {
        for (const t of tables) {
            try { if (pred(t)) return t; } catch (e) { /* bảng không đủ dòng/cột */ }
        }
        throw new Error(`Không tìm thấy bảng "${label}" trong file mẫu`);
    }

    /* ----------------------------- Lập báo cáo ----------------------------- */

    function computeAll(sheets, day) {
        const end = dayOnly(day);
        const start = addDays(end, -6); // thứ 7 tuần trước -> thứ 6 tuần này
        const data = readSheet(sheets.baocao || []);
        const cnt = xhdCount(sheets.xhd);
        if (cnt) data.so_xhd = cnt;
        return {
            day: end, start, week: isoWeek(end), data,
            invoices: weekInvoices(sheets.xhd, start, end),
            items: weekItems(sheets, start, end),
            logs: weekLogs(sheets, start, end)
        };
    }

    function b64ToBytes(b64) {
        const bin = atob(b64);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    }

    function bytesToB64(bytes) {
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return btoa(s);
    }

    async function buildDocx(templateBytes, calc, items) {
        const zip = await JSZip.loadAsync(templateBytes);
        const xmlStr = await zip.file('word/document.xml').async('string');
        const doc = new DOMParser().parseFromString(xmlStr, 'application/xml');
        const body = doc.getElementsByTagNameNS(W, 'body')[0];
        const pars = () => kids(body, 'p');
        const tables = kids(body, 'tbl').map(t => new Table(t));
        const { day, week, data } = calc;
        const log = [];

        if (!pars().some(p => pText(p).trim().startsWith(HEAD_110))) {
            throw new Error(`File mẫu không có mục "${HEAD_110}…". Hãy dùng mẫu báo cáo tuần của phòng.`);
        }

        // Đầu báo cáo: ngày lập và số tuần
        const headPars = pars().concat(tables.length ? Array.from(tables[0].el.getElementsByTagNameNS(W, 'p')) : []);
        for (const p of headPars) {
            sub(p, /ngày \d+ tháng \d+ năm \d+/, () => `ngày ${String(day.getDate()).padStart(2, '0')} tháng ${String(day.getMonth() + 1).padStart(2, '0')} năm ${day.getFullYear()}`);
            sub(p, /SXKD TUẦN \d+(\s*-\s*\d+)?/, () => `SXKD TUẦN ${week}`);
        }

        // Bảng tổng quan (8 cột), bảng tiến độ, bảng KC-ĐĐ
        const fill = (t, vals) => vals.forEach((row, i) => row.forEach((v, j) => setCell(t.cell(i + 1, j + 1), v)));
        fill(findTable(tables, t => t.nCols === 8 && tcText(t.cell(0, 1)).includes('Tổng số DA'), 'Tổng quan'), data.overview);
        fill(findTable(tables, t => tcText(t.cell(0, 2)).includes('thẩm định sở'), 'Tiến độ thực hiện'), data.progress);
        fill(findTable(tables, t => tcText(t.cell(1, 0)).trim().startsWith('Tổng KC'), 'KC-ĐĐ 2026'), data.kcdd);

        const tong = data.overview[0], kc = data.kcdd, pg = data.progress;
        let on = false;
        for (const p of pars()) {
            const s = pText(p).trim();
            if (s.startsWith(HEAD_110)) { on = true; continue; }
            if (!on) continue;
            if (/^3\.\s/.test(s)) break;
            sub(p, /thực hiện năm (\d+): [\d.]+ dự án với TMĐT [\d.,]+(\s*)tỷ đồng/, (m, y, sp) => `thực hiện năm ${y}: ${tong[0]} dự án với TMĐT ${tong[1]}${sp}tỷ đồng`);
            if (data.dt_du_kien) {
                sub(p, /dự kiến doanh thu( năm \d+ là)? [\d.,]+ tỷ/, (m, g) => `dự kiến doanh thu${g || ''} ${data.dt_du_kien} tỷ`);
                sub(p, /(kế hoạch Công ty giao năm \d+ là )[\d.,]+/, (m, g) => g + data.kh_cty);
            }
            sub(p, /Đang thực hiện TMĐT [\d.,]+(\s*)tỷ đồng với \d+ dự án/, (m, sp) => `Đang thực hiện TMĐT ${tong[6]}${sp}tỷ đồng với ${tong[5]} dự án`);
            if (s.includes('Đã XHĐ năm') && /là \d+ (.+?) với doanh thu: [\d.,]+ triệu đồng đạt ([\d.,]+) ?% so với kế hoạch NPC giao(.*?) và ([\d.,]+) ?%/.test(s)) {
                let t2 = pText(p);
                if (data.so_xhd) t2 = t2.replace(/là \d+ /, `là ${data.so_xhd} `);
                t2 = t2.replace(/(doanh thu: )[\d.,]+( triệu)/, (m, a, b) => a + tong[2] + b);
                t2 = t2.replace(/(đạt )[\d.,]+( ?%)/, (m, a, b) => a + pct1(data.npc_raw) + b);
                t2 = t2.replace(/(\) và |giao và )[\d.,]+( ?%)/, (m, a, b) => a + pct1(data.npsc_raw) + b);
                setText(p, t2);
            }
            sub(p, /^(\s*)Đã phê duyệt FS \d+ dự án/, (m, g) => `${g}Đã phê duyệt FS ${tong[4]} dự án`);
            sub(p, /(thực hiện xong công tác TVTK là )\d+/, (m, g) => g + kc[0][1]);
            sub(p, /^(\+ Chuyển tiếp \d+ thực hiện TVTK )\d+/, (m, g) => (pad2(kc[0][2]) ? g + pad2(kc[0][2]) : m));
            sub(p, /^(\s*)Đang thực hiện \d+ dự án tiến độ/, (m, g) => `${g}Đang thực hiện ${pg[0][0]} dự án tiến độ`);
            sub(p, /(NPSC thực hiện là )\d+( dự án, trong đó)/, (m, a, b) => a + kc[0][0] + b);
            sub(p, /^(\+ Đã phê duyệt )\d+( dự án)/, (m, a, b) => a + kc[0][1] + b);
            sub(p, /^(\+ Đang thực hiện TVTK )\d+/, (m, a) => a + kc[0][2]);
            sub(p, /(đóng điện năm \d+:\s*NPSC thực hiện và đã phê duyệt )\d+\/\d+/, (m, a) => `${a}${kc[2][1]}/${kc[2][0]}`);
            sub(p, /(Các dự án khởi công năm \d+: )\d+/, (m, a) => a + kc[1][0]);
            sub(p, /(vừa khởi công, vừa đóng điện năm \d+: )\d+/, (m, a) => a + kc[3][0]);
            sub(p, /^(\*\) Đã phê duyệt: )\d+/, (m, a) => a + kc[3][1]);
        }

        // Mục 2.2 Các dự án khởi công: "*) Đã phê duyệt N", "*) Chuyển tiếp ... thực hiện N"
        let in110 = false, in22 = false;
        for (const p of pars()) {
            const s = pText(p).trim();
            if (s.startsWith(HEAD_110)) in110 = true;
            else if (in110 && s.startsWith('2.2. Các dự án khởi công')) in22 = true;
            else if (in22 && s.startsWith('2.3.')) break;
            else if (in22) {
                sub(p, /^(\*\) Đã phê duyệt )\d+/, (m, a) => a + kc[1][1]);
                sub(p, /^(\*\) Đang thực hiện )\d+/, (m, a) => a + kc[1][2]);
                sub(p, /^(\*\) Chuyển tiếp \d+ thực hiện )\d+/, (m, a) => (pad2(kc[1][2]) ? a + pad2(kc[1][2]) : m));
            }
        }

        // Mục 1.2 Kết quả công việc thực hiện trong tuần
        const list = items.length ? items : ['(Tuần này sheet chưa có hóa đơn hoặc nhật ký mới – cần bổ sung.)'];
        let sec = false, on12 = false;
        const block = [];
        for (const p of pars()) {
            const s = pText(p).trim();
            if (s.startsWith(HEAD_110)) sec = true;
            if (!sec) continue;
            if (s.startsWith('1.2.')) on12 = true;
            else if (s.startsWith('1.3.')) break;
            else if (on12 && s) block.push(p);
        }
        if (block.length) {
            const first = block[0];
            block.slice(1).forEach(p => p.parentNode.removeChild(p));
            setText(first, list[0]);
            let anchor = first;
            list.slice(1).forEach(it => { anchor = addParAfter(anchor, it); });
        } else {
            log.push('Không tìm thấy đoạn nội dung dưới mục 1.2 để thay.');
        }

        // Bảng 2.2: giữ nội dung tuần trước, thêm các dòng nhật ký mới trong tuần
        let added = 0;
        try {
            const t = findTable(tables, t => t.nCols === 3 && tcText(t.cell(0, 1)).trim() === 'Tên dự án'
                && tcText(t.cell(1, 1)).includes('Kế hoạch PD'), 'Các DA khởi công (2.2)');
            const byKey = {};
            for (const { name, line } of calc.logs) {
                const k = normKey(name);
                byKey[k] = byKey[k] || [];
                if (!byKey[k].includes(line)) byKey[k].push(line);
            }
            for (const tr of t.rows.slice(1)) {
                const cs = t.cells(tr);
                if (cs.length < 3) continue;
                const firstPar = cellPars(cs[1])[0];
                const key = normKey(firstPar ? pText(firstPar) : '');
                if (!key) continue;
                for (const [k, lines] of Object.entries(byKey)) {
                    if (k === key || k.startsWith(key) || key.startsWith(k)) {
                        for (const line of lines) {
                            if (!tcText(cs[2]).includes(line)) {
                                addParAfter(cellPars(cs[2]).slice(-1)[0], line);
                                added++;
                            }
                        }
                    }
                }
            }
        } catch (e) {
            log.push(e.message);
        }

        let out = new XMLSerializer().serializeToString(doc);
        if (!out.startsWith('<?xml')) out = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' + out;
        zip.file('word/document.xml', out);
        const blob = await zip.generateAsync({
            type: 'blob', compression: 'DEFLATE',
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        });
        return { blob, added, log };
    }

    /* ----------------------------- Giao diện ----------------------------- */

    const LS_TPL = 'sxkd_template_v1';

    class SxkdUI {
        constructor() {
            this.itemsEdited = false;
            this.template = null;
            try {
                const saved = JSON.parse(localStorage.getItem(LS_TPL) || 'null');
                if (saved && saved.b64) this.template = saved;
            } catch (e) { /* bỏ qua */ }
        }

        $(id) { return document.getElementById(id); }

        defaultDay() {
            const t = dayOnly(new Date());
            const diff = (5 - t.getDay() + 7) % 7; // thứ 6 sắp tới (hoặc hôm nay nếu là thứ 6)
            return addDays(t, diff);
        }

        init() {
            const dateInput = this.$('sxkd-date');
            if (!dateInput) return;
            const d = this.defaultDay();
            dateInput.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            dateInput.addEventListener('change', () => { this.itemsEdited = false; this.render(); });
            this.$('sxkd-items').addEventListener('input', () => { this.itemsEdited = true; });
            this.$('sxkd-items-reset').addEventListener('click', () => { this.itemsEdited = false; this.render(); });
            this.$('sxkd-export').addEventListener('click', () => this.exportDocx());
            this.$('sxkd-copy-items').addEventListener('click', () => this.copyItems());
            this.$('sxkd-template-file').addEventListener('change', e => this.loadTemplate(e.target.files[0]));
            this.$('sxkd-template-reset').addEventListener('click', () => {
                this.template = null;
                try { localStorage.removeItem(LS_TPL); } catch (e) { /* bỏ qua */ }
                this.renderTemplateInfo();
            });
            this.renderTemplateInfo();
        }

        getDay() {
            const v = this.$('sxkd-date') && this.$('sxkd-date').value;
            if (!v) return this.defaultDay();
            const [y, m, d] = v.split('-').map(Number);
            return new Date(y, m - 1, d);
        }

        getSheets() {
            const app = window.app;
            if (app && app.sxkdSheets && app.sxkdSheets.baocao) {
                const t = app.sxkdSheetsTime;
                return { sheets: app.sxkdSheets, source: `Google Sheets (đồng bộ lúc ${t ? t.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) + ' ' + ddmmyyyy(t) : 'vừa xong'})`, live: true };
            }
            if (window.SXKD_SNAPSHOT) {
                return { sheets: window.SXKD_SNAPSHOT.sheets, source: `Dữ liệu dự phòng ngày ${window.SXKD_SNAPSHOT.date} (chưa đồng bộ được Google Sheets)`, live: false };
            }
            return null;
        }

        renderTemplateInfo() {
            const el = this.$('sxkd-template-name');
            if (!el) return;
            el.textContent = this.template ? `${this.template.name} (đã tải lên)` : window.SXKD_TEMPLATE.name;
            this.$('sxkd-template-reset').style.display = this.template ? '' : 'none';
        }

        loadTemplate(file) {
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
                const bytes = new Uint8Array(reader.result);
                this.template = { name: file.name, b64: bytesToB64(bytes) };
                try { localStorage.setItem(LS_TPL, JSON.stringify(this.template)); } catch (e) { /* quá dung lượng: chỉ dùng trong phiên này */ }
                this.renderTemplateInfo();
            };
            reader.readAsArrayBuffer(file);
        }

        render() {
            const box = this.$('sxkd-preview');
            if (!box) return;
            const src = this.getSheets();
            if (!src) { box.innerHTML = '<p><i>Chưa có dữ liệu. Bấm "Đồng bộ Google Sheets" ở trên.</i></p>'; return; }
            let calc;
            try {
                calc = computeAll(src.sheets, this.getDay());
            } catch (e) {
                box.innerHTML = `<p class="text-rose">Lỗi đọc số liệu: ${escapeHtml(e.message)}</p>`;
                return;
            }
            this.calc = calc;
            const { data, week, start, day, invoices, logs } = calc;
            const tong = data.overview[0];

            this.$('sxkd-source').innerHTML = `<span class="status-badge ${src.live ? 'status-live' : 'status-local'}" style="display:inline-flex"><span class="dot"></span><span class="text">${escapeHtml(src.source)}</span></span>`;
            this.$('sxkd-week-label').textContent = `Tuần ${week}: từ ${ddmmyyyy(start)} đến ${ddmmyyyy(day)}`;
            if (!this.itemsEdited) this.$('sxkd-items').value = calc.items.join('\n');

            const tbl = (head, rows, labels) => `<table><tr>${head.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr>${rows.map((r, i) => `<tr class="${i === 0 ? 'bg-total' : ''}"><td>${escapeHtml(labels[i])}</td>${r.map(v => `<td style="text-align:right;white-space:pre-line">${escapeHtml(v)}</td>`).join('')}</tr>`).join('')}</table>`;

            box.innerHTML = `
                <p><b>* Tư vấn thiết kế ĐTXD lưới điện 110/220 kV</b></p>
                <p><b>1.1. Lũy kế thực hiện</b></p>
                <p>Tổng số dự án TVTK thực hiện: <b>${escapeHtml(tong[0])}</b> dự án, TMĐT <b>${escapeHtml(tong[1])}</b> tỷ đồng${data.dt_du_kien ? `, dự kiến doanh thu ${escapeHtml(data.dt_du_kien)} tỷ đồng, kế hoạch Công ty giao ${escapeHtml(data.kh_cty)} tỷ đồng` : ''}.</p>
                <p>- Đang thực hiện TMĐT <b>${escapeHtml(tong[6])}</b> tỷ đồng với <b>${escapeHtml(tong[5])}</b> dự án.</p>
                <p>- Đã XHĐ: <b>${escapeHtml(data.so_xhd || '?')}</b> hợp đồng, doanh thu <b>${escapeHtml(tong[2])}</b> triệu đồng, đạt <b>${pct1(data.npc_raw)}%</b> kế hoạch NPC giao và <b>${pct1(data.npsc_raw)}%</b> kế hoạch NPSC giao.</p>
                ${tbl(['Nội dung', 'Tổng số DA', 'TMĐT (tỷ)', 'DT lũy kế (tr.đ)', 'Đã PD', 'Đã PD FS 2026', 'Đang TVTK', 'TMĐT đang TH (tỷ)'], data.overview, ['Tổng', 'Chuyển tiếp giao trước 2026', 'ĐTXD giao năm 2026'])}
                <p><b>1.2. Kết quả trong tuần</b>: ${invoices.length} hóa đơn (${fmtVN(invoices.reduce((a, b) => a + b.money, 0))} triệu đồng) – nội dung sửa được ở ô bên trái.</p>
                ${invoices.length ? `<ul>${invoices.map(i => `<li>${escapeHtml(i.date)} – ${escapeHtml(i.name)}: ${fmtVN(i.money, 1)} tr.đ</li>`).join('')}</ul>` : ''}
                <p><b>1.3. Tiến độ thực hiện</b>: Đã phê duyệt FS <b>${escapeHtml(tong[4])}</b> dự án; đang thực hiện <b>${escapeHtml(data.progress[0][0])}</b> dự án.</p>
                ${tbl(['Nội dung', 'Đang TH', 'Trình thẩm định sở', 'Trình HS NPC', 'Đang TVTK', 'Vướng mắc', 'Theo tiến độ'], data.progress, ['Tổng', 'Trong hạn QLA', 'Sắp trễ hạn QLA', 'Quá hạn QLA'])}
                <p><b>2. Khởi công – đóng điện 2026</b></p>
                ${tbl(['Nội dung', 'Tổng số DA', 'Đã phê duyệt', 'Đang TH', 'Chi tiết'], data.kcdd, ['Tổng KC-ĐĐ 2026', 'Khởi công 2026', 'Đóng điện 2026', 'KC + ĐĐ 2026'])}
                <p><b>Nhật ký mới trong tuần</b> (sẽ thêm vào bảng mục 2.2 nếu dự án có trong bảng): ${logs.length ? '' : 'không có.'}</p>
                ${logs.length ? `<ul>${logs.map(l => `<li><b>${escapeHtml(l.name)}</b>: ${escapeHtml(l.line)}</li>`).join('')}</ul>` : ''}
            `;
        }

        currentItems() {
            return this.$('sxkd-items').value.split('\n').map(s => s.trim()).filter(Boolean);
        }

        copyItems() {
            const text = this.currentItems().join('\n');
            const done = () => alert('Đã sao chép nội dung mục 1.2.');
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => window.app.fallbackCopyText(text));
            else window.app.fallbackCopyText(text);
        }

        async exportDocx() {
            const btn = this.$('sxkd-export');
            const old = btn.innerHTML;
            try {
                if (!this.calc) this.render();
                if (!this.calc) throw new Error('Chưa có số liệu.');
                btn.disabled = true;
                btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Đang tạo file...';
                const b64 = (this.template || window.SXKD_TEMPLATE).b64;
                const { blob, added, log } = await buildDocx(b64ToBytes(b64), this.calc, this.currentItems());
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = `Bao_cao_SXKD_tuan_${this.calc.week}.docx`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(a.href), 5000);
                this.$('sxkd-export-msg').textContent = `Đã tạo Bao_cao_SXKD_tuan_${this.calc.week}.docx` +
                    (added ? `, thêm ${added} dòng nhật ký vào bảng 2.2` : '') + (log.length ? `. Lưu ý: ${log.join(' ')}` : '.');
            } catch (e) {
                console.error(e);
                alert('Không tạo được file Word: ' + e.message);
            } finally {
                btn.disabled = false;
                btn.innerHTML = old;
            }
        }
    }

    window.SxkdReport = { extractSheets, readSheet, computeAll, buildDocx, b64ToBytes, isoWeek, parseDate };
    window.sxkd = new SxkdUI();
    document.addEventListener('DOMContentLoaded', () => { window.sxkd.init(); window.sxkd.render(); });
})();
