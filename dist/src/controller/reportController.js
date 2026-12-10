"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getLatestDataUpdates = exports.commitExcelUpload = exports.previewExcelUpload = exports.getCostOverallDashboard = exports.getCostTrends = exports.deleteReport = exports.getSummaryOps = exports.updateRealisasi = exports.updateBudget = exports.updatePeriod = exports.createReport = exports.getReportDetails = exports.getReports = void 0;
const prisma_1 = require("../lib/prisma");
const accounts_1 = require("../constants/accounts");
const client_1 = require("../generated/prisma/client");
const excelParser_1 = require("../lib/excelParser");
const syncSummary_1 = require("../lib/syncSummary");
const getReports = async (req, res) => {
    try {
        const user = req.user;
        const { jobSite, year } = req.query;
        const where = {};
        // Site security rule: Non-HeadOffice users can ONLY access their own site!
        if (user && user.role !== "SuperAdmin" && user.jobSite !== "HeadOffice") {
            if (jobSite && typeof jobSite === "string" && jobSite !== user.jobSite) {
                return res.status(403).json({
                    success: false,
                    message: `Akses Ditolak: Anda tidak memiliki akses ke data Site ${jobSite}. Hak akses Anda hanya untuk Site ${user.jobSite}!`,
                });
            }
            where.jobSite = user.jobSite;
        }
        else {
            if (jobSite && typeof jobSite === "string") {
                where.jobSite = jobSite;
            }
        }
        if (year) {
            where.year = parseInt(year, 10);
        }
        const reports = await prisma_1.prisma.weeklyReport.findMany({
            where,
            orderBy: [{ year: "desc" }, { weekNumber: "desc" }],
            select: {
                id: true,
                jobSite: true,
                periodName: true,
                startDate: true,
                endDate: true,
                year: true,
                weekNumber: true,
                status: true,
                budgetProduksi: true,
                realisasiProduksi: true,
                updatedAt: true,
            },
        });
        res.json({ success: true, data: reports });
    }
    catch (error) {
        console.error("Error fetching reports:", error);
        res.status(500).json({ success: false, message: "Gagal mengambil daftar laporan" });
    }
};
exports.getReports = getReports;
const getReportDetails = async (req, res) => {
    try {
        const id = (Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
        const user = req.user;
        const report = await prisma_1.prisma.weeklyReport.findUnique({
            where: { id },
        });
        if (!report) {
            return res.status(404).json({ success: false, message: "Laporan tidak ditemukan" });
        }
        // Site security rule: Non-HeadOffice users cannot view reports of other sites
        if (user && user.role !== "SuperAdmin" && user.jobSite !== "HeadOffice") {
            if (report.jobSite !== user.jobSite) {
                return res.status(403).json({
                    success: false,
                    message: `Akses Ditolak: Anda tidak memiliki akses ke data laporan Site ${report.jobSite}. Hak akses Anda hanya untuk Site ${user.jobSite}!`,
                });
            }
        }
        // Fetch existing items for this report
        let items = await prisma_1.prisma.weeklyReportItem.findMany({
            where: { reportId: id },
            orderBy: { orderIndex: "asc" },
        });
        // Ensure all standard accounts exist in current report
        const defMap = new Map(accounts_1.ACCOUNT_DEFINITIONS.map((d) => [d.name, d]));
        const existingAccountNames = new Set(items.map((i) => i.accountName));
        const missingAccounts = accounts_1.STANDARD_ACCOUNTS.filter((acc) => !existingAccountNames.has(acc));
        if (missingAccounts.length > 0) {
            const itemsToInsert = missingAccounts.map((acc) => {
                const def = defMap.get(acc);
                return {
                    reportId: report.id,
                    accountCode: def?.accountCode || null,
                    accountName: acc,
                    costBehavior: def?.costBehavior || null,
                    accountGroup: def?.accountGroup || null,
                    subCategory: def?.subCategory || null,
                    isParent: def ? def.isParent : true,
                    parentName: def?.parentName || null,
                    orderIndex: accounts_1.STANDARD_ACCOUNTS.indexOf(acc) + 1,
                    budgetCost: 0,
                    realisasiCost: 0,
                };
            });
            await prisma_1.prisma.weeklyReportItem.createMany({
                data: itemsToInsert,
            });
            // Re-fetch items after insertions
            items = await prisma_1.prisma.weeklyReportItem.findMany({
                where: { reportId: id },
                orderBy: { orderIndex: "asc" },
            });
        }
        // Khusus Muara Pahu: jika budget tidak ada pada Laporan PL, langsung tarik dari Laporan Summary dan taruh gelondongan di Laporan Cost
        if (report.jobSite === "MuaraPahu") {
            const hasBudget = items.some((it) => it.budgetCost > 0);
            if (!hasBudget) {
                let repMonth = new Date(report.endDate).getUTCMonth() + 1;
                if (report.periodName) {
                    const match = report.periodName.match(/[A-Za-z]+/);
                    if (match && excelParser_1.MONTH_MAP[match[0].toLowerCase()]) {
                        repMonth = excelParser_1.MONTH_MAP[match[0].toLowerCase()];
                    }
                }
                const summary = await prisma_1.prisma.pLSummaryOps.findFirst({
                    where: {
                        jobSite: "MuaraPahu",
                        year: report.year,
                        month: repMonth,
                    },
                    include: { items: true },
                });
                if (summary) {
                    if ((report.budgetProduksi === 0 || !report.budgetProduksi) && summary.budgetProduksi > 0) {
                        report.budgetProduksi = summary.budgetProduksi;
                        await prisma_1.prisma.weeklyReport.update({
                            where: { id: report.id },
                            data: { budgetProduksi: summary.budgetProduksi },
                        });
                    }
                    const nonZeroSummaryItems = summary.items.filter((it) => it.budgetCost > 0 && it.accountName.trim().toUpperCase() !== "BIAYA PRODUKSI");
                    if (nonZeroSummaryItems.length > 0) {
                        for (const sItem of nonZeroSummaryItems) {
                            const cleanSummaryName = sItem.accountName.trim().toLowerCase();
                            const targetItem = items.find((it) => it.accountName.trim().toLowerCase() === cleanSummaryName);
                            if (targetItem) {
                                targetItem.budgetCost = sItem.budgetCost;
                                await prisma_1.prisma.weeklyReportItem.update({
                                    where: { id: targetItem.id },
                                    data: { budgetCost: sItem.budgetCost },
                                });
                            }
                        }
                    }
                }
            }
        }
        // Fetch all historical weeks for the same site and year up to current weekNumber for accurate YTD
        const allWeeksYTD = await prisma_1.prisma.weeklyReport.findMany({
            where: {
                jobSite: report.jobSite,
                year: report.year,
                weekNumber: { lte: report.weekNumber },
            },
            orderBy: { weekNumber: "asc" },
        });
        const weekIds = allWeeksYTD.map((w) => w.id);
        const allItemsYTD = await prisma_1.prisma.weeklyReportItem.findMany({
            where: { reportId: { in: weekIds } },
        });
        // 1. Calculate Weekly Totals (only Parent accounts contribute to Total Biaya Produksi to avoid double counting)
        const weeklyBudgetProduksi = report.budgetProduksi || 0;
        const weeklyRealisasiProduksi = report.realisasiProduksi || 0;
        let weeklyTotalBiayaBudget = 0;
        let weeklyTotalBiayaRealisasi = 0;
        for (const item of items) {
            if (accounts_1.PARENT_ACCOUNT_NAMES.has(item.accountName)) {
                weeklyTotalBiayaBudget += item.budgetCost;
                weeklyTotalBiayaRealisasi += item.realisasiCost;
            }
        }
        // 2. Calculate YTD Totals
        let ytdBudgetProduksi = report.ytdBudgetProduksi ?? 0;
        let ytdRealisasiProduksi = report.ytdRealisasiProduksi ?? 0;
        if (ytdBudgetProduksi === 0 && ytdRealisasiProduksi === 0) {
            for (const w of allWeeksYTD) {
                ytdBudgetProduksi += w.budgetProduksi || 0;
                ytdRealisasiProduksi += w.realisasiProduksi || 0;
            }
        }
        const ytdAccountBudgetMap = new Map();
        const ytdAccountRealisasiMap = new Map();
        const hasExplicitItemYTD = items.some((it) => it.ytdBudgetCost !== null && it.ytdBudgetCost !== undefined);
        if (hasExplicitItemYTD) {
            for (const it of items) {
                ytdAccountBudgetMap.set(it.accountName, it.ytdBudgetCost ?? 0);
                ytdAccountRealisasiMap.set(it.accountName, it.ytdRealisasiCost ?? 0);
            }
        }
        else {
            for (const it of allItemsYTD) {
                ytdAccountBudgetMap.set(it.accountName, (ytdAccountBudgetMap.get(it.accountName) || 0) + it.budgetCost);
                ytdAccountRealisasiMap.set(it.accountName, (ytdAccountRealisasiMap.get(it.accountName) || 0) + it.realisasiCost);
            }
        }
        let ytdTotalBiayaBudget = 0;
        let ytdTotalBiayaRealisasi = 0;
        for (const [accName, val] of ytdAccountBudgetMap) {
            if (accounts_1.PARENT_ACCOUNT_NAMES.has(accName)) {
                ytdTotalBiayaBudget += val;
            }
        }
        for (const [accName, val] of ytdAccountRealisasiMap) {
            if (accounts_1.PARENT_ACCOUNT_NAMES.has(accName)) {
                ytdTotalBiayaRealisasi += val;
            }
        }
        // 3. Build enriched items with formulas
        const enrichedItems = items.map((it) => {
            const def = defMap.get(it.accountName);
            const isParent = it.isParent ?? def?.isParent ?? true;
            const parentName = it.parentName || def?.parentName || null;
            const accountCode = it.accountCode || def?.accountCode || null;
            const costBehavior = it.costBehavior || def?.costBehavior || null;
            const accountGroup = it.accountGroup || def?.accountGroup || null;
            const subCategory = it.subCategory || def?.subCategory || null;
            // Weekly calculations
            const weeklyBudget = it.budgetCost;
            const weeklyPercentTCBudget = weeklyTotalBiayaBudget > 0 ? (weeklyBudget / weeklyTotalBiayaBudget) * 100 : 0;
            const weeklyIdrPerTonBudget = weeklyBudgetProduksi > 0 ? weeklyBudget / weeklyBudgetProduksi : 0;
            const weeklyRealisasi = it.realisasiCost;
            const weeklyPercentTCRealisasi = weeklyTotalBiayaRealisasi > 0
                ? (weeklyRealisasi / weeklyTotalBiayaRealisasi) * 100
                : 0;
            const weeklyIdrPerTonRealisasi = weeklyRealisasiProduksi > 0 ? weeklyRealisasi / weeklyRealisasiProduksi : 0;
            const weeklyCostUnderOverPerTon = weeklyIdrPerTonBudget - weeklyIdrPerTonRealisasi;
            const weeklyCostUnderOver = weeklyBudget - weeklyRealisasi;
            // YTD calculations
            const ytdBudget = ytdAccountBudgetMap.get(it.accountName) || 0;
            const ytdPercentTCBudget = ytdTotalBiayaBudget > 0 ? (ytdBudget / ytdTotalBiayaBudget) * 100 : 0;
            const ytdIdrPerTonBudget = ytdBudgetProduksi > 0 ? ytdBudget / ytdBudgetProduksi : 0;
            const ytdRealisasi = ytdAccountRealisasiMap.get(it.accountName) || 0;
            const ytdPercentTCRealisasi = ytdTotalBiayaRealisasi > 0
                ? (ytdRealisasi / ytdTotalBiayaRealisasi) * 100
                : 0;
            const ytdIdrPerTonRealisasi = ytdRealisasiProduksi > 0 ? ytdRealisasi / ytdRealisasiProduksi : 0;
            const ytdCostUnderOverPerTon = ytdIdrPerTonBudget - ytdIdrPerTonRealisasi;
            const ytdCostUnderOver = ytdBudget - ytdRealisasi;
            return {
                id: it.id,
                accountCode,
                accountName: it.accountName,
                costBehavior,
                accountGroup,
                subCategory,
                orderIndex: it.orderIndex,
                isParent,
                parentName,
                // Weekly
                weeklyBudget,
                weeklyPercentTCBudget,
                weeklyIdrPerTonBudget,
                weeklyRealisasi,
                weeklyPercentTCRealisasi,
                weeklyIdrPerTonRealisasi,
                weeklyCostUnderOverPerTon,
                weeklyCostUnderOver,
                // MTD (Kumulatif Bulan)
                mtdBudget: it.mtdBudgetCost,
                mtdRealisasi: it.mtdRealisasiCost,
                // YTD
                ytdBudget,
                ytdPercentTCBudget,
                ytdIdrPerTonBudget,
                ytdRealisasi,
                ytdPercentTCRealisasi,
                ytdIdrPerTonRealisasi,
                ytdCostUnderOverPerTon,
                ytdCostUnderOver,
            };
        });
        // 4. Build Totals for BIAYA PRODUKSI
        const biayaProduksi = {
            // Weekly
            weeklyBudget: weeklyTotalBiayaBudget,
            weeklyPercentTCBudget: weeklyTotalBiayaBudget > 0 ? 100 : 0,
            weeklyIdrPerTonBudget: weeklyBudgetProduksi > 0 ? weeklyTotalBiayaBudget / weeklyBudgetProduksi : 0,
            weeklyRealisasi: weeklyTotalBiayaRealisasi,
            weeklyPercentTCRealisasi: weeklyTotalBiayaRealisasi > 0 ? 100 : 0,
            weeklyIdrPerTonRealisasi: weeklyRealisasiProduksi > 0
                ? weeklyTotalBiayaRealisasi / weeklyRealisasiProduksi
                : 0,
            weeklyCostUnderOverPerTon: (weeklyBudgetProduksi > 0 ? weeklyTotalBiayaBudget / weeklyBudgetProduksi : 0) -
                (weeklyRealisasiProduksi > 0
                    ? weeklyTotalBiayaRealisasi / weeklyRealisasiProduksi
                    : 0),
            weeklyCostUnderOver: weeklyTotalBiayaBudget - weeklyTotalBiayaRealisasi,
            // MTD
            mtdBudget: items.filter(it => accounts_1.PARENT_ACCOUNT_NAMES.has(it.accountName)).reduce((sum, it) => sum + (it.mtdBudgetCost ?? 0), 0) || null,
            mtdRealisasi: items.filter(it => accounts_1.PARENT_ACCOUNT_NAMES.has(it.accountName)).reduce((sum, it) => sum + (it.mtdRealisasiCost ?? 0), 0) || null,
            // YTD
            ytdBudget: ytdTotalBiayaBudget,
            ytdPercentTCBudget: ytdTotalBiayaBudget > 0 ? 100 : 0,
            ytdIdrPerTonBudget: ytdBudgetProduksi > 0 ? ytdTotalBiayaBudget / ytdBudgetProduksi : 0,
            ytdRealisasi: ytdTotalBiayaRealisasi,
            ytdPercentTCRealisasi: ytdTotalBiayaRealisasi > 0 ? 100 : 0,
            ytdIdrPerTonRealisasi: ytdRealisasiProduksi > 0 ? ytdTotalBiayaRealisasi / ytdRealisasiProduksi : 0,
            ytdCostUnderOverPerTon: (ytdBudgetProduksi > 0 ? ytdTotalBiayaBudget / ytdBudgetProduksi : 0) -
                (ytdRealisasiProduksi > 0 ? ytdTotalBiayaRealisasi / ytdRealisasiProduksi : 0),
            ytdCostUnderOver: ytdTotalBiayaBudget - ytdTotalBiayaRealisasi,
        };
        // 5. Build PRODUKSI row
        const produksi = {
            weeklyBudget: weeklyBudgetProduksi,
            weeklyRealisasi: weeklyRealisasiProduksi,
            weeklyVariance: weeklyBudgetProduksi - weeklyRealisasiProduksi,
            weeklyPercent: weeklyBudgetProduksi > 0
                ? (weeklyRealisasiProduksi / weeklyBudgetProduksi) * 100
                : 0,
            mtdBudget: report.mtdBudgetProduksi,
            mtdRealisasi: report.mtdRealisasiProduksi,
            ytdBudget: ytdBudgetProduksi,
            ytdRealisasi: ytdRealisasiProduksi,
            ytdVariance: ytdBudgetProduksi - ytdRealisasiProduksi,
            ytdPercent: ytdBudgetProduksi > 0 ? (ytdRealisasiProduksi / ytdBudgetProduksi) * 100 : 0,
        };
        res.json({
            success: true,
            data: {
                report: {
                    id: report.id,
                    jobSite: report.jobSite,
                    periodName: report.periodName,
                    startDate: report.startDate,
                    endDate: report.endDate,
                    year: report.year,
                    weekNumber: report.weekNumber,
                    mtdBudgetProduksi: report.mtdBudgetProduksi,
                    mtdRealisasiProduksi: report.mtdRealisasiProduksi,
                    status: report.status,
                    updatedAt: report.updatedAt,
                },
                produksi,
                biayaProduksi,
                items: enrichedItems,
            },
        });
    }
    catch (error) {
        console.error("Error fetching report details:", error);
        res.status(500).json({ success: false, message: "Gagal memproses detail laporan" });
    }
};
exports.getReportDetails = getReportDetails;
const createReport = async (req, res) => {
    try {
        const user = req.user;
        const { jobSite, periodName, startDate, endDate, year, weekNumber } = req.body;
        if (!jobSite || !periodName || !startDate || !endDate || !year || !weekNumber) {
            return res.status(400).json({ success: false, message: "Semua kolom wajib diisi" });
        }
        // Site security rule: Site users can only create reports for their own site
        if (user && user.role !== "SuperAdmin" && user.jobSite !== "HeadOffice") {
            if (jobSite !== user.jobSite) {
                return res.status(403).json({
                    success: false,
                    message: `Akses Ditolak: Anda hanya diizinkan membuat laporan untuk Site ${user.jobSite}!`,
                });
            }
        }
        const existing = await prisma_1.prisma.weeklyReport.findUnique({
            where: {
                jobSite_year_weekNumber: {
                    jobSite: jobSite,
                    year: parseInt(year, 10),
                    weekNumber: parseInt(weekNumber, 10),
                },
            },
        });
        if (existing) {
            return res.status(400).json({
                success: false,
                message: `Laporan untuk ${jobSite} Minggu ${weekNumber} Tahun ${year} sudah ada!`,
            });
        }
        const report = await prisma_1.prisma.weeklyReport.create({
            data: {
                jobSite: jobSite,
                periodName,
                startDate: new Date(startDate),
                endDate: new Date(endDate),
                year: parseInt(year, 10),
                weekNumber: parseInt(weekNumber, 10),
                budgetProduksi: 0,
                realisasiProduksi: 0,
                status: "Active",
            },
        });
        // Create all 86 standard account items automatically
        const itemsToCreate = accounts_1.ACCOUNT_DEFINITIONS.map((def, idx) => ({
            reportId: report.id,
            accountCode: def.accountCode,
            accountName: def.name,
            costBehavior: def.costBehavior,
            accountGroup: def.accountGroup,
            subCategory: def.subCategory,
            isParent: def.isParent,
            parentName: def.parentName,
            orderIndex: idx + 1,
            budgetCost: 0,
            realisasiCost: 0,
        }));
        await prisma_1.prisma.weeklyReportItem.createMany({
            data: itemsToCreate,
        });
        res.status(201).json({
            success: true,
            message: "Periode laporan baru berhasil dibuat dengan 86 akun standar",
            data: report,
        });
    }
    catch (error) {
        console.error("Error creating report:", error);
        res.status(500).json({ success: false, message: "Gagal membuat periode laporan baru" });
    }
};
exports.createReport = createReport;
const updatePeriod = async (req, res) => {
    try {
        const id = (Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
        const user = req.user;
        const { periodName, weekNumber, year, startDate, endDate, budgetProduksi, realisasiProduksi } = req.body;
        const report = await prisma_1.prisma.weeklyReport.findUnique({ where: { id } });
        if (!report) {
            return res.status(404).json({ success: false, message: "Laporan tidak ditemukan" });
        }
        // Site security rule: Site users can only edit their own site's report
        if (user && user.role !== "SuperAdmin" && user.jobSite !== "HeadOffice") {
            if (report.jobSite !== user.jobSite) {
                return res.status(403).json({
                    success: false,
                    message: `Akses Ditolak: Anda hanya diizinkan mengedit periode untuk Site ${user.jobSite}!`,
                });
            }
        }
        const newWeekNumber = weekNumber !== undefined ? parseInt(weekNumber, 10) : report.weekNumber;
        const newYear = year !== undefined ? parseInt(year, 10) : report.year;
        // Check unique constraint [jobSite, year, weekNumber] if weekNumber or year changed
        if (newWeekNumber !== report.weekNumber || newYear !== report.year) {
            const existing = await prisma_1.prisma.weeklyReport.findUnique({
                where: {
                    jobSite_year_weekNumber: {
                        jobSite: report.jobSite,
                        year: newYear,
                        weekNumber: newWeekNumber,
                    },
                },
            });
            if (existing && existing.id !== id) {
                return res.status(400).json({
                    success: false,
                    message: `Laporan untuk Site ${report.jobSite} Minggu ${newWeekNumber} Tahun ${newYear} sudah ada!`,
                });
            }
        }
        const updated = await prisma_1.prisma.weeklyReport.update({
            where: { id },
            data: {
                periodName: periodName ? String(periodName).trim() : report.periodName,
                weekNumber: newWeekNumber,
                year: newYear,
                startDate: startDate ? new Date(startDate) : report.startDate,
                endDate: endDate ? new Date(endDate) : report.endDate,
                budgetProduksi: budgetProduksi !== undefined ? parseFloat(budgetProduksi) : report.budgetProduksi,
                realisasiProduksi: realisasiProduksi !== undefined ? parseFloat(realisasiProduksi) : report.realisasiProduksi,
            },
        });
        // Automatically synchronize Month 10 in PLSummaryOps so summary table remains in sync
        await (0, syncSummary_1.syncSummaryForMonth)(report.jobSite, newYear, 10);
        res.json({
            success: true,
            message: `Informasi periode "${updated.periodName}" (W${updated.weekNumber}) berhasil diperbarui`,
            data: updated,
        });
    }
    catch (error) {
        console.error("Error updating period:", error);
        res.status(500).json({ success: false, message: "Gagal memperbarui informasi periode" });
    }
};
exports.updatePeriod = updatePeriod;
const updateBudget = async (req, res) => {
    try {
        const id = (Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
        const user = req.user;
        const { userRole, userJobSite, budgetProduksi, items } = req.body;
        const effectiveRole = user?.role || userRole;
        const effectiveJobSite = user?.jobSite || userJobSite;
        const report = await prisma_1.prisma.weeklyReport.findUnique({ where: { id } });
        if (!report) {
            return res.status(404).json({ success: false, message: "Laporan tidak ditemukan" });
        }
        // RULE: Site user can update budget for their own site. Head Office / SuperAdmin can update both sites.
        if (effectiveRole !== "SuperAdmin" && effectiveJobSite !== "HeadOffice") {
            if (report.jobSite !== effectiveJobSite) {
                return res.status(403).json({
                    success: false,
                    message: `Akses Ditolak: Anda hanya dapat menginput Budget untuk site ${effectiveJobSite}!`,
                });
            }
        }
        // Update weekly production budget
        await prisma_1.prisma.weeklyReport.update({
            where: { id },
            data: {
                budgetProduksi: typeof budgetProduksi === "number" ? budgetProduksi : 0,
            },
        });
        // Update account budget items
        if (Array.isArray(items)) {
            const defMap = new Map(accounts_1.ACCOUNT_DEFINITIONS.map((d) => [d.name, d]));
            for (const item of items) {
                if (item.accountName) {
                    const def = defMap.get(item.accountName);
                    await prisma_1.prisma.weeklyReportItem.upsert({
                        where: {
                            reportId_accountName: {
                                reportId: id,
                                accountName: item.accountName,
                            },
                        },
                        update: {
                            budgetCost: typeof item.budgetCost === "number" ? item.budgetCost : 0,
                        },
                        create: {
                            reportId: id,
                            accountCode: def?.accountCode || null,
                            accountName: item.accountName,
                            costBehavior: def?.costBehavior || null,
                            accountGroup: def?.accountGroup || null,
                            subCategory: def?.subCategory || null,
                            isParent: def ? def.isParent : true,
                            parentName: def?.parentName || null,
                            budgetCost: typeof item.budgetCost === "number" ? item.budgetCost : 0,
                            realisasiCost: 0,
                            orderIndex: accounts_1.STANDARD_ACCOUNTS.indexOf(item.accountName) + 1 || 99,
                        },
                    });
                }
            }
        }
        // Automatically synchronize Month 10 in PLSummaryOps
        await (0, syncSummary_1.syncSummaryForMonth)(report.jobSite, report.year, 10);
        res.json({ success: true, message: "Data Budget berhasil diperbarui" });
    }
    catch (error) {
        console.error("Error updating budget:", error);
        res.status(500).json({ success: false, message: "Gagal memperbarui data Budget" });
    }
};
exports.updateBudget = updateBudget;
const updateRealisasi = async (req, res) => {
    try {
        const id = (Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
        const user = req.user;
        const { userRole, userJobSite, realisasiProduksi, items } = req.body;
        const effectiveRole = user?.role || userRole;
        const effectiveJobSite = user?.jobSite || userJobSite;
        const report = await prisma_1.prisma.weeklyReport.findUnique({ where: { id } });
        if (!report) {
            return res.status(404).json({ success: false, message: "Laporan tidak ditemukan" });
        }
        // RULE: Site user can only update their own site realisasi (HeadOffice/SuperAdmin can also update if needed)
        if (effectiveRole !== "SuperAdmin" && effectiveJobSite !== "HeadOffice") {
            if (report.jobSite !== effectiveJobSite) {
                return res.status(403).json({
                    success: false,
                    message: `Akses Ditolak: Anda hanya dapat menginput Realisasi untuk site ${effectiveJobSite}!`,
                });
            }
        }
        // Update weekly production realisasi
        await prisma_1.prisma.weeklyReport.update({
            where: { id },
            data: {
                realisasiProduksi: typeof realisasiProduksi === "number" ? realisasiProduksi : 0,
            },
        });
        // Update account realisasi items
        if (Array.isArray(items)) {
            const defMap = new Map(accounts_1.ACCOUNT_DEFINITIONS.map((d) => [d.name, d]));
            for (const item of items) {
                if (item.accountName) {
                    const def = defMap.get(item.accountName);
                    await prisma_1.prisma.weeklyReportItem.upsert({
                        where: {
                            reportId_accountName: {
                                reportId: id,
                                accountName: item.accountName,
                            },
                        },
                        update: {
                            realisasiCost: typeof item.realisasiCost === "number" ? item.realisasiCost : 0,
                        },
                        create: {
                            reportId: id,
                            accountCode: def?.accountCode || null,
                            accountName: item.accountName,
                            costBehavior: def?.costBehavior || null,
                            accountGroup: def?.accountGroup || null,
                            subCategory: def?.subCategory || null,
                            isParent: def ? def.isParent : true,
                            parentName: def?.parentName || null,
                            realisasiCost: typeof item.realisasiCost === "number" ? item.realisasiCost : 0,
                            budgetCost: 0,
                            orderIndex: accounts_1.STANDARD_ACCOUNTS.indexOf(item.accountName) + 1 || 99,
                        },
                    });
                }
            }
        }
        // Automatically synchronize Month 10 in PLSummaryOps
        await (0, syncSummary_1.syncSummaryForMonth)(report.jobSite, report.year, 10);
        res.json({
            success: true,
            message: `Data Realisasi berhasil diperbarui untuk Site ${report.jobSite}`,
        });
    }
    catch (error) {
        console.error("Error updating realisasi:", error);
        res.status(500).json({ success: false, message: "Gagal memperbarui data Realisasi" });
    }
};
exports.updateRealisasi = updateRealisasi;
const getSummaryOps = async (req, res) => {
    try {
        const user = req.user;
        const { jobSite, year } = req.query;
        const where = {};
        // Site security rule: Non-HeadOffice users can ONLY access summary data of their own site!
        if (user && user.role !== "SuperAdmin" && user.jobSite !== "HeadOffice") {
            if (jobSite && typeof jobSite === "string" && jobSite !== user.jobSite) {
                return res.status(403).json({
                    success: false,
                    message: `Akses Ditolak: Anda tidak memiliki akses ke summary data Site ${jobSite}. Hak akses Anda hanya untuk Site ${user.jobSite}!`,
                });
            }
            where.jobSite = user.jobSite;
        }
        else {
            if (jobSite && typeof jobSite === "string") {
                where.jobSite = jobSite;
            }
        }
        if (year) {
            where.year = parseInt(year, 10);
        }
        const summaries = await prisma_1.prisma.pLSummaryOps.findMany({
            where,
            orderBy: [{ year: "asc" }, { month: "asc" }],
            include: {
                items: {
                    orderBy: { orderIndex: "asc" },
                },
            },
        });
        res.json({ success: true, data: summaries });
    }
    catch (error) {
        console.error("Error fetching summary ops:", error);
        res.status(500).json({ success: false, message: "Gagal mengambil data summary ops" });
    }
};
exports.getSummaryOps = getSummaryOps;
const deleteReport = async (req, res) => {
    try {
        const id = (Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
        const user = req.user;
        // RULE: Only SuperAdmin can delete reports!
        if (user?.role !== "SuperAdmin") {
            return res.status(403).json({
                success: false,
                message: "Akses Ditolak: Hanya Super Admin yang memiliki wewenang untuk menghapus laporan!",
            });
        }
        const report = await prisma_1.prisma.weeklyReport.findUnique({ where: { id } });
        if (!report) {
            return res.status(404).json({ success: false, message: "Laporan tidak ditemukan" });
        }
        await prisma_1.prisma.weeklyReport.delete({ where: { id } });
        res.json({
            success: true,
            message: `Laporan periode ${report.periodName} (${report.jobSite}) berhasil dihapus.`,
        });
    }
    catch (error) {
        console.error("Error deleting report:", error);
        res.status(500).json({ success: false, message: "Gagal menghapus laporan" });
    }
};
exports.deleteReport = deleteReport;
const getCostTrends = async (req, res) => {
    try {
        const user = req.user;
        const { year, jobSite } = req.query;
        const targetYear = year ? parseInt(year, 10) : 2026;
        const where = { year: targetYear, weekNumber: { gte: 29 } };
        // Site security rule: Non-HeadOffice users can only fetch their own site
        if (user && user.role !== "SuperAdmin" && user.jobSite !== "HeadOffice") {
            where.jobSite = user.jobSite;
        }
        else if (jobSite && typeof jobSite === "string") {
            where.jobSite = jobSite;
        }
        const reports = await prisma_1.prisma.weeklyReport.findMany({
            where,
            include: { items: true },
            orderBy: [{ year: "asc" }, { weekNumber: "asc" }],
        });
        const toMillions = (val) => Math.max(0, Math.round(val / 1e6));
        const buildRecordsForSite = (site) => {
            const siteReports = reports.filter((r) => r.jobSite === site);
            return siteReports.map((r) => {
                const parentItems = r.items.filter((it) => accounts_1.PARENT_ACCOUNT_NAMES.has(it.accountName));
                const totalBInRp = parentItems.reduce((sum, it) => sum + Math.max(0, it.budgetCost), 0);
                const totalRInRp = parentItems.reduce((sum, it) => sum + Math.max(0, it.realisasiCost), 0);
                const totalB = toMillions(totalBInRp);
                const totalR = toMillions(totalRInRp);
                const getCat = (accName) => {
                    const it = r.items.find((i) => i.accountName === accName);
                    const b = toMillions(it ? Math.max(0, it.budgetCost) : 0);
                    const rVal = toMillions(it ? Math.max(0, it.realisasiCost) : 0);
                    return { budget: b, realisasi: rVal, deviasi: b - rVal };
                };
                const idrTonBudget = r.budgetProduksi > 0 ? Math.round(totalBInRp / r.budgetProduksi) : 0;
                const idrTonReal = r.realisasiProduksi > 0 ? Math.round(totalRInRp / r.realisasiProduksi) : 0;
                return {
                    label: `W${r.weekNumber}`,
                    total: { budget: totalB, realisasi: totalR, deviasi: totalB - totalR },
                    comp: getCat("BEBAN COMPENSATION AND BENEFIT - SITE"),
                    fuel: getCat("BEBAN FUEL - PRODUCTION"),
                    tyre: getCat("BEBAN TYRE"),
                    rep: getCat("BEBAN REPAIRS & MAINTENANCE"),
                    ovh: getCat("BEBAN OVERHEAD COST - SITE"),
                    produksi: {
                        budget: Math.round(r.budgetProduksi || 0),
                        realisasi: Math.round(r.realisasiProduksi || 0),
                    },
                    idrPerTon: {
                        budget: idrTonBudget,
                        realisasi: idrTonReal,
                        deviasi: idrTonBudget - idrTonReal,
                    },
                };
            });
        };
        const summaries = await prisma_1.prisma.pLSummaryOps.findMany({
            where: {
                year: targetYear,
                ...(where.jobSite ? { jobSite: where.jobSite } : {}),
            },
            include: { items: true },
            orderBy: [{ year: "asc" }, { month: "asc" }],
        });
        const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const buildMonthlyRecordsForSite = (site) => {
            const siteSummaries = summaries.filter((s) => s.jobSite === site);
            if (siteSummaries.length === 0)
                return [];
            return siteSummaries.map((s) => {
                const bp = s.items.find((it) => it.accountName.trim().toUpperCase() === "BIAYA PRODUKSI");
                const bpCostB = bp ? bp.budgetCost : 0;
                const bpCostR = bp ? bp.realisasiCost : 0;
                const totalB = toMillions(bpCostB);
                const totalR = toMillions(bpCostR);
                const getCat = (accName) => {
                    const it = s.items.find((i) => i.accountName.trim().toUpperCase() === accName.toUpperCase());
                    const b = toMillions(it ? Math.max(0, it.budgetCost) : 0);
                    const rVal = toMillions(it ? Math.max(0, it.realisasiCost) : 0);
                    return { budget: b, realisasi: rVal, deviasi: b - rVal };
                };
                const idrTonBudget = s.budgetProduksi > 0
                    ? Math.round(bpCostB / s.budgetProduksi)
                    : (bp?.budgetIdrPerTon ? Math.round(bp.budgetIdrPerTon) : 0);
                const idrTonReal = s.realisasiProduksi > 0
                    ? Math.round(bpCostR / s.realisasiProduksi)
                    : (bp?.realisasiIdrPerTon ? Math.round(bp.realisasiIdrPerTon) : 0);
                const label = s.monthLabel || MONTH_LABELS[s.month - 1] || `M${s.month}`;
                return {
                    label,
                    total: { budget: totalB, realisasi: totalR, deviasi: totalB - totalR },
                    comp: getCat("BEBAN COMPENSATION AND BENEFIT - SITE"),
                    fuel: getCat("BEBAN FUEL - PRODUCTION"),
                    tyre: getCat("BEBAN TYRE"),
                    rep: getCat("BEBAN REPAIRS & MAINTENANCE"),
                    ovh: getCat("BEBAN OVERHEAD COST - SITE"),
                    produksi: {
                        budget: Math.round(s.budgetProduksi || 0),
                        realisasi: Math.round(s.realisasiProduksi || 0),
                    },
                    idrPerTon: {
                        budget: idrTonBudget,
                        realisasi: idrTonReal,
                        deviasi: idrTonBudget - idrTonReal,
                    },
                };
            });
        };
        res.json({
            success: true,
            data: {
                Senyiur: {
                    weekly: buildRecordsForSite(client_1.JobSite.Senyiur),
                    monthly: buildMonthlyRecordsForSite(client_1.JobSite.Senyiur),
                },
                MuaraPahu: {
                    weekly: buildRecordsForSite(client_1.JobSite.MuaraPahu),
                    monthly: buildMonthlyRecordsForSite(client_1.JobSite.MuaraPahu),
                },
            },
        });
    }
    catch (error) {
        console.error("Error fetching cost trends:", error);
        res.status(500).json({ success: false, message: "Gagal mengambil data tren biaya" });
    }
};
exports.getCostTrends = getCostTrends;
const getCostOverallDashboard = async (req, res) => {
    try {
        const user = req.user;
        const { year, jobSite } = req.query;
        const targetYear = year ? parseInt(year, 10) : 2026;
        const where = { year: targetYear };
        const requestedSite = jobSite || "Senyiur";
        if (user && user.role !== "SuperAdmin" && user.jobSite !== "HeadOffice") {
            where.jobSite = user.jobSite;
        }
        else if (requestedSite !== "ALL") {
            where.jobSite = requestedSite;
        }
        const [rawReports, plSummaries] = await Promise.all([
            prisma_1.prisma.weeklyReport.findMany({
                where,
                include: { items: true },
                orderBy: [{ year: "asc" }, { weekNumber: "asc" }],
            }),
            prisma_1.prisma.pLSummaryOps.findMany({
                where: { year: targetYear, ...(where.jobSite ? { jobSite: where.jobSite } : {}) },
                include: { items: true },
            }),
        ]);
        const calcCostPerTon = (cost, tonnage) => {
            return tonnage > 0 ? Math.round(cost / tonnage) : 0;
        };
        const buildDataset = (units) => {
            let totalBudgetProduksi = 0;
            let totalRealisasiProduksi = 0;
            units.forEach((u) => {
                totalBudgetProduksi += u.budgetProduksi;
                totalRealisasiProduksi += u.realisasiProduksi;
            });
            // 1. SUMMARY TOTAL (Biaya Produksi)
            const summaryTimeline = units.map((u) => {
                let bCost = 0;
                let rCost = 0;
                accounts_1.PARENT_ACCOUNT_NAMES.forEach((pName) => {
                    const pItem = u.itemsMap.get(pName);
                    if (pItem) {
                        bCost += pItem.budgetCost;
                        rCost += pItem.realisasiCost;
                    }
                });
                const bTon = calcCostPerTon(bCost, u.budgetProduksi);
                const rTon = calcCostPerTon(rCost, u.realisasiProduksi);
                return {
                    label: u.label,
                    periodName: u.periodName,
                    budgetCost: Math.round(bCost),
                    realisasiCost: Math.round(rCost),
                    deviasiCost: Math.round(bCost - rCost),
                    prodBudget: Math.round(u.budgetProduksi),
                    prodReal: Math.round(u.realisasiProduksi),
                    budgetIdrPerTon: bTon,
                    realisasiIdrPerTon: rTon,
                    deviasiIdrPerTon: bTon - rTon,
                };
            });
            const sumTotalB = summaryTimeline.reduce((s, t) => s + t.budgetCost, 0);
            const sumTotalR = summaryTimeline.reduce((s, t) => s + t.realisasiCost, 0);
            const summaryTotal = {
                name: "TOTAL BIAYA PRODUKSI",
                totalBudget: sumTotalB,
                totalRealisasi: sumTotalR,
                totalDeviasi: sumTotalB - sumTotalR,
                avgBudgetIdrPerTon: calcCostPerTon(sumTotalB, totalBudgetProduksi),
                avgRealisasiIdrPerTon: calcCostPerTon(sumTotalR, totalRealisasiProduksi),
                avgDeviasiIdrPerTon: calcCostPerTon(sumTotalB, totalBudgetProduksi) -
                    calcCostPerTon(sumTotalR, totalRealisasiProduksi),
                timeline: summaryTimeline,
            };
            // 2. PARENT CATEGORIES
            const parentCategories = Array.from(accounts_1.PARENT_ACCOUNT_NAMES).map((pName, idx) => {
                const childAccounts = accounts_1.ACCOUNT_DEFINITIONS.filter((a) => a.parentName === pName && !a.isParent);
                const subCats = Array.from(new Set(childAccounts.map((a) => a.subCategory).filter(Boolean)));
                const timeline = units.map((u) => {
                    const it = u.itemsMap.get(pName);
                    const b = it ? it.budgetCost : 0;
                    const rVal = it ? it.realisasiCost : 0;
                    const bTon = calcCostPerTon(b, u.budgetProduksi);
                    const rTon = calcCostPerTon(rVal, u.realisasiProduksi);
                    return {
                        label: u.label,
                        periodName: u.periodName,
                        budgetCost: Math.round(b),
                        realisasiCost: Math.round(rVal),
                        deviasiCost: Math.round(b - rVal),
                        prodBudget: Math.round(u.budgetProduksi),
                        prodReal: Math.round(u.realisasiProduksi),
                        budgetIdrPerTon: bTon,
                        realisasiIdrPerTon: rTon,
                        deviasiIdrPerTon: bTon - rTon,
                    };
                });
                const tB = timeline.reduce((s, t) => s + t.budgetCost, 0);
                const tR = timeline.reduce((s, t) => s + t.realisasiCost, 0);
                const avgBTon = calcCostPerTon(tB, totalBudgetProduksi);
                const avgRTon = calcCostPerTon(tR, totalRealisasiProduksi);
                return {
                    id: `parent-${idx}`,
                    name: pName,
                    type: "parent",
                    subCategories: subCats,
                    accountCount: childAccounts.length,
                    totalBudget: tB,
                    totalRealisasi: tR,
                    totalDeviasi: tB - tR,
                    avgBudgetIdrPerTon: avgBTon,
                    avgRealisasiIdrPerTon: avgRTon,
                    avgDeviasiIdrPerTon: avgBTon - avgRTon,
                    timeline,
                };
            });
            // 3. SUB-CATEGORIES
            const subCatMap = new Map();
            accounts_1.ACCOUNT_DEFINITIONS.forEach((a) => {
                if (!a.isParent && a.subCategory) {
                    const scKey = `${a.parentName || "OTHER"}::${a.subCategory}`;
                    if (!subCatMap.has(scKey)) {
                        subCatMap.set(scKey, {
                            name: a.subCategory,
                            parentName: a.parentName || "OTHER",
                            accountCodes: [],
                            accountNames: [],
                        });
                    }
                    const entry = subCatMap.get(scKey);
                    if (a.accountCode)
                        entry.accountCodes.push(a.accountCode);
                    entry.accountNames.push(a.name);
                }
            });
            const subCategories = Array.from(subCatMap.values()).map((sc, idx) => {
                const timeline = units.map((u) => {
                    let b = 0;
                    let rVal = 0;
                    sc.accountNames.forEach((accName) => {
                        const it = u.itemsMap.get(accName);
                        if (it) {
                            b += it.budgetCost;
                            rVal += it.realisasiCost;
                        }
                    });
                    const bTon = calcCostPerTon(b, u.budgetProduksi);
                    const rTon = calcCostPerTon(rVal, u.realisasiProduksi);
                    return {
                        label: u.label,
                        periodName: u.periodName,
                        budgetCost: Math.round(b),
                        realisasiCost: Math.round(rVal),
                        deviasiCost: Math.round(b - rVal),
                        prodBudget: Math.round(u.budgetProduksi),
                        prodReal: Math.round(u.realisasiProduksi),
                        budgetIdrPerTon: bTon,
                        realisasiIdrPerTon: rTon,
                        deviasiIdrPerTon: bTon - rTon,
                    };
                });
                const tB = timeline.reduce((s, t) => s + t.budgetCost, 0);
                const tR = timeline.reduce((s, t) => s + t.realisasiCost, 0);
                const avgBTon = calcCostPerTon(tB, totalBudgetProduksi);
                const avgRTon = calcCostPerTon(tR, totalRealisasiProduksi);
                return {
                    id: `subcat-${idx}`,
                    name: sc.name,
                    type: "subcategory",
                    parentName: sc.parentName,
                    accountCodes: sc.accountCodes,
                    accountCount: sc.accountNames.length,
                    totalBudget: tB,
                    totalRealisasi: tR,
                    totalDeviasi: tB - tR,
                    avgBudgetIdrPerTon: avgBTon,
                    avgRealisasiIdrPerTon: avgRTon,
                    avgDeviasiIdrPerTon: avgBTon - avgRTon,
                    timeline,
                };
            });
            // 4. INDIVIDUAL LEAF ACCOUNTS
            const leafDefs = accounts_1.ACCOUNT_DEFINITIONS.filter((a) => !a.isParent);
            const accounts = leafDefs.map((def, idx) => {
                const timeline = units.map((u) => {
                    const it = u.itemsMap.get(def.name);
                    const b = it ? it.budgetCost : 0;
                    const rVal = it ? it.realisasiCost : 0;
                    const bTon = calcCostPerTon(b, u.budgetProduksi);
                    const rTon = calcCostPerTon(rVal, u.realisasiProduksi);
                    return {
                        label: u.label,
                        periodName: u.periodName,
                        budgetCost: Math.round(b),
                        realisasiCost: Math.round(rVal),
                        deviasiCost: Math.round(b - rVal),
                        prodBudget: Math.round(u.budgetProduksi),
                        prodReal: Math.round(u.realisasiProduksi),
                        budgetIdrPerTon: bTon,
                        realisasiIdrPerTon: rTon,
                        deviasiIdrPerTon: bTon - rTon,
                    };
                });
                const tB = timeline.reduce((s, t) => s + t.budgetCost, 0);
                const tR = timeline.reduce((s, t) => s + t.realisasiCost, 0);
                const avgBTon = calcCostPerTon(tB, totalBudgetProduksi);
                const avgRTon = calcCostPerTon(tR, totalRealisasiProduksi);
                return {
                    id: `acc-${def.accountCode || idx}`,
                    name: def.name,
                    accountCode: def.accountCode,
                    accountName: def.name,
                    type: "account",
                    parentName: def.parentName || "BEBAN LAINNYA",
                    subCategory: def.subCategory || "Lainnya",
                    costBehavior: def.costBehavior,
                    totalBudget: tB,
                    totalRealisasi: tR,
                    totalDeviasi: tB - tR,
                    avgBudgetIdrPerTon: avgBTon,
                    avgRealisasiIdrPerTon: avgRTon,
                    avgDeviasiIdrPerTon: avgBTon - avgRTon,
                    timeline,
                };
            });
            const productionTimeline = units.map((u) => ({
                label: u.label,
                periodName: u.periodName,
                budgetProduksi: Math.round(u.budgetProduksi),
                realisasiProduksi: Math.round(u.realisasiProduksi),
                deviasiProduksi: Math.round(u.realisasiProduksi - u.budgetProduksi),
            }));
            const availablePeriods = units.map((u) => u.label);
            return {
                totalBudgetProduksi: Math.round(totalBudgetProduksi),
                totalRealisasiProduksi: Math.round(totalRealisasiProduksi),
                availablePeriods,
                productionTimeline,
                summaryTotal,
                parentCategories,
                subCategories,
                accounts,
            };
        };
        // A. Build Monthly Units (Month-to-Date: 12 Months Jan - Des)
        const MONTH_CONFIGS = [
            { month: 1, label: "Jan", periodName: "01-31 Jan 2026", weeks: [5] },
            { month: 2, label: "Feb", periodName: "01-28 Feb 2026", weeks: [9] },
            { month: 3, label: "Mar", periodName: "01-31 Mar 2026", weeks: [13] },
            { month: 4, label: "Apr", periodName: "01-30 Apr 2026", weeks: [18] },
            { month: 5, label: "Mei", periodName: "01-31 Mei 2026", weeks: [22] },
            { month: 6, label: "Jun", periodName: "01-30 Jun 2026", weeks: [26] },
            { month: 7, label: "Jul", periodName: "01-30 Jul 2026", weeks: [30] },
            { month: 8, label: "Agst", periodName: "01-28 Agst 2026", weeks: [34] },
            { month: 9, label: "Sept", periodName: "01-30 Sept 2026", weeks: [39] },
            { month: 10, label: "Okt", periodName: "01-31 Okt 2026", weeks: [40, 41, 42, 43] },
            { month: 11, label: "Nov", periodName: "01-26 Nov 2026", weeks: [44, 45, 46, 47] },
            { month: 12, label: "Des", periodName: "01-03 Des 2026", weeks: [48] },
        ];
        const monthlyUnits = MONTH_CONFIGS.map((mc) => {
            const matchedReports = rawReports.filter((r) => mc.weeks.includes(r.weekNumber));
            const itemsMap = new Map();
            let bProd = 0;
            let rProd = 0;
            matchedReports.forEach((r) => {
                bProd += r.budgetProduksi || 0;
                rProd += r.realisasiProduksi || 0;
                r.items.forEach((it) => {
                    if (!itemsMap.has(it.accountName)) {
                        itemsMap.set(it.accountName, {
                            budgetCost: 0,
                            realisasiCost: 0,
                            isParent: it.isParent,
                            subCategory: it.subCategory,
                            parentName: it.parentName,
                            accountCode: it.accountCode,
                        });
                    }
                    const cur = itemsMap.get(it.accountName);
                    cur.budgetCost += it.budgetCost || 0;
                    cur.realisasiCost += it.realisasiCost || 0;
                });
            });
            const latestReportInMonth = matchedReports[matchedReports.length - 1];
            let resolvedPeriodName = mc.periodName;
            if (mc.month === 10) {
                resolvedPeriodName = "01-31 Okt 2026";
            }
            else if (mc.month === 11 && latestReportInMonth) {
                const endPart = latestReportInMonth.periodName.split("-")[1] || latestReportInMonth.periodName;
                resolvedPeriodName = `01-${endPart.trim()}`;
            }
            else if (latestReportInMonth && matchedReports.length > 1) {
                const endPart = latestReportInMonth.periodName.split("-")[1] || latestReportInMonth.periodName;
                resolvedPeriodName = `01-${endPart.trim()}`;
            }
            else if (latestReportInMonth) {
                resolvedPeriodName = latestReportInMonth.periodName;
            }
            // Overlay authoritative PLSummaryOps for Nov & Des (handles Senyiur 30 Nov vs MPH 26 Nov & Des 01-03)
            if (mc.month >= 11) {
                const monthSummaries = plSummaries.filter((s) => s.month === mc.month);
                if (monthSummaries.length > 0) {
                    bProd = monthSummaries.reduce((sum, s) => sum + (s.budgetProduksi || 0), 0);
                    rProd = monthSummaries.reduce((sum, s) => sum + (s.realisasiProduksi || 0), 0);
                    if (monthSummaries.length === 1 && monthSummaries[0].periodName) {
                        resolvedPeriodName = monthSummaries[0].periodName;
                    }
                    else if (mc.month === 11) {
                        resolvedPeriodName = "01-30 Nov 2026";
                    }
                    else if (mc.month === 12) {
                        resolvedPeriodName = "01-03 Des 2026";
                    }
                    const summaryAccountTotals = new Map();
                    for (const s of monthSummaries) {
                        for (const it of s.items) {
                            const cur = summaryAccountTotals.get(it.accountName) || { b: 0, r: 0 };
                            cur.b += it.budgetCost || 0;
                            cur.r += it.realisasiCost || 0;
                            summaryAccountTotals.set(it.accountName, cur);
                        }
                    }
                    for (const [accName, tot] of summaryAccountTotals) {
                        const existing = itemsMap.get(accName);
                        if (existing) {
                            existing.budgetCost = tot.b;
                            existing.realisasiCost = tot.r;
                        }
                        else {
                            itemsMap.set(accName, {
                                budgetCost: tot.b,
                                realisasiCost: tot.r,
                                isParent: accounts_1.PARENT_ACCOUNT_NAMES.has(accName),
                                subCategory: null,
                                parentName: null,
                                accountCode: null,
                            });
                        }
                    }
                }
            }
            return {
                label: mc.label,
                periodName: resolvedPeriodName,
                budgetProduksi: bProd,
                realisasiProduksi: rProd,
                itemsMap,
            };
        });
        // B. Build Weekly Units strictly starting from W41 onwards
        // "Jika ingin by week hanya bisa dari w41"
        const weeklyReportsOnly = rawReports.filter((r) => r.weekNumber >= 41);
        let weeklyUnits = [];
        if (requestedSite === "ALL") {
            const weekMap = new Map();
            weeklyReportsOnly.forEach((r) => {
                if (!weekMap.has(r.weekNumber)) {
                    weekMap.set(r.weekNumber, {
                        label: `W${r.weekNumber}`,
                        periodName: r.periodName,
                        budgetProduksi: 0,
                        realisasiProduksi: 0,
                        itemsMap: new Map(),
                    });
                }
                const wEntry = weekMap.get(r.weekNumber);
                wEntry.budgetProduksi += r.budgetProduksi || 0;
                wEntry.realisasiProduksi += r.realisasiProduksi || 0;
                r.items.forEach((it) => {
                    if (!wEntry.itemsMap.has(it.accountName)) {
                        wEntry.itemsMap.set(it.accountName, {
                            budgetCost: 0,
                            realisasiCost: 0,
                            isParent: it.isParent,
                            subCategory: it.subCategory,
                            parentName: it.parentName,
                            accountCode: it.accountCode,
                        });
                    }
                    const cur = wEntry.itemsMap.get(it.accountName);
                    cur.budgetCost += it.budgetCost || 0;
                    cur.realisasiCost += it.realisasiCost || 0;
                });
            });
            weeklyUnits = Array.from(weekMap.entries())
                .sort(([a], [b]) => a - b)
                .map(([, unit]) => unit);
        }
        else {
            weeklyUnits = weeklyReportsOnly.map((r) => {
                const itemsMap = new Map();
                r.items.forEach((it) => {
                    itemsMap.set(it.accountName, {
                        budgetCost: it.budgetCost || 0,
                        realisasiCost: it.realisasiCost || 0,
                        isParent: it.isParent,
                        subCategory: it.subCategory,
                        parentName: it.parentName,
                        accountCode: it.accountCode,
                    });
                });
                return {
                    label: `W${r.weekNumber}`,
                    periodName: r.periodName,
                    budgetProduksi: r.budgetProduksi || 0,
                    realisasiProduksi: r.realisasiProduksi || 0,
                    itemsMap,
                };
            });
        }
        const monthlyDataset = buildDataset(monthlyUnits);
        const weeklyDataset = buildDataset(weeklyUnits);
        res.json({
            success: true,
            data: {
                site: requestedSite,
                year: targetYear,
                viewMode: "monthly",
                // Root fallback defaults to monthly
                ...monthlyDataset,
                availableWeeks: weeklyDataset.availablePeriods,
                monthly: monthlyDataset,
                weekly: weeklyDataset,
            },
        });
    }
    catch (error) {
        console.error("getCostOverallDashboard error:", error);
        res.status(500).json({ success: false, message: "Gagal mengambil data Dashboard Cost Overall" });
    }
};
exports.getCostOverallDashboard = getCostOverallDashboard;
const previewExcelUpload = async (req, res) => {
    try {
        const user = req.user;
        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "File Excel (.xlsx) wajib diunggah",
            });
        }
        let targetJobSite = undefined;
        if (user && user.role !== "SuperAdmin" && user.jobSite !== "HeadOffice") {
            targetJobSite = user.jobSite;
        }
        else if (req.body.targetJobSite) {
            targetJobSite = req.body.targetJobSite;
        }
        const result = await (0, excelParser_1.parseExcelReport)(req.file.buffer, req.file.originalname, targetJobSite);
        res.json({
            success: true,
            data: result,
        });
    }
    catch (error) {
        console.error("Error previewing excel upload:", error);
        res.status(500).json({
            success: false,
            message: error.message || "Gagal memproses dan menganalisis file Excel",
        });
    }
};
exports.previewExcelUpload = previewExcelUpload;
const commitExcelUpload = async (req, res) => {
    try {
        const user = req.user;
        let reportsToCommit = [];
        if (req.file) {
            let targetJobSite = undefined;
            if (user && user.role !== "SuperAdmin" && user.jobSite !== "HeadOffice") {
                targetJobSite = user.jobSite;
            }
            else if (req.body.targetJobSite) {
                targetJobSite = req.body.targetJobSite;
            }
            const parseResult = await (0, excelParser_1.parseExcelReport)(req.file.buffer, req.file.originalname, targetJobSite);
            let periodsFilter = null;
            if (req.body.periodsToImport) {
                try {
                    periodsFilter = JSON.parse(req.body.periodsToImport);
                }
                catch {
                    periodsFilter = Array.isArray(req.body.periodsToImport)
                        ? req.body.periodsToImport
                        : [req.body.periodsToImport];
                }
            }
            if (periodsFilter && periodsFilter.length > 0) {
                const filterSet = new Set(periodsFilter.map((p) => p.trim().toLowerCase()));
                reportsToCommit = parseResult.reports.filter((r) => filterSet.has(r.periodName.trim().toLowerCase()));
            }
            else {
                reportsToCommit = parseResult.reports;
            }
        }
        else if (req.body.reports && Array.isArray(req.body.reports)) {
            reportsToCommit = req.body.reports;
        }
        else {
            return res.status(400).json({
                success: false,
                message: "Tidak ada data laporan yang valid untuk disimpan",
            });
        }
        if (reportsToCommit.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Tidak ada periode yang dipilih untuk diimpor",
            });
        }
        // Site security validation
        for (const rep of reportsToCommit) {
            if (user && user.role !== "SuperAdmin" && user.jobSite !== "HeadOffice") {
                if (rep.jobSite !== user.jobSite) {
                    return res.status(403).json({
                        success: false,
                        message: `Akses Ditolak: Anda hanya memiliki akses untuk mengimpor Site ${user.jobSite}!`,
                    });
                }
            }
        }
        const savedReports = [];
        for (const rep of reportsToCommit) {
            const saved = await prisma_1.prisma.weeklyReport.upsert({
                where: {
                    jobSite_year_weekNumber: {
                        jobSite: rep.jobSite,
                        year: rep.year,
                        weekNumber: rep.weekNumber,
                    },
                },
                update: {
                    periodName: rep.periodName,
                    startDate: new Date(rep.startDate),
                    endDate: new Date(rep.endDate),
                    budgetProduksi: rep.produksi.weeklyBudget,
                    realisasiProduksi: rep.produksi.weeklyRealisasi,
                    mtdBudgetProduksi: rep.produksi.rawBudget,
                    mtdRealisasiProduksi: rep.produksi.rawRealisasi,
                    ytdBudgetProduksi: rep.produksi.ytdBudget,
                    ytdRealisasiProduksi: rep.produksi.ytdRealisasi,
                    status: "Final",
                },
                create: {
                    jobSite: rep.jobSite,
                    periodName: rep.periodName,
                    startDate: new Date(rep.startDate),
                    endDate: new Date(rep.endDate),
                    year: rep.year,
                    weekNumber: rep.weekNumber,
                    budgetProduksi: rep.produksi.weeklyBudget,
                    realisasiProduksi: rep.produksi.weeklyRealisasi,
                    mtdBudgetProduksi: rep.produksi.rawBudget,
                    mtdRealisasiProduksi: rep.produksi.rawRealisasi,
                    ytdBudgetProduksi: rep.produksi.ytdBudget,
                    ytdRealisasiProduksi: rep.produksi.ytdRealisasi,
                    status: "Final",
                },
            });
            // Batch recreate items for ultra-fast saving (2 queries instead of 86 serial roundtrips)
            await prisma_1.prisma.weeklyReportItem.deleteMany({
                where: { reportId: saved.id },
            });
            const itemsToCreate = rep.items.map((it) => ({
                reportId: saved.id,
                accountName: it.accountName,
                accountCode: it.accountCode,
                costBehavior: it.costBehavior,
                accountGroup: it.accountGroup,
                subCategory: it.subCategory,
                isParent: it.isParent,
                parentName: it.parentName,
                orderIndex: it.orderIndex,
                budgetCost: it.weeklyBudgetCost,
                realisasiCost: it.weeklyRealisasiCost,
                mtdBudgetCost: it.rawBudgetCost,
                mtdRealisasiCost: it.rawRealisasiCost,
                ytdBudgetCost: it.ytdBudgetCost,
                ytdRealisasiCost: it.ytdRealisasiCost,
            }));
            await prisma_1.prisma.weeklyReportItem.createMany({
                data: itemsToCreate,
            });
            savedReports.push({
                id: saved.id,
                jobSite: saved.jobSite,
                periodName: saved.periodName,
                weekNumber: saved.weekNumber,
                weeklyProduksi: {
                    budget: saved.budgetProduksi,
                    realisasi: saved.realisasiProduksi,
                },
            });
        }
        // Automatically synchronize Month in PLSummaryOps for all imported sites and months
        const siteYearMonths = new Set(reportsToCommit.map((r) => {
            let m = r.month;
            if (!m && r.periodName) {
                const lower = r.periodName.toLowerCase();
                if (lower.includes("nov"))
                    m = 11;
                else if (lower.includes("okt") || lower.includes("oct"))
                    m = 10;
                else if (lower.includes("sep"))
                    m = 9;
                else if (lower.includes("ags") || lower.includes("aug"))
                    m = 8;
            }
            return `${r.jobSite}_${r.year}_${m || 10}`;
        }));
        for (const sym of Array.from(siteYearMonths)) {
            const [site, yr, m] = sym.split("_");
            await (0, syncSummary_1.syncSummaryForMonth)(site, parseInt(yr, 10), parseInt(m, 10));
        }
        res.json({
            success: true,
            message: `Berhasil mengimpor dan memperbarui ${savedReports.length} periode laporan mingguan ke database.`,
            importedReports: savedReports,
        });
    }
    catch (error) {
        console.error("Error committing excel upload:", error);
        res.status(500).json({
            success: false,
            message: error.message || "Gagal menyimpan data laporan ke database",
        });
    }
};
exports.commitExcelUpload = commitExcelUpload;
const getLatestDataUpdates = async (req, res) => {
    try {
        const [latestGL, latestWeekly, latestSummary, latestProduction, latestRiver] = await Promise.all([
            // 1. GL Raw Data
            prisma_1.prisma.gLPeriod.findFirst({
                orderBy: { createdAt: "desc" },
                select: {
                    id: true,
                    periodName: true,
                    fileName: true,
                    totalTransactions: true,
                    totalDebet: true,
                    createdAt: true,
                },
            }),
            // 2. Weekly Cost Report
            prisma_1.prisma.weeklyReport.findFirst({
                orderBy: { updatedAt: "desc" },
                select: {
                    id: true,
                    periodName: true,
                    jobSite: true,
                    weekNumber: true,
                    year: true,
                    updatedAt: true,
                    createdAt: true,
                },
            }),
            // 3. PL Summary Ops
            prisma_1.prisma.pLSummaryOps.findFirst({
                orderBy: { updatedAt: "desc" },
                select: {
                    id: true,
                    periodName: true,
                    jobSite: true,
                    monthLabel: true,
                    year: true,
                    updatedAt: true,
                    createdAt: true,
                },
            }),
            // 4. Coal Production
            prisma_1.prisma.dailyProduction.findFirst({
                orderBy: { updatedAt: "desc" },
                select: {
                    id: true,
                    date: true,
                    weekNumber: true,
                    jobSite: true,
                    production: true,
                    updatedAt: true,
                    createdAt: true,
                },
            }),
            // 5. River Journal
            prisma_1.prisma.riverJournal.findFirst({
                orderBy: { updatedAt: "desc" },
                select: {
                    id: true,
                    date: true,
                    location: true,
                    site: true,
                    waterDepth: true,
                    updatedAt: true,
                    createdAt: true,
                },
            }),
        ]);
        const updates = [];
        if (latestGL) {
            updates.push({
                id: `gl-${latestGL.id}`,
                module: "GL Raw Data",
                category: "gl-data",
                title: `Upload GL: ${latestGL.periodName}`,
                description: `File "${latestGL.fileName}" (${latestGL.totalTransactions.toLocaleString()} transaksi)`,
                timestamp: latestGL.createdAt,
                type: "upload",
            });
        }
        if (latestWeekly) {
            updates.push({
                id: `cost-${latestWeekly.id}`,
                module: "Laporan Cost",
                category: "reports",
                title: `Laporan Cost: ${latestWeekly.periodName} (${latestWeekly.jobSite})`,
                description: `Minggu ${latestWeekly.weekNumber} Tahun ${latestWeekly.year}`,
                timestamp: latestWeekly.updatedAt || latestWeekly.createdAt,
                type: "report",
            });
        }
        if (latestSummary) {
            updates.push({
                id: `summary-${latestSummary.id}`,
                module: "Laporan Summary",
                category: "summary",
                title: `Summary Ops: ${latestSummary.periodName} (${latestSummary.jobSite})`,
                description: `PL Summary Bulan ${latestSummary.monthLabel} ${latestSummary.year}`,
                timestamp: latestSummary.updatedAt || latestSummary.createdAt,
                type: "summary",
            });
        }
        if (latestProduction) {
            updates.push({
                id: `prod-${latestProduction.id}`,
                module: "Coal Hauling Produksi",
                category: "coal-dashboard",
                title: `Produksi Coal Hauling: ${latestProduction.date} (${latestProduction.jobSite})`,
                description: `Produksi ${latestProduction.production.toLocaleString()} Ton (${latestProduction.weekNumber})`,
                timestamp: latestProduction.updatedAt || latestProduction.createdAt,
                type: "production",
            });
        }
        if (latestRiver) {
            updates.push({
                id: `river-${latestRiver.id}`,
                module: "River Journal",
                category: "river-journal",
                title: `Kedalaman Air: ${latestRiver.date} (${latestRiver.site})`,
                description: `Lokasi ${latestRiver.location} (${latestRiver.waterDepth} m)`,
                timestamp: latestRiver.updatedAt || latestRiver.createdAt,
                type: "river",
            });
        }
        // Sort descending by timestamp
        updates.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
        const latestTimestamp = updates.length > 0 ? updates[0].timestamp : null;
        res.json({
            success: true,
            latestTimestamp,
            updates,
        });
    }
    catch (error) {
        console.error("Error getting latest data updates:", error);
        res.status(500).json({
            success: false,
            message: "Gagal mengambil data update terbaru",
        });
    }
};
exports.getLatestDataUpdates = getLatestDataUpdates;
