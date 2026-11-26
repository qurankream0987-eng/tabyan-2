import { Router, type IRouter } from "express";
import diagnosticsRouter from "./diagnostics";
import googleRouter from "./google";
import healthRouter from "./health";
import storageRouter from "./storage";

const router: IRouter = Router();

router.use(diagnosticsRouter);
router.use(googleRouter);
router.use(healthRouter);
router.use(storageRouter);

export default router;
