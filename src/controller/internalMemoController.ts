import { Request, Response, NextFunction } from "express";
import { prisma } from "../lib/prisma";
import { generateNextSeqNumber } from "./sheController";

const ALLOWED_INTERNAL_MEMO_EMAILS = new Set([
  "dzaky.athariqf@bataramining.com",
  "dellafajar@bataramining.com",
]);

export function requireInternalMemoAccess(req: Request, res: Response, next: NextFunction) {
  const email = String(req.headers["x-user-email"] || "")
    .trim()
    .toLowerCase();
  if (!email || !ALLOWED_INTERNAL_MEMO_EMAILS.has(email)) {
    res.status(403).json({
      success: false,
      error: "Akses ditolak: menu Internal Memo hanya tersedia untuk akun yang berwenang.",
    });
    return;
  }
  next();
}

export const getInternalMemos = async (req: Request, res: Response) => {
  try {
    const { status, kategori, search } = req.query;
    const where: any = {};
    if (status && status !== "ALL") where.status = String(status);
    if (kategori && kategori !== "ALL") where.kategori = String(kategori);

    if (search) {
      const q = String(search).trim();
      if (q) {
        where.OR = [
          { memoNumber: { contains: q, mode: "insensitive" } },
          { perihal: { contains: q, mode: "insensitive" } },
          { kepada: { contains: q, mode: "insensitive" } },
          { dari: { contains: q, mode: "insensitive" } },
          { isiMemo: { contains: q, mode: "insensitive" } },
        ];
      }
    }

    const items = await (prisma as any).internalMemo.findMany({
      where,
      orderBy: [{ tanggal: "desc" }, { createdAt: "desc" }],
    });
    res.json({ success: true, data: items });
  } catch (err: any) {
    console.error("getInternalMemos error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to fetch internal memos" });
  }
};

export const createInternalMemo = async (req: Request, res: Response) => {
  try {
    const d = req.body || {};
    const tanggal = d.tanggal || new Date().toISOString().slice(0, 10);
    const yearMatch = String(tanggal).match(/^(\d{4})/);
    const year = yearMatch ? yearMatch[1] : String(new Date().getFullYear());

    let memoNumber = d.memoNumber ? String(d.memoNumber).trim() : "";
    if (!memoNumber) {
      // Auto-generate INT-IM.00XX-YYYY (scanning existing numbers for that year)
      const existing = await (prisma as any).internalMemo.findMany({
        where: { memoNumber: { endsWith: `-${year}` } },
        select: { memoNumber: true },
      });
      let maxSeq = 0;
      for (const row of existing) {
        const m = String(row.memoNumber || "").match(/INT-IM\.(\d+)-\d{4}$/i);
        if (m) {
          const n = parseInt(m[1], 10);
          if (!Number.isNaN(n) && n > maxSeq) maxSeq = n;
        }
      }
      memoNumber = `INT-IM.${String(maxSeq + 1).padStart(4, "0")}-${year}`;
    }

    const userEmail = String(req.headers["x-user-email"] || "")
      .trim()
      .toLowerCase();

    const created = await (prisma as any).internalMemo.create({
      data: {
        memoNumber,
        tanggal,
        effectiveDate: d.effectiveDate || null,
        jobSite: d.jobSite || "ALL",
        perihal: d.perihal || "-",
        kepada: d.kepada || "-",
        dari: d.dari || "Manajemen PT Batara Dharma Persada",
        kategori: d.kategori || "Umum",
        prioritas: d.prioritas || "Normal",
        isiMemo: d.isiMemo || "-",
        lampiranUrl: d.lampiranUrl || null,
        status: d.status || "Terbit",
        createdByEmail: userEmail || d.createdByEmail || null,
      },
    });
    res.status(201).json({ success: true, data: created });
  } catch (err: any) {
    console.error("createInternalMemo error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to create internal memo" });
  }
};

export const updateInternalMemo = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const d = req.body || {};
    const payload: any = {};
    for (const f of [
      "memoNumber",
      "tanggal",
      "effectiveDate",
      "jobSite",
      "perihal",
      "kepada",
      "dari",
      "kategori",
      "prioritas",
      "isiMemo",
      "lampiranUrl",
      "status",
    ]) {
      if (d[f] !== undefined) {
        payload[f] = d[f] === "" ? null : d[f];
      }
    }

    const updated = await (prisma as any).internalMemo.update({
      where: { id: String(id) },
      data: payload,
    });
    res.json({ success: true, data: updated });
  } catch (err: any) {
    console.error("updateInternalMemo error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to update internal memo" });
  }
};

export const deleteInternalMemo = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    await (prisma as any).internalMemo.delete({ where: { id: String(id) } });
    res.json({ success: true, message: "Internal memo deleted" });
  } catch (err: any) {
    console.error("deleteInternalMemo error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to delete internal memo" });
  }
};
