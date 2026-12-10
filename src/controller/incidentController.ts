import { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { generateNextSeqNumber } from "./sheController";

function normalizeSiteFilter(site?: string): string | undefined {
  if (!site || site === "ALL") return undefined;
  const s = String(site).replace(/[\s_-]+/g, "").toUpperCase();
  if (s.includes("MUARA") || s.includes("PAHU") || s === "MP") return "MuaraPahu";
  if (s.includes("SENYIUR") || s === "SN" || s === "SY") return "Senyiur";
  return undefined;
}

export const getIncidents = async (req: Request, res: Response) => {
  try {
    const { site, status, kategori, search } = req.query;
    const where: any = {};

    const normalizedSite = normalizeSiteFilter(site as string | undefined);
    if (normalizedSite) where.jobSite = normalizedSite;
    if (status && status !== "ALL") where.status = String(status);
    if (kategori && kategori !== "ALL") where.kategoriInsiden = String(kategori);

    if (search) {
      const q = String(search).trim();
      if (q) {
        where.OR = [
          { incidentNumber: { contains: q, mode: "insensitive" } },
          { judulInsiden: { contains: q, mode: "insensitive" } },
          { lokasiKejadian: { contains: q, mode: "insensitive" } },
          { namaPelapor: { contains: q, mode: "insensitive" } },
          { korbanTerlibat: { contains: q, mode: "insensitive" } },
          { unitTerlibat: { contains: q, mode: "insensitive" } },
        ];
      }
    }

    const items = await (prisma as any).incidentReport.findMany({
      where,
      orderBy: [{ tanggalKejadian: "desc" }, { createdAt: "desc" }],
    });

    res.json({ success: true, data: items });
  } catch (err: any) {
    console.error("getIncidents error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to fetch incident reports" });
  }
};

export const createIncident = async (req: Request, res: Response) => {
  try {
    const data = req.body || {};
    const jobSite =
      data.jobSite === "Senyiur" || data.project === "SENYIUR" ? "Senyiur" : "MuaraPahu";
    const sitePrefix = jobSite === "MuaraPahu" ? "MP" : "SY";
    const year = new Date().getFullYear();

    const prefix = `INC-${sitePrefix}-${year}-`;
    const incidentNumber =
      data.incidentNumber ||
      (await generateNextSeqNumber((prisma as any).incidentReport, "incidentNumber", prefix));

    const status = data.status || "OPEN";
    const tanggalSelesai =
      status === "CLOSE"
        ? data.tanggalSelesai || new Date().toISOString().slice(0, 10)
        : data.tanggalSelesai || null;

    const created = await (prisma as any).incidentReport.create({
      data: {
        incidentNumber,
        jobSite,
        tanggalKejadian: data.tanggalKejadian || new Date().toISOString().slice(0, 10),
        waktuKejadian: data.waktuKejadian || null,
        shift: data.shift || null,
        lokasiKejadian: data.lokasiKejadian || "-",
        detailLokasi: data.detailLokasi || null,
        kategoriInsiden: data.kategoriInsiden || "Near Miss",
        tingkatKeparahan: data.tingkatKeparahan || "Ringan",
        judulInsiden: data.judulInsiden || "Laporan Insiden",
        kronologiKejadian: data.kronologiKejadian || "-",
        korbanTerlibat: data.korbanTerlibat || null,
        unitTerlibat: data.unitTerlibat || null,
        departemenTerkait: data.departemenTerkait || null,
        namaPelapor: data.namaPelapor || "Karyawan",
        nrpPelapor: data.nrpPelapor || null,
        akarMasalah: data.akarMasalah || null,
        penyebabLangsung: data.penyebabLangsung || null,
        penyebabTidakLangsung: data.penyebabTidakLangsung || null,
        tindakanSegera: data.tindakanSegera || null,
        tindakanPerbaikan: data.tindakanPerbaikan || null,
        picPerbaikan: data.picPerbaikan || null,
        targetSelesai: data.targetSelesai || null,
        tanggalSelesai,
        status,
        dokumentasi: data.dokumentasi || null,
        dokumentasiPerbaikan: data.dokumentasiPerbaikan || null,
        kerugianEstimasi: data.kerugianEstimasi || null,
        totalCost: Number(data.totalCost) || 0,
        hariKerjaHilang: Number(data.hariKerjaHilang) || 0,
      },
    });

    res.status(201).json({ success: true, data: created });
  } catch (err: any) {
    console.error("createIncident error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to create incident report" });
  }
};

export const updateIncident = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const data = req.body || {};

    const updatePayload: any = {};
    const fields = [
      "jobSite",
      "tanggalKejadian",
      "waktuKejadian",
      "shift",
      "lokasiKejadian",
      "detailLokasi",
      "kategoriInsiden",
      "tingkatKeparahan",
      "judulInsiden",
      "kronologiKejadian",
      "korbanTerlibat",
      "unitTerlibat",
      "departemenTerkait",
      "namaPelapor",
      "nrpPelapor",
      "akarMasalah",
      "penyebabLangsung",
      "penyebabTidakLangsung",
      "tindakanSegera",
      "tindakanPerbaikan",
      "picPerbaikan",
      "targetSelesai",
      "tanggalSelesai",
      "status",
      "dokumentasi",
      "dokumentasiPerbaikan",
      "kerugianEstimasi",
      "totalCost",
      "hariKerjaHilang",
    ];

    for (const f of fields) {
      if (data[f] !== undefined) {
        if (f === "totalCost" || f === "hariKerjaHilang") {
          updatePayload[f] = Number(data[f]) || 0;
        } else {
          updatePayload[f] = data[f] === "" ? null : data[f];
        }
      }
    }

    if (updatePayload.status === "CLOSE" && !updatePayload.tanggalSelesai) {
      updatePayload.tanggalSelesai = new Date().toISOString().slice(0, 10);
    }

    const updated = await (prisma as any).incidentReport.update({
      where: { id: String(id) },
      data: updatePayload,
    });

    res.json({ success: true, data: updated });
  } catch (err: any) {
    console.error("updateIncident error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to update incident report" });
  }
};

export const deleteIncident = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    await (prisma as any).incidentReport.delete({
      where: { id: String(id) },
    });
    res.json({ success: true, message: "Incident report deleted" });
  } catch (err: any) {
    console.error("deleteIncident error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to delete incident report" });
  }
};
