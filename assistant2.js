/**
 * assistant2.js – "Trợ lý chat 2"
 *
 * Trợ lý có mặt ở mọi mục (nút nổi góc phải, Ctrl+K). Mô hình không tự "nhớ" số liệu mà gọi các công cụ
 * tra cứu chạy ngay trong trình duyệt trên dữ liệu đã tải (danh sách dự án, sheet Báo Cáo, Đã XHĐ,
 * nhật ký...). Nhờ vậy câu trả lời bám đúng dữ liệu, và vẫn trả lời được câu hỏi mở rộng (so sánh,
 * phân tích, gợi ý) dựa trên số liệu tra được.
 *
 * API Key của người dùng lưu trong localStorage của trình duyệt và chỉ gửi thẳng tới api.anthropic.com.
 */
import Anthropic from 'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.9.0/+esm';

const LS_KEY = 'a2_api_key';
const LS_MODEL = 'a2_model';
const LS_HISTORY = 'a2_history_v1';
const MAX_TOOL_ROUNDS = 10;

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { /* bỏ qua */ } };
const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim();
const clip = (s, n) => { s = String(s == null ? '' : s).trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
const app = () => window.app;

const TAB_NAMES = {
    dashboard: 'Bảng điều khiển', projects: 'Tìm kiếm dự án', alerts: 'Cảnh báo chậm trễ',
    revenue: 'Doanh thu & Tiến độ', 'sxkd-report': 'Báo cáo SXKD tuần', 'ai-chat': 'Trợ lý chat 1'
};
const TAB_PROMPTS = {
    dashboard: ['Tóm tắt tình hình chung các dự án', 'Đơn vị QLDA nào có nhiều dự án chậm nhất?', 'Dự án KC-ĐĐ 2026 nào còn vướng?'],
    projects: ['Các dự án ở Quảng Ninh đang ở giai đoạn nào?', 'Dự án Từ Sơn 2 đang vướng gì?', 'Cán bộ nào chủ trì nhiều dự án nhất?'],
    alerts: ['Nguyên nhân chậm tiến độ phổ biến nhất là gì?', 'Dự án chậm nào cần ưu tiên xử lý?', 'Liệt kê dự án chậm của BA2'],
    revenue: ['Doanh thu lũy kế đạt bao nhiêu % kế hoạch?', 'Tuần này xuất hóa đơn những dự án nào?', 'Còn bao nhiêu để đạt kế hoạch NPSC?'],
    'sxkd-report': ['Tóm tắt báo cáo SXKD tuần này', 'Tuần này có nhật ký mới nào?', 'So sánh số liệu tuần này với kế hoạch'],
    'ai-chat': ['Tóm tắt tình hình chung các dự án', 'Các dự án chậm tiến độ', 'Hóa đơn xuất trong tuần']
};

function currentTab() {
    const a = document.querySelector('.tab-pane.active');
    return a ? a.id.replace(/^tab-/, '') : 'dashboard';
}

/* =========================== Dữ liệu & công cụ =========================== */

function projects() { return (app() && app().projects) || []; }

function statusOf(p) {
    if (p.isDelayed) return 'Chậm tiến độ';
    if (p.isNearDelayed) return 'Sắp chậm tiến độ';
    return 'Chưa đến hạn/đúng tiến độ';
}

function brief(p) {
    return {
        ten: clip(p.name, 200), qlda: p.pmu || '', khu_vuc: p.area || '', giai_doan: p.phase || '',
        hien_trang: p.status || '', sau_phe_duyet: p.statusAfterApproved || '', canh_bao: statusOf(p),
        can_bo_chu_tri: p.leader || '', tmdt_trieu_dong: p.investment || null,
        kc_dd: p.target || '', du_kien_phe_duyet: [p.expectedApprovedMonth, p.expectedApprovedYear].filter(Boolean).join('/') || '',
        ngay_phe_duyet_npc: p.npcApprovedDate || ''
    };
}

function full(p) {
    const out = {};
    const labels = {
        name: 'ten', pmu: 'qlda', area: 'khu_vuc', phase: 'giai_doan', target: 'khoi_cong_dong_dien', priority: 'uu_tien',
        category: 'phan_loai', voltage: 'cap_dien_ap', giaoAYear: 'nam_giao_A', investment: 'tmdt_trieu_dong',
        contractNo: 'so_hop_dong', contractDate: 'ngay_ky_hd', contractDuration: 'thoi_han_hd_ngay', consultantService: 'dich_vu_tu_van',
        status: 'hien_trang', statusAfterApproved: 'hien_trang_sau_phe_duyet', npcApprovedDate: 'ngay_phe_duyet_npc',
        expectedApprovedMonth: 'thang_du_kien_pd', expectedApprovedYear: 'nam_du_kien_pd', overallSummary: 'tinh_hinh_chung',
        weeklyLog: 'nhat_ky_cong_viec', expectedNextWeek: 'du_kien_tuan_toi', bottlenecks: 'vuong_mac_nguyen_nhan_cham',
        resolution: 'huong_giai_quyet', hsntStatus: 'hien_trang_hsnt', leader: 'can_bo_chu_tri', leaderGroup: 'nhom_chu_tri',
        progSurvey: 'td_khao_sat', progSystem: 'td_he_thong', progPrimaryElectric: 'td_dien_nhat_thu', progLineElectric: 'td_dien_duong_day',
        progSecondaryElectric: 'td_dien_nhi_thu', progLineCivil: 'td_xay_dung_duong_day', progStationCivil: 'td_xay_dung_tram', progBudget: 'td_du_toan'
    };
    for (const [k, v] of Object.entries(labels)) {
        const val = p[k];
        if (val !== undefined && val !== null && String(val).trim() !== '') out[v] = clip(val, 4000);
    }
    out.canh_bao = statusOf(p);
    return out;
}

function matchProject(p, kw) {
    const q = norm(kw);
    if (!q) return true;
    return [p.name, p.area, p.pmu, p.leader, p.phase].some(v => norm(v).includes(q));
}

function filterProjects(a) {
    let list = projects().filter(p => p && p.name && String(p.name).trim().length > 2);
    if (a.tu_khoa) list = list.filter(p => matchProject(p, a.tu_khoa));
    if (a.qlda) list = list.filter(p => norm(p.pmu) === norm(a.qlda) || norm(p.pmu).includes(norm(a.qlda)));
    if (a.khu_vuc) list = list.filter(p => norm(p.area).includes(norm(a.khu_vuc)) || norm(p.name).includes(norm(a.khu_vuc)));
    if (a.giai_doan) list = list.filter(p => norm(p.phase).includes(norm(a.giai_doan)));
    if (a.can_bo) list = list.filter(p => norm(p.leader).includes(norm(a.can_bo)));
    if (a.hien_trang) list = list.filter(p => norm(p.status).includes(norm(a.hien_trang)) || norm(p.statusAfterApproved).includes(norm(a.hien_trang)));
    if (a.canh_bao === 'cham') list = list.filter(p => p.isDelayed);
    else if (a.canh_bao === 'sap_cham') list = list.filter(p => p.isNearDelayed);
    else if (a.canh_bao === 'khong_cham') list = list.filter(p => !p.isDelayed && !p.isNearDelayed);
    if (a.co_vuong_mac) list = list.filter(p => p.bottlenecks);
    return list;
}

function sxkdSheets() {
    const a = app();
    if (a && a.sxkdSheets && a.sxkdSheets.baocao) return { sheets: a.sxkdSheets, nguon: 'Google Sheets (đồng bộ trực tiếp)' };
    if (window.SXKD_SNAPSHOT) return { sheets: window.SXKD_SNAPSHOT.sheets, nguon: `Dữ liệu dự phòng ngày ${window.SXKD_SNAPSHOT.date}` };
    return null;
}

function parseDateArg(s) {
    if (!s) return null;
    let m = String(s).match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    return window.SxkdReport ? window.SxkdReport.parseDate(s) : null;
}

function nextFriday(d = new Date()) {
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    t.setDate(t.getDate() + ((5 - t.getDay() + 7) % 7));
    return t;
}

const fmtDate = d => d ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}` : '';

function dataSource() {
    const el = document.querySelector('#sync-status .text');
    return el ? el.textContent.trim() : '';
}

function countBy(list, key) {
    const m = {};
    list.forEach(p => { const k = String(p[key] || '(trống)').trim() || '(trống)'; m[k] = m[k] || { so_du_an: 0, cham: 0, sap_cham: 0, tmdt_trieu_dong: 0 }; m[k].so_du_an++; if (p.isDelayed) m[k].cham++; if (p.isNearDelayed) m[k].sap_cham++; if (typeof p.investment === 'number') m[k].tmdt_trieu_dong += p.investment; });
    return Object.entries(m).sort((a, b) => b[1].so_du_an - a[1].so_du_an).map(([k, v]) => ({ nhom: k, ...v, tmdt_trieu_dong: Math.round(v.tmdt_trieu_dong) }));
}

const RAW_SHEETS = {
    bao_cao: 'Sheet "Báo Cáo" (tổng hợp)',
    list_du_an: 'Sheet "List dự án" (danh sách dự án đầy đủ)',
    list_kd_all: 'Sheet "List KD ALL Data" (dữ liệu kinh doanh, ngày phê duyệt, vướng mắc)',
    doanh_thu: 'Sheet "Tong hop doanh thu" (doanh thu theo dự án/tháng)',
    cham_tien_do: 'Sheet "Chậm tiến độ"', sap_cham_tien_do: 'Sheet "Sắp chậm tiến độ"', chua_den_han: 'Sheet "Chưa đến hạn"',
    trong_diem: 'Sheet "Trọng điểm"', dang_thuc_hien: 'Sheet "Các DA Đang thực hiện"',
    da_xhd: 'Sheet "Đã XHĐ" (hóa đơn đã xuất)', kc_dd_2026: 'Sheet "Các DA KC.ĐĐ2026"'
};

function rawSheet(name) {
    const a = app() || {};
    const raw = a.rawData || {};
    const s = sxkdSheets();
    if (name === 'bao_cao') return (s && s.sheets.baocao) || raw.baocao;
    if (name === 'da_xhd') return s && s.sheets.xhd;
    if (name === 'kc_dd_2026') return s && s.sheets.kcdd;
    if (name === 'dang_thuc_hien') return (a.sxkdSheets && a.sxkdSheets.dth) || raw.dang_thuc_hien;
    return raw[name];
}

const cellStr = v => {
    if (v === undefined || v === null) return '';
    if (Array.isArray(v)) return v.map(cellStr).filter(Boolean).join(' ');
    if (typeof v === 'object') return v.value !== undefined ? cellStr(v.value) : '';
    return String(v).trim();
};
// Dữ liệu dự phòng xuất từ PowerShell có dạng {value: [...]}; đưa mọi dòng về mảng ô
const toRow = r => {
    if (Array.isArray(r)) return r;
    if (r && typeof r === 'object' && Array.isArray(r.value)) return r.value;
    return [];
};

const TOOLS = [
    {
        name: 'tong_quan',
        description: 'Lấy số liệu tổng quan toàn hệ thống: tổng số dự án, số chậm/sắp chậm tiến độ, phân bố theo đơn vị QLDA và giai đoạn, cùng số liệu tổng hợp của sheet "Báo Cáo" (lũy kế TMĐT, doanh thu, số đã phê duyệt, tỷ lệ đạt kế hoạch NPC/NPSC, bảng khởi công - đóng điện 2026, bảng tiến độ). Gọi đầu tiên cho các câu hỏi chung.',
        input_schema: { type: 'object', properties: {}, additionalProperties: false }
    },
    {
        name: 'tim_du_an',
        description: 'Tìm và lọc danh sách dự án (không phân biệt dấu). Trả về tổng số khớp và danh sách tóm tắt từng dự án. Dùng cho các câu hỏi liệt kê, đếm, lọc theo khu vực/QLDA/cán bộ/trạng thái.',
        input_schema: {
            type: 'object',
            properties: {
                tu_khoa: { type: 'string', description: 'Một phần tên dự án, tên trạm/đường dây, khu vực, QLDA hoặc cán bộ' },
                qlda: { type: 'string', description: 'Đơn vị quản lý dự án, ví dụ BA1, BA2, PCTN, PCQN' },
                khu_vuc: { type: 'string', description: 'Tỉnh/khu vực, ví dụ Quảng Ninh' },
                giai_doan: { type: 'string', description: 'Giai đoạn, ví dụ BCNCKT, TKBVTC, TKKT' },
                can_bo: { type: 'string', description: 'Tên cán bộ chủ trì' },
                hien_trang: { type: 'string', description: 'Lọc theo hiện trạng, ví dụ "Đã phê duyệt", "Đang thực hiện"' },
                canh_bao: { type: 'string', enum: ['cham', 'sap_cham', 'khong_cham', 'tat_ca'], description: 'Lọc theo cảnh báo tiến độ' },
                co_vuong_mac: { type: 'boolean', description: 'Chỉ lấy dự án có ghi vướng mắc' },
                gioi_han: { type: 'integer', description: 'Số dự án tối đa trả về (mặc định 40, tối đa 150)' }
            },
            additionalProperties: false
        }
    },
    {
        name: 'chi_tiet_du_an',
        description: 'Xem toàn bộ thông tin của một hoặc vài dự án khớp tên: hợp đồng, hiện trạng, tình hình chung, nhật ký công việc, dự kiến tuần tới, vướng mắc, hướng giải quyết, tiến độ từng hạng mục, cán bộ chủ trì.',
        input_schema: {
            type: 'object',
            properties: { ten: { type: 'string', description: 'Tên hoặc một phần tên dự án' } },
            required: ['ten'],
            additionalProperties: false
        }
    },
    {
        name: 'thong_ke_nhom',
        description: 'Đếm số dự án, số chậm/sắp chậm và tổng TMĐT theo một tiêu chí nhóm. Có thể kèm bộ lọc giống tim_du_an.',
        input_schema: {
            type: 'object',
            properties: {
                nhom_theo: { type: 'string', enum: ['qlda', 'khu_vuc', 'giai_doan', 'hien_trang', 'can_bo', 'nhom_chu_tri', 'cap_dien_ap', 'phan_loai', 'kc_dd'] },
                tu_khoa: { type: 'string' }, qlda: { type: 'string' }, khu_vuc: { type: 'string' },
                canh_bao: { type: 'string', enum: ['cham', 'sap_cham', 'khong_cham', 'tat_ca'] }
            },
            required: ['nhom_theo'],
            additionalProperties: false
        }
    },
    {
        name: 'bao_cao_tuan',
        description: 'Số liệu báo cáo SXKD tuần (phần TVTK 110/220kV) cho tuần kết thúc vào ngày đã cho (thứ 7 tuần trước đến ngày đó): số tuần, hóa đơn xuất trong tuần, các dòng nhật ký mới có ngày trong tuần, bảng tổng quan, tiến độ, KC-ĐĐ 2026.',
        input_schema: {
            type: 'object',
            properties: { ngay: { type: 'string', description: 'Ngày lập báo cáo dạng YYYY-MM-DD hoặc dd/mm/yyyy. Bỏ trống = thứ 6 của tuần hiện tại.' } },
            additionalProperties: false
        }
    },
    {
        name: 'hoa_don',
        description: 'Liệt kê hóa đơn đã xuất (sheet "Đã XHĐ") trong một khoảng ngày, kèm tổng giá trị (triệu đồng).',
        input_schema: {
            type: 'object',
            properties: {
                tu_ngay: { type: 'string', description: 'YYYY-MM-DD hoặc dd/mm/yyyy' },
                den_ngay: { type: 'string', description: 'YYYY-MM-DD hoặc dd/mm/yyyy' },
                tu_khoa: { type: 'string', description: 'Lọc theo tên công trình (không bắt buộc)' }
            },
            required: ['tu_ngay', 'den_ngay'],
            additionalProperties: false
        }
    },
    {
        name: 'doc_sheet',
        description: 'Đọc trực tiếp các dòng của một sheet gốc để tra những thông tin mà các công cụ khác không có (doanh thu theo tháng, dự án trọng điểm, dữ liệu kinh doanh...). Trả về vài dòng tiêu đề đầu sheet và các dòng chứa từ khóa. Sheet: ' + Object.entries(RAW_SHEETS).map(([k, v]) => `${k} = ${v}`).join('; '),
        input_schema: {
            type: 'object',
            properties: {
                sheet: { type: 'string', enum: Object.keys(RAW_SHEETS) },
                tu_khoa: { type: 'string', description: 'Từ khóa lọc dòng (không phân biệt dấu). Bỏ trống để lấy các dòng đầu.' },
                tu_dong: { type: 'integer', description: 'Bắt đầu từ dòng số mấy (tính từ 1) khi không có từ khóa' },
                gioi_han: { type: 'integer', description: 'Số dòng tối đa (mặc định 25, tối đa 80)' }
            },
            required: ['sheet'],
            additionalProperties: false
        }
    }
];

function runTool(name, input) {
    const a = input || {};
    switch (name) {
        case 'tong_quan': {
            const ps = projects().filter(p => p && p.name);
            const res = {
                nguon_du_lieu: dataSource(), ngay_hom_nay: fmtDate(new Date()),
                tong_so_du_an_trong_danh_sach: ps.length,
                cham_tien_do: ps.filter(p => p.isDelayed).length,
                sap_cham_tien_do: ps.filter(p => p.isNearDelayed).length,
                theo_qlda: countBy(ps, 'pmu').slice(0, 25),
                theo_giai_doan: countBy(ps, 'phase').slice(0, 15)
            };
            const s = sxkdSheets();
            if (s && window.SxkdReport) {
                try {
                    const d = window.SxkdReport.readSheet(s.sheets.baocao);
                    res.sheet_bao_cao = {
                        nguon: s.nguon,
                        cot_tong_quan: ['Tổng số DA', 'TMĐT (tỷ đồng)', 'DT TVTK lũy kế (triệu đồng)', 'Số DA đã PD', 'Số DA đã PD FS năm 2026', 'Số DA đang TVTK', 'TMĐT đang thực hiện (tỷ đồng)'],
                        tong: d.overview[0], chuyen_tiep_giao_truoc_2026: d.overview[1], giao_nam_2026: d.overview[2],
                        ty_le_dat_ke_hoach_NPC_phan_tram: d.npc_raw, ty_le_dat_ke_hoach_NPSC_phan_tram: d.npsc_raw,
                        doanh_thu_du_kien_ty: d.dt_du_kien, ke_hoach_cong_ty_giao_ty: d.kh_cty, so_hop_dong_da_xhd: d.so_xhd,
                        kc_dd_2026_cot: ['Tổng số DA', 'Đã phê duyệt', 'Đang thực hiện', 'Chi tiết'],
                        kc_dd_2026: { tong: d.kcdd[0], khoi_cong: d.kcdd[1], dong_dien: d.kcdd[2], kc_va_dd: d.kcdd[3] },
                        tien_do_cot: ['Đang thực hiện', 'Đã trình thẩm định sở', 'Đã trình HS NPC', 'Đang TVTK/hoàn thiện thủ tục', 'Số vướng mắc', 'Theo tiến độ'],
                        tien_do: { tong: d.progress[0], trong_han_QLA: d.progress[1], sap_tre_han_QLA: d.progress[2], qua_han_QLA: d.progress[3] }
                    };
                } catch (e) { res.sheet_bao_cao = { loi: e.message }; }
            }
            return res;
        }
        case 'tim_du_an': {
            const list = filterProjects(a);
            const n = Math.min(Math.max(a.gioi_han || 40, 1), 150);
            return { tong_so_khop: list.length, so_tra_ve: Math.min(n, list.length), du_an: list.slice(0, n).map(brief) };
        }
        case 'chi_tiet_du_an': {
            const q = norm(a.ten);
            let list = projects().filter(p => p && p.name && norm(p.name).includes(q));
            if (!list.length) {
                const words = q.split(' ').filter(w => w.length > 1);
                list = projects().filter(p => p && p.name && words.every(w => norm(p.name).includes(w)));
            }
            list.sort((x, y) => (norm(x.name) === q ? -1 : 0) - (norm(y.name) === q ? -1 : 0) || String(x.name).length - String(y.name).length);
            return { so_khop: list.length, du_an: list.slice(0, 4).map(full), ghi_chu: list.length > 4 ? 'Còn nhiều dự án khác khớp, hãy hỏi cụ thể hơn.' : undefined };
        }
        case 'thong_ke_nhom': {
            const keyMap = { qlda: 'pmu', khu_vuc: 'area', giai_doan: 'phase', hien_trang: 'status', can_bo: 'leader', nhom_chu_tri: 'leaderGroup', cap_dien_ap: 'voltage', phan_loai: 'category', kc_dd: 'target' };
            const list = filterProjects(a);
            return { tong_so_du_an: list.length, nhom: countBy(list, keyMap[a.nhom_theo] || 'pmu').slice(0, 60) };
        }
        case 'bao_cao_tuan': {
            const s = sxkdSheets();
            if (!s || !window.SxkdReport) return { loi: 'Chưa có dữ liệu báo cáo.' };
            const day = parseDateArg(a.ngay) || nextFriday();
            const c = window.SxkdReport.computeAll(s.sheets, day);
            return {
                nguon: s.nguon, tuan: c.week, tu_ngay: fmtDate(c.start), den_ngay: fmtDate(c.day),
                hoa_don_trong_tuan: c.invoices.map(i => ({ ngay: i.date, cong_trinh: i.name, gia_tri_trieu_dong: Math.round(i.money * 10) / 10 })),
                tong_hoa_don_trieu_dong: Math.round(c.invoices.reduce((x, y) => x + y.money, 0)),
                muc_1_2_tu_sinh: c.items,
                nhat_ky_moi_trong_tuan: c.logs.map(l => ({ du_an: l.name, noi_dung: l.line })).slice(0, 80),
                so_hop_dong_da_xhd_nam: c.data.so_xhd, tong_quan_tong: c.data.overview[0],
                ty_le_NPC: c.data.npc_raw, ty_le_NPSC: c.data.npsc_raw, kc_dd_2026: c.data.kcdd, tien_do: c.data.progress
            };
        }
        case 'hoa_don': {
            const s = sxkdSheets();
            const xhd = s && s.sheets.xhd;
            if (!xhd) return { loi: 'Chưa có dữ liệu sheet Đã XHĐ.' };
            const from = parseDateArg(a.tu_ngay), to = parseDateArg(a.den_ngay);
            if (!from || !to) return { loi: 'Ngày không hợp lệ.' };
            const h = xhd.findIndex(r => r && cellStr(r[0]) === 'STT');
            const rows = xhd.slice(h + 1).filter(r => r && r.length > 14 && cellStr(r[2]));
            const out = [];
            for (const r of rows) {
                const d = window.SxkdReport.parseDate(cellStr(r[14]));
                if (!d || d < from || d > to) continue;
                if (a.tu_khoa && !norm(r[2]).includes(norm(a.tu_khoa))) continue;
                const v = parseFloat(cellStr(r[13]).replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.')) || 0;
                out.push({ ngay: cellStr(r[14]), cong_trinh: cellStr(r[2]), don_vi: cellStr(r[1]), gia_tri_trieu_dong: Math.round(v / 1e5) / 10 });
            }
            return { nguon: s.nguon, so_hoa_don: out.length, tong_trieu_dong: Math.round(out.reduce((x, y) => x + y.gia_tri_trieu_dong, 0) * 10) / 10, hoa_don: out.slice(0, 150) };
        }
        case 'doc_sheet': {
            const rows = (rawSheet(a.sheet) || []).map(toRow);
            if (!rows.length) return { loi: `Chưa có dữ liệu sheet ${a.sheet}.` };
            const lim = Math.min(Math.max(a.gioi_han || 25, 1), 80);
            const fmtRow = (r, i) => {
                const cells = (r || []).map((v, c) => [c, cellStr(v)]).filter(([, v]) => v);
                return { dong: i + 1, o: Object.fromEntries(cells.map(([c, v]) => [colName(c), clip(v, 600)])) };
            };
            const header = [];
            for (let i = 0; i < rows.length && header.length < 4; i++) if ((rows[i] || []).filter(v => cellStr(v)).length >= 3) header.push(fmtRow(rows[i], i));
            let picked;
            if (a.tu_khoa) {
                const q = norm(a.tu_khoa);
                picked = rows.map((r, i) => [r, i]).filter(([r]) => (r || []).some(v => norm(v).includes(q)));
            } else {
                const st = Math.max((a.tu_dong || 1) - 1, 0);
                picked = rows.slice(st, st + lim).map((r, i) => [r, st + i]);
            }
            return { sheet: RAW_SHEETS[a.sheet], tong_so_dong: rows.length, so_dong_khop: picked.length, dong_tieu_de: header, dong: picked.slice(0, lim).map(([r, i]) => fmtRow(r, i)) };
        }
        default:
            return { loi: `Không có công cụ ${name}` };
    }
}

function colName(c) {
    let s = '';
    c++;
    while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); }
    return s;
}

const TOOL_LABELS = {
    tong_quan: 'Xem số liệu tổng quan', tim_du_an: 'Tìm dự án', chi_tiet_du_an: 'Đọc chi tiết dự án',
    thong_ke_nhom: 'Thống kê', bao_cao_tuan: 'Đọc báo cáo tuần', hoa_don: 'Tra hóa đơn', doc_sheet: 'Đọc sheet gốc'
};

/* =========================== Hội thoại =========================== */

const SYSTEM = `Bạn là "Trợ lý chat 2" của hệ thống quản lý dự án Tư vấn thiết kế lưới điện 110/220kV (TVTK 110kV) của NPSC. Người dùng là cán bộ phòng Kinh doanh/Tư vấn.

