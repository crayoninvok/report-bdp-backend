"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.upsertRoosterSchedule = exports.getRoosterList = exports.ROSTER_PATTERN_DEFAULTS = void 0;
const prisma_1 = require("../lib/prisma");
const MS_PER_DAY = 86_400_000;
/**
 * Roster Controlling hanya mencakup karyawan site.
 * - Karyawan dengan organisasi BoD (Board of Directors) tidak dijadwalkan roster.
 * - Karyawan yang ditempatkan di Head Office (HO) Jakarta juga dikecualikan.
 * Keduanya dikeluarkan dari data, summary KPI, maupun opsi filter departemen.
 */
const BOD_DEPARTMENT_PATTERN = /^(b\.?\s*o\.?\s*d\.?|board\s+of\s+directors?)$/i;
const HEAD_OFFICE_BRANCH_PATTERN = /^(ho|h\.?o\.?|head\s*office)(\s*jakarta)?$/i;
function isBodDepartment(organization) {
    const value = (organization || "").trim();
    if (!value)
        return false;
    return BOD_DEPARTMENT_PATTERN.test(value);
}
function isHeadOfficeBranch(branchName) {
    const value = (branchName || "").trim();
    if (!value)
        return false;
    return HEAD_OFFICE_BRANCH_PATTERN.test(value);
}
function isExcludedFromRooster(mp) {
    return isBodDepartment(mp.organization) || isHeadOfficeBranch(mp.branchName);
}
exports.ROSTER_PATTERN_DEFAULTS = {
    "6:2": { workDays: 42, offDays: 14 },
    "8:2": { workDays: 56, offDays: 14 },
    "10:2": { workDays: 70, offDays: 14 },
    "5:2": { workDays: 5, offDays: 2 },
    "Non-Roster": { workDays: 26, offDays: 4 },
};
function getTodayUtcMs() {
    const now = new Date();
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}
function parseYmdUtcMs(raw) {
    if (!raw || !raw.trim())
        return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw.trim());
    if (!m)
        return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}
