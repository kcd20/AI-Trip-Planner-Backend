import express from "express";
import { postGenerateTrip } from "../controllers/generate.controller.js";
import { postRefineTrip } from "../controllers/refine.controller.js";

const router = express.Router();

router.post("/", postGenerateTrip);
router.post("/refine", postRefineTrip);

export default router;
