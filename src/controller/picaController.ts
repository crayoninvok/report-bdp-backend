import { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { JobSite } from "../generated/prisma/client";

export const picaController = {
  /**
   * GET /api/plant/pica
   * Fetches PICA action items with optional filtering and summary counts.
   */
  getPicaList: async (req: Request, res: Response) => {
    try {
      const { site, date, componentGroup, status, search } = req.query;

      const where: any = {};

      if (site && site !== "all") {
        where.jobSite = site as JobSite;
      }

      if (date) {
        where.date = String(date);
      }

      if (componentGroup && componentGroup !== "All") {
        where.componentGroup = String(componentGroup);
      }

      if (status && status !== "All") {
        where.status = String(status);
      }

      if (search && String(search).trim() !== "") {
        const q = String(search).trim();
        where.OR = [
          { componentGroup: { contains: q, mode: "insensitive" } },
          { component: { contains: q, mode: "insensitive" } },
          { problem: { contains: q, mode: "insensitive" } },
          { rootCauseAnalysis: { contains: q, mode: "insensitive" } },
          { immediateAction: { contains: q, mode: "insensitive" } },
          { correctivePreventive: { contains: q, mode: "insensitive" } },
          { responsiblePerson: { contains: q, mode: "insensitive" } },
        ];
      }

      const list = await prisma.plantPicaAction.findMany({
        where,
        orderBy: [
          { componentGroup: "asc" },
          { date: "desc" },
          { createdAt: "desc" },
        ],
      });

      let openCount = 0; // Not Started / Open
      let inProgressCount = 0;
      let closedCount = 0; // Completed / Closed

      for (const item of list) {
        const s = (item.status || "").toLowerCase();
        if (s === "completed" || s === "closed" || s === "close") {
          closedCount++;
        } else if (s === "in progress") {
          inProgressCount++;
        } else {
          openCount++;
        }
      }

      return res.json({
        success: true,
        data: list,
        summary: {
          total: list.length,
          open: openCount,
          inProgress: inProgressCount,
          closed: closedCount,
        },
      });
    } catch (err: any) {
      console.error("Error getPicaList:", err);
      return res.status(500).json({
        success: false,
        message: err.message || "Gagal memuat data PICA.",
      });
    }
  },

  /**
   * POST /api/plant/pica
   * Creates a new PICA action item.
   */
  createPicaAction: async (req: Request, res: Response) => {
    try {
      const {
        jobSite = "MuaraPahu",
        date,
        componentGroup = "Engine",
        component,
        problem,
        rootCauseAnalysis,
        immediateAction,
        correctivePreventive,
        responsiblePerson,
        targetDate,
        status = "Not Started",
        notes,
      } = req.body;

      if (!date) {
        return res.status(400).json({ success: false, message: "Tanggal PICA wajib diisi." });
      }
      if (!componentGroup) {
        return res.status(400).json({ success: false, message: "Grup komponen wajib dipilih." });
      }
      if (!problem || String(problem).trim() === "") {
        return res.status(400).json({ success: false, message: "Problem / Deskripsi Masalah wajib diisi." });
      }

      const resolvedComp =
        component && String(component).trim() !== ""
          ? String(component).trim()
          : String(componentGroup).trim();

      const created = await prisma.plantPicaAction.create({
        data: {
          jobSite: (jobSite as JobSite) || JobSite.MuaraPahu,
          date: String(date).trim(),
          componentGroup: String(componentGroup).trim(),
          component: resolvedComp,
          problem: String(problem).trim(),
          rootCauseAnalysis: rootCauseAnalysis ? String(rootCauseAnalysis).trim() : null,
          immediateAction: immediateAction ? String(immediateAction).trim() : null,
          correctivePreventive: correctivePreventive ? String(correctivePreventive).trim() : null,
          responsiblePerson: responsiblePerson ? String(responsiblePerson).trim() : null,
          targetDate: targetDate ? String(targetDate).trim() : null,
          status: status ? String(status).trim() : "Not Started",
          notes: notes ? String(notes).trim() : null,
        },
      });

      return res.status(201).json({
        success: true,
        message: `Data PICA komponen ${created.component} berhasil disimpan.`,
        data: created,
      });
    } catch (err: any) {
      console.error("Error createPicaAction:", err);
      return res.status(500).json({
        success: false,
        message: err.message || "Gagal menyimpan data PICA.",
      });
    }
  },

  /**
   * PUT /api/plant/pica/:id
   * Updates an existing PICA action item.
   */
  updatePicaAction: async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const existing = await prisma.plantPicaAction.findUnique({ where: { id } });

      if (!existing) {
        return res.status(404).json({ success: false, message: "Data PICA tidak ditemukan." });
      }

      const {
        jobSite,
        date,
        componentGroup,
        component,
        problem,
        rootCauseAnalysis,
        immediateAction,
        correctivePreventive,
        responsiblePerson,
        targetDate,
        status,
        notes,
      } = req.body;

      const updateData: any = {};
      if (jobSite !== undefined) updateData.jobSite = jobSite as JobSite;
      if (date !== undefined) updateData.date = String(date).trim();
      if (componentGroup !== undefined) updateData.componentGroup = String(componentGroup).trim();
      if (component !== undefined) updateData.component = String(component).trim();
      if (problem !== undefined) updateData.problem = String(problem).trim();
      if (rootCauseAnalysis !== undefined)
        updateData.rootCauseAnalysis = rootCauseAnalysis ? String(rootCauseAnalysis).trim() : null;
      if (immediateAction !== undefined)
        updateData.immediateAction = immediateAction ? String(immediateAction).trim() : null;
      if (correctivePreventive !== undefined)
        updateData.correctivePreventive = correctivePreventive ? String(correctivePreventive).trim() : null;
      if (responsiblePerson !== undefined)
        updateData.responsiblePerson = responsiblePerson ? String(responsiblePerson).trim() : null;
      if (targetDate !== undefined) updateData.targetDate = targetDate ? String(targetDate).trim() : null;
      if (status !== undefined) updateData.status = String(status).trim();
      if (notes !== undefined) updateData.notes = notes ? String(notes).trim() : null;

      const updated = await prisma.plantPicaAction.update({
        where: { id },
        data: updateData,
      });

      return res.json({
        success: true,
        message: `Data PICA ${updated.component} berhasil diperbarui.`,
        data: updated,
      });
    } catch (err: any) {
      console.error("Error updatePicaAction:", err);
      return res.status(500).json({
        success: false,
        message: err.message || "Gagal memperbarui data PICA.",
      });
    }
  },

  /**
   * DELETE /api/plant/pica/:id
   * Deletes a PICA action item.
   */
  deletePicaAction: async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const existing = await prisma.plantPicaAction.findUnique({ where: { id } });

      if (!existing) {
        return res.status(404).json({ success: false, message: "Data PICA tidak ditemukan." });
      }

      await prisma.plantPicaAction.delete({ where: { id } });

      return res.json({
        success: true,
        message: `Data PICA ${existing.component} berhasil dihapus.`,
      });
    } catch (err: any) {
      console.error("Error deletePicaAction:", err);
      return res.status(500).json({
        success: false,
        message: err.message || "Gagal menghapus data PICA.",
      });
    }
  },
};
