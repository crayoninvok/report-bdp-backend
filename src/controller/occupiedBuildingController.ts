import { Request, Response } from "express";
import { prisma } from "../lib/prisma";

function normalizeSite(site?: string): string | undefined {
  if (!site || site === "ALL") return undefined;
  const s = String(site).replace(/[\s_-]+/g, "").toUpperCase();
  if (s.includes("MUARA") || s.includes("PAHU") || s === "MP") return "MuaraPahu";
  if (s.includes("SENYIUR") || s === "SN" || s === "SY") return "Senyiur";
  return undefined;
}

// ======================= OCCUPIED ROOMS =======================

export const getOccupiedRooms = async (req: Request, res: Response) => {
  try {
    const { site } = req.query;
    const where: any = {};
    const normSite = normalizeSite(site as string | undefined);
    if (normSite) where.jobSite = normSite;

    const rooms = await (prisma as any).occupiedRoom.findMany({
      where,
      orderBy: [{ noKamar: "asc" }, { noBed: "asc" }, { createdAt: "desc" }],
    });
    res.json({ success: true, data: rooms });
  } catch (err: any) {
    console.error("getOccupiedRooms error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to fetch occupied rooms" });
  }
};

export const createOccupiedRoom = async (req: Request, res: Response) => {
  try {
    const d = req.body || {};
    const jobSite = d.jobSite === "Senyiur" ? "Senyiur" : "MuaraPahu";
    const readinessRoom = d.readinessRoom === "Not Ready" ? "Not Ready" : "Ready";
    const statusKamar = d.statusKamar === "Tidak Terisi" ? "Tidak Terisi" : "Terisi";

    const created = await (prisma as any).occupiedRoom.create({
      data: {
        jobSite,
        noKamar: d.noKamar || "-",
        noBed: d.noBed || "-",
        blokTipe: d.blokTipe || "Staff",
        kapasitas: Number(d.kapasitas) || 2,
        namaKaryawan: d.namaKaryawan || null,
        nrp: d.nrp || null,
        departemenJabatan: d.departemenJabatan || null,
        statusKaryawan: d.statusKaryawan || (statusKamar === "Terisi" ? "Onsite" : "Kosong"),
        tglCheckIn: d.tglCheckIn || null,
        rencanaCutiOut: d.rencanaCutiOut || null,
        statusKamar,
        readinessRoom,
        remarkRoom: d.remarkRoom || null,
      },
    });

    // If marked Not Ready with a remark, also log into PICA Room automatically
    if (readinessRoom === "Not Ready" && d.remarkRoom && String(d.remarkRoom).trim()) {
      await (prisma as any).occupiedRoomPica.create({
        data: {
          jobSite,
          noKamar: d.noKamar || "-",
          issue: String(d.remarkRoom).trim(),
          activity: null,
          tanggalDilaksanakan: null,
          picture: null,
          status: "Open",
        },
      });
    }

    res.status(201).json({ success: true, data: created });
  } catch (err: any) {
    console.error("createOccupiedRoom error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to create occupied room" });
  }
};

export const updateOccupiedRoom = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const d = req.body || {};
    const payload: any = {};
    const fields = [
      "jobSite",
      "noKamar",
      "noBed",
      "blokTipe",
      "kapasitas",
      "namaKaryawan",
      "nrp",
      "departemenJabatan",
      "statusKaryawan",
      "tglCheckIn",
      "rencanaCutiOut",
      "statusKamar",
      "readinessRoom",
      "remarkRoom",
    ];
    for (const f of fields) {
      if (d[f] !== undefined) {
        payload[f] = f === "kapasitas" ? Number(d[f]) || 2 : d[f] === "" ? null : d[f];
      }
    }

    const updated = await (prisma as any).occupiedRoom.update({
      where: { id: String(id) },
      data: payload,
    });
    res.json({ success: true, data: updated });
  } catch (err: any) {
    console.error("updateOccupiedRoom error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to update occupied room" });
  }
};

