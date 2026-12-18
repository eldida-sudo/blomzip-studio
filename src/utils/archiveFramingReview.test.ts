import { describe, expect, it } from "vitest";
import type { Entry, ImageRecord, PlaceFrameAssessment, Visit } from "../models/blomzip";
import { planArchiveFramingReview } from "./archiveFramingReview";
import { clearRecordOverview } from "./courtyardOverview";

const now = "2026-12-18T18:00:00.000Z";
const overview: PlaceFrameAssessment = { frameType: "courtyard-overview", confidence: 0.9, reason: "Several areas are visible." };
const detail: PlaceFrameAssessment = { frameType: "close-up", confidence: 0.9, reason: "The petals fill the frame." };

function photo(id: string, extra: Partial<ImageRecord> = {}): ImageRecord {
  return { id, filename: id + ".jpg", sourcePath: id + ".jpg", format: "jpg", fileSize: 24, thumbnailUrl: "blob:photo", ...extra };
}

function visit(records: ImageRecord[], entries: Entry[] = []): Visit {
  return { id: "archive", placeId: "courtyard", date: now, imageCount: records.length, entries, imageRecords: records };
}

describe("archive framing review", () => {
  it("reuses framing stored on the record or in an older entry and identifies missing image data", () => {
    const plan = planArchiveFramingReview(visit([
      photo("overview", { placeFrameAssessment: overview }),
      photo("legacy-detail"),
      photo("classified", { placeFrameAssessment: detail }),
      photo("check"),
      photo("missing", { thumbnailUrl: "data:image/svg+xml,placeholder" }),
      photo("external", { externalClassification: { classifiedAt: now } }),
      photo("known-place", { placeId: "raised-bed", placeFrameAssessment: overview }),
    ], [{
      id: "entry", imageRecordId: "legacy-detail", visitId: "archive", status: "new", notes: "",
      tags: [], observations: [], createdAt: now, updatedAt: now,
      visualAnalysis: { signals: [], placeFrameAssessment: detail, provider: "test", generatedAt: now, analysisVersion: 1 },
    }]), now);

    expect([...plan.reused.keys()]).toEqual(["overview", "legacy-detail"]);
    expect(plan.reused.get("overview")?.overviewClassification?.source).toBe("ai");
    expect(plan.reused.get("legacy-detail")?.placeFrameAssessment).toBe(detail);
    expect(plan.needsAnalysis).toEqual(["check"]);
    expect(plan.missingImages).toBe(1);
  });

  it("does not restore a dismissed overview and is safe to run again", () => {
    const before = visit([photo("restore", { placeFrameAssessment: overview }), photo("dismiss", {
      placeFrameAssessment: overview,
      overviewClassification: { classifiedAt: now, source: "ai" },
    })]);
    const cleared = clearRecordOverview(before, "dismiss");
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;

    const first = planArchiveFramingReview(cleared.visit, now);
    expect([...first.reused.keys()]).toEqual(["restore"]);
    const applied = visit(cleared.visit.imageRecords!.map((record) => first.reused.get(record.id) ?? record));

    expect(planArchiveFramingReview(applied, now).reused.size).toBe(0);
    expect(planArchiveFramingReview(applied, now).needsAnalysis).toEqual([]);
  });
});
