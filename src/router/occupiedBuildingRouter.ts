import { Router } from "express";
import {
  getOccupiedRooms,
  createOccupiedRoom,
  updateOccupiedRoom,
  deleteOccupiedRoom,
  getRoomPicas,
  createRoomPica,
  updateRoomPica,
  deleteRoomPica,
  getBuildings,
  upsertBuilding,
  deleteBuilding,
} from "../controller/occupiedBuildingController";

const router = Router();

router.get("/rooms", getOccupiedRooms);
router.post("/rooms", createOccupiedRoom);
router.put("/rooms/:id", updateOccupiedRoom);
router.delete("/rooms/:id", deleteOccupiedRoom);

router.get("/pica", getRoomPicas);
router.post("/pica", createRoomPica);
router.put("/pica/:id", updateRoomPica);
router.delete("/pica/:id", deleteRoomPica);

router.get("/buildings", getBuildings);
router.post("/buildings", upsertBuilding);
router.delete("/buildings/:id", deleteBuilding);

export default router;
