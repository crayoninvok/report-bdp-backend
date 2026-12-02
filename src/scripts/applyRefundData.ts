import * as XLSX from "xlsx";
import * as path from "path";
import { prisma } from "../lib/prisma";
import { recalculateEmployeePlafon } from "../controller/ticketPlafonController";

function excelDateToISO(val: any): string {
  if (typeof val === "number") {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (!parsed) return "";
    return `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
  }
  if (typeof val === "string") return val.trim();
  return "";
}

function fmtRp(n: number): string {
  return n.toLocaleString("id-ID");
}

async function main() {
  console.log("=== APPLYING REFUND DATA FROM 'Refund Batara Dharma Feb - Oct.xls' ===\n");

  const filePath = path.join(__dirname, "../../../Refund Batara Dharma Feb - Oct.xls");
  const wb = XLSX.readFile(filePath);
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null });

  const affectedEmployees = new Set<string>();
  let updatedTicketsCount = 0;
  let skippedAlreadyApplied = 0;
  let totalRefundAppliedToDb = 0;
  const unmatchedRows: any[] = [];

  for (let i = 1; i < rows.length - 1; i++) {
    const row = rows[i];
    if (!row || !row[1]) continue;

    const issuedDate = excelDateToISO(row[0]);
    const cnNo = String(row[1]).trim();
    const refNo = String(row[2] || "").trim();
    const invNo = String(row[3] || "").trim();
    const paxName = String(row[4] || "").trim();
    const refundAmt = Number(row[6] || 0);
    const transferBack = excelDateToISO(row[7]);

    if (refundAmt <= 0 || !refNo) continue;

    // Split multi-booking refs (e.g. "LJM5FA01 LJM5FA03")
    const refParts = refNo.split(/\s+/).filter(Boolean);

    // Find matching tickets in DB by exact ticketNumber
    const matchedTickets = await prisma.ticketUsageHistory.findMany({
      where: {
        ticketNumber: { in: refParts },
      },
      orderBy: { createdAt: "asc" },
    });

    if (matchedTickets.length === 0) {
      unmatchedRows.push({ row: i + 1, issuedDate, cnNo, refNo, invNo, paxName, refundAmt, transferBack });
      continue;
    }

    // Handle duplicate identical rows (e.g. Yuyul Ramadhan 2139024937 has 4 identical rows for 1 ticket)
    let targets = matchedTickets;
    if (refParts.length === 1 && matchedTickets.length > 1) {
      const alreadyHasThisCn = matchedTickets.some((t) => (t.notes || "").includes(cnNo));
      if (alreadyHasThisCn) {
        skippedAlreadyApplied++;
        continue;
      }
      // Apply CN refund to only the first matching ticket row
      targets = [matchedTickets[0]];
    }

    // Distribute refund across target tickets
    // If combined booking (e.g. LJM5FA01 & LJM5FA03 -> 2 targets), split proportionally by original ticketCost
    const totalOriginalCost = targets.reduce((sum, t) => sum + (Number(t.ticketCost) || 0), 0);

    for (let idx = 0; idx < targets.length; idx++) {
      const ticket = targets[idx];

      // Idempotency check
      if ((ticket.notes || "").includes(cnNo)) {
        skippedAlreadyApplied++;
        continue;
      }

      const originalCost = Number(ticket.ticketCost) || 0;
      let portionRefund = refundAmt;
      if (targets.length > 1) {
        if (idx === targets.length - 1) {
          // Last ticket absorbs rounding remainder
          const prevAllocated = targets.slice(0, idx).reduce((s, prevT) => {
            const pCost = Number(prevT.ticketCost) || 0;
            return s + (totalOriginalCost > 0 ? Math.round((refundAmt * pCost) / totalOriginalCost) : Math.round(refundAmt / targets.length));
          }, 0);
          portionRefund = refundAmt - prevAllocated;
        } else {
          portionRefund = totalOriginalCost > 0
            ? Math.round((refundAmt * originalCost) / totalOriginalCost)
            : Math.round(refundAmt / targets.length);
        }
      }

      const isFullOrExcess = portionRefund >= originalCost;
      const actualReturnedToTicket = Math.min(portionRefund, originalCost);
      const remainingCost = Math.max(0, originalCost - actualReturnedToTicket);

      const cleanBaseNotes = (ticket.notes || "").trim();
      const cnInfo = `CN: ${cnNo} | Inv: ${invNo} | Issued: ${issuedDate} | Transfer Back: ${transferBack}`;

      let newStatus = "Partial Refund";
      let newCost = remainingCost;
      let refundLog = "";

      if (isFullOrExcess) {
        newStatus = "Refunded";
        newCost = originalCost; // Keep original ticket value for audit; status='Refunded' excludes it from plafon & YTD
        const excessNote = portionRefund > originalCost
          ? ` (Nominal CN Excel: Rp ${fmtRp(portionRefund)}, melebihi harga tiket Rp ${fmtRp(originalCost)})`
          : "";
        refundLog = `[REFUND PENUH: Rp ${fmtRp(originalCost)} dikembalikan ke plafon pada ${transferBack || issuedDate}. ${cnInfo}${excessNote}]`;
      } else {
        newStatus = "Partial Refund";
        newCost = remainingCost;
        refundLog = `[REFUND SEBAGIAN: Rp ${fmtRp(actualReturnedToTicket)} dikembalikan ke plafon (Biaya Awal: Rp ${fmtRp(originalCost)}, Biaya Tetap Terpakai: Rp ${fmtRp(remainingCost)}) pada ${transferBack || issuedDate}. ${cnInfo}]`;
      }

      const updatedNotes = cleanBaseNotes ? `${cleanBaseNotes} | ${refundLog}` : refundLog;

      await prisma.ticketUsageHistory.update({
        where: { id: ticket.id },
        data: {
          status: newStatus,
          ticketCost: newCost,
          notes: updatedNotes,
        },
      });

      affectedEmployees.add(ticket.employeeId);
      updatedTicketsCount++;
      totalRefundAppliedToDb += actualReturnedToTicket;

      console.log(
        `[APPLIED] ${cnNo} | ${ticket.ticketNumber} (${paxName}) -> ${newStatus} | Orig: Rp ${fmtRp(originalCost)} | Refund: Rp ${fmtRp(actualReturnedToTicket)} | Net: ${newStatus === "Refunded" ? "Rp 0" : "Rp " + fmtRp(newCost)}`
      );
    }
  }

  console.log(`\nRecalculating ManpowerTicketPlafon for ${affectedEmployees.size} affected employees...`);
  for (const empId of affectedEmployees) {
    const plafon = await recalculateEmployeePlafon(empId);
    console.log(`  -> Recalculated ${empId}: used=Rp ${fmtRp(plafon.usedAmount)}, nextReset=${plafon.nextResetDate ? plafon.nextResetDate.toISOString().split("T")[0] : "null"}`);
  }

  console.log("\n=== SUMMARY ===");
  console.log(`Tickets updated in DB: ${updatedTicketsCount}`);
  console.log(`Skipped (already applied): ${skippedAlreadyApplied}`);
  console.log(`Total refund applied to DB tickets: Rp ${fmtRp(totalRefundAppliedToDb)}`);
  console.log(`Unmatched rows (${unmatchedRows.length}):`);
  for (const u of unmatchedRows) {
    console.log(`  Row ${u.row}: ${u.cnNo} | Ref=${u.refNo} | Inv=${u.invNo} | Issued=${u.issuedDate} | Pax=${u.paxName} | Amt=Rp ${fmtRp(u.refundAmt)}`);
  }
}

main()
  .catch((err) => {
    console.error("Failed to apply refund data:", err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
