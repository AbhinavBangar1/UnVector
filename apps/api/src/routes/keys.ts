import { Router, type NextFunction, type Request, type Response } from "express";
import {
  getSigningKeyStatus,
  rotateSigningKeyPair,
} from "../crypto/receipt-signer.js";

export const keysRouter = Router();

keysRouter.get(
  "/",
  (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(getSigningKeyStatus());
    } catch (err) {
      next(err);
    }
  }
);

keysRouter.post(
  "/rotate",
  (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(rotateSigningKeyPair());
    } catch (err) {
      next(err);
    }
  }
);