function addDaysYmd(ymd, days) {
    const ms = parseYmdUtcMs(ymd);
    if (ms === null)
        return null;
    return new Date(ms + days * MS_PER_DAY).toISOString().slice(0, 10);
}
function computeRoosterStatus(roster, todayMs) {
    if (!roster) {
        return { status: "BELUM_DIATUR", daysWorked: null, daysToLeave: null };
    }
    const startMs = parseYmdUtcMs(roster.cycleStartDate);
    const leaveMs = parseYmdUtcMs(roster.nextLeaveDate);
    const daysWorked = startMs !== null ? Math.max(0, Math.round((todayMs - startMs) / MS_PER_DAY)) : null;
    const daysToLeave = leaveMs !== null ? Math.round((leaveMs - todayMs) / MS_PER_DAY) : null;
    if (roster.currentPhase === "ON_LEAVE") {
        return { status: "ON_LEAVE", daysWorked, daysToLeave };
    }
    if (roster.currentPhase === "STAND_BY") {
        return { status: "STAND_BY", daysWorked, daysToLeave };
    }
    if (daysToLeave !== null) {
        if (daysToLeave < 0) {
            return { status: "OVERDUE_CUTI", daysWorked, daysToLeave };
        }
        if (daysToLeave <= 7) {
            return { status: "DUE_CUTI", daysWorked, daysToLeave };
        }
    }
    return { status: "ON_SITE", daysWorked, daysToLeave };
}
const getRoosterList = async (req, res) => {
    try {
        const { site, department, position, poh, status, search } = req.query;
        const where = {
            OR: [{ statusKeaktifan: null }, { statusKeaktifan: { not: "Exit" } }],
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
            include: { rosterSchedule: true },
            orderBy: [{ fullName: "asc" }],
        });
        const todayMs = getTodayUtcMs();
        const deptSet = new Set();
        const posSet = new Set();
        // BoD & HO Jakarta tidak termasuk cakupan Roster Controlling
        const scopedManpower = manpowerList.filter((mp) => !isExcludedFromRooster(mp));
        const allFormatted = scopedManpower.map((mp) => {
            const dept = (mp.organization || "").trim() || "-";
            const pos = (mp.jobPosition || "").trim() || "-";
            if (dept !== "-")
                deptSet.add(dept);
            if (pos !== "-")
                posSet.add(pos);
            const rs = mp.rosterSchedule;
            const computed = computeRoosterStatus(rs, todayMs);
            return {
                employeeId: mp.employeeId,
                fullName: mp.fullName,
                organization: dept,
                jobPosition: pos,
                branchName: mp.branchName || "-",
                pointOfHire: mp.pointOfHire || "-",
                rosterPattern: rs?.rosterPattern || null,
                workDays: rs?.workDays ?? null,
                offDays: rs?.offDays ?? null,
                currentPhase: rs?.currentPhase || null,
                cycleStartDate: rs?.cycleStartDate || null,
                nextLeaveDate: rs?.nextLeaveDate || null,
                nextOnSiteDate: rs?.nextOnSiteDate || null,
                shiftGroup: rs?.shiftGroup || null,
                notes: rs?.notes || null,
                daysWorked: computed.daysWorked,
                daysToLeave: computed.daysToLeave,
                roosterStatus: computed.status,
                updatedBy: rs?.updatedBy || null,
                updatedAt: rs?.updatedAt ? rs.updatedAt.toISOString() : null,
            };
        });
        let onSite = 0;
        let onLeave = 0;
        let dueCuti = 0;
        let overdueCuti = 0;
        let belumDiatur = 0;
        for (const row of allFormatted) {
            if (row.roosterStatus === "ON_SITE" || row.roosterStatus === "STAND_BY")
                onSite++;
            else if (row.roosterStatus === "ON_LEAVE")
                onLeave++;
            else if (row.roosterStatus === "DUE_CUTI")
                dueCuti++;
            else if (row.roosterStatus === "OVERDUE_CUTI")
                overdueCuti++;
            else
                belumDiatur++;
        }
        let filtered = allFormatted;
        if (department && department !== "ALL") {
            const dTarget = String(department).trim().toLowerCase();
            filtered = filtered.filter((r) => r.organization.toLowerCase() === dTarget);
        }
        if (position && position !== "ALL") {
            const pTarget = String(position).trim().toLowerCase();
            filtered = filtered.filter((r) => r.jobPosition.toLowerCase() === pTarget);
        }
        if (poh && poh !== "ALL") {
            const pohTarget = String(poh).trim().toLowerCase();
            filtered = filtered.filter((r) => r.pointOfHire.toLowerCase() === pohTarget);
        }
        if (status && status !== "ALL") {
            const sTarget = String(status).trim().toUpperCase();
            filtered = filtered.filter((r) => r.roosterStatus === sTarget);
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
                onSite,
                onLeave,
                dueCuti,
                overdueCuti,
                belumDiatur,
            },
            filters: {
                departments: Array.from(deptSet).sort((a, b) => a.localeCompare(b)),
                positions: Array.from(posSet).sort((a, b) => a.localeCompare(b)),
            },
        });
    }
    catch (err) {
        console.error("Error fetching rooster list:", err);
        return res.status(500).json({
            success: false,
            error: err.message || "Gagal memuat data Rooster Controlling",
        });
    }
};
exports.getRoosterList = getRoosterList;
const upsertRoosterSchedule = async (req, res) => {
    try {
        const employeeId = String(req.params.employeeId || "").trim();
        if (!employeeId) {
            return res.status(400).json({ success: false, error: "NRP / Employee ID wajib diisi." });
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
        const { rosterPattern = "6:2", workDays, offDays, currentPhase = "ON_SITE", cycleStartDate, nextLeaveDate, nextOnSiteDate, shiftGroup = "Shift 1", notes, updatedBy, } = req.body || {};
        const defaults = exports.ROSTER_PATTERN_DEFAULTS[rosterPattern] || { workDays: 42, offDays: 14 };
        const resolvedWorkDays = workDays !== undefined && workDays !== null && workDays !== ""
            ? Number(workDays)
            : defaults.workDays;
        const resolvedOffDays = offDays !== undefined && offDays !== null && offDays !== ""
            ? Number(offDays)
            : defaults.offDays;
        const cleanDate = (val) => {
            if (!val || String(val).trim() === "")
                return null;
            return String(val).trim();
        };
        const startClean = cleanDate(cycleStartDate);
        let leaveClean = cleanDate(nextLeaveDate);
        let onSiteClean = cleanDate(nextOnSiteDate);
        if (startClean && !leaveClean && resolvedWorkDays > 0) {
            leaveClean = addDaysYmd(startClean, resolvedWorkDays);
        }
        if (leaveClean && !onSiteClean && resolvedOffDays > 0) {
            onSiteClean = addDaysYmd(leaveClean, resolvedOffDays);
        }
        const saved = await prisma_1.prisma.rosterSchedule.upsert({
            where: { employeeId },
            create: {
                employeeId,
                rosterPattern,
                workDays: resolvedWorkDays,
                offDays: resolvedOffDays,
                currentPhase,
                cycleStartDate: startClean,
                nextLeaveDate: leaveClean,
                nextOnSiteDate: onSiteClean,
                shiftGroup: shiftGroup || "Shift 1",
                notes: notes ? String(notes).trim() : null,
                updatedBy: updatedBy ? String(updatedBy).trim() : null,
            },
            update: {
                rosterPattern,
                workDays: resolvedWorkDays,
                offDays: resolvedOffDays,
                currentPhase,
                cycleStartDate: startClean,
                nextLeaveDate: leaveClean,
                nextOnSiteDate: onSiteClean,
                shiftGroup: shiftGroup || "Shift 1",
                notes: notes ? String(notes).trim() : null,
                updatedBy: updatedBy ? String(updatedBy).trim() : null,
            },
        });
        return res.json({
            success: true,
            data: saved,
        });
    }
    catch (err) {
        console.error("Error upserting rooster schedule:", err);
        return res.status(500).json({
            success: false,
            error: err.message || "Gagal menyimpan jadwal Rooster",
        });
    }
};
exports.upsertRoosterSchedule = upsertRoosterSchedule;
