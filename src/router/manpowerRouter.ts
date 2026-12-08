import { Router } from "express";
import {
  syncManpowerFromSheet,
  getManpowerList,
  getManpowerStats,
  getManpowerDashboard,
  getManpowerById,
} from "../controller/manpowerController";
import { getRoosterList, upsertRoosterSchedule } from "../controller/rosterController";

const router = Router();

// Sync from Google Sheet CSV
router.post("/sync", syncManpowerFromSheet);

// Stats & Aggregations
router.get("/stats", getManpowerStats);

// Full Analytics Dashboard (Executive Charts, Tables, Cross-Site Comparison)
router.get("/dashboard", getManpowerDashboard);

// Rooster Controlling
router.get("/rooster", getRoosterList);
router.put("/rooster/:employeeId", upsertRoosterSchedule);

// List with pagination and search
router.get("/", getManpowerList);

// Detail of single employee
router.get("/:id", getManpowerById);

export default router;
