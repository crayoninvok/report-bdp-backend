import { prisma } from '../lib/prisma';
import * as XLSX from 'xlsx';
import path from 'path';

async function run() {
  console.log('=== WEEKLY REPORTS IN DB FOR MUARA PAHU (W44 - W47) ===');
  const reps = await prisma.weeklyReport.findMany({
    where: { jobSite: 'MuaraPahu', year: 2026, weekNumber: { gte: 44, lte: 47 } },
    orderBy: { weekNumber: 'asc' },
    include: {
      items: true
    }
  });

  for (const r of reps) {
    let totalBudget = 0;
    let totalReal = 0;
    const parentItems: any[] = [];
    for (const it of r.items) {
      if (it.isParent) {
        parentItems.push({ name: it.accountName, b: it.budgetCost, r: it.realisasiCost });
        totalBudget += it.budgetCost;
        totalReal += it.realisasiCost;
      }
    }
    console.log(`\nWeek ${r.weekNumber} (${r.periodName}):`);
    console.log(`  Produksi: Budget=${r.budgetProduksi.toLocaleString()} Ton, Realisasi=${r.realisasiProduksi.toLocaleString()} Ton`);
    console.log(`  MTD Produksi: Budget=${r.mtdBudgetProduksi?.toLocaleString()} Ton, Realisasi=${r.mtdRealisasiProduksi?.toLocaleString()} Ton`);
    console.log(`  Biaya Produksi Total: Budget=Rp ${totalBudget.toLocaleString('id-ID')}, Real=Rp ${totalReal.toLocaleString('id-ID')}`);
    console.log('  Parent Items:');
    parentItems.forEach(p => console.log(`    - ${p.name}: Budget=Rp ${p.b.toLocaleString('id-ID')}, Real=Rp ${p.r.toLocaleString('id-ID')}`));
  }

  console.log('\n=== EXCEL RAW VALUES IN PL Week (MPH) ===');
  const excelPath = path.resolve(__dirname, '../../../11.26 - Lap Keu BDP 1 Update - YTD November 2026 Site (27112026).xlsx');
  const wb = XLSX.readFile(excelPath);
  const ws = wb.Sheets['PL Week (MPH)'];
  
  // Find all columns in row 6 that have numbers or headers
  console.log('Row 5 & 6 headers around col 106:');
  for (let c = 100; c <= 115; c++) {
    const h5 = ws[XLSX.utils.encode_cell({r: 5, c})]?.v;
    const h6 = ws[XLSX.utils.encode_cell({r: 6, c})]?.v;
    if (h5 || h6) {
      console.log(`  Col ${c} (${XLSX.utils.encode_col(c)}): Row 5="${h5}", Row 6="${h6}"`);
    }
  }

  // Row 8 is Produksi
  console.log('\nProduksi row (row 7 in 0-indexed):');
  for (let c = 100; c <= 115; c++) {
    const val = ws[XLSX.utils.encode_cell({r: 7, c})]?.v;
    if (val !== undefined) {
      console.log(`  Col ${c} (${XLSX.utils.encode_col(c)}): ${val}`);
    }
  }

  // Row 10 to 95: Parents
  console.log('\nMajor Accounts in Col 106 (Budget) vs Col 108 (Real):');
  for (let r = 10; r <= 95; r++) {
    const name = ws[XLSX.utils.encode_cell({r, c: 5})]?.v;
    const bVal = ws[XLSX.utils.encode_cell({r, c: 106})]?.v;
    const rVal = ws[XLSX.utils.encode_cell({r, c: 108})]?.v;
    if (name && (bVal || rVal)) {
      console.log(`  Row ${r+1}: "${name}" => Budget=${bVal}, Real=${rVal}`);
    }
  }
}

run()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
