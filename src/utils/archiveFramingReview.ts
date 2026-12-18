import type { ImageRecord, Visit } from "../models/blomzip";
import { applyPlaceFrameAssessment, isVisualDetail } from "./placeFrameClassification";
import { hasRuntimeImageData } from "./placeTraining";

export const ARCHIVE_FRAMING_BATCH_SIZE = 10;

export function isArchiveFramingReviewCandidate(record: ImageRecord): boolean {
  return !record.externalClassification && !record.overviewClassification && !record.placeDetailClassification;
}

/** Reuses the saved framing for an archive pass and identifies records that still need a model call. */
export function planArchiveFramingReview(visit: Visit | null, reviewedAt: string) {
  const savedAssessments = new Map(visit?.entries.flatMap((entry) => {
    const framing = entry.visualAnalysis?.placeFrameAssessment;
    return framing ? [[entry.imageRecordId, framing] as const] : [];
  }));
  const reused = new Map<string, ImageRecord>();
  const needsAnalysis: string[] = [];
  let missingImages = 0;

  for (const record of visit?.imageRecords ?? []) {
    if (!isArchiveFramingReviewCandidate(record)) continue;

    const framing = record.placeFrameAssessment ?? savedAssessments.get(record.id);
    if (framing) {
      const updated = applyPlaceFrameAssessment(record, framing, reviewedAt);
      if (updated.placeFrameAssessment !== record.placeFrameAssessment ||
          updated.overviewClassification !== record.overviewClassification) {
        reused.set(record.id, updated);
      }
    } else if (!isVisualDetail(record)) {
      if (hasRuntimeImageData(record)) {
        needsAnalysis.push(record.id);
      } else {
        missingImages += 1;
      }
    }
  }

  return { reused, needsAnalysis, missingImages };
}
