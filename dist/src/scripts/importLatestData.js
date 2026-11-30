"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const prisma_1 = require("../lib/prisma");
const excelParser_1 = require("../lib/excelParser");
const glParser_1 = require("../lib/glParser");
const syncSummary_1 = require("../lib/syncSummary");
async function main() {
    console.log('========================================================');
    console.log('STARTING UPDATE FOR FINANCIAL REPORT (W47) & GL DATA');
    console.log('========================================================\n');
    const rootDir = path_1.default.resolve(__dirname, '../../..');
    const lapKeuPath = path_1.default.join(rootDir, '11.26 - Lap Keu BDP 1 Update - YTD November 2026 Site (27112026).xlsx');
    const glPath = path_1.default.join(rootDir, 'GL 1-26 November 2026.xlsx');
    // ==========================================
    // PART 1: UPDATE FINANCIAL REPORT (W47 & ALL)
    // ==========================================
    console.log('--- [1/2] Processing Lap Keu (Cost & Produksi) ---');
    if (!fs_1.default.existsSync(lapKeuPath)) {
        throw new Error(`File Lap Keu tidak ditemukan di: ${lapKeuPath}`);
    }
    const lapKeuBuffer = fs_1.default.readFileSync(lapKeuPath);
    const parseResult = await (0, excelParser_1.parseExcelReport)(lapKeuBuffer, path_1.default.basename(lapKeuPath));
    console.log(`Parsed ${parseResult.reports.length} report periods from Excel.`);
    console.log(`Detected sites: ${parseResult.detectedSites.join(', ')}`);
    const savedReports = [];
    const siteYearMonths = new Set();
    for (const rep of parseResult.reports) {
        // If MuaraPahu W47 weekly budget is 0, set standard weekly budget (34,100 ton/day * 7 days = 238,700)
        let weeklyBudget = rep.produksi.weeklyBudget;
        if (rep.jobSite === 'MuaraPahu' && rep.weekNumber === 47 && weeklyBudget === 0) {
            weeklyBudget = 238700;
        }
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
                budgetProduksi: weeklyBudget,
                realisasiProduksi: rep.produksi.weeklyRealisasi,
                mtdBudgetProduksi: rep.produksi.rawBudget,
                mtdRealisasiProduksi: rep.produksi.rawRealisasi,
                ytdBudgetProduksi: rep.produksi.ytdBudget,
                ytdRealisasiProduksi: rep.produksi.ytdRealisasi,
                status: 'Final',
            },
            create: {
                jobSite: rep.jobSite,
                periodName: rep.periodName,
                startDate: new Date(rep.startDate),
                endDate: new Date(rep.endDate),
                year: rep.year,
                weekNumber: rep.weekNumber,
                budgetProduksi: weeklyBudget,
                realisasiProduksi: rep.produksi.weeklyRealisasi,
                mtdBudgetProduksi: rep.produksi.rawBudget,
                mtdRealisasiProduksi: rep.produksi.rawRealisasi,
                ytdBudgetProduksi: rep.produksi.ytdBudget,
                ytdRealisasiProduksi: rep.produksi.ytdRealisasi,
                status: 'Final',
            },
        });
        // Recreate items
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
            site: saved.jobSite,
            week: saved.weekNumber,
            period: saved.periodName,
            prodReal: saved.realisasiProduksi,
            prodBudget: saved.budgetProduksi,
            itemsCount: itemsToCreate.length,
        });
        let m = rep.month;
        if (!m && rep.periodName) {
            const lower = rep.periodName.toLowerCase();
            if (lower.includes('nov'))
                m = 11;
            else if (lower.includes('okt') || lower.includes('oct'))
                m = 10;
            else if (lower.includes('sep'))
                m = 9;
            else if (lower.includes('ags') || lower.includes('aug'))
                m = 8;
        }
        siteYearMonths.add(`${rep.jobSite}_${rep.year}_${m || 11}`);
    }
    console.log(`Successfully upserted ${savedReports.length} weekly reports into WeeklyReport & WeeklyReportItem.`);
    // Synchronize Month in PLSummaryOps
    console.log('Synchronizing PLSummaryOps for all imported months...');
    for (const sym of Array.from(siteYearMonths)) {
        const [site, yr, m] = sym.split('_');
        try {
            await (0, syncSummary_1.syncSummaryForMonth)(site, parseInt(yr, 10), parseInt(m, 10));
            console.log(`  Synced PLSummaryOps for Site ${site} Month ${m}/${yr}`);
        }
        catch (e) {
            console.warn(`  Warning syncing PLSummaryOps for ${site} ${m}/${yr}: ${e.message}`);
        }
    }
    // ==========================================
    // PART 2: UPDATE GL DATA
    // ==========================================
    console.log('\n--- [2/2] Processing GL Data (GL 1-26 November 2026.xlsx) ---');
    if (!fs_1.default.existsSync(glPath)) {
        throw new Error(`File GL tidak ditemukan di: ${glPath}`);
    }
    const glBuffer = fs_1.default.readFileSync(glPath);
    const parsedGL = (0, glParser_1.parseGLExcel)(glBuffer, path_1.default.basename(glPath));
    console.log(`GL File Parsed: "${parsedGL.fileName}"`);
    console.log(`Period Name: "${parsedGL.periodName}", Year: ${parsedGL.year}, Month: ${parsedGL.month}`);
    console.log(`Total Debet: Rp ${parsedGL.totalDebet.toLocaleString('id-ID')}`);
    console.log(`Total Transactions: ${parsedGL.totalTransactions.toLocaleString('id-ID')}`);
    console.log(`Total Expense Summaries: ${parsedGL.summaries.length}`);
    // Transaction for GL save
    const savedPeriod = await prisma_1.prisma.$transaction(async (tx) => {
        // Check if existing record exists for this year, month, and periodName
        const existing = await tx.gLPeriod.findFirst({
            where: {
                year: parsedGL.year,
                month: parsedGL.month,
                periodName: parsedGL.periodName,
            },
        });
        if (existing) {
            console.log(`Found existing GL period ${existing.id} ("${existing.periodName}"), removing to replace with fresh upload...`);
            await tx.gLPeriod.delete({ where: { id: existing.id } });
        }
        // 1. Create GLPeriod
        const period = await tx.gLPeriod.create({
            data: {
                fileName: parsedGL.fileName,
                periodName: parsedGL.periodName,
                year: parsedGL.year,
                month: parsedGL.month,
                startDate: parsedGL.startDate ? new Date(parsedGL.startDate) : null,
                endDate: parsedGL.endDate ? new Date(parsedGL.endDate) : null,
                totalDebet: parsedGL.totalDebet,
                totalTransactions: parsedGL.totalTransactions,
            },
        });
        // 2. Batch insert summaries
        if (parsedGL.summaries.length > 0) {
            await tx.gLExpenseSummary.createMany({
                data: parsedGL.summaries.map((s) => ({
                    periodId: period.id,
                    accountCode: s.accountCode,
                    accountName: s.accountName,
                    hofAmount: s.hofAmount,
                    mphAmount: s.mphAmount,
                    snyAmount: s.snyAmount,
                    grandTotal: s.grandTotal,
                })),
            });
        }
        // 3. Batch insert transactions in chunks of 1,500
        const CHUNK_SIZE = 1500;
        for (let i = 0; i < parsedGL.transactions.length; i += CHUNK_SIZE) {
            const chunk = parsedGL.transactions.slice(i, i + CHUNK_SIZE);
            await tx.gLTransaction.createMany({
                data: chunk.map((t) => ({
                    periodId: period.id,
                    date: t.date,
                    regNo: t.regNo,
                    controlNo: t.controlNo,
                    accountCode: t.accountCode,
                    accountName: t.accountName,
                    accountGroup: t.accountGroup,
                    currency: t.currency,
                    costCenter: t.costCenter,
                    debet: t.debet,
                    credit: t.credit,
                    saldo: t.saldo,
                    projectArea: t.projectArea,
                    materialCode: t.materialCode,
                    specification: t.specification,
                    qty: t.qty,
                    supplierName: t.supplierName,
                    remark: t.remark,
                })),
            });
            console.log(`  Inserted transactions ${i + 1} to ${Math.min(i + CHUNK_SIZE, parsedGL.transactions.length)}`);
        }
        return period;
    }, {
        maxWait: 20000,
        timeout: 180000, // 3 minutes timeout for 6655 records
    });
    console.log(`\nGL Period successfully saved with ID: ${savedPeriod.id}`);
    // ==========================================
    // VERIFICATION
    // ==========================================
    console.log('\n--- VERIFICATION ---');
    const w47Reports = await prisma_1.prisma.weeklyReport.findMany({
        where: { weekNumber: 47, year: 2026 },
        include: { _count: { select: { items: true } } },
    });
    console.log('Week 47 Reports in DB:');
    w47Reports.forEach((r) => {
        console.log(`  Site: ${r.jobSite}, Week: W${r.weekNumber}, Period: "${r.periodName}", Realisasi: ${r.realisasiProduksi.toLocaleString('id-ID')} Ton, Budget: ${r.budgetProduksi.toLocaleString('id-ID')} Ton, Items: ${r._count.items}`);
    });
    const latestGL = await prisma_1.prisma.gLPeriod.findUnique({
        where: { id: savedPeriod.id },
        include: {
            _count: { select: { transactions: true, summaries: true } },
        },
    });
    console.log('\nLatest GL Period in DB:');
    console.log(`  Period: ${latestGL?.periodName}, File: ${latestGL?.fileName}, Transactions in DB: ${latestGL?._count.transactions}, Summaries: ${latestGL?._count.summaries}`);
    console.log('\n========================================================');
    console.log('ALL UPDATES COMPLETED SUCCESSFULLY!');
    console.log('========================================================');
}
main()
    .catch((e) => {
    console.error('Update failed with error:', e);
    process.exit(1);
})
    .finally(() => prisma_1.prisma.$disconnect());
