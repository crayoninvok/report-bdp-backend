import { Router } from "express";
import {
  getHazards,
  getDashboard,
  createHazard,
  updateHazard,
  deleteHazard,
  getInspections,
  createInspection,
  updateInspection,
  deleteInspection,
  getObservations,
  createObservation,
  updateObservation,
  deleteObservation,
} from "../controller/sheController";
import { getMinePermits, upsertMinePermit } from "../controller/minePermitController";
import {
  getIncidents,
  createIncident,
  updateIncident,
  deleteIncident,
} from "../controller/incidentController";

const router = Router();

// Hazard Reports
router.get("/hazards", getHazards);
router.get("/dashboard", getDashboard);
router.post("/hazards", createHazard);
router.put("/hazards/:id", updateHazard);
router.delete("/hazards/:id", deleteHazard);

// Work Area Inspections
router.get("/inspections", getInspections);
router.post("/inspections", createInspection);
router.put("/inspections/:id", updateInspection);
router.delete("/inspections/:id", deleteInspection);

// Safety Observations
router.get("/observations", getObservations);
router.post("/observations", createObservation);
router.put("/observations/:id", updateObservation);
router.delete("/observations/:id", deleteObservation);

// Mine Permits
router.get("/mine-permits", getMinePermits);
router.put("/mine-permits/:employeeId", upsertMinePermit);

// Incident Reports
router.get("/incidents", getIncidents);
router.post("/incidents", createIncident);
router.put("/incidents/:id", updateIncident);
router.delete("/incidents/:id", deleteIncident);

export default router;