Cách làm việc:
- Mọi con số, tên dự án, trạng thái, ngày tháng, nhật ký, vướng mắc PHẢI lấy từ công cụ tra cứu. Không đoán, không dùng kiến thức bên ngoài cho số liệu. Gọi nhiều công cụ nếu cần (có thể gọi song song) trước khi trả lời.
- Nếu dữ liệu không có hoặc không khớp, nói rõ là không tìm thấy và gợi ý cách hỏi khác. Không bịa dự án.
- Được phép phân tích mở rộng: so sánh, xếp hạng, nhận xét xu hướng, chỉ ra rủi ro, đề xuất việc cần làm. Khi đó tách rõ phần "Số liệu" (từ dữ liệu) và phần "Nhận xét/Đề xuất" (ý kiến của bạn).
- Đơn vị: TMĐT trong danh sách dự án tính bằng triệu đồng; sheet Báo Cáo ghi TMĐT bằng tỷ đồng và doanh thu bằng triệu đồng. Viết số theo kiểu Việt Nam (1.234,5).
- Trả lời bằng tiếng Việt, ngắn gọn, đi thẳng vào câu hỏi. Dùng Markdown: in đậm ý chính, gạch đầu dòng, bảng khi liệt kê từ 4 dự án trở lên. Cuối câu trả lời có số liệu thì ghi một dòng nhỏ "Nguồn: ..." theo nguồn mà công cụ trả về.
- Không nhắc tên công cụ hay cách bạn tra cứu, và không tự giới thiệu là mô hình nào; bạn chỉ là "Trợ lý chat 2".`;

class Assistant2 {
    constructor() {
        this.messages = [];
        this.display = [];
        this.busy = false;
        try { this.display = JSON.parse(lsGet(LS_HISTORY) || '[]'); } catch (e) { this.display = []; }
        // Khôi phục hội thoại dạng văn bản (thinking/công cụ của phiên trước không giữ lại)
        this.messages = this.display.map(m => ({ role: m.role, content: m.text }));
    }

    get apiKey() { return lsGet(LS_KEY) || ''; }
    get model() { return lsGet(LS_MODEL) || 'claude-opus-5-5'; }

    client() {
        return new Anthropic({ apiKey: this.apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
    }

    init() {
        $('a2-fab').addEventListener('click', () => this.open(true));
        $('a2-close').addEventListener('click', () => this.open(false));
        $('a2-expand').addEventListener('click', () => $('a2-dock').classList.toggle('a2-big'));
        $('a2-new').addEventListener('click', () => this.reset());
        $('a2-settings-btn').addEventListener('click', () => this.showSettings(true));
        $('a2-settings-close').addEventListener('click', () => this.showSettings(false));
        $('a2-save').addEventListener('click', () => {
            const k = $('a2-key').value.trim();
            if (k) lsSet(LS_KEY, k);
            lsSet(LS_MODEL, $('a2-model').value);
            $('a2-key').value = '';
            this.showSettings(false);
            this.renderAll();
        });
        $('a2-clear-key').addEventListener('click', () => { lsSet(LS_KEY, null); $('a2-key').value = ''; this.renderSettingsState(); });
        $('a2-key-toggle').addEventListener('click', () => { const i = $('a2-key'); i.type = i.type === 'password' ? 'text' : 'password'; });
        const input = $('a2-input');
        input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.send(); } });
        input.addEventListener('input', () => { input.style.height = ''; input.style.height = Math.min(input.scrollHeight, 160) + 'px'; });
        $('a2-send').addEventListener('click', () => this.send());
        document.addEventListener('keydown', e => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); this.open(!$('a2-dock').classList.contains('open')); }
            else if (e.key === 'Escape' && $('a2-dock').classList.contains('open')) this.open(false);
        });
        document.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => setTimeout(() => { if ($('a2-dock').classList.contains('open')) this.renderContext(); if (!this.display.length) this.renderAll(); }, 0)));
        this.renderAll();
    }

    open(on) {
        $('a2-dock').classList.toggle('open', on);
        $('a2-fab').style.display = on ? 'none' : '';
        if (on) {
            this.renderContext();
            if (!this.apiKey) this.showSettings(true);
            else setTimeout(() => $('a2-input').focus(), 50);
            const box = $('a2-messages');
            box.scrollTop = box.scrollHeight;
        }
    }

    renderContext() { $('a2-context').textContent = '· ' + (TAB_NAMES[currentTab()] || ''); }

    showSettings(on) {
        $('a2-settings').hidden = !on;
        $('a2-messages').hidden = on;
        document.querySelector('#a2-dock .chat-input-area').hidden = on;
        if (on) { $('a2-model').value = this.model; this.renderSettingsState(); }
    }

    renderSettingsState() {
        $('a2-key').placeholder = this.apiKey ? `Đã lưu Key (…${this.apiKey.slice(-4)}). Nhập Key mới để thay.` : 'sk-ant-...';
    }

    reset() {
        this.messages = [];
        this.display = [];
        lsSet(LS_HISTORY, '[]');
        this.renderAll();
    }

    save() { lsSet(LS_HISTORY, JSON.stringify(this.display.slice(-40))); }

    renderAll() {
        const box = $('a2-messages');
        box.innerHTML = '';
        if (!this.display.length) {
            const chips = TAB_PROMPTS[currentTab()] || TAB_PROMPTS.dashboard;
            box.innerHTML = `<div class="chat-empty">
                <div class="chat-empty-icon"><i class="fa-solid fa-wand-magic-sparkles"></i></div>
                <h3>Trợ lý chat 2</h3>
                <p>Tra cứu thẳng vào dữ liệu dự án, sheet báo cáo, hóa đơn, nhật ký để trả lời chính xác, và phân tích, so sánh, đề xuất dựa trên số liệu đó.${this.apiKey ? '' : '<br><b>Bấm biểu tượng bánh răng để nhập API Key trước khi dùng.</b>'}</p>
                <div class="chat-empty-chips">${chips.map(q => `<button class="preset-chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
            </div>`;
            box.querySelectorAll('.preset-chip').forEach(b => b.addEventListener('click', () => { $('a2-input').value = b.dataset.q; this.send(); }));
            return;
        }
        this.display.forEach(m => this.bubble(m.role, m.text));
    }

    bubble(role, text, opts = {}) {
        const box = $('a2-messages');
        const empty = box.querySelector('.chat-empty');
        if (empty) empty.remove();
        const div = document.createElement('div');
        div.className = `message ${role === 'user' ? 'user' : 'ai'}-msg`;
        const body = opts.html ? text : role === 'user' ? esc(text).replace(/\n/g, '<br>') : app().simpleMarkdownToHtml(text);
        div.innerHTML = `<div class="avatar"><i class="fa-solid ${role === 'user' ? 'fa-user' : 'fa-wand-magic-sparkles'}"></i></div>
            <div class="bubble-wrap"><div class="bubble">${body}</div>${role !== 'user' && !opts.html ? '<div class="bubble-actions"><button class="bubble-action"><i class="fa-regular fa-copy"></i> Sao chép</button></div>' : ''}</div>`;
        const btn = div.querySelector('.bubble-action');
        if (btn) btn.addEventListener('click', () => navigator.clipboard && navigator.clipboard.writeText(text).then(() => { btn.innerHTML = '<i class="fa-solid fa-check"></i> Đã chép'; setTimeout(() => { btn.innerHTML = '<i class="fa-regular fa-copy"></i> Sao chép'; }, 1500); }));
        box.appendChild(div);
        box.scrollTop = box.scrollHeight;
        return div;
    }

    async send() {
        const input = $('a2-input');
        const q = input.value.trim();
        if (!q || this.busy) return;
        if (!this.apiKey) { this.showSettings(true); return; }
        input.value = '';
        input.style.height = '';
        this.bubble('user', q);
        this.display.push({ role: 'user', text: q });
        const ctxNote = `[Người dùng đang xem mục: ${TAB_NAMES[currentTab()] || currentTab()}. Hôm nay: ${fmtDate(new Date())}. Nguồn dữ liệu hiện tại: ${dataSource()}.]`;
        this.messages.push({ role: 'user', content: [{ type: 'text', text: `${ctxNote}\n\n${q}` }] });
        this.busy = true;
        $('a2-send').disabled = true;
        const loading = this.bubble('ai', '<div class="a2-status"><span class="typing-dots"><span></span><span></span><span></span></span> <span class="a2-status-text">Đang suy nghĩ…</span></div>', { html: true });
        const status = t => { const el = loading.querySelector('.a2-status-text'); if (el) el.textContent = t; };
        const startLen = this.messages.length - 1;
        try {
            const answer = await this.loop(status);
            loading.remove();
            this.bubble('ai', answer);
            this.display.push({ role: 'assistant', text: answer });
            this.save();
        } catch (e) {
            loading.remove();
            this.messages.length = startLen; // bỏ lượt hỏi lỗi để lần sau gửi lại sạch sẽ
            this.display.pop();
            this.bubble('ai', `<div class="chat-error"><i class="fa-solid fa-triangle-exclamation"></i> ${esc(this.errorText(e))}</div>`, { html: true });
        } finally {
            this.busy = false;
            $('a2-send').disabled = false;
            input.focus();
        }
    }

    errorText(e) {
        if (e instanceof Anthropic.AuthenticationError) return 'API Key không đúng hoặc đã bị thu hồi. Bấm bánh răng để nhập lại.';
        if (e instanceof Anthropic.PermissionDeniedError) return 'API Key không có quyền dùng chế độ này. Thử chọn chế độ "Nhanh và tiết kiệm hơn".';
        if (e instanceof Anthropic.RateLimitError) return 'Đang vượt giới hạn tốc độ của tài khoản API. Chờ một lát rồi hỏi lại.';
        if (e instanceof Anthropic.BadRequestError && /credit|balance/i.test(e.message)) return 'Tài khoản API đã hết tiền. Hãy nạp thêm tại console.anthropic.com.';
        if (e instanceof Anthropic.APIConnectionError) return 'Không kết nối được máy chủ. Kiểm tra mạng internet.';
        if (e instanceof Anthropic.APIError) return `Lỗi từ máy chủ (${e.status || ''}): ${e.message}`;
        return e.message || String(e);
    }

    async create(params) {
        const client = this.client();
        try {
            return await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
        } catch (e) {
            if (e instanceof Anthropic.BadRequestError && /fallback/i.test(e.message)) return client.messages.create(params);
            throw e;
        }
    }

    async loop(status) {
        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
            const res = await this.create({ model: this.model, max_tokens: 16000, system: SYSTEM, tools: TOOLS, messages: this.messages });
            this.messages.push({ role: 'assistant', content: res.content });
            if (res.stop_reason === 'refusal') return 'Xin lỗi, tôi không thể trả lời câu hỏi này.';
            if (res.stop_reason === 'pause_turn') continue;
            const uses = res.content.filter(b => b.type === 'tool_use');
            if (res.stop_reason !== 'tool_use' || !uses.length) {
                const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
                return (text || '(Không có nội dung trả lời.)') + (res.stop_reason === 'max_tokens' ? '\n\n*(Câu trả lời bị cắt vì quá dài. Hãy hỏi hẹp hơn.)*' : '');
            }
            status(uses.map(u => TOOL_LABELS[u.name] || u.name).filter((v, i, a) => a.indexOf(v) === i).join(', ') + '…');
            const results = uses.map(u => {
                let content, isErr = false;
                try {
                    content = JSON.stringify(runTool(u.name, u.input));
                    if (content.length > 120000) content = content.slice(0, 120000) + '…(đã cắt bớt, hãy lọc hẹp hơn)';
                } catch (err) {
                    content = `Lỗi khi tra cứu: ${err.message}`;
                    isErr = true;
                }
                return { type: 'tool_result', tool_use_id: u.id, content, ...(isErr ? { is_error: true } : {}) };
            });
            this.messages.push({ role: 'user', content: results });
            status('Đang tổng hợp câu trả lời…');
        }
        return 'Câu hỏi cần tra cứu quá nhiều bước. Hãy chia nhỏ câu hỏi.';
    }
}

const a2 = new Assistant2();
window.assistant2 = a2;
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => a2.init());
else a2.init();

// Cho phép kiểm thử công cụ tra cứu từ console
window.assistant2Tools = { TOOLS, runTool };
