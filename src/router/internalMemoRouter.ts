import { Router } from "express";
import {
  requireInternalMemoAccess,
  getInternalMemos,
  createInternalMemo,
  updateInternalMemo,
  deleteInternalMemo,
} from "../controller/internalMemoController";

const router = Router();

router.use(requireInternalMemoAccess);

router.get("/", getInternalMemos);
router.post("/", createInternalMemo);
router.put("/:id", updateInternalMemo);
router.delete("/:id", deleteInternalMemo);

export default router;
