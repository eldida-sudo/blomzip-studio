import { describe, expect, it } from "vitest";
import type { ImageRecord, PlaceFrameAssessment } from "../models/blomzip";
import { isAutomaticPlaceMatchEligible } from "./externalClassification";
import { applyPlaceFrameAssessment, isVisualDetail } from "./placeFrameClassification";

const analyzedAt = "2026-12-18T18:00:00.000Z";
const photograph: ImageRecord = {
  id: "p1",
  filename: "courtyard.jpg",
  format: "jpg",
  fileSize: 24,
  sourcePath: "courtyard.jpg",
};
const closeUp: PlaceFrameAssessment = { frameType: "close-up", confidence: 0.9, reason: "A flower fills the frame." };
const overview: PlaceFrameAssessment = {
  frameType: "courtyard-overview",
  confidence: 0.9,
  reason: "The view shows the layout of the courtyard.",
};

describe("automatic visual labels", () => {
  it("labels a detail without assigning a place or removing visible place clues", () => {
    const detail = applyPlaceFrameAssessment(photograph, closeUp, analyzedAt);
    expect(isVisualDetail(detail)).toBe(true);
    expect(detail).not.toHaveProperty("placeId");
    expect(detail).not.toHaveProperty("placeDetailClassification");
    expect(isAutomaticPlaceMatchEligible(detail)).toBe(false);

    const withClue = applyPlaceFrameAssessment(photograph, { ...closeUp, secondaryVisiblePlaceIds: ["rock-garden"] }, analyzedAt);
    expect(isVisualDetail(withClue)).toBe(true);
    expect(isAutomaticPlaceMatchEligible(withClue)).toBe(true);
    expect(isVisualDetail(applyPlaceFrameAssessment(photograph, { ...closeUp, confidence: 0.7 }, analyzedAt))).toBe(false);
  });

  it("marks a clear overview even when the analysis omits secondary places", () => {
    const result = applyPlaceFrameAssessment(photograph, overview, analyzedAt);
    expect(result.overviewClassification).toEqual({ classifiedAt: analyzedAt, source: "ai" });
    expect(result).not.toHaveProperty("placeId");
    expect(isAutomaticPlaceMatchEligible(result)).toBe(false);
    expect(applyPlaceFrameAssessment(photograph, { ...overview, confidence: 0.7 }, analyzedAt)).not.toHaveProperty("overviewClassification");
  });

  it("preserves assigned places, curator labels and detail-only review", () => {
    const assigned = { ...photograph, placeId: "rock-garden" };
    expect(applyPlaceFrameAssessment(assigned, overview, analyzedAt)).toMatchObject({ placeId: "rock-garden" });
    expect(applyPlaceFrameAssessment(assigned, overview, analyzedAt)).not.toHaveProperty("overviewClassification");
    const curator = { classifiedAt: analyzedAt, source: "curator" as const, visiblePlaceIds: ["rock-garden"] };
    expect(applyPlaceFrameAssessment({ ...photograph, overviewClassification: curator }, overview, analyzedAt).overviewClassification).toBe(curator);
    expect(applyPlaceFrameAssessment(photograph, overview, analyzedAt, false)).not.toHaveProperty("overviewClassification");
  });
});