export const deleteOccupiedRoom = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    await (prisma as any).occupiedRoom.delete({ where: { id: String(id) } });
    res.json({ success: true, message: "Room deleted" });
  } catch (err: any) {
    console.error("deleteOccupiedRoom error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to delete occupied room" });
  }
};

// ======================= PICA ROOM =======================

export const getRoomPicas = async (req: Request, res: Response) => {
  try {
    const { site } = req.query;
    const where: any = {};
    const normSite = normalizeSite(site as string | undefined);
    if (normSite) where.jobSite = normSite;

    const picas = await (prisma as any).occupiedRoomPica.findMany({
      where,
      orderBy: [{ status: "desc" }, { createdAt: "desc" }],
    });
    res.json({ success: true, data: picas });
  } catch (err: any) {
    console.error("getRoomPicas error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to fetch PICA rooms" });
  }
};

export const createRoomPica = async (req: Request, res: Response) => {
  try {
    const d = req.body || {};
    const jobSite = d.jobSite === "Senyiur" ? "Senyiur" : "MuaraPahu";
    const created = await (prisma as any).occupiedRoomPica.create({
      data: {
        jobSite,
        noKamar: d.noKamar || "-",
        issue: d.issue || "-",
        activity: d.activity || null,
        tanggalDilaksanakan: d.tanggalDilaksanakan || null,
        picture: d.picture || null,
        status: d.status === "Close" ? "Close" : "Open",
      },
    });
    res.status(201).json({ success: true, data: created });
  } catch (err: any) {
    console.error("createRoomPica error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to create PICA room" });
  }
};

export const updateRoomPica = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const d = req.body || {};
    const payload: any = {};
    for (const f of [
      "jobSite",
      "noKamar",
      "issue",
      "activity",
      "tanggalDilaksanakan",
      "picture",
      "status",
    ]) {
      if (d[f] !== undefined) payload[f] = d[f] === "" ? null : d[f];
    }

    const updated = await (prisma as any).occupiedRoomPica.update({
      where: { id: String(id) },
      data: payload,
    });
    res.json({ success: true, data: updated });
  } catch (err: any) {
    console.error("updateRoomPica error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to update PICA room" });
  }
};

export const deleteRoomPica = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    await (prisma as any).occupiedRoomPica.delete({ where: { id: String(id) } });
    res.json({ success: true, message: "PICA room deleted" });
  } catch (err: any) {
    console.error("deleteRoomPica error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to delete PICA room" });
  }
};

// ======================= BUILDINGS (PER JOBSITE) =======================

export const getBuildings = async (req: Request, res: Response) => {
  try {
    const { site } = req.query;
    const where: any = {};
    const normSite = normalizeSite(site as string | undefined);
    if (normSite) where.jobSite = normSite;

    const buildings = await (prisma as any).occupiedBuilding.findMany({
      where,
      orderBy: [{ namaBangunan: "asc" }],
    });
    res.json({ success: true, data: buildings });
  } catch (err: any) {
    console.error("getBuildings error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to fetch buildings" });
  }
};

export const upsertBuilding = async (req: Request, res: Response) => {
  try {
    const d = req.body || {};
    const jobSite = d.jobSite === "Senyiur" ? "Senyiur" : "MuaraPahu";
    const namaBangunan = String(d.namaBangunan || "").trim();
    if (!namaBangunan) {
      res.status(400).json({ success: false, error: "Nama bangunan wajib diisi" });
      return;
    }
    const kapasitas = Math.max(0, Number(d.kapasitas) || 0);

    const saved = await (prisma as any).occupiedBuilding.upsert({
      where: { jobSite_namaBangunan: { jobSite, namaBangunan } },
      create: { jobSite, namaBangunan, kapasitas },
      update: { kapasitas },
    });
    res.json({ success: true, data: saved });
  } catch (err: any) {
    console.error("upsertBuilding error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to save building" });
  }
};

export const deleteBuilding = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    await (prisma as any).occupiedBuilding.delete({ where: { id: String(id) } });
    res.json({ success: true, message: "Building deleted" });
  } catch (err: any) {
    console.error("deleteBuilding error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to delete building" });
  }
};
