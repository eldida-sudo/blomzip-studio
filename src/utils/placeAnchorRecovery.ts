import type { ImageRecord, PlaceTrainingState, PlaceVisualAnchor, Visit } from "../models/blomzip";
import { createAnalysisImage, imageUrlToBlob } from "./analysisImage";
import { isExternalRecord } from "./externalClassification";
import { isOverviewRecord } from "./courtyardOverview";
import { isPlaceDetailRecord } from "./placeDetail";
import { getAnchorImages, putAnchorImage } from "./placeAnchorStore";

export const ANCHOR_IMAGES_RESTORED_EVENT = "blomzip-anchor-images-restored";

function recoverySource(anchor: PlaceVisualAnchor, records: ImageRecord[]): ImageRecord | undefined {
  const candidates = anchor.sourceImageRecordId
    ? records.filter((record) => record.id === anchor.sourceImageRecordId)
    : records.filter((record) => record.filename === anchor.filename);
  if (candidates.length !== 1) return undefined;

  const record = candidates[0];
  return record.placeId === anchor.placeId && record.thumbnailUrl &&
    !isExternalRecord(record) && !isOverviewRecord(record) && !isPlaceDetailRecord(record)
    ? record : undefined;
}

/** Recreate missing anchor bytes from the original archive photo, preserving the existing anchor ID and review history. */
export async function restoreMissingAnchorImagesFromArchive(visit: Visit, training: PlaceTrainingState) {
  const anchors = Object.values(training.anchorsByPlaceId).flat();
  const records = visit.imageRecords ?? [];
  const existing = await getAnchorImages(anchors.map((anchor) => anchor.id));
  const result = { restoredById: 0, restoredByFilename: 0, unavailable: 0, failed: 0 };

  for (const anchor of anchors) {
    if (existing.has(anchor.id)) continue;
    const record = recoverySource(anchor, records);
    if (!record?.thumbnailUrl) {
      result.unavailable++;
      continue;
    }
    try {
      const image = await createAnalysisImage(await imageUrlToBlob(record.thumbnailUrl));
      // Older uploaded anchors do not store an archive ID; require a unique
      // same-name, same-place image with matching decoded aspect ratio.
      if (!anchor.sourceImageRecordId) {
        if (!anchor.width || !anchor.height ||
          Math.abs((image.width / image.height) / (anchor.width / anchor.height) - 1) > 0.02) {
          result.unavailable++;
          continue;
        }
      }
      // Respect any image recovered elsewhere while this file was decoding.
      if ((await getAnchorImages([anchor.id])).has(anchor.id)) continue;
      await putAnchorImage({
        anchorId: anchor.id,
        placeId: anchor.placeId,
        blob: image.blob,
        mimeType: "image/jpeg",
        width: image.width,
        height: image.height,
      });
      if (anchor.sourceImageRecordId) result.restoredById++;
      else result.restoredByFilename++;
    } catch {
      result.failed++;
    }
  }

  return result;
}
