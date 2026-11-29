import { describe, expect, it } from "vitest";
import { validationResult } from "express-validator";
import { createOfferRules, respondToOfferRules } from "../src/validators/offer.validator.js";

const POST_ID = "64b7f0c2a1b2c3d4e5f60718";

async function run(rules, { params = {}, body = {} }) {
  const req = { params, body, query: {}, headers: {}, cookies: {} };
  for (const rule of rules) await rule.run(req);
  return validationResult(req).array().map((e) => e.path);
}

// Regression: the rules checked `amount`/`counterAmount` while the
// controller and both clients use `price`, so every offer failed with
// "Request validation failed".
describe("offer validator", () => {
  it("accepts the payload web and mobile actually send", async () => {
    expect(await run(createOfferRules, { params: { postId: POST_ID }, body: { price: 38000, message: "", requestId: "x" } })).toEqual([]);
    expect(await run(createOfferRules, { params: { postId: POST_ID }, body: { price: 38000, message: null } })).toEqual([]);
  });

  it("rejects missing or non-positive prices", async () => {
    expect(await run(createOfferRules, { params: { postId: POST_ID }, body: {} })).toContain("price");
    expect(await run(createOfferRules, { params: { postId: POST_ID }, body: { price: 0 } })).toContain("price");
  });

  it("validates counters on price and leaves accept/decline alone", async () => {
    const params = { offerId: POST_ID };
    expect(await run(respondToOfferRules, { params, body: { action: "counter", price: 36000 } })).toEqual([]);
    expect(await run(respondToOfferRules, { params, body: { action: "counter" } })).toContain("price");
    expect(await run(respondToOfferRules, { params, body: { action: "accept" } })).toEqual([]);
    expect(await run(respondToOfferRules, { params, body: { action: "decline", message: "no" } })).toEqual([]);
  });
});
