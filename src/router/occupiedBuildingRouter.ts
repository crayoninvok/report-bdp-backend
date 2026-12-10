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

export default router;
