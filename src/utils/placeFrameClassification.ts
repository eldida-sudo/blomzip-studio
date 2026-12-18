import type { ImageRecord, PlaceFrameAssessment } from "../models/blomzip";
import { isPlaceMatchEligible } from "./externalClassification";

export const DETAIL_REVIEW_VERSION = 1;
export const DETAIL_IMAGE_LABEL = "Detail image";

/** A visual classification independent of a curator's Place Detail assignment. */
export function isVisualDetail(record: ImageRecord | undefined): boolean {
  if (!record || record.externalClassification || record.overviewClassification) return false;

  const detail = record.detailAssessment;
  if (detail?.version === DETAIL_REVIEW_VERSION) {
    return detail.classification === "detail" && detail.confidence >= 0.8;
  }

  const framing = record.placeFrameAssessment;
  return framing?.frameType === "close-up" && framing.confidence >= 0.8;
}

/** Saves new framing evidence and marks sufficiently clear overviews in the archive. */
export function applyPlaceFrameAssessment(
  record: ImageRecord,
  assessment: PlaceFrameAssessment,
  analyzedAt: string,
  markOverview = true,
): ImageRecord {
  const visiblePlaces = new Set(assessment.secondaryVisiblePlaceIds ?? []);
  if (assessment.primaryPlaceId) visiblePlaces.add(assessment.primaryPlaceId);

  const clearOverview = assessment.frameType === "courtyard-overview" && assessment.confidence >= 0.8;
  const broadMultiZoneFrame = visiblePlaces.size >= 4 &&
    (assessment.frameType === "multiple-places" || assessment.frameType === "focused-place") &&
    assessment.confidence >= 0.85;

  if (markOverview && !record.overviewAutoMarkDismissed && isPlaceMatchEligible(record) && (clearOverview || broadMultiZoneFrame)) {
    return {
      ...record,
      placeFrameAssessment: assessment,
      overviewClassification: { classifiedAt: analyzedAt, source: "ai" },
    };
  }

  return { ...record, placeFrameAssessment: assessment };
}
