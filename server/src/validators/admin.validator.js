import { body, param } from "express-validator";
import { COIN_GRANT_REASONS } from "../modules/admin/admin.constants.js";

export const toggleUserBlockRules = [
  param("id").isMongoId().withMessage("Invalid user ID"),
];

export const adminCreditCoinsRules = [
  param("id").isMongoId().withMessage("Invalid user ID"),
  body("amount")
    .isInt({ min: 1 }).withMessage("Amount must be a positive integer"),
  body("reasonType")
    .isIn(Object.keys(COIN_GRANT_REASONS)).withMessage("Select a valid reason"),
  body("note")
    .optional({ values: "falsy" })
    .trim()
    .isLength({ max: 200 }).withMessage("Note must be under 200 characters"),
];

export const createAnnouncementRules = [
  body("title")
    .trim()
    .notEmpty().withMessage("Title is required")
    .isLength({ max: 200 }).withMessage("Title must be under 200 characters"),
  body("body")
    .trim()
    .notEmpty().withMessage("Body is required")
    .isLength({ max: 5000 }).withMessage("Body must be under 5000 characters"),
  body("type")
    .optional()
    .isIn(["info", "warning", "update", "maintenance"]).withMessage("Invalid announcement type"),
];

export const reviewVerificationRules = [
  param("id").isMongoId().withMessage("Invalid verification ID"),
  body("status")
    .isIn(["approved", "rejected", "VERIFIED", "REJECTED"]).withMessage("Status must be VERIFIED or REJECTED"),
  body("rejectionReason")
    .if((value, { req }) => req.body.status === "rejected" || req.body.status === "REJECTED")
    .trim()
    .notEmpty().withMessage("Rejection reason is required when rejecting"),
];
