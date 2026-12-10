"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.upsertMinePermit = exports.getMinePermits = exports.ALLOWED_JENIS_PERMIT = void 0;
const prisma_1 = require("../lib/prisma");
exports.ALLOWED_JENIS_PERMIT = [
    "Mine Permit",
    "SIMPER",
    "Mine Permit & SIMPER",
    "Temporary Permit",
];
const MS_PER_DAY = 86_400_000;
/**
 * Karyawan dengan organisasi BoD (Board of Directors) tidak termasuk
 * dalam cakupan monitoring Mine Permit, sehingga dikecualikan dari
 * data, summary, maupun opsi filter departemen.
 */
const BOD_DEPARTMENT_PATTERN = /^(b\.?\s*o\.?\s*d\.?|board\s+of\s+directors?)$/i;
function isBodDepartment(organization) {
    const value = (organization || "").trim();
    if (!value)
        return false;
    return BOD_DEPARTMENT_PATTERN.test(value);
}
function getTodayUtcMs() {
    const now = new Date();
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}
/**
 * Parses YYYY-MM-DD or DD-MM-YYYY / DD/MM/YYYY into UTC midnight ms.
 */
function parseDateToUtcMs(raw) {
    if (!raw || !raw.trim())
        return null;
    const s = raw.trim();
    const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (ymd) {
        return Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));
    }
    const dmy = /^(\d{2})[-/](\d{2})[-/](\d{4})/.exec(s);
    if (dmy) {
        return Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    }
    return null;
}
function calcDaysRemaining(dateStr, todayMs) {
    const targetMs = parseDateToUtcMs(dateStr);
    if (targetMs === null)
        return null;
    return Math.round((targetMs - todayMs) / MS_PER_DAY);
}
function computePermitStatus(sisaSksHari, sisaPermitHari) {
    const governing = sisaPermitHari !== null && sisaSksHari !== null
        ? Math.min(sisaPermitHari, sisaSksHari)
        : sisaPermitHari ?? sisaSksHari;
    if (governing === null)
        return "BELUM_DIISI";
    if (governing < 0)
        return "EXPIRED";
    if (governing <= 45)
        return "H45_EXPIRED";
    return "AKTIF";
}
const getMinePermits = async (req, res) => {
    try {
        const { site, department, position, status, search } = req.query;
        const where = {
            OR: [
                { statusKeaktifan: null },
                { statusKeaktifan: { not: "Exit" } },
            ],
        };
        if (site && site !== "ALL") {
            const siteStr = String(site);
            if (siteStr === "MuaraPahu") {
                where.branchName = { contains: "Muara Pahu", mode: "insensitive" };
            }
            else if (siteStr === "Senyiur") {
                where.branchName = { contains: "Senyiur", mode: "insensitive" };
            }
        }
        const manpowerList = await prisma_1.prisma.masterManpower.findMany({
            where,
            include: { minePermit: true },
            orderBy: [{ fullName: "asc" }],
        });
        const todayMs = getTodayUtcMs();
        const deptSet = new Set();
        const posSet = new Set();
        // Exclude Board of Directors rows from the whole Mine Permit dataset
        const scopedManpower = manpowerList.filter((mp) => !isBodDepartment(mp.organization));
        const allFormatted = scopedManpower.map((mp) => {
            const dept = (mp.organization || "").trim() || "-";
            const pos = (mp.jobPosition || "").trim() || "-";
            if (dept !== "-")
                deptSet.add(dept);
            if (pos !== "-")
                posSet.add(pos);
            const permit = mp.minePermit;
            const tanggalTerakhirMcu = permit?.tanggalTerakhirMcu || mp.tglTerakhirMcu || null;
            const jenisPermit = permit?.jenisPermit || null;
            const tanggalTerbitSks = permit?.tanggalTerbitSks || null;
            const tanggalExpiredSks = permit?.tanggalExpiredSks || null;
            const catatanSks = permit?.catatanSks || null;
            const tanggalExpiredPermit = permit?.tanggalExpiredPermit || null;
            const sisaSksHari = calcDaysRemaining(tanggalExpiredSks, todayMs);
            const sisaPermitHari = calcDaysRemaining(tanggalExpiredPermit, todayMs);
            const permitStatus = computePermitStatus(sisaSksHari, sisaPermitHari);
            return {
                employeeId: mp.employeeId,
                fullName: mp.fullName,
                birthDate: mp.birthDate || null,
                company: "PT Batara Dharma Persada",
                organization: dept,
                jobPosition: pos,
                branchName: mp.branchName || null,
                statusKeaktifan: mp.statusKeaktifan || "Exist",
                tanggalTerakhirMcu,
                jenisPermit,
                tanggalTerbitSks,
                tanggalExpiredSks,
                catatanSks,
                tanggalExpiredPermit,
                sisaSksHari,
                sisaPermitHari,
                permitStatus,
                updatedBy: permit?.updatedBy || null,
                updatedAt: permit?.updatedAt ? permit.updatedAt.toISOString() : null,
            };
        });
        // Summary across all active manpower in the selected site
        let aktif = 0;
        let h45Expired = 0;
        let expired = 0;
        let belumDiisi = 0;
        for (const row of allFormatted) {
            if (row.permitStatus === "AKTIF")
                aktif++;
            else if (row.permitStatus === "H45_EXPIRED")
                h45Expired++;
            else if (row.permitStatus === "EXPIRED")
                expired++;
            else
                belumDiisi++;
        }
        // Apply client-requested filters
        let filtered = allFormatted;
        if (department && department !== "ALL") {
            const deptTarget = String(department).trim().toLowerCase();
            filtered = filtered.filter((r) => r.organization.toLowerCase() === deptTarget);
        }
        if (position && position !== "ALL") {
            const posTarget = String(position).trim().toLowerCase();
            filtered = filtered.filter((r) => r.jobPosition.toLowerCase() === posTarget);
        }
        if (status && status !== "ALL") {
            const statusTarget = String(status).trim().toUpperCase();
            filtered = filtered.filter((r) => r.permitStatus === statusTarget);
        }
        if (search && String(search).trim() !== "") {
            const q = String(search).trim().toLowerCase();
            filtered = filtered.filter((r) => r.fullName.toLowerCase().includes(q) ||
                r.employeeId.toLowerCase().includes(q) ||
                r.organization.toLowerCase().includes(q) ||
                r.jobPosition.toLowerCase().includes(q));
        }
        return res.json({
            success: true,
            data: filtered,
            summary: {
                totalKaryawan: allFormatted.length,
                aktif,
                h45Expired,
                expired,
                belumDiisi,
            },
            filters: {
                departments: Array.from(deptSet).sort((a, b) => a.localeCompare(b)),
                positions: Array.from(posSet).sort((a, b) => a.localeCompare(b)),
            },
        });
    }
    catch (err) {
        console.error("Error fetching mine permits:", err);
        return res.status(500).json({
            success: false,
            error: err.message || "Gagal memuat data Mine Permit",
        });
    }
};
exports.getMinePermits = getMinePermits;
const upsertMinePermit = async (req, res) => {
    try {
        const employeeId = String(req.params.employeeId || "").trim();
        if (!employeeId) {
            return res.status(400).json({ success: false, error: "Employee ID / NRP wajib diisi." });
        }
        const manpower = await prisma_1.prisma.masterManpower.findUnique({
            where: { employeeId },
            select: { employeeId: true },
        });
        if (!manpower) {
            return res.status(404).json({
                success: false,
                error: `Karyawan dengan NRP ${employeeId} tidak ditemukan di Master Manpower.`,
            });
        }
        const { tanggalTerakhirMcu, jenisPermit, tanggalTerbitSks, tanggalExpiredSks, catatanSks, tanggalExpiredPermit, updatedBy, } = req.body || {};
        let validatedJenis = null;
        if (jenisPermit && String(jenisPermit).trim() !== "") {
            const rawJenis = String(jenisPermit).trim();
            if (!exports.ALLOWED_JENIS_PERMIT.includes(rawJenis)) {
                return res.status(400).json({
                    success: false,
                    error: `Jenis Permit tidak valid. Pilihan: ${exports.ALLOWED_JENIS_PERMIT.join(", ")}`,
                });
            }
            validatedJenis = rawJenis;
        }
        const cleanDate = (val) => {
            if (!val || String(val).trim() === "")
                return null;
            return String(val).trim();
        };
        const upserted = await prisma_1.prisma.minePermit.upsert({
            where: { employeeId },
            create: {
                employeeId,
                tanggalTerakhirMcu: cleanDate(tanggalTerakhirMcu),
                jenisPermit: validatedJenis,
                tanggalTerbitSks: cleanDate(tanggalTerbitSks),
                tanggalExpiredSks: cleanDate(tanggalExpiredSks),
                catatanSks: catatanSks ? String(catatanSks).trim() : null,
                tanggalExpiredPermit: cleanDate(tanggalExpiredPermit),
                updatedBy: updatedBy ? String(updatedBy).trim() : null,
            },
            update: {
                tanggalTerakhirMcu: cleanDate(tanggalTerakhirMcu),
                jenisPermit: validatedJenis,
                tanggalTerbitSks: cleanDate(tanggalTerbitSks),
                tanggalExpiredSks: cleanDate(tanggalExpiredSks),
                catatanSks: catatanSks ? String(catatanSks).trim() : null,
                tanggalExpiredPermit: cleanDate(tanggalExpiredPermit),
                updatedBy: updatedBy ? String(updatedBy).trim() : null,
            },
        });
        return res.json({
            success: true,
            data: upserted,
        });
    }
    catch (err) {
        console.error("Error upserting mine permit:", err);
        return res.status(500).json({
            success: false,
            error: err.message || "Gagal menyimpan data Mine Permit",
        });
    }
};
exports.upsertMinePermit = upsertMinePermit;
