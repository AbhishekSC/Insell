import { body, param } from "express-validator";

// Field names must match offer.controller.js and both clients, which send
// `price` (not `amount`) for offers and counters.
export const createOfferRules = [
  param("postId").isMongoId().withMessage("Invalid post ID"),
  body("price")
    .isNumeric().withMessage("Offer price must be a number")
    .custom((v) => Number(v) > 0).withMessage("Offer price must be positive"),
  body("message")
    .optional({ values: "null" })
    .isString()
    .isLength({ max: 500 }).withMessage("Message must be under 500 characters"),
];

export const respondToOfferRules = [
  param("offerId").isMongoId().withMessage("Invalid offer ID"),
  body("action")
    .isIn(["accept", "counter", "decline"]).withMessage("Action must be accept, counter, or decline"),
  body("price")
    .if(body("action").equals("counter"))
    .isNumeric().withMessage("Counter price must be a number")
    .custom((v) => Number(v) > 0).withMessage("Counter price must be positive"),
];
