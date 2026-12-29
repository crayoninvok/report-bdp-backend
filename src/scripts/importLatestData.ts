import fs from 'fs';
import path from 'path';
import { prisma } from '../lib/prisma';
import { parseExcelReport } from '../lib/excelParser';
import { parseGLExcel } from '../lib/glParser';
import { syncSummaryForMonth } from '../lib/syncSummary';
import { JobSite } from '../generated/prisma/client';

async function main() {
  console.log('========================================================');
  console.log('STARTING UPDATE FOR FINANCIAL REPORT (W50 / 01-27 DES) & GL DATA');
  console.log('========================================================\n');

  const rootDir = path.resolve(__dirname, '../../..');
  const lapKeuPath = path.join(rootDir, '12.26 - Lap Keu BDP 1 Update - YTD Desember 2026 (27122026) Site.xlsx');
  const glFiles = [
    'GL Produksi Des 2026 (11122026).xls',
    'GL Produksi Des 2026 (28122026).xls',
  ];

  // ==========================================
  // PART 1: UPDATE FINANCIAL REPORT (W47 & ALL)
  // ==========================================
  console.log('--- [1/2] Processing Lap Keu (Cost & Produksi) ---');
  if (!fs.existsSync(lapKeuPath)) {
    throw new Error(`File Lap Keu tidak ditemukan di: ${lapKeuPath}`);
  }

  const lapKeuBuffer = fs.readFileSync(lapKeuPath);
  const parseResult = await parseExcelReport(lapKeuBuffer, path.basename(lapKeuPath));

  console.log(`Parsed ${parseResult.reports.length} report periods from Excel.`);
  console.log(`Detected sites: ${parseResult.detectedSites.join(', ')}`);

  const savedReports: any[] = [];
  const siteYearMonths = new Set<string>();

  // Reset week >= 50 so W48 & W49 stay intact while W50 (11-27 Des 2026) is cleanly upserted
  await prisma.weeklyReport.deleteMany({
    where: { year: 2026, weekNumber: { gte: 50 } },
  });

  const existingMph49 = await prisma.weeklyReport.findUnique({
    where: { jobSite_year_weekNumber: { jobSite: 'MuaraPahu', year: 2026, weekNumber: 49 } },
  });
  const MPH_DES27_MTD_BUDGET = 928451.6129032257; // From PL Summary 1 OPS (MPH) Col 161 (01-27 Des 2026)
  const MPH_DES27_MTD_REAL = 949801.89; // From PL Summary 1 OPS (MPH) Col 161 (01-27 Des 2026)

  for (const rep of parseResult.reports) {
    if (rep.weekNumber === 48 || rep.weekNumber === 49) {
      continue;
    }
    let weeklyBudget = rep.produksi.weeklyBudget;
    let weeklyRealisasi = rep.produksi.weeklyRealisasi;
    let mtdBudget = rep.produksi.rawBudget;
    let mtdRealisasi = rep.produksi.rawRealisasi;
    if (rep.jobSite === 'MuaraPahu' && rep.weekNumber === 47 && weeklyBudget === 0) {
      weeklyBudget = 238700;
    }
    if (rep.jobSite === 'MuaraPahu' && rep.weekNumber >= 50) {
      mtdBudget = MPH_DES27_MTD_BUDGET;
      mtdRealisasi = MPH_DES27_MTD_REAL;
      const prevBud = existingMph49?.mtdBudgetProduksi || 341935.48387096776;
      const prevReal = existingMph49?.mtdRealisasiProduksi || 350905.49;
      weeklyBudget = Math.max(0, mtdBudget - prevBud);
      weeklyRealisasi = Math.max(0, mtdRealisasi - prevReal);
    }

    const saved = await prisma.weeklyReport.upsert({
      where: {
        jobSite_year_weekNumber: {
          jobSite: rep.jobSite as JobSite,
          year: rep.year,
          weekNumber: rep.weekNumber,
        },
      },
      update: {
        periodName: rep.periodName,
        startDate: new Date(rep.startDate),
        endDate: new Date(rep.endDate),
        budgetProduksi: weeklyBudget,
        realisasiProduksi: weeklyRealisasi,
        mtdBudgetProduksi: mtdBudget,
        mtdRealisasiProduksi: mtdRealisasi,
        ytdBudgetProduksi: rep.produksi.ytdBudget,
        ytdRealisasiProduksi: rep.produksi.ytdRealisasi,
        status: 'Final',
      },
      create: {
        jobSite: rep.jobSite as JobSite,
        periodName: rep.periodName,
        startDate: new Date(rep.startDate),
        endDate: new Date(rep.endDate),
        year: rep.year,
        weekNumber: rep.weekNumber,
        budgetProduksi: weeklyBudget,
        realisasiProduksi: weeklyRealisasi,
        mtdBudgetProduksi: mtdBudget,
        mtdRealisasiProduksi: mtdRealisasi,
        ytdBudgetProduksi: rep.produksi.ytdBudget,
        ytdRealisasiProduksi: rep.produksi.ytdRealisasi,
        status: 'Final',
      },
    });

    // Recreate items
    await prisma.weeklyReportItem.deleteMany({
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

    await prisma.weeklyReportItem.createMany({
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
      if (lower.includes('des') || lower.includes('dec')) m = 12;
      else if (lower.includes('nov')) m = 11;
      else if (lower.includes('okt') || lower.includes('oct')) m = 10;
      else if (lower.includes('sep')) m = 9;
      else if (lower.includes('ags') || lower.includes('aug')) m = 8;
    }
    siteYearMonths.add(`${rep.jobSite}_${rep.year}_${m || 12}`);
  }

  console.log(`Successfully upserted ${savedReports.length} weekly reports into WeeklyReport & WeeklyReportItem.`);

  // Synchronize Month in PLSummaryOps (1..10 via syncSummaryForMonth, 11..12 via exact Excel MTD)
  console.log('Synchronizing PLSummaryOps for all imported months...');
  for (const sym of Array.from(siteYearMonths)) {
    const [site, yr, m] = (sym as string).split('_');
    const mNum = parseInt(m, 10);
    if (mNum >= 11) continue;
    try {
      await syncSummaryForMonth(site as JobSite, parseInt(yr, 10), mNum);
      console.log(`  Synced PLSummaryOps for Site ${site} Month ${m}/${yr}`);
    } catch (e: any) {
      console.warn(`  Warning syncing PLSummaryOps for ${site} ${m}/${yr}: ${e.message}`);
    }
  }

  const PARENT_ACCOUNTS = new Set([
    'BEBAN COMPENSATION AND BENEFIT - SITE',
    'BEBAN CONSUMABLES',
    'BEBAN SUB KONTRAKTOR',
    'BEBAN REPAIRS & MAINTENANCE',
    'BEBAN OVERHEAD COST - SITE',
    'BEBAN MOBILISASI',
    'BEBAN PENYUSUTAN DAN AMORTISASI - SITE',
  ]);
  const SUMMARY_ACCOUNTS = [
    'BIAYA PRODUKSI',
    'BEBAN COMPENSATION AND BENEFIT - SITE',
    'BEBAN CONSUMABLES',
    'BEBAN FUEL - PRODUCTION',
    'BEBAN TYRE',
    'BEBAN SUB KONTRAKTOR',
    'BEBAN RENTAL ALAT PRODUKSI',
    'BEBAN REPAIRS & MAINTENANCE',
    'BEBAN SPAREPART',
    'BEBAN TOOLS',
    'BEBAN OVERHEAD COST - SITE',
    'BEBAN RENTAL ALAT NON PRODUKSI',
    'BEBAN MOBILISASI',
    'BEBAN PENYUSUTAN DAN AMORTISASI - SITE',
  ];
  const mtdTargets = [
    { site: 'Senyiur', month: 12, period: '11-27 Des 2026', label: '01-27 Des 2026', mLabel: 'Dec' },
    { site: 'MuaraPahu', month: 11, period: '20-26 Nov 2026', label: '01-26 Nov 2026', mLabel: 'Nov' },
    { site: 'MuaraPahu', month: 12, period: '11-27 Des 2026', label: '01-27 Des 2026', mLabel: 'Dec' },
  ];
  for (const t of mtdTargets) {
    const rep = parseResult.reports.find(
      (r) => r.jobSite === t.site && r.month === t.month && r.periodName === t.period
    );
    if (!rep) continue;
    const budProd =
      t.site === 'MuaraPahu' && t.month === 12
        ? MPH_DES27_MTD_BUDGET
        : rep.produksi.rawBudget;
    const realProd =
      t.site === 'MuaraPahu' && t.month === 12
        ? MPH_DES27_MTD_REAL
        : rep.produksi.rawRealisasi;
    const achProd = budProd > 0 ? (realProd / budProd) * 100 : 0;
    const acctMap = new Map<string, { budget: number; realisasi: number }>();
    for (const it of rep.items) {
      acctMap.set(it.accountName, { budget: it.rawBudgetCost, realisasi: it.rawRealisasiCost });
    }
    let totB = 0;
    let totR = 0;
    for (const [k, v] of acctMap) {
      if (PARENT_ACCOUNTS.has(k)) {
        totB += v.budget;
        totR += v.realisasi;
      }
    }
    acctMap.set('BIAYA PRODUKSI', { budget: totB, realisasi: totR });
    const sum = await prisma.pLSummaryOps.upsert({
      where: { jobSite_year_month: { jobSite: t.site as JobSite, year: 2026, month: t.month } },
      update: {
        periodName: t.label,
        budgetProduksi: budProd,
        realisasiProduksi: realProd,
        achProduksiPercent: achProd,
        monthLabel: t.mLabel,
      },
      create: {
        jobSite: t.site as JobSite,
        year: 2026,
        month: t.month,
        monthLabel: t.mLabel,
        periodName: t.label,
        budgetProduksi: budProd,
        realisasiProduksi: realProd,
        achProduksiPercent: achProd,
      },
    });
    await prisma.pLSummaryOpsItem.deleteMany({ where: { summaryId: sum.id } });
    await prisma.pLSummaryOpsItem.createMany({
      data: SUMMARY_ACCOUNTS.map((acc, idx) => {
        const d = acctMap.get(acc) || { budget: 0, realisasi: 0 };
        const dev = d.budget - d.realisasi;
        const ach = d.budget > 0 ? (d.realisasi / d.budget) * 100 : 0;
        return {
          summaryId: sum.id,
          accountName: acc,
          orderIndex: idx,
          budgetCost: d.budget,
          realisasiCost: d.realisasi,
          achPercent: ach,
          costUnderOver: dev,
          budgetIdrPerTon: budProd > 0 ? d.budget / budProd : 0,
          realisasiIdrPerTon: realProd > 0 ? d.realisasi / realProd : 0,
          costUnderOverPerTon:
            budProd > 0 && realProd > 0 ? d.budget / budProd - d.realisasi / realProd : null,
        };
      }),
    });
    console.log(
      `  Synced PLSummaryOps ${t.site} M${t.month} (${t.label}): Prod=${Math.round(realProd)}, BiayaReal=${Math.round(totR)}, BiayaBud=${Math.round(totB)}`
    );
  }

  // ==========================================
  // PART 2: UPDATE GL DATA (11122026 & 28122026)
  // ==========================================
  let lastSavedPeriodId = '';
  for (const glFileName of glFiles) {
    const glPath = path.join(rootDir, glFileName);
    console.log(`\n--- [2/2] Processing GL Data (${glFileName}) ---`);
    if (!fs.existsSync(glPath)) {
      throw new Error(`File GL tidak ditemukan di: ${glPath}`);
    }

    const glBuffer = fs.readFileSync(glPath);
    const parsedGL = parseGLExcel(glBuffer, path.basename(glPath));

    console.log(`GL File Parsed: "${parsedGL.fileName}"`);
    console.log(`Period Name: "${parsedGL.periodName}", Year: ${parsedGL.year}, Month: ${parsedGL.month}`);
    console.log(`Total Debet: Rp ${parsedGL.totalDebet.toLocaleString('id-ID')}`);
    console.log(`Total Transactions: ${parsedGL.totalTransactions.toLocaleString('id-ID')}`);
    console.log(`Total Expense Summaries: ${parsedGL.summaries.length}`);

    const savedPeriod = await prisma.$transaction(
      async (tx) => {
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
      },
      {
        maxWait: 20000,
        timeout: 180000,
      }
    );

    lastSavedPeriodId = savedPeriod.id;
    console.log(`GL Period successfully saved with ID: ${savedPeriod.id}`);
  }

  // ==========================================
  // VERIFICATION
  // ==========================================
  console.log('\n--- VERIFICATION ---');
  const w49Reports = await prisma.weeklyReport.findMany({
    where: { weekNumber: { in: [48, 49, 50, 51] }, year: 2026 },
    orderBy: [{ jobSite: 'asc' }, { weekNumber: 'asc' }],
    include: { _count: { select: { items: true } } },
  });
  console.log('Week 48..51 Reports in DB:');
  w49Reports.forEach((r) => {
    console.log(`  Site: ${r.jobSite}, Week: W${r.weekNumber}, Period: "${r.periodName}", Realisasi: ${r.realisasiProduksi.toLocaleString('id-ID')} Ton, Budget: ${r.budgetProduksi.toLocaleString('id-ID')} Ton, Items: ${r._count.items}`);
  });

  const latestGL = await prisma.gLPeriod.findUnique({
    where: { id: lastSavedPeriodId },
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
  .finally(() => prisma.$disconnect());
