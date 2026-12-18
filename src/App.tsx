import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { initialImages, type ImageItem } from "./data/demoImages";
import { getPlaceById, listCanonicalPlaces } from "./data/canonicalPlaces";
import { EntryReview } from "./components/EntryReview";
import { LivingMapPanel } from "./components/LivingMapPanel";
import { PlaceMapReference } from "./components/PlaceMapReference";
import { PlaceTrainingPanel } from "./components/PlaceTrainingPanel";
import { bulkAssignSortingPhotos } from "./utils/placeSortingGroups";
import { PlaceSortingQueue } from "./components/PlaceSortingQueue";
import { assignSortingPhoto, returnPhotoToQueue, setPhotoAside, type SortingProposal } from "./utils/placeSorting";
import { MockObservationEngine, type ObservationEngine } from "./components/observationEngine";
import { ZipImportPanel } from "./components/ZipImportPanel";
import type {
  DraftVisit,
  DraftWorkspace,
  Entry,
  EntrySuggestionCategory,
  ImageRecord,
  PlaceTrainingState,
  PlaceFrameAssessment,
  Visit,
} from "./models/blomzip";
import {
  archiveStateHasContent,
  createArchiveStateSnapshot,
  getArchiveStateCounts,
  listSafetySnapshots,
  loadArchiveState,
  loadSafetySnapshot,
  parseArchiveBackup,
  saveArchiveState,
  saveSafetySnapshot,
  type ArchiveState,
  type SafetySnapshotSummary,
} from "./utils/archivePersistence";
import { createAnchorImageBackup, restoreAnchorImages, type AnchorImageBackupRecord } from "./utils/placeAnchorBackup";
import { ANCHOR_IMAGES_RESTORED_EVENT } from "./utils/placeAnchorRecovery";
import {
  clearRecordExternal,
  EXTERNAL_PLACE_LABEL,
  isExternalRecord,
  isAutomaticPlaceMatchEligible,
  isPlaceMatchEligible,
  markRecordExternal,
} from "./utils/externalClassification";
import {
  clearRecordOverview,
  isOverviewRecord,
  markRecordOverview,
  OVERVIEW_PLACE_LABEL,
  setOverviewVisiblePlaces,
} from "./utils/courtyardOverview";
import { applyPlaceFrameAssessment, DETAIL_IMAGE_LABEL, DETAIL_REVIEW_VERSION, isVisualDetail } from "./utils/placeFrameClassification";
import { ARCHIVE_FRAMING_BATCH_SIZE, isArchiveFramingReviewCandidate, planArchiveFramingReview } from "./utils/archiveFramingReview";
import { BulkPlaceAssignPanel } from "./components/BulkPlaceAssignPanel";
import { PlaceDetailBulkPanel } from "./components/PlaceDetailBulkPanel";
import {
  applyBulkPlaceDetail,
  clearRecordPlaceDetail,
  isPlaceDetailRecord,
  markRecordPlaceDetail,
  PLACE_DETAIL_LABEL,
  undoBulkPlaceDetail,
  type BulkPlaceDetailResult,
  type BulkPlaceDetailUndo,
} from "./utils/placeDetail";
import {
  applyBulkPlaceAssignment,
  undoBulkPlaceAssignment,
  type BulkPlaceAssignmentResult,
  type BulkPlaceAssignmentUndo,
} from "./utils/bulkPlaceAssignment";
import {
  countImagesByPlace,
  DEFAULT_CURATION_FILTERS,
  EXTERNAL_PLACE_FILTER,
  OVERVIEW_PLACE_FILTER,
  matchesCurationFilters,
  matchesPlaceFilter,
  UNASSIGNED_PLACE_FILTER,
  type CurationFilters,
} from "./utils/galleryFilters";
import {
  collectBlobThumbnailUrlsFromVisit,
  hydrateArchiveStateThumbnails,
  persistArchiveThumbnailBinaries,
} from "./utils/archiveThumbnailStore";
import {
  createDraftImportSummary,
  createDraftVisitFromState,
  loadDraftWorkspace,
  saveDraftWorkspace,
  upsertDraftVisit,
} from "./utils/draftWorkspace";
import { discoverPlacesVisionSummary } from "./utils/discoverPlacesVisionEngine";
import {
  createBatchImportOutcome,
  formatBatchImportSummary,
  mergeImportedVisit,
  type BatchImportOutcome,
} from "./utils/mergeImportedVisit";
import { createPublishReadyVisitOutput } from "./utils/publishReadyOutput";
import { isEntryPrivacyBlocked } from "./utils/privacy";
import { createThumbnailUrlForRecord } from "./utils/createThumbnailUrls";
import { parseCaptureDate } from "./utils/captureDate";
import {
  getEntryEditorialRecommendations,
  withAutomaticAnalysisSuggestions,
} from "./utils/entryRecommendations";
import { StoryDiscovery } from "./components/StoryDiscovery";
import type { StoryDiscoveryPhoto } from "./utils/storyDiscovery";
import { applyStoryRecommendations } from "./utils/storyRecommendations";
import { createVisionProvider, type VisionProvider } from "./utils/visionProvider";
import {
  approveMatch,
  createEmptyPlaceTrainingState,
  markMatchUnsure,
  reassignMatch,
  undoReview,
} from "./utils/placeTraining";
import type { VisionPlaceCandidateGroup } from "./utils/discoverPlacesVisionEngine";
import type { ZipImportSummary } from "./utils/readZipImages";
import { PreviewThumbnailButton, useImagePreview } from "./components/ImagePreviewLightbox";
import "./App.css";

declare global {
  interface Window {
    __BLOMZIP_DEBUG_THUMBNAILS__?: boolean;
  }
}

type ViewFilter = "all" | "favorites" | "hero";

type SuggestionFilter = "all" | "verified-detail" | EntrySuggestionCategory;
type GallerySortMode = "date" | "place";

type BatchImportFeedback = BatchImportOutcome;

type ReviewQueueMode = "story-first" | "needs-confirmation";

type PendingRecovery =
  | { kind: "draft"; draft: DraftVisit }
  | { kind: "archive"; state: ArchiveState; sourceLabel: string; anchorImages?: AnchorImageBackupRecord[] };

function formatRecoveryCounts(counts: ReturnType<typeof getArchiveStateCounts>): string {
  return `${counts.photographs} photographs, ${counts.entries} entries, ${counts.storySelected} Story selected, ${counts.drafts} drafts`;
}

interface InboxSuggestionItem {
  entryId: string;
  index: number;
  filename: string;
  confidence?: number;
}

interface InboxSuggestionGroup {
  key: string;
  title: string;
  items: InboxSuggestionItem[];
}

interface PlaceAssignmentResult {
  visit: Visit;
  assignedCount: number;
}

type PrimaryArchiveAction =
  | "import"
  | "review-ai"
  | "review"
  | "story"
  | "finalize"
  | "publish";

type TimelineRow =
  | {
      type: "header";
      groupKey: string;
      label: string;
    }
  | {
      type: "card";
      item: {
        image: ImageItem;
        index: number;
        entry: Entry | undefined;
        imageRecord: ImageRecord | undefined;
      };
    };

const SUGGESTION_FILTER_OPTIONS: Array<{ value: SuggestionFilter; label: string }> = [
  { value: "all", label: "All AI categories" },
  { value: "story-candidate", label: "Story recommendations" },
  { value: "hero-candidate", label: "Hero candidates" },
  { value: "favorite-candidate", label: "Favorite candidates" },
  { value: "strong-change", label: "Strong change / comparison value" },
  { value: "overview-image", label: "Overview images" },
  { value: "detail-image", label: "Detail candidates" },
  { value: "verified-detail", label: "Detail images" },
  { value: "by-place", label: "By place" },
  { value: "needs-review", label: "Needs review" },
  { value: "low-confidence", label: "Low confidence" },
  { value: "possible-duplicates", label: "Possible duplicates" },
];

function getSuggestionChipLabel(category: EntrySuggestionCategory): string {
  switch (category) {
    case "story-candidate":
      return "AI: Story";
    case "hero-candidate":
      return "AI: Hero";
    case "favorite-candidate":
      return "AI: Favorite";
    case "strong-change":
      return "AI: Change";
    case "overview-image":
      return "AI: Overview";
    case "detail-image":
      return "AI: Detail";
    case "by-place":
      return "AI: Place";
    case "needs-review":
      return "AI: Needs review";
    case "low-confidence":
      return "AI: Low confidence";
    case "possible-duplicates":
      return "AI: Duplicate";
    default:
      return "AI";
  }
}

function createDraftGalleryImage(options: {
  visit: Visit;
  entry: Entry;
  imageRecord: ImageRecord | undefined;
  importBatchFileName: string | undefined;
  index: number;
}): ImageItem {
  const { visit, entry, imageRecord, importBatchFileName, index } = options;
  const filename = imageRecord?.filename ?? `entry-${index + 1}`;
  const placeLabel = imageRecord?.placeId
    ? getPlaceById(imageRecord.placeId)?.displayName ?? "Unknown"
    : isExternalRecord(imageRecord)
      ? EXTERNAL_PLACE_LABEL
      : isOverviewRecord(imageRecord)
        ? OVERVIEW_PLACE_LABEL
        : "Unknown";

  return {
    id: index + 1,
    title: filename,
    collection: "Imported ZIP",
    date: visit.date,
    tags: [...entry.tags],
    favorite: Boolean(entry.favorite),
    hero: Boolean(entry.hero),
    notes: entry.notes,
    color: "linear-gradient(135deg, #6a7878, #d6d6c8)",
    src: createThumbnailUrlForRecord(imageRecord) ?? "",
    alt: filename,
    storyRole: entry.storySelected ? "Selected for Courtyard Story" : entry.reviewed ? "Reviewed import entry" : "Pending import entry",
    season: "Imported",
    location: placeLabel,
    mood: "",
    material: "",
    light: "",
    composition: "",
    importSource: importBatchFileName ? `ZIP import (${importBatchFileName})` : `ZIP import (${visit.id})`,
  };
}

// A single approval action must never assign a place to more than this many
// visible, individually reviewed photographs, even when the underlying
// discovery cluster contains far more members.
const MAX_PLACE_APPROVAL_BATCH_SIZE = 10;

function assignCanonicalPlaceToVisionGroup(options: {
  visit: Visit;
  group: VisionPlaceCandidateGroup;
  canonicalPlaceId: string;
}): PlaceAssignmentResult {
  const { visit, group, canonicalPlaceId } = options;
  const targetRecordIds = new Set(group.imageRecordIds);
  let assignedCount = 0;

  const nextImageRecords = (visit.imageRecords ?? []).map((record) => {
    if (!targetRecordIds.has(record.id)) {
      return record;
    }

    // Approved assignments are immutable; never overwrite an existing place id.
    // External / Inspiration photographs are never assigned a courtyard place.
    if (!isPlaceMatchEligible(record)) {
      return record;
    }

    assignedCount += 1;

    return {
      ...record,
      placeId: canonicalPlaceId,
    };
  });

  if (assignedCount === 0) {
    return {
      visit,
      assignedCount,
    };
  }

  return {
    visit: {
      ...visit,
      imageRecords: nextImageRecords,
    },
    assignedCount,
  };
}

function createGalleryImagesFromVisit(visit: Visit): ImageItem[] {
  const imageRecordsById = new Map((visit.imageRecords ?? []).map((record) => [record.id, record]));
  const importBatchesById = new Map((visit.importBatches ?? []).map((batch) => [batch.id, batch]));

  return visit.entries.map((entry, index) =>
    createDraftGalleryImage({
      visit,
      entry,
      imageRecord: imageRecordsById.get(entry.imageRecordId),
      importBatchFileName: importBatchesById.get(imageRecordsById.get(entry.imageRecordId)?.importBatchId ?? "")?.fileName,
      index,
    })
  );
}

function formatDateLabel(value: string | undefined): string {
  const parsed = parseCaptureDate(value);
  if (!parsed) {
    return "Undated";
  }

  return parsed.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatDateRange(minDate: string | undefined, maxDate: string | undefined): string {
  if (!minDate || !maxDate) {
    return "Undated";
  }

  if (minDate === maxDate) {
    return formatDateLabel(minDate);
  }

  return `${formatDateLabel(minDate)} - ${formatDateLabel(maxDate)}`;
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function applyFrameTypeSuggestion(entry: Entry, assessment: PlaceFrameAssessment): Entry {
  if (
    assessment.confidence < 0.8 ||
    !["close-up", "courtyard-overview", "multiple-places", "focused-place"].includes(assessment.frameType)
  ) {
    return entry;
  }

  const existing = entry.analysisSuggestions;
  const categories = new Set(existing?.categories ?? []);

  if (assessment.frameType === "close-up") {
    categories.add("detail-image");
    categories.delete("overview-image");
  } else {
    categories.delete("detail-image");
  }

  return {
    ...entry,
    analysisSuggestions: {
      engine: existing?.engine ?? "future-vision-engine",
      generatedAt: new Date().toISOString(),
      confidence: existing?.confidence ?? assessment.confidence,
      categories: [...categories],
      ...(existing?.possibleDuplicateEntryIds
        ? { possibleDuplicateEntryIds: existing.possibleDuplicateEntryIds }
        : {}),
      ...(existing?.recommendations ? { recommendations: existing.recommendations } : {}),
    },
  };
}

function getDateKeyFromCaptureDate(captureDate?: string): string {
  const parsed = parseCaptureDate(captureDate);
  if (!parsed) {
    return "undated";
  }

  return parsed.toISOString().slice(0, 10);
}

function getDateHeaderLabel(dateKey: string): string {
  if (dateKey === "undated") {
    return "Undated";
  }

  return formatDateLabel(dateKey);
}

function mapSuggestionCategoryLabel(category: EntrySuggestionCategory): string {
  switch (category) {
    case "story-candidate":
      return "story";
    case "hero-candidate":
      return "hero";
    case "favorite-candidate":
      return "favorite";
    case "possible-duplicates":
      return "duplicate";
    case "by-place":
      return "place";
    case "strong-change":
      return "observation";
    case "overview-image":
      return "overview";
    case "detail-image":
      return "detail";
    case "needs-review":
      return "needs review";
    case "low-confidence":
      return "low confidence";
    default:
      return "suggestion";
  }
}

function getQueuePriority(entry: Entry): number {
  const categories = entry.analysisSuggestions?.categories ?? [];

  if (categories.includes("story-candidate")) {
    return 0;
  }

  if (categories.includes("hero-candidate")) {
    return 1;
  }

  if (categories.includes("favorite-candidate")) {
    return 2;
  }

  return 3;
}

function isNormalImagePath(value: string): boolean {
  return Boolean(value) && !value.startsWith("data:") && !value.startsWith("blob:") && !value.startsWith("http://") && !value.startsWith("https://");
}

export function getGalleryCardDisplayTitle(image: ImageItem, imageRecord?: Pick<ImageRecord, "filename"> | null) {
  if (imageRecord?.filename) {
    return imageRecord.filename;
  }

  if (image.title) {
    return image.title;
  }

  const normalizedSrc = image.src?.trim();
  if (normalizedSrc && isNormalImagePath(normalizedSrc)) {
    return normalizedSrc.split("/").filter(Boolean).pop() ?? normalizedSrc;
  }

  return image.title;
}

export function resolveGalleryThumbnailSrc(
  image: ImageItem,
  imageRecord?: Pick<ImageRecord, "thumbnailUrl" | "filename"> | null
) {
  const normalizedSrc = image.src?.trim();

  if (normalizedSrc) {
    return normalizedSrc;
  }

  return createThumbnailUrlForRecord(imageRecord) ?? "";
}

function collectManagedBlobUrls(importVisit: Visit | null, workspace: DraftWorkspace): Set<string> {
  const urls = new Set<string>();

  for (const url of collectBlobThumbnailUrlsFromVisit(importVisit)) {
    urls.add(url);
  }

  for (const draft of workspace.drafts) {
    for (const url of collectBlobThumbnailUrlsFromVisit(draft.visit)) {
      urls.add(url);
    }
  }

  return urls;
}

function appThumbnailDebug(event: string, details: Record<string, unknown>) {
  if (typeof window === "undefined") {
    return;
  }

  if (!import.meta.env?.DEV || !window.__BLOMZIP_DEBUG_THUMBNAILS__) {
    return;
  }

  console.debug("[blomzip-app-thumbnails]", event, details);
}

const PLACE_MATCH_PROMPT_VERSION = 7;
const DETAIL_REVIEW_BATCH_SIZE = 10;
type DetailReviewProgress = {
  completed: number; total: number; failed: number; running: boolean;
  confirmed?: number; removed?: number; uncertain?: number;
  model?: string; inputTokens?: number; outputTokens?: number; stopped?: string;
};

interface FramingProgress {
  completed: number;
  total: number;
  failed: number;
  running: boolean;
  stopped?: string;
}

async function runImportedBatchPreflight(options: {
  visit: Visit;
  batchId?: string;
  recordIds?: string[];
  detailOnly?: boolean;
  archiveReview?: boolean;
  provider: VisionProvider;
  commitVisit: (updater: Visit | null | ((current: Visit | null) => Visit | null)) => void;
  commitTraining: (updater: (current: PlaceTrainingState) => PlaceTrainingState) => void;
  setProgress: (progress: FramingProgress | null) => void;
  setAutoRunBatchId: (batchId: string) => void;
}): Promise<void> {
  const {
    visit, batchId, recordIds, detailOnly = false, archiveReview = false,
    provider, commitVisit, commitTraining, setProgress, setAutoRunBatchId,
  } = options;
  const targetRecordIds = recordIds ? new Set(recordIds) : null;
  const targets = (visit.imageRecords ?? []).filter((record) => {
    const inScope = targetRecordIds ? targetRecordIds.has(record.id) : record.importBatchId === batchId;
    if (!inScope || !record.thumbnailUrl) return false;

    if (archiveReview) return isArchiveFramingReviewCandidate(record) && !record.placeFrameAssessment;
    if (detailOnly) {
      return !isExternalRecord(record) && !isPlaceDetailRecord(record) &&
        record.placeFrameAssessment?.detailReviewVersion !== DETAIL_REVIEW_VERSION;
    }

    return isAutomaticPlaceMatchEligible(record) &&
      record.placeFrameAssessment?.matchPromptVersion !== PLACE_MATCH_PROMPT_VERSION;
  });
  let completed = 0;
  let failed = 0;
  let stopped: string | undefined;
  const assessedRecordIds = new Set<string>();

  setProgress({ completed, total: targets.length, failed, running: targets.length > 0 });

  for (const imageRecord of targets) {
    try {
      const visualAnalysis = await provider.analyzeImage({
        imageRecordId: imageRecord.id,
        filename: imageRecord.filename,
        imageUrl: createThumbnailUrlForRecord(imageRecord),
      });
      const rawPlaceFrameAssessment = visualAnalysis.placeFrameAssessment;

      if (!rawPlaceFrameAssessment) {
        throw new Error("Vision analysis did not return a place-frame assessment.");
      }

      const placeFrameAssessment = {
        ...rawPlaceFrameAssessment,
        matchPromptVersion: PLACE_MATCH_PROMPT_VERSION,
        detailReviewVersion: DETAIL_REVIEW_VERSION,
      };

      assessedRecordIds.add(imageRecord.id);
      commitVisit((currentVisit) => {
        if (!currentVisit) {
          return currentVisit;
        }

        const currentRecord = currentVisit.imageRecords?.find((record) => record.id === imageRecord.id);
        if (
          !currentRecord ||
          (targetRecordIds ? !targetRecordIds.has(currentRecord.id) : currentRecord.importBatchId !== batchId) ||
          (archiveReview && (!isArchiveFramingReviewCandidate(currentRecord) || currentRecord.placeFrameAssessment))
        ) {
          return currentVisit;
        }

        const analyzedAt = new Date().toISOString();
        const nextVisit: Visit = {
          ...currentVisit,
          imageRecords: (currentVisit.imageRecords ?? []).map((record) =>
            record.id === imageRecord.id
              ? applyPlaceFrameAssessment(record, placeFrameAssessment, analyzedAt, !detailOnly)
              : record
          ),
          entries: archiveReview ? currentVisit.entries : currentVisit.entries.map((entry) =>
            entry.imageRecordId === imageRecord.id
              ? {
                  ...applyFrameTypeSuggestion(entry, placeFrameAssessment),
                  visualAnalysis: { ...visualAnalysis, placeFrameAssessment },
                  updatedAt: analyzedAt,
                }
              : entry
          ),
        };

        return archiveReview ? nextVisit : applyStoryRecommendations(nextVisit);
      });
    } catch (error) {
      failed += 1;
      console.error(`Photo framing review failed for ${imageRecord.filename}`, error);
      if (archiveReview && error instanceof Error && /429|no credits|insufficient.quota|credit.balance/i.test(error.message)) {
        stopped = error.message;
      }
    }

    completed += 1;
    setProgress({
      completed,
      total: targets.length,
      failed,
      running: !stopped && completed < targets.length,
      stopped,
    });
    if (stopped) break;
  }

  if (!archiveReview && !detailOnly && assessedRecordIds.size > 0) {
    commitTraining((current) => ({
      ...current,
      matchResults: current.matchResults.filter(
        (result) =>
          !assessedRecordIds.has(result.imageRecordId) ||
          result.status !== "pending" ||
          Boolean(result.review)
      ),
    }));
  }

  if (!archiveReview && !detailOnly && batchId) {
    setAutoRunBatchId(batchId);
  }
}

function App() {
  const [images, setImages] = useState<ImageItem[]>(initialImages);
  const [search, setSearch] = useState("");
  const [collectionFilter, setCollectionFilter] = useState("All");
  const [gallerySortMode, setGallerySortMode] = useState<GallerySortMode>(() => {
    try {
      return window.localStorage.getItem("blomzip-gallery-sort") === "place" ? "place" : "date";
    } catch {
      return "date";
    }
  });
  const [showBackToTop, setShowBackToTop] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem("blomzip-gallery-sort", gallerySortMode);
    } catch {
      // Sorting still works when storage is unavailable.
    }
  }, [gallerySortMode]);

  useEffect(() => {
    const update = () => setShowBackToTop(window.scrollY > 400);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  const [viewFilter, setViewFilter] = useState<ViewFilter>("all");
  const [suggestionFilter, setSuggestionFilter] = useState<SuggestionFilter>("all");
  const [archivePlaceFilter, setArchivePlaceFilter] = useState<string | null>(null);
  const [placeDetailSelecting, setPlaceDetailSelecting] = useState(false);
  const [placeDetailSelectedIds, setPlaceDetailSelectedIds] = useState<string[]>([]);
  const [bulkAssigning, setBulkAssigning] = useState(false);
  const [bulkSelectedIds, setBulkSelectedIds] = useState<string[]>([]);
  const [curationFilters, setCurationFilters] = useState<CurationFilters>(DEFAULT_CURATION_FILTERS);
  const [pendingRecovery, setPendingRecovery] = useState<PendingRecovery | null>(null);
  const [recoveryMessage, setRecoveryMessage] = useState<{ tone: "error" | "info"; text: string } | null>(null);
  const [isRecovering, setIsRecovering] = useState(false);
  const [isExportingBackup, setIsExportingBackup] = useState(false);
  const [backupExportMessage, setBackupExportMessage] = useState<string | null>(null);
  const [safetySnapshots, setSafetySnapshots] = useState<SafetySnapshotSummary[]>([]);
  const [isSelectedTimelineOpen, setIsSelectedTimelineOpen] = useState(false);
  const [isStoryDiscoveryOpen, setIsStoryDiscoveryOpen] = useState(false);
  const [selectedImage, setSelectedImage] = useState<ImageItem | null>(null);
  const { open: openImagePreview, lightbox: imagePreviewLightbox } = useImagePreview();
  const [importSummary, setImportSummary] = useState<ZipImportSummary | null>(null);
  const [importVisit, setImportVisit] = useState<Visit | null>(null);
  const [latestImportedBatchIdForVision, setLatestImportedBatchIdForVision] = useState<string | null>(null);
  const [sortingAutoRunBatchId, setSortingAutoRunBatchId] = useState<string | null>(null);
  const [activeBatchFilterId, setActiveBatchFilterId] = useState<string | null>(null);
  const [isBatchProvenanceExpanded, setIsBatchProvenanceExpanded] = useState<boolean | null>(null);
  const [lastBatchImportFeedback, setLastBatchImportFeedback] = useState<BatchImportFeedback | null>(null);
  const [draftWorkspace, setDraftWorkspace] = useState<DraftWorkspace>(() => loadDraftWorkspace());
  const [isArchiveHydrated, setIsArchiveHydrated] = useState(false);
  const [isReviewingEntries, setIsReviewingEntries] = useState(false);
  const [reviewStartIndex, setReviewStartIndex] = useState(0);
  const [activeVisionGroupId, setActiveVisionGroupId] = useState<string | null>(null);
  const [overviewObservationEngine] = useState<ObservationEngine>(() => new MockObservationEngine());
  const [visionProvider] = useState(() => createVisionProvider());
  const [batchVisionProgress, setBatchVisionProgress] = useState<FramingProgress | null>(null);
  const [archiveFramingProgress, setArchiveFramingProgress] = useState<FramingProgress | null>(null);
  const [reusedArchiveFramingCount, setReusedArchiveFramingCount] = useState<number | null>(null);
  const archiveFramingPlan = useMemo(() =>
    planArchiveFramingReview(importVisit, new Date().toISOString()), [importVisit]
  );
  const [detailReviewProgress, setDetailReviewProgress] = useState<DetailReviewProgress | null>(null);
  const [selectedPlaceByVisionGroupId, setSelectedPlaceByVisionGroupId] = useState<Record<string, string>>({});
  const [excludedImageIdsByVisionGroupId, setExcludedImageIdsByVisionGroupId] = useState<Record<string, string[]>>({});
  const [reviewBatchByVisionGroupId, setReviewBatchByVisionGroupId] = useState<Record<string, string[]>>({});
  const [placeAssignmentFeedback, setPlaceAssignmentFeedback] = useState<string | null>(null);
  const [openPlaceMapGroupId, setOpenPlaceMapGroupId] = useState<string | null>(null);
  const hasAppliedStudioImagesRef = useRef(false);
  const sidebarImportSectionRef = useRef<HTMLElement | null>(null);
  const visionSummaryRef = useRef<HTMLElement | null>(null);
  const [isDiscoveryGroupsOpen, setIsDiscoveryGroupsOpen] = useState(false);
  const selectedTimelineRef = useRef<HTMLElement | null>(null);
  const managedThumbnailObjectUrlsRef = useRef<Set<string>>(new Set());
  const latestImportVisitRef = useRef<Visit | null>(null);
  const [placeTraining, setPlaceTraining] = useState<PlaceTrainingState>(() => createEmptyPlaceTrainingState());
  const latestPlaceTrainingRef = useRef<PlaceTrainingState>(placeTraining);
  const savedDrafts = draftWorkspace.drafts;
  const hasExportableArchive = Boolean(importVisit || savedDrafts.length > 0);

  function commitImportVisit(nextOrUpdater: Visit | null | ((current: Visit | null) => Visit | null)) {
    const nextVisit = typeof nextOrUpdater === "function"
      ? nextOrUpdater(latestImportVisitRef.current)
      : nextOrUpdater;

    latestImportVisitRef.current = nextVisit;
    setImportVisit(nextVisit);
  }

  function commitPlaceTraining(updater: (current: PlaceTrainingState) => PlaceTrainingState) {
    const next = updater(latestPlaceTrainingRef.current);
    latestPlaceTrainingRef.current = next;
    setPlaceTraining(next);
  }

  function handleApprovePlaceMatch(resultId: string): string | null {
    const visit = latestImportVisitRef.current;

    if (!visit) {
      return "There is no archive to assign this photograph in.";
    }

    const outcome = approveMatch(visit, latestPlaceTrainingRef.current, resultId);

    if (!outcome.ok) {
      return outcome.error;
    }

    commitImportVisit(outcome.visit);
    commitPlaceTraining(() => outcome.state);
    return null;
  }

  function applyReviewOutcome(outcome: ReturnType<typeof reassignMatch>): string | null {
    if (!outcome.ok) {
      return outcome.error;
    }

    commitImportVisit(outcome.visit);
    commitPlaceTraining(() => outcome.state);
    return null;
  }

  function handleReassignPlaceMatch(resultId: string, targetPlaceId: string): string | null {
    const visit = latestImportVisitRef.current;

    if (!visit) {
      return "There is no archive to assign this photograph in.";
    }

    return applyReviewOutcome(reassignMatch(visit, latestPlaceTrainingRef.current, resultId, targetPlaceId));
  }

  function handleSortingAssign(proposal: SortingProposal, targetPlaceId: string): string | null {
    const visit = latestImportVisitRef.current;

    if (!visit) {
      return "There is no archive to assign this photograph in.";
    }

    return applyReviewOutcome(assignSortingPhoto(visit, latestPlaceTrainingRef.current, proposal, targetPlaceId));
  }

  function handleSortingBulkAssign(proposals: SortingProposal[], targetPlaceId: string) {
    const visit = latestImportVisitRef.current;

    if (!visit) {
      return { assigned: 0, skipped: proposals.map((proposal) => ({ imageRecordId: proposal.imageRecordId, reason: "There is no archive." })) };
    }

    const outcome = bulkAssignSortingPhotos(visit, latestPlaceTrainingRef.current, proposals, targetPlaceId);

    if (outcome.assignedIds.length > 0) {
      commitImportVisit(outcome.visit);
      commitPlaceTraining(() => outcome.state);
    }

    return { assigned: outcome.assignedIds.length, skipped: outcome.skipped };
  }

  function handleMarkPlaceMatchUnsure(resultId: string) {
    commitPlaceTraining((current) => markMatchUnsure(current, resultId));
  }

  function handleUndoPlaceReview(resultId: string): string | null {
    const visit = latestImportVisitRef.current;

    if (!visit) {
      return "There is no archive to restore this photograph in.";
    }

    return applyReviewOutcome(undoReview(visit, latestPlaceTrainingRef.current, resultId));
  }

  useEffect(() => {
    let isCancelled = false;

    void loadArchiveState().then(async (snapshot) => {
      if (isCancelled) {
        return;
      }

      if (snapshot) {
        let nextSnapshot = snapshot;

        try {
          const hydrated = await hydrateArchiveStateThumbnails(snapshot);
          if (isCancelled) {
            hydrated.objectUrls.forEach((url) => URL.revokeObjectURL(url));
            return;
          }

          hydrated.objectUrls.forEach((url) => managedThumbnailObjectUrlsRef.current.add(url));
          nextSnapshot = hydrated.value;
          appThumbnailDebug("hydrate-applied", {
            hydratedObjectUrlCount: hydrated.objectUrls.length,
            importImageRecordCount: hydrated.value.importVisit?.imageRecords?.length ?? 0,
            importThumbnailCount: hydrated.value.importVisit?.imageRecords?.filter((record) => Boolean(record.thumbnailUrl)).length ?? 0,
          });
        } catch {
          // If thumbnail hydration fails, archive metadata still loads and placeholder thumbnails are used.
          appThumbnailDebug("hydrate-failed", {
            importImageRecordCount: snapshot.importVisit?.imageRecords?.length ?? 0,
          });
        }

        commitImportVisit(nextSnapshot.importVisit);
        setDraftWorkspace(nextSnapshot.draftWorkspace);
        commitPlaceTraining(() => nextSnapshot.placeTraining);
      }

      setIsArchiveHydrated(true);
      void listSafetySnapshots().then((snapshots) => {
        if (!isCancelled) {
          setSafetySnapshots(snapshots);
        }
      });
    });

    return () => {
      isCancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isArchiveHydrated) {
      return;
    }

    saveDraftWorkspace(draftWorkspace);
  }, [draftWorkspace, isArchiveHydrated]);

  useEffect(() => {
    if (!isArchiveHydrated) {
      return;
    }

    void persistArchiveThumbnailBinaries({ importVisit, draftWorkspace }).catch(() => {
      // Archive metadata persistence still works when thumbnail binary storage is unavailable.
    });
  }, [draftWorkspace.drafts, importVisit?.imageRecords, isArchiveHydrated]);

  useEffect(() => {
    if (!isArchiveHydrated) {
      return;
    }

    if (!hasExportableArchive) {
      return;
    }

    appThumbnailDebug("metadata-save", {
      importImageRecordCount: importVisit?.imageRecords?.length ?? 0,
      importThumbnailCount: importVisit?.imageRecords?.filter((record) => Boolean(record.thumbnailUrl)).length ?? 0,
    });

    void saveArchiveState(createArchiveStateSnapshot({ importVisit, draftWorkspace, placeTraining }));
  }, [draftWorkspace, hasExportableArchive, importVisit, isArchiveHydrated, placeTraining]);

  useEffect(() => {
    const activeUrls = collectManagedBlobUrls(importVisit, draftWorkspace);

    managedThumbnailObjectUrlsRef.current.forEach((url) => {
      if (activeUrls.has(url)) {
        return;
      }

      URL.revokeObjectURL(url);
      managedThumbnailObjectUrlsRef.current.delete(url);
    });
  }, [draftWorkspace, importVisit]);

  useEffect(() => {
    return () => {
      managedThumbnailObjectUrlsRef.current.forEach((url) => {
        URL.revokeObjectURL(url);
      });

      managedThumbnailObjectUrlsRef.current.clear();
    };
  }, []);

  function handleImportEntryUpdated(updatedEntry: Entry) {
    commitImportVisit((currentVisit) => {
      if (!currentVisit) {
        return currentVisit;
      }

      const analysis = updatedEntry.visualAnalysis;
      const previous = currentVisit.entries.find((entry) => entry.id === updatedEntry.id);
      const newFraming = analysis !== previous?.visualAnalysis ? analysis?.placeFrameAssessment : undefined;
      const framing = newFraming && {
        ...newFraming,
        matchPromptVersion: PLACE_MATCH_PROMPT_VERSION,
        detailReviewVersion: DETAIL_REVIEW_VERSION,
      };
      return {
        ...currentVisit,
        status: currentVisit.status === "Finalized" ? "Finalized" : "Review in progress",
        imageRecords: framing
          ? (currentVisit.imageRecords ?? []).map((record) =>
              record.id === updatedEntry.imageRecordId
                ? applyPlaceFrameAssessment(record, framing, updatedEntry.updatedAt)
                : record
            )
          : currentVisit.imageRecords,
        entries: currentVisit.entries.map((entry) => {
          if (entry.id !== updatedEntry.id) return entry;
          return framing ? applyFrameTypeSuggestion(updatedEntry, framing) : updatedEntry;
        }),
      };
    });
  }

  function handleEntryReviewExternalClassificationChanged(imageRecordId: string, external: boolean) {
    commitImportVisit((currentVisit) => {
      if (!currentVisit) {
        return currentVisit;
      }

      const outcome = external
        ? markRecordExternal(currentVisit, imageRecordId)
        : clearRecordExternal(currentVisit, imageRecordId);

      return outcome.ok ? outcome.visit : currentVisit;
    });
  }

  function handleEntryReviewPlaceDetailChanged(imageRecordId: string, placeId: string | null) {
    commitImportVisit((currentVisit) => {
      if (!currentVisit) {
        return currentVisit;
      }

      const outcome = placeId
        ? markRecordPlaceDetail(currentVisit, imageRecordId, placeId)
        : clearRecordPlaceDetail(currentVisit, imageRecordId);

      return outcome.ok ? outcome.visit : currentVisit;
    });
  }

  function handleBulkApplyPlaceDetail(imageRecordIds: string[], placeId: string): BulkPlaceDetailResult {
    const visit = latestImportVisitRef.current;

    if (!visit) {
      return { ok: false, error: "There is no archive to classify photographs in." };
    }

    const outcome = applyBulkPlaceDetail(visit, imageRecordIds, placeId);

    if (outcome.ok && outcome.appliedCount > 0) {
      commitImportVisit(outcome.visit);
    }

    return outcome;
  }

  function handleBulkApplyPlaceAssignment(imageRecordIds: string[], placeId: string): BulkPlaceAssignmentResult {
    const visit = latestImportVisitRef.current;

    if (!visit) {
      return { ok: false, error: "There is no archive to assign photographs in." };
    }

    const outcome = applyBulkPlaceAssignment(visit, imageRecordIds, placeId);

    if (outcome.ok && outcome.plan.applicableIds.length > 0) {
      commitImportVisit(outcome.visit);
    }

    return outcome;
  }

  function handleBulkUndoPlaceAssignment(undo: BulkPlaceAssignmentUndo) {
    const visit = latestImportVisitRef.current;

    if (!visit) {
      return { restoredCount: 0, skippedCount: undo.entries.length };
    }

    const outcome = undoBulkPlaceAssignment(visit, undo);

    if (outcome.restoredCount > 0) {
      commitImportVisit(outcome.visit);
    }

    return { restoredCount: outcome.restoredCount, skippedCount: outcome.skippedCount };
  }

  function handlePlaceDetailSelectingChange(active: boolean) {
    setPlaceDetailSelecting(active);
    if (active) {
      setBulkAssigning(false);
      setBulkSelectedIds([]);
    }
  }

  function handleBulkAssigningChange(active: boolean) {
    setBulkAssigning(active);
    if (active) {
      setPlaceDetailSelecting(false);
      setPlaceDetailSelectedIds([]);
    }
  }

  function handleBulkUndoPlaceDetail(undo: BulkPlaceDetailUndo) {
    const visit = latestImportVisitRef.current;

    if (!visit) {
      return { restoredCount: 0, skippedCount: undo.entries.length };
    }

    const outcome = undoBulkPlaceDetail(visit, undo);

    if (outcome.restoredCount > 0) {
      commitImportVisit(outcome.visit);
    }

    return { restoredCount: outcome.restoredCount, skippedCount: outcome.skippedCount };
  }

  function handleEntryReviewOverviewChanged(imageRecordId: string, overview: boolean) {
    commitImportVisit((currentVisit) => {
      if (!currentVisit) {
        return currentVisit;
      }

      const outcome = overview
        ? markRecordOverview(currentVisit, imageRecordId)
        : clearRecordOverview(currentVisit, imageRecordId);

      return outcome.ok ? outcome.visit : currentVisit;
    });
  }

  function handleEntryReviewOverviewPlacesChanged(imageRecordId: string, placeIds: string[]) {
    commitImportVisit((currentVisit) => {
      if (!currentVisit) {
        return currentVisit;
      }

      const outcome = setOverviewVisiblePlaces(currentVisit, imageRecordId, placeIds);

      return outcome.ok ? outcome.visit : currentVisit;
    });
  }

  function handleEntryReviewImageRecordPlaceChanged(imageRecordId: string, placeId: string | null) {
    commitImportVisit((currentVisit) => {
      if (!currentVisit) {
        return currentVisit;
      }

      return {
        ...currentVisit,
        imageRecords: (currentVisit.imageRecords ?? []).map((record) => {
          if (record.id !== imageRecordId) {
            return record;
          }

          if (placeId !== null && (isExternalRecord(record) || isOverviewRecord(record))) {
            return record;
          }

          if (placeId === null && isPlaceDetailRecord(record)) {
            return record;
          }

          if (placeId === null) {
            const { placeId: _removedPlaceId, ...recordWithoutPlace } = record;
            return recordWithoutPlace;
          }

          return { ...record, placeId };
        }),
      };
    });
  }

  function handleStorySelectionFromOverview(index: number) {
    commitImportVisit((currentVisit) => {
      if (!currentVisit) {
        return currentVisit;
      }

      const targetEntry = currentVisit.entries[index];
      if (!targetEntry) {
        return currentVisit;
      }

      const storySelected = !targetEntry.storySelected;

      return {
        ...currentVisit,
        status: currentVisit.status === "Finalized" ? currentVisit.status : "Review in progress",
        entries: currentVisit.entries.map((entryItem, entryIndex) =>
          entryIndex === index
            ? {
                ...entryItem,
                storySelected,
                updatedAt: new Date().toISOString(),
              }
            : entryItem
        ),
      };
    });
  }

  function handleVisitFinalized(finalizedVisit: Visit) {
    commitImportVisit(finalizedVisit);
    setIsReviewingEntries(false);
  }

  function handleSaveDraft() {
    if (!importVisit) {
      return;
    }

    const draftImages = createGalleryImagesFromVisit(importVisit);

    const draftVisit = createDraftVisitFromState({
      visit: {
        ...importVisit,
        status: importVisit.status === "Finalized" ? "Finalized" : "Review in progress",
      },
      studioImages: draftImages,
    });

    setDraftWorkspace((currentWorkspace) => upsertDraftVisit(currentWorkspace, draftVisit));
  }

  function getCurrentArchiveState(): ArchiveState {
    return createArchiveStateSnapshot({
      importVisit: latestImportVisitRef.current,
      draftWorkspace,
      placeTraining: latestPlaceTrainingRef.current,
    });
  }

  function resetSessionStateForReplacedArchive() {
    setImportSummary(null);
    setLatestImportedBatchIdForVision(null);
    setBatchVisionProgress(null);
    setLastBatchImportFeedback(null);
    setPlaceAssignmentFeedback(null);
    setExcludedImageIdsByVisionGroupId({});
    setReviewBatchByVisionGroupId({});
    setIsReviewingEntries(false);
    setSelectedImage(null);
    setReviewStartIndex(0);
  }

  function requestLoadDraft(draftVisit: DraftVisit) {
    setRecoveryMessage(null);

    // With no current archive there is nothing a draft could overwrite.
    if (!latestImportVisitRef.current) {
      handleLoadDraft(draftVisit);
      return;
    }

    setPendingRecovery({ kind: "draft", draft: draftVisit });
  }

  async function requestRestoreArchive(
    result: ReturnType<typeof parseArchiveBackup>,
    sourceLabel: string
  ) {
    if (!result.ok) {
      setPendingRecovery(null);
      setRecoveryMessage({ tone: "error", text: `${result.error} Nothing was changed.` });
      return;
    }

    setRecoveryMessage(null);
    setPendingRecovery({ kind: "archive", state: result.state, sourceLabel, anchorImages: result.anchorImages });
  }

  async function handleBackupFileSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const file = input.files?.[0];
    input.value = "";

    if (!file) {
      return;
    }

    let text: string;
    try {
      text = await file.text();
    } catch {
      setPendingRecovery(null);
      setRecoveryMessage({ tone: "error", text: "The selected file could not be read. Nothing was changed." });
      return;
    }

    await requestRestoreArchive(parseArchiveBackup(text), file.name);
  }

  async function handleRestoreSafetySnapshot(snapshot: SafetySnapshotSummary) {
    const result = await loadSafetySnapshot(snapshot.id);
    await requestRestoreArchive(result, `safety snapshot from ${new Date(snapshot.createdAt).toLocaleString()}`);
  }

  function handleDownloadSafetySnapshot(snapshot: SafetySnapshotSummary) {
    void loadSafetySnapshot(snapshot.id).then((result) => {
      if (!result.ok) {
        setRecoveryMessage({ tone: "error", text: result.error });
        return;
      }

      const blob = new Blob([JSON.stringify(result.state, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");

      link.href = url;
      link.download = `blomzip-safety-snapshot-${snapshot.createdAt.replace(/[:.]/g, "-")}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    });
  }

  async function applyRestoredArchiveState(state: ArchiveState) {
    let nextState = state;

    try {
      const hydrated = await hydrateArchiveStateThumbnails(state);
      hydrated.objectUrls.forEach((url) => managedThumbnailObjectUrlsRef.current.add(url));
      nextState = hydrated.value;
    } catch {
      // Placeholders are shown when stored thumbnails are unavailable.
    }

    resetSessionStateForReplacedArchive();
    commitImportVisit(nextState.importVisit);
    setDraftWorkspace(nextState.draftWorkspace);
    commitPlaceTraining(() => nextState.placeTraining);
  }

  async function handleConfirmRecovery() {
    if (!pendingRecovery || isRecovering) {
      return;
    }

    setIsRecovering(true);
    setRecoveryMessage(null);

    const currentState = getCurrentArchiveState();
    const reason = pendingRecovery.kind === "draft"
      ? `Before loading draft "${pendingRecovery.draft.label}"`
      : `Before restoring ${pendingRecovery.sourceLabel}`;

    try {
      if (archiveStateHasContent(currentState)) {
        await saveSafetySnapshot(currentState, reason);
      }
    } catch {
      setRecoveryMessage({
        tone: "error",
        text: "A safety snapshot of the current archive could not be saved, so nothing was changed.",
      });
      setIsRecovering(false);
      return;
    }

    if (pendingRecovery.kind === "draft") {
      handleLoadDraft(pendingRecovery.draft);
    } else {
      if (pendingRecovery.anchorImages?.length) {
        try {
          const restored = await restoreAnchorImages(pendingRecovery.anchorImages);
          if (restored.errors > 0) {
            setRecoveryMessage({ tone: "error", text: `${restored.errors} anchor images could not be saved. The working archive was not replaced; successfully imported anchor files are kept. You can retry.` });
            setIsRecovering(false);
            return;
          }
        } catch {
          setRecoveryMessage({ tone: "error", text: "Anchor images could not be restored. The working archive was not replaced." });
          setIsRecovering(false);
          return;
        }
      }
      await applyRestoredArchiveState(pendingRecovery.state);
      window.dispatchEvent(new Event(ANCHOR_IMAGES_RESTORED_EVENT));
    }

    setPendingRecovery(null);
    setIsRecovering(false);
    setRecoveryMessage({
      tone: "info",
      text: "Done. Your previous archive was saved as a safety snapshot and can be restored from Recovery.",
    });
    setSafetySnapshots(await listSafetySnapshots());
  }

  function handleLoadDraft(draftVisit: DraftVisit) {
    const draftImages = draftVisit.studioImages.length > 0
      ? draftVisit.studioImages
      : createGalleryImagesFromVisit(draftVisit.visit);

    hasAppliedStudioImagesRef.current = true;
    setImages(draftImages);
    setImportSummary(createDraftImportSummary(draftVisit));
    commitImportVisit(withAutomaticAnalysisSuggestions(draftVisit.visit, overviewObservationEngine));
    setLatestImportedBatchIdForVision(null);
    setReviewStartIndex(0);
    setIsReviewingEntries(true);
    setSelectedImage(null);
    setDraftWorkspace((currentWorkspace) => ({
      ...currentWorkspace,
      activeDraftId: draftVisit.id,
    }));
  }

  useEffect(() => {
    fetch("/data/images.json")
      .then((response) => {
        if (!response.ok) throw new Error("Could not load imported images");
        return response.json();
      })
      .then((data: ImageItem[]) => {
        if (hasAppliedStudioImagesRef.current) {
          return;
        }

        setImages(data);
        hasAppliedStudioImagesRef.current = true;
      })
      .catch(() => {
        if (hasAppliedStudioImagesRef.current) {
          return;
        }

        setImages(initialImages);
        hasAppliedStudioImagesRef.current = true;
      });
  }, []);

  const gallerySourceImages = useMemo(
    () => (importVisit ? createGalleryImagesFromVisit(importVisit) : images),
    [importVisit, images]
  );

  const imageRecordsById = useMemo(
    () => new Map((importVisit?.imageRecords ?? []).map((record) => [record.id, record])),
    [importVisit]
  );

  const importBatchesById = useMemo(
    () => new Map((importVisit?.importBatches ?? []).map((batch) => [batch.id, batch])),
    [importVisit]
  );

  const collections = useMemo(() => {
    return ["All", ...Array.from(new Set(gallerySourceImages.map((image) => image.collection)))];
  }, [gallerySourceImages]);

  const galleryItems = useMemo(
    () => gallerySourceImages.map((image, index) => {
      const entry = importVisit?.entries[index];
      const imageRecord = entry ? imageRecordsById.get(entry.imageRecordId) : undefined;

      return {
        image,
        index,
        entry,
        imageRecord,
        importBatch: imageRecord?.importBatchId ? importBatchesById.get(imageRecord.importBatchId) : undefined,
      };
    }),
    [gallerySourceImages, importVisit, imageRecordsById, importBatchesById]
  );

  const selectedTimelineItems = useMemo(() => {
    return galleryItems
      .filter(({ entry }) => Boolean(entry?.storySelected))
      .sort((left, right) => {
        const leftDate = parseCaptureDate(left.imageRecord?.captureDate)?.getTime() ?? Number.POSITIVE_INFINITY;
        const rightDate = parseCaptureDate(right.imageRecord?.captureDate)?.getTime() ?? Number.POSITIVE_INFINITY;

        return leftDate - rightDate || left.index - right.index;
      });
  }, [galleryItems]);

  const storyDiscoveryPhotos = useMemo<StoryDiscoveryPhoto[]>(
    () =>
      isStoryDiscoveryOpen
        ? galleryItems
            .filter(({ imageRecord }) => Boolean(imageRecord))
            .map(({ image, entry, imageRecord }) => ({
              id: String(imageRecord?.id ?? image.id),
              src: resolveGalleryThumbnailSrc(image, imageRecord),
              filename: imageRecord?.filename ?? image.title,
              alt: image.alt,
              captureDate: imageRecord?.captureDate,
              placeId: imageRecord?.placeId,
              placeLabel: imageRecord?.placeId ? getPlaceById(imageRecord.placeId)?.displayName : undefined,
              storySelected: Boolean(entry?.storySelected),
              hero: Boolean(entry?.hero),
              favorite: Boolean(entry?.favorite),
              recommendationScore: Math.max(0, ...(entry?.analysisSuggestions?.recommendations ?? []).map((recommendation) => recommendation.score)),
              signals: (entry?.visualAnalysis?.signals ?? []).filter((signal) => signal.confidence >= 0.5).map((signal) => signal.signal),
              isExternal: isExternalRecord(imageRecord),
              isHidden: Boolean(entry?.hidden),
              privacyBlocked: entry?.privacyStatus === "review-required",
            }))
        : [],
    [galleryItems, isStoryDiscoveryOpen]
  );

  const selectedTimelineTitle = useMemo(() => {
    const selectedPlaceIds = new Set(
      selectedTimelineItems
        .map(({ imageRecord }) => imageRecord?.placeId)
        .filter((placeId): placeId is string => Boolean(placeId))
    );

    if (
      selectedTimelineItems.length === 0 ||
      selectedPlaceIds.size !== 1 ||
      selectedTimelineItems.some(({ imageRecord }) => !imageRecord?.placeId)
    ) {
      return "Selected timeline";
    }

    const [placeId] = selectedPlaceIds;
    const placeName = getPlaceById(placeId)?.displayName;
    return placeName ? `${placeName} over time` : "Selected timeline";
  }, [selectedTimelineItems]);

  useEffect(() => {
    if (!isSelectedTimelineOpen) {
      return;
    }

    selectedTimelineRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [isSelectedTimelineOpen]);

  const filteredImages = galleryItems.filter(({ image, entry, imageRecord }) => {
    const searchText =
      `${image.title} ${image.collection} ${image.tags.join(" ")} ${image.notes} ${image.storyRole} ${image.season} ${image.location} ${image.mood} ${image.material} ${image.light} ${image.composition} ${image.importSource}`.toLowerCase();

    const matchesSearch = searchText.includes(search.toLowerCase());
    const matchesCollection =
      collectionFilter === "All" || image.collection === collectionFilter;

    const matchesViewFilter =
      viewFilter === "all" ||
      (viewFilter === "favorites" && image.favorite) ||
      (viewFilter === "hero" && image.hero);

    const entrySuggestionCategories = entry?.analysisSuggestions?.categories ?? [];
    const matchesSuggestionFilter =
      suggestionFilter === "all" ||
      (suggestionFilter === "verified-detail"
        ? isPlaceDetailRecord(imageRecord) || isVisualDetail(imageRecord)
        : entrySuggestionCategories.includes(suggestionFilter));

    const matchesBatchFilter = !activeBatchFilterId || imageRecord?.importBatchId === activeBatchFilterId;
    const matchesCuration = !importVisit || matchesCurationFilters({ entry, imageRecord }, curationFilters);

    return (
      matchesSearch &&
      matchesCollection &&
      matchesViewFilter &&
      matchesSuggestionFilter &&
      matchesBatchFilter &&
      matchesPlaceFilter({ entry, imageRecord }, archivePlaceFilter) &&
      matchesCuration
    );
  });

  const pendingDetailCandidates = filteredImages.filter(({ entry, imageRecord }) =>
    Boolean(imageRecord?.thumbnailUrl) &&
    (entry?.analysisSuggestions?.categories.includes("detail-image") ?? false) &&
    !isExternalRecord(imageRecord) &&
    !isPlaceDetailRecord(imageRecord) &&
    imageRecord?.detailAssessment?.version !== DETAIL_REVIEW_VERSION &&
    imageRecord?.placeFrameAssessment?.detailReviewVersion !== DETAIL_REVIEW_VERSION
  );

  async function handleVerifyDetailCandidates() {
    if (!importVisit || detailReviewProgress?.running || batchVisionProgress?.running) return;
    const ids = pendingDetailCandidates.slice(0, DETAIL_REVIEW_BATCH_SIZE)
      .flatMap(({ imageRecord }) => imageRecord ? [imageRecord.id] : []);
    if (!ids.length) return;
    // The real proxy uses a dedicated, cheaper analysis; fixture providers retain their existing path.
    if (visionProvider.classifyDetail) {
      const targets = (importVisit.imageRecords ?? []).filter((record) => ids.includes(record.id));
      const progress: DetailReviewProgress = {
        completed: 0, total: targets.length, failed: 0, running: true,
        confirmed: 0, removed: 0, uncertain: 0, inputTokens: 0, outputTokens: 0,
      };
      setDetailReviewProgress({ ...progress });
      for (const record of targets) {
        try {
          const result = await visionProvider.classifyDetail({
            imageRecordId: record.id, filename: record.filename,
            imageUrl: createThumbnailUrlForRecord(record),
          });
          const { inputTokens, outputTokens, ...assessment } = result;
          progress.model = result.model;
          progress.inputTokens = (progress.inputTokens ?? 0) + (inputTokens ?? 0);
          progress.outputTokens = (progress.outputTokens ?? 0) + (outputTokens ?? 0);
          const confirmed = result.classification === "detail" && result.confidence >= 0.8;
          const removed = result.classification === "not-detail" && result.confidence >= 0.8;
          if (confirmed) progress.confirmed = (progress.confirmed ?? 0) + 1;
          else if (removed) progress.removed = (progress.removed ?? 0) + 1;
          else progress.uncertain = (progress.uncertain ?? 0) + 1;
          commitImportVisit((current) => {
            if (!current) return current;
            const existing = current.imageRecords?.find((image) => image.id === record.id);
            if (!existing || isPlaceDetailRecord(existing) || isExternalRecord(existing)) return current;
            return {
              ...current,
              imageRecords: (current.imageRecords ?? []).map((image) =>
                image.id === record.id ? { ...image, detailAssessment: { ...assessment, version: DETAIL_REVIEW_VERSION } } : image),
              entries: current.entries.map((entry) =>
                entry.imageRecordId === record.id && removed && entry.analysisSuggestions
                  ? { ...entry, analysisSuggestions: { ...entry.analysisSuggestions,
                      categories: entry.analysisSuggestions.categories.filter((category) => category !== "detail-image") },
                      updatedAt: new Date().toISOString() }
                  : entry),
            };
          });
        } catch (error) {
          progress.failed += 1;
          console.error("Detail review failed:", error);
          const message = error instanceof Error ? error.message : String(error);
          // Stop on billing/rate-limit or a missing model/endpoint rather than retrying the whole batch.
          if (/429|404|no credits|insufficient.quota/i.test(message)) progress.stopped = message;
        }
        progress.completed += 1;
        setDetailReviewProgress({ ...progress, running: !progress.stopped && progress.completed < progress.total });
        if (progress.stopped) break;
      }
      return;
    }
    await runImportedBatchPreflight({
      visit: importVisit,
      recordIds: ids,
      detailOnly: true,
      provider: visionProvider,
      commitVisit: commitImportVisit,
      commitTraining: () => undefined,
      setProgress: setDetailReviewProgress,
      setAutoRunBatchId: () => undefined,
    });
  }

  const placeImageCounts = useMemo(
    () => countImagesByPlace(galleryItems, curationFilters.showHidden),
    [galleryItems, curationFilters.showHidden]
  );
  const hiddenEntryCount = importVisit?.entries.filter((entry) => entry.hidden).length ?? 0;
  const hasActiveGalleryFilters =
    search !== "" ||
    collectionFilter !== "All" ||
    viewFilter !== "all" ||
    suggestionFilter !== "all" ||
    archivePlaceFilter !== null ||
    activeBatchFilterId !== null ||
    curationFilters.unreviewedOnly ||
    curationFilters.storySelectedOnly;

  function handleClearGalleryFilters() {
    setSearch("");
    setCollectionFilter("All");
    setViewFilter("all");
    setSuggestionFilter("all");
    setArchivePlaceFilter(null);
    setActiveBatchFilterId(null);
    setCurationFilters((current) => ({ ...DEFAULT_CURATION_FILTERS, showHidden: current.showHidden }));
  }

  const archiveDateRange = useMemo(() => {
    if (!importVisit?.imageRecords || importVisit.imageRecords.length === 0) {
      return "No dated captures yet";
    }

    const datedValues = importVisit.imageRecords
      .map((record) => {
        return parseCaptureDate(record.captureDate)?.toISOString().slice(0, 10) ?? null;
      })
      .filter((value): value is string => value !== null)
      .sort((left, right) => left.localeCompare(right));

    if (datedValues.length === 0) {
      return "No dated captures yet";
    }

    return formatDateRange(datedValues[0], datedValues[datedValues.length - 1]);
  }, [importVisit]);

  const archiveStats = useMemo(() => {
    const entries = importVisit?.entries ?? [];
    const totalPhotographs = importVisit?.imageRecords?.length ?? gallerySourceImages.length;
    const importBatchCount = importVisit?.importBatches?.length ?? 0;
    const storySelected = entries.filter((entry) => entry.storySelected).length;
    const heroImages = entries.filter((entry) => entry.hero).length;
    const favoriteImages = entries.filter((entry) => entry.favorite).length;
    const waitingReview = entries.filter((entry) => !entry.reviewed).length;
    const aiSuggestionsWaiting = entries.filter(
      (entry) => Boolean(entry.analysisSuggestions) && !entry.reviewed
    ).length;

    return {
      totalPhotographs,
      importBatchCount,
      storySelected,
      heroImages,
      favoriteImages,
      waitingReview,
      aiSuggestionsWaiting,
    };
  }, [importVisit, gallerySourceImages.length]);

  const batchOverview = useMemo(() => {
    if (!importVisit?.importBatches) {
      return [];
    }

    const entryByImageRecordId = new Map(importVisit.entries.map((entry) => [entry.imageRecordId, entry]));
    const allRecords = importVisit.imageRecords ?? [];

    return [...importVisit.importBatches]
      .sort((left, right) => right.importedAt.localeCompare(left.importedAt))
      .map((batch) => {
        const newRecords = allRecords.filter((record) => record.importBatchId === batch.id);
        // Duplicate-only batches add no new canonical records, so derive capture range from the
        // existing photographs this batch's files were matched to via provenance occurrences.
        const matchedRecords = allRecords.filter((record) =>
          record.additionalOccurrences?.some((occurrence) => occurrence.importBatchId === batch.id)
        );
        const datedValues = [...newRecords, ...matchedRecords]
          .map((record) => {
            return parseCaptureDate(record.captureDate)?.toISOString().slice(0, 10) ?? null;
          })
          .filter((value): value is string => value !== null)
          .sort((left, right) => left.localeCompare(right));
        const reviewedCount = newRecords.filter((record) => entryByImageRecordId.get(record.id)?.reviewed).length;
        const totalCount = newRecords.length;
        const reviewPercent = totalCount > 0 ? Math.round((reviewedCount / totalCount) * 100) : 0;

        return {
          batch,
          captureRange: formatDateRange(datedValues[0], datedValues[datedValues.length - 1]),
          reviewedCount,
          totalCount,
          reviewPercent,
        };
      });
  }, [importVisit]);

  const isBatchProvenanceSectionExpanded = isBatchProvenanceExpanded ?? batchOverview.length <= 1;

  const handleToggleBatchProvenance = useCallback(() => {
    setIsBatchProvenanceExpanded((current) => {
      const currentlyExpanded = current ?? batchOverview.length <= 1;
      return !currentlyExpanded;
    });
  }, [batchOverview.length]);

  const timelineItems = useMemo(() => {
    const compareByDate = (left: (typeof filteredImages)[number], right: (typeof filteredImages)[number]) => {
      const leftTime = parseCaptureDate(left.imageRecord?.captureDate)?.getTime() ?? Number.POSITIVE_INFINITY;
      const rightTime = parseCaptureDate(right.imageRecord?.captureDate)?.getTime() ?? Number.POSITIVE_INFINITY;

      return leftTime - rightTime || left.index - right.index;
    };

    if (gallerySortMode === "place") {
      const places = listCanonicalPlaces();
      const placeOrder = new Map<string, number>(places.map((place, index): [string, number] => [place.id, index]));
      const getPlaceGroup = (item: (typeof filteredImages)[number]) => {
        const placeId = item.imageRecord?.placeId;

        if (!placeId) {
          return { key: "place:unassigned", label: "Unassigned place", order: places.length + 1 };
        }

        const place = getPlaceById(placeId);
        const label = place?.displayName ?? "Unknown place";

        return {
          key: `place:${placeId}`,
          label,
          order: placeOrder.get(placeId) ?? places.length,
        };
      };

      const sortedByPlace = [...filteredImages].sort((left, right) => {
        const leftPlace = getPlaceGroup(left);
        const rightPlace = getPlaceGroup(right);

        return (
          leftPlace.order - rightPlace.order ||
          leftPlace.label.localeCompare(rightPlace.label) ||
          leftPlace.key.localeCompare(rightPlace.key) ||
          compareByDate(left, right)
        );
      });
      let lastPlaceKey: string | null = null;

      return sortedByPlace.flatMap((item): TimelineRow[] => {
        const placeGroup = getPlaceGroup(item);
        const row: TimelineRow[] = [{ type: "card", item }];

        if (placeGroup.key !== lastPlaceKey) {
          lastPlaceKey = placeGroup.key;
          row.unshift({
            type: "header",
            groupKey: placeGroup.key,
            label: placeGroup.label,
          });
        }

        return row;
      });
    }

    let lastDateKey: string | null = null;
    const sortedByDate = [...filteredImages].sort(compareByDate);

    return sortedByDate.flatMap((item): TimelineRow[] => {
      const dateKey = getDateKeyFromCaptureDate(item.imageRecord?.captureDate);
      const row: TimelineRow[] = [{ type: "card", item }];

      if (dateKey !== lastDateKey) {
        lastDateKey = dateKey;
        row.unshift({
          type: "header",
          groupKey: `date:${dateKey}`,
          label: getDateHeaderLabel(dateKey),
        });
      }

      return row;
    });
  }, [filteredImages, gallerySortMode]);

  const reviewedEntryCount = importVisit?.entries.filter((entry) => entry.reviewed).length ?? 0;
  const storySelectedEntryCount = importVisit?.entries.filter((entry) => entry.storySelected).length ?? 0;
  const totalImportedEntries = importVisit?.entries.length ?? 0;
  const isEntryReviewMode = Boolean(isReviewingEntries && importVisit);
  const latestImportBatch = importVisit?.importBatches?.[importVisit.importBatches.length - 1] ?? null;
  const activeGalleryImageId = selectedImage?.id ?? (!isReviewingEntries && importVisit ? gallerySourceImages[reviewStartIndex]?.id : null);
  const canFinalizeVisit = totalImportedEntries > 0 && reviewedEntryCount === totalImportedEntries;
  const privacyBlockedEntryCount = importVisit?.entries.filter((entry) => isEntryPrivacyBlocked(entry)).length ?? 0;
  const canFinalizePrivacySafe = canFinalizeVisit && privacyBlockedEntryCount === 0;
  const isVisitFinalized = importVisit?.status === "Finalized" && privacyBlockedEntryCount === 0;

  const entryViewModels = useMemo(() => {
    if (!importVisit) {
      return [];
    }

    return importVisit.entries.map((entry, index) => {
      const imageRecord = imageRecordsById.get(entry.imageRecordId);

      return {
        entry,
        index,
        imageRecord,
        filename: imageRecord?.filename ?? `Image ${index + 1}`,
      };
    });
  }, [importVisit, imageRecordsById]);

  const aiInboxGroups = useMemo<InboxSuggestionGroup[]>(() => {
    const groupDefinitions: Array<{
      key: string;
      title: string;
      matches: (entry: Entry) => boolean;
    }> = [
      {
        key: "story-candidates",
        title: "Story recommendations",
        matches: (entry) => getEntryEditorialRecommendations(entry).some((recommendation) =>
          recommendation.source === "v0.2"
            ? recommendation.recommendation.kind === "story"
            : recommendation.kind === "story"
        ),
      },
      {
        key: "hero-candidates",
        title: "Hero candidates",
        matches: (entry) => entry.analysisSuggestions?.categories.includes("hero-candidate") ?? false,
      },
      {
        key: "favorite-candidates",
        title: "Favorite candidates",
        matches: (entry) => entry.analysisSuggestions?.categories.includes("favorite-candidate") ?? false,
      },
      {
        key: "possible-duplicates",
        title: "Possible duplicates",
        matches: (entry) => entry.analysisSuggestions?.categories.includes("possible-duplicates") ?? false,
      },
      {
        key: "place-suggestions",
        title: "Place suggestions",
        matches: (entry) => entry.analysisSuggestions?.categories.includes("by-place") ?? false,
      },
      {
        key: "observation-suggestions",
        title: "Observation suggestions",
        matches: (entry) =>
          entry.analysisSuggestions?.categories.some((category) =>
            ["strong-change", "overview-image", "detail-image"].includes(category)
          ) ?? false,
      },
    ];

    return groupDefinitions
      .map((definition) => {
        const items = entryViewModels
          .filter(({ entry }) => definition.matches(entry))
          .map(({ entry, index, filename }) => ({
            entryId: entry.id,
            index,
            filename,
            confidence: entry.analysisSuggestions?.confidence,
          }));

        return {
          key: definition.key,
          title: definition.title,
          items,
        };
      })
      .filter((group) => group.items.length > 0);
  }, [entryViewModels]);

  const storyAnalysisSummary = useMemo(() => {
    const assessedPhotographCount = importVisit?.entries.length ?? 0;
    const recommendationCount = (importVisit?.entries ?? []).filter((entry) =>
      entry.analysisSuggestions?.recommendations?.some((recommendation) => recommendation.kind === "story") ?? false
    ).length;
    const hasRun = (importVisit?.entries ?? []).some((entry) => entry.analysisSuggestions?.recommendations !== undefined);

    return { assessedPhotographCount, recommendationCount, hasRun };
  }, [importVisit]);

  const visionDiscoverySummary = useMemo(() => {
    if (!importVisit) {
      return null;
    }

    return discoverPlacesVisionSummary(importVisit, {
      importBatchId: latestImportedBatchIdForVision,
      fallbackToFullArchive: true,
    });
  }, [importVisit, latestImportedBatchIdForVision]);

  const canonicalPlaces = useMemo(() => listCanonicalPlaces(), []);

  useEffect(() => {
    if (!visionDiscoverySummary) {
      setSelectedPlaceByVisionGroupId({});
      return;
    }

    const visibleGroupIds = new Set(visionDiscoverySummary.candidatePlaceGroups.map((group) => group.id));

    setSelectedPlaceByVisionGroupId((currentSelections) => {
      const nextSelections = Object.fromEntries(
        Object.entries(currentSelections).filter(([groupId]) => visibleGroupIds.has(groupId))
      );

      return nextSelections;
    });
  }, [visionDiscoverySummary]);

  useEffect(() => {
    if (!visionDiscoverySummary) {
      setReviewBatchByVisionGroupId({});
      return;
    }

    setReviewBatchByVisionGroupId((current) => {
      let didChange = false;
      const next: Record<string, string[]> = {};

      visionDiscoverySummary.candidatePlaceGroups.forEach((group) => {
        const excludedImageIds = new Set(excludedImageIdsByVisionGroupId[group.id] ?? []);
        const actionablePoolIds = group.imageRecordIds.filter((recordId) => {
          if (excludedImageIds.has(recordId)) {
            return false;
          }

          const record = imageRecordsById.get(recordId);
          return Boolean(record && isPlaceMatchEligible(record));
        });
        const actionablePoolIdSet = new Set(actionablePoolIds);

        const storedBatchIds = current[group.id] ?? [];
        const activeStoredBatchIds = storedBatchIds.filter((recordId) => actionablePoolIdSet.has(recordId));

        if (activeStoredBatchIds.length > 0) {
          next[group.id] = storedBatchIds;
          return;
        }

        const freshBatchIds = actionablePoolIds.slice(0, MAX_PLACE_APPROVAL_BATCH_SIZE);
        next[group.id] = freshBatchIds;

        if (freshBatchIds.join(",") !== storedBatchIds.join(",")) {
          didChange = true;
        }
      });

      if (Object.keys(current).length !== Object.keys(next).length) {
        didChange = true;
      }

      return didChange ? next : current;
    });
  }, [visionDiscoverySummary, excludedImageIdsByVisionGroupId, imageRecordsById]);

  const storyFirstQueue = useMemo(() => {
    return entryViewModels
      .filter(({ entry }) => !entry.reviewed)
      .filter(({ entry }) => {
        const editorialRecommendations = getEntryEditorialRecommendations(entry);
        return (
          editorialRecommendations.some((recommendation) =>
            recommendation.source === "v0.2"
              ? recommendation.recommendation.kind === "story" || recommendation.recommendation.kind === "hero" || recommendation.recommendation.kind === "favorite"
              : recommendation.kind === "story" || recommendation.kind === "hero" || recommendation.kind === "favorite"
          )
        );
      })
      .sort((left, right) => {
        const leftPriority = getQueuePriority(left.entry);
        const rightPriority = getQueuePriority(right.entry);

        if (leftPriority !== rightPriority) {
          return leftPriority - rightPriority;
        }

        return left.index - right.index;
      });
  }, [entryViewModels]);

  const needsConfirmationQueue = useMemo(() => {
    return entryViewModels
      .filter(({ entry }) => !entry.reviewed)
      .filter(({ entry }) => {
        const categories = entry.analysisSuggestions?.categories ?? [];
        return (
          categories.includes("needs-review") ||
          categories.includes("low-confidence") ||
          categories.includes("possible-duplicates")
        );
      })
      .sort((left, right) => left.index - right.index);
  }, [entryViewModels]);

  const firstUnreviewedEntryIndex = useMemo(
    () => importVisit?.entries.findIndex((entry) => !entry.reviewed) ?? -1,
    [importVisit]
  );

  const primaryArchiveAction = useMemo((): { type: PrimaryArchiveAction; label: string; hint: string } => {
    if (!importVisit) {
      return {
        type: "import",
        label: "Import photographs",
        hint: "Start by importing a ZIP archive to create your real archive.",
      };
    }

    if (isVisitFinalized) {
      return {
        type: "publish",
        label: "Download publish-ready output",
        hint: "Your archive review is complete and ready to publish.",
      };
    }

    if (canFinalizePrivacySafe) {
      return {
        type: "finalize",
        label: "Finalize archive review",
        hint: "All entries are reviewed. Finalize before publishing.",
      };
    }

    if (storyFirstQueue.length > 0 && storySelectedEntryCount === 0) {
      return {
        type: "story",
        label: "Review Story recommendations",
        hint: "AI has recommended images with Story potential. Review and curate them.",
      };
    }

    if (storyFirstQueue.length > 0 || needsConfirmationQueue.length > 0) {
      return {
        type: "review-ai",
        label: "Review AI suggestions",
        hint: "AI inbox has items waiting for curator confirmation.",
      };
    }

    return {
      type: "review",
      label: "Continue review",
      hint: "Continue reviewing entries to enrich your archive.",
    };
  }, [
    canFinalizePrivacySafe,
    importVisit,
    isVisitFinalized,
    needsConfirmationQueue.length,
    storyFirstQueue.length,
    storySelectedEntryCount,
  ]);

  useEffect(() => {
    if (!activeBatchFilterId || !importVisit?.importBatches?.some((batch) => batch.id === activeBatchFilterId)) {
      setActiveBatchFilterId(null);
    }
  }, [activeBatchFilterId, importVisit]);

  function handleFinalizeImportedVisit() {
    commitImportVisit((currentVisit) => {
      if (!currentVisit) {
        return currentVisit;
      }

      const reviewedCount = currentVisit.entries.filter((entry) => entry.reviewed).length;
      const totalEntries = currentVisit.entries.length;
      const readyToFinalize = totalEntries > 0 && reviewedCount === totalEntries &&
        currentVisit.entries.every((entry) => !isEntryPrivacyBlocked(entry));

      if (!readyToFinalize) {
        return currentVisit;
      }

      return {
        ...currentVisit,
        status: "Finalized",
      };
    });
  }

  function handleRunStoryAnalysis() {
    commitImportVisit((currentVisit) => currentVisit ? applyStoryRecommendations(currentVisit) : currentVisit);
  }

  async function handleAnalyzeLatestBatch() {
    if (!importVisit || !latestImportBatch || batchVisionProgress?.running) {
      return;
    }

    const entriesByImageRecordId = new Map(
      importVisit.entries.map((entry) => [entry.imageRecordId, entry])
    );

    const targets = (importVisit.imageRecords ?? [])
      .filter((imageRecord) => imageRecord.importBatchId === latestImportBatch.id)
      .map((imageRecord) => ({
        imageRecord,
        entry: entriesByImageRecordId.get(imageRecord.id),
      }))
      .filter(
        (target): target is { imageRecord: ImageRecord; entry: Entry } =>
          Boolean(target.entry) && !target.entry?.visualAnalysis
      );

    setBatchVisionProgress({
      completed: 0,
      total: targets.length,
      failed: 0,
      running: targets.length > 0,
    });

    if (targets.length === 0) {
      return;
    }

    let completed = 0;
    let failed = 0;

    for (const { imageRecord, entry } of targets) {
      try {
        const visualAnalysis = await visionProvider.analyzeImage({
          imageRecordId: imageRecord.id,
          filename: imageRecord.filename,
          imageUrl: createThumbnailUrlForRecord(imageRecord),
        });

        const analyzedAt = new Date().toISOString();
        const rawFraming = visualAnalysis.placeFrameAssessment;
        const framing = rawFraming && {
          ...rawFraming,
          matchPromptVersion: PLACE_MATCH_PROMPT_VERSION,
          detailReviewVersion: DETAIL_REVIEW_VERSION,
        };
        commitImportVisit((currentVisit) => {
          if (!currentVisit?.imageRecords?.some((record) => record.id === imageRecord.id)) return currentVisit;

          return applyStoryRecommendations({
            ...currentVisit,
            imageRecords: currentVisit.imageRecords.map((record) =>
              record.id === imageRecord.id && framing
                ? applyPlaceFrameAssessment(record, framing, analyzedAt)
                : record
            ),
            entries: currentVisit.entries.map((currentEntry) =>
              currentEntry.id === entry.id
                ? {
                    ...(framing ? applyFrameTypeSuggestion(currentEntry, framing) : currentEntry),
                    visualAnalysis,
                    updatedAt: analyzedAt,
                  }
                : currentEntry
            ),
          });
        });
      } catch (error) {
        failed += 1;
        console.error(`Vision analysis failed for ${imageRecord.filename}`, error);
      }

      completed += 1;

      setBatchVisionProgress({
        completed,
        total: targets.length,
        failed,
        running: completed < targets.length,
      });
    }
  }

  function openReviewWithIndex(index: number) {
    setReviewStartIndex(index);
    setIsReviewingEntries(true);
  }

  function openReviewForImageRecord(imageRecordId: string, visionGroupId?: string) {
    if (!importVisit) {
      return;
    }

    const index = importVisit.entries.findIndex((entry) => entry.imageRecordId === imageRecordId);
    if (index < 0) {
      return;
    }

    if (visionGroupId) {
      setActiveVisionGroupId(visionGroupId);
    }

    openReviewWithIndex(index);
  }

  function handleCloseEntryReview() {
    setIsReviewingEntries(false);

    if (!activeVisionGroupId) {
      return;
    }

    setIsDiscoveryGroupsOpen(true);
    const groupElement = document.querySelector(`[data-testid="vision-group-card-${activeVisionGroupId}"]`) as HTMLElement | null;
    const fallbackTarget = visionSummaryRef.current;
    const target = groupElement ?? fallbackTarget;

    if (target) {
      requestAnimationFrame(() => {
        target.scrollIntoView({ behavior: "auto", block: "center" });
      });
    }

    setActiveVisionGroupId(null);
  }

  function startReviewQueue(mode: ReviewQueueMode) {
    const queue = mode === "story-first" ? storyFirstQueue : needsConfirmationQueue;
    if (queue.length === 0) {
      return;
    }

    openReviewWithIndex(queue[0].index);
  }

  function triggerImportFromSidebar() {
    sidebarImportSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    const importInput = document.getElementById("zip-import-input") as HTMLInputElement | null;
    importInput?.click();
  }

  function handlePrimaryArchiveAction() {
    switch (primaryArchiveAction.type) {
      case "import":
        triggerImportFromSidebar();
        return;
      case "publish":
        handleDownloadPublishReadyOutput();
        return;
      case "finalize":
        handleFinalizeImportedVisit();
        return;
      case "story":
        startReviewQueue("story-first");
        return;
      case "review-ai":
        if (storyFirstQueue.length > 0) {
          startReviewQueue("story-first");
          return;
        }

        startReviewQueue("needs-confirmation");
        return;
      case "review":
      default:
        if (firstUnreviewedEntryIndex >= 0) {
          openReviewWithIndex(firstUnreviewedEntryIndex);
          return;
        }

        openReviewWithIndex(0);
    }
  }

  function handleDownloadPublishReadyOutput() {
    if (!importVisit || !isVisitFinalized || importVisit.entries.some((entry) => isEntryPrivacyBlocked(entry))) {
      return;
    }

    const output = createPublishReadyVisitOutput(importVisit);
    const outputBlob = new Blob([JSON.stringify(output, null, 2)], { type: "application/json" });
    const outputUrl = URL.createObjectURL(outputBlob);
    const outputLink = document.createElement("a");
    const sanitizedDate = importVisit.date.replace(/[^0-9-]/g, "-");

    outputLink.href = outputUrl;
    outputLink.download = `visit-${sanitizedDate}-publish-ready.json`;
    document.body.appendChild(outputLink);
    outputLink.click();
    document.body.removeChild(outputLink);
    URL.revokeObjectURL(outputUrl);
  }

  function handleVisionGroupPlaceSelection(groupId: string, placeId: string) {
    setSelectedPlaceByVisionGroupId((currentSelections) => ({
      ...currentSelections,
      [groupId]: placeId,
    }));
  }

  function handleExcludeImageFromVisionGroup(groupId: string, imageRecordId: string) {
    setExcludedImageIdsByVisionGroupId((current) => ({
      ...current,
      [groupId]: Array.from(new Set([...(current[groupId] ?? []), imageRecordId])),
    }));
  }

  function handleApproveVisionGroupPlace(group: VisionPlaceCandidateGroup) {
    if (!importVisit) {
      return;
    }

    const selectedCanonicalPlaceId = selectedPlaceByVisionGroupId[group.id];
    if (!selectedCanonicalPlaceId) {
      return;
    }

    const canonicalPlace = getPlaceById(selectedCanonicalPlaceId);
    if (!canonicalPlace) {
      setPlaceAssignmentFeedback("Select a valid canonical place before approving.");
      return;
    }

    const excludedImageIds = new Set(excludedImageIdsByVisionGroupId[group.id] ?? []);
    const { batchImageRecordIds } = getVisionReviewBatch(group);
    const batchImageRecordIdSet = new Set(batchImageRecordIds);
    const correctedGroup: VisionPlaceCandidateGroup = {
      ...group,
      // Approval must only ever touch the currently visible, reviewed batch —
      // never a hidden or not-yet-reviewed photograph from the wider cluster.
      imageRecordIds: group.imageRecordIds.filter(
        (id) => batchImageRecordIdSet.has(id) && !excludedImageIds.has(id)
      ),
      entryIds: group.entryIds.filter((entryId) => {
        const entry = importVisit.entries.find((candidate) => candidate.id === entryId);
        return entry ? batchImageRecordIdSet.has(entry.imageRecordId) && !excludedImageIds.has(entry.imageRecordId) : false;
      }),
    };

    const assignment = assignCanonicalPlaceToVisionGroup({
      visit: importVisit,
      group: correctedGroup,
      canonicalPlaceId: canonicalPlace.id,
    });

    if (assignment.assignedCount === 0) {
      setPlaceAssignmentFeedback("No unassigned photographs were available in this group.");
      return;
    }

    commitImportVisit(assignment.visit);
    setPlaceAssignmentFeedback(
      `Assigned ${canonicalPlace.displayName} to ${assignment.assignedCount} photographs.`
    );
    // Reset the canonical-place choice so it never carries forward into the next review batch.
    setSelectedPlaceByVisionGroupId((currentSelections) => {
      const { [group.id]: _removed, ...rest } = currentSelections;
      return rest;
    });
  }

  async function handleExportArchiveBackup() {
    if (!hasExportableArchive || isExportingBackup) return;
    setIsExportingBackup(true);
    setBackupExportMessage(null);

    try {
      const backup = createArchiveStateSnapshot({ importVisit, draftWorkspace, placeTraining });
      const anchorImageBackup = await createAnchorImageBackup();
      const registeredIds = new Set(Object.values(backup.placeTraining.anchorsByPlaceId).flat().map((anchor) => anchor.id));
      const includedIds = new Set(anchorImageBackup.images.map((image) => image.anchorId));
      const missing = [...registeredIds].filter((id) => !includedIds.has(id)).length;
      const combined = anchorImageBackup.images.length > 0 ? { ...backup, anchorImageBackup } : backup;
      const backupBlob = new Blob([JSON.stringify(combined)], { type: "application/json" });
      const backupUrl = URL.createObjectURL(backupBlob);
      const backupLink = document.createElement("a");

      backupLink.href = backupUrl;
      backupLink.download = `blomzip-archive-backup-${backup.savedAt.slice(0, 10)}.json`;
      document.body.appendChild(backupLink);
      backupLink.click();
      document.body.removeChild(backupLink);
      URL.revokeObjectURL(backupUrl);
      setBackupExportMessage(`Backup prepared: archive and ${registeredIds.size - missing}/${registeredIds.size} registered anchor images. ${missing ? `${missing} anchor files are missing from this browser. ` : ""}Keep the original photo ZIPs separately.`);
    } catch (error) {
      setBackupExportMessage(error instanceof Error ? `Backup could not be created: ${error.message}` : "Backup could not be created.");
    } finally {
      setIsExportingBackup(false);
    }
  }

  function getImageFilename(image: ImageItem, imageRecord?: Pick<ImageRecord, "filename"> | null) {
    return getGalleryCardDisplayTitle(image, imageRecord);
  }

  function renderMeta(label: string, value: string) {
    if (!value) {
      return null;
    }

    return (
      <p>
        <strong>{label}:</strong> {value}
      </p>
    );
  }

  function getVisionActionablePoolIds(group: VisionPlaceCandidateGroup): string[] {
    const excludedImageIds = new Set(excludedImageIdsByVisionGroupId[group.id] ?? []);

    return group.imageRecordIds.filter((recordId) => {
      if (excludedImageIds.has(recordId)) {
        return false;
      }

      const record = imageRecordsById.get(recordId);
      return Boolean(record && isPlaceMatchEligible(record));
    });
  }

  function getVisionReviewBatch(group: VisionPlaceCandidateGroup): {
    representativeRecord: ImageRecord | undefined;
    representativeLabel: string;
    memberRecords: ImageRecord[];
    batchImageRecordIds: string[];
    actionablePoolSize: number;
    remainingAfterBatchCount: number;
  } {
    const actionablePoolIds = getVisionActionablePoolIds(group);
    const actionablePoolIdSet = new Set(actionablePoolIds);

    const storedBatchIds = reviewBatchByVisionGroupId[group.id] ?? [];
    const activeStoredBatchIds = storedBatchIds.filter((recordId) => actionablePoolIdSet.has(recordId));

    // Never backfill an unseen photograph into an already-visible, partially
    // reviewed batch; only start a fresh batch once the current one resolves.
    const batchImageRecordIds = activeStoredBatchIds.length > 0
      ? activeStoredBatchIds
      : actionablePoolIds.slice(0, MAX_PLACE_APPROVAL_BATCH_SIZE);

    const batchRecords = batchImageRecordIds
      .map((recordId) => imageRecordsById.get(recordId))
      .filter((record): record is ImageRecord => Boolean(record));

    // Keep the cluster's chosen representative when it's still part of the
    // current batch; only fall back to the first batch member once it's gone.
    const representativeId = batchImageRecordIds.includes(group.representativeImageRecordId)
      ? group.representativeImageRecordId
      : batchImageRecordIds[0];
    const representativeRecord = representativeId ? imageRecordsById.get(representativeId) : undefined;
    const representativeLabel = representativeRecord?.filename ?? group.representativeImageRecordId;
    const memberRecords = batchRecords.filter((record) => record.id !== representativeId);

    return {
      representativeRecord,
      representativeLabel,
      memberRecords,
      batchImageRecordIds,
      actionablePoolSize: actionablePoolIds.length,
      remainingAfterBatchCount: Math.max(0, actionablePoolIds.length - batchRecords.length),
    };
  }

  function renderGalleryCard({ image, index }: { image: ImageItem; index: number }) {
    const entry = importVisit?.entries[index];
    const imageRecord = entry ? imageRecordsById.get(entry.imageRecordId) : undefined;
    const reviewed = entry?.reviewed;
    const visualDetail = isVisualDetail(imageRecord);
    const displayTitle = getImageFilename(image, imageRecord);
    const thumbnailSrc = resolveGalleryThumbnailSrc(image, imageRecord);
    const suggestionCategories = entry?.analysisSuggestions?.categories ?? [];
    const captureLabel = importVisit ? formatDateLabel(imageRecord?.captureDate) : "Demo image";
    const prioritizedSuggestionCategories: EntrySuggestionCategory[] = [
      "story-candidate",
      "hero-candidate",
      "favorite-candidate",
      "strong-change",
      "overview-image",
      "detail-image",
      "by-place",
      "needs-review",
      "low-confidence",
      "possible-duplicates",
    ];
    const v02Recommendations = entry?.analysisSuggestions?.recommendations;
    const editorialRecommendations = entry ? getEntryEditorialRecommendations(entry) : [];
    const authoritativeRecommendations = v02Recommendations !== undefined
      ? editorialRecommendations
      : [];
    const legacySuggestionCategories = v02Recommendations === undefined
      ? prioritizedSuggestionCategories.filter((category) => suggestionCategories.includes(category))
      : [];
    const primaryV02Recommendation = authoritativeRecommendations[0];
    const primarySuggestionCategory = legacySuggestionCategories[0];
    const additionalSuggestionCount = Math.max(
      (primaryV02Recommendation ? authoritativeRecommendations.length : legacySuggestionCategories.length) - 1,
      0
    );
    const placeLabel = importVisit
      ? imageRecord?.placeId
        ? getPlaceById(imageRecord.placeId)?.displayName ?? "Unknown"
        : isExternalRecord(imageRecord)
          ? EXTERNAL_PLACE_LABEL
          : isOverviewRecord(imageRecord)
            ? OVERVIEW_PLACE_LABEL
            : "Unknown"
      : image.location;

    return (
      <article
        key={image.id}
        className={`gallery-card ${activeGalleryImageId === image.id ? "is-current" : ""} ${imageRecord && bulkAssigning && bulkSelectedIds.includes(imageRecord.id) ? "is-selected" : ""}`}
      >
        {(placeDetailSelecting || bulkAssigning) && imageRecord ? (
          <label className="gallery-card-select" data-testid={`gallery-select-${imageRecord.id}`}>
            <input
              type="checkbox"
              checked={(bulkAssigning ? bulkSelectedIds : placeDetailSelectedIds).includes(imageRecord.id)}
              onChange={(event) =>
                (bulkAssigning ? setBulkSelectedIds : setPlaceDetailSelectedIds)((current) =>
                  event.target.checked ? [...current, imageRecord.id] : current.filter((id) => id !== imageRecord.id)
                )
              }
            />{" "}
            Select {displayTitle}
          </label>
        ) : null}
        <PreviewThumbnailButton
          className="gallery-card-preview-trigger"
          target={{ src: thumbnailSrc, filename: displayTitle, placeLabel, alt: image.alt }}
          onOpen={openImagePreview}
        />
        <button
          type="button"
          className="gallery-card-button preview-card-button"
          onClick={() => (importVisit ? openReviewWithIndex(index) : setSelectedImage(image))}
          aria-label={`Open ${displayTitle}`}
          aria-pressed={activeGalleryImageId === image.id}
        >
          <div className="gallery-card-thumb">
            {thumbnailSrc ? <img src={thumbnailSrc} alt={image.alt} /> : <span>No preview</span>}
          </div>

          <div className="gallery-card-body">
            <div className="gallery-card-header">
              <strong>{displayTitle}</strong>
              <span>Review · #{index + 1}</span>
            </div>

            <p className="gallery-card-meta">
              {captureLabel}
              {!importVisit ? (
                <>
                  <span>•</span>
                  Demo collection
                </>
              ) : (
                <>
                  <span>•</span>
                  {placeLabel}
                </>
              )}
            </p>

            <div className="gallery-card-signals">
              {reviewed !== undefined ? (
                <span
                  className={`gallery-card-workflow ${reviewed ? "reviewed" : "pending"}`}
                  data-testid={`gallery-workflow-${entry?.id ?? image.id}`}
                >
                  {reviewed ? "Reviewed" : "Pending"}
                </span>
              ) : null}

              {(image.favorite || image.hero || entry?.storySelected || entry?.hidden || isExternalRecord(imageRecord) || isOverviewRecord(imageRecord) || isPlaceDetailRecord(imageRecord) || visualDetail) ? (
                <div className="gallery-card-curation" data-testid={`gallery-curation-${entry?.id ?? image.id}`} aria-label="Photo labels and curator selections">
                  {image.favorite ? <span className="gallery-card-curation-chip">Favorite</span> : null}
                  {image.hero ? <span className="gallery-card-curation-chip">Hero</span> : null}
                  {entry?.storySelected ? <span className="gallery-card-curation-chip">Story</span> : null}
                  {entry?.hidden ? <span className="gallery-card-curation-chip">Hidden</span> : null}
                  {isExternalRecord(imageRecord) ? (
                    <span className="gallery-card-curation-chip" data-testid={`gallery-external-${entry?.id ?? image.id}`}>
                      {EXTERNAL_PLACE_LABEL}
                    </span>
                  ) : null}
                  {isOverviewRecord(imageRecord) ? (
                    <span className="gallery-card-curation-chip" data-testid={`gallery-overview-${entry?.id ?? image.id}`}>
                      {OVERVIEW_PLACE_LABEL}
                    </span>
                  ) : null}
                  {isPlaceDetailRecord(imageRecord) ? (
                    <span className="gallery-card-curation-chip" data-testid={`gallery-place-detail-${entry?.id ?? image.id}`}>
                      {PLACE_DETAIL_LABEL}
                    </span>
                  ) : visualDetail ? (
                    <span className="gallery-card-curation-chip" data-testid={`gallery-detail-image-${entry?.id ?? image.id}`}>
                      {DETAIL_IMAGE_LABEL}
                    </span>
                  ) : null}
                </div>
              ) : null}

              {primaryV02Recommendation?.source === "v0.2" ? (
                <div className="gallery-card-recommendation" data-testid={`gallery-ai-recommendation-${entry?.id ?? image.id}`}>
                  <span className="gallery-card-ai-chip">AI · {primaryV02Recommendation.recommendation.kind.charAt(0).toUpperCase()}{primaryV02Recommendation.recommendation.kind.slice(1)}</span>
                  {additionalSuggestionCount > 0 ? (
                    <span className="gallery-card-ai-count" title={`${additionalSuggestionCount} additional AI recommendations`}>
                      +{additionalSuggestionCount} AI
                    </span>
                  ) : null}
                </div>
              ) : primarySuggestionCategory ? (
                <div className="gallery-card-recommendation" data-testid={`gallery-ai-recommendation-${entry?.id ?? image.id}`}>
                  <span className="gallery-card-ai-chip">{getSuggestionChipLabel(primarySuggestionCategory)}</span>
                  {additionalSuggestionCount > 0 ? (
                    <span className="gallery-card-ai-count" title={`${additionalSuggestionCount} additional AI recommendations`}>
                      +{additionalSuggestionCount} AI
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </button>

        {entry ? (
          <div className="gallery-card-action-row">
            <button
              type="button"
              className="gallery-card-story-toggle"
              onClick={() => handleStorySelectionFromOverview(index)}
              aria-pressed={Boolean(entry.storySelected)}
            >
              {entry.storySelected ? "Remove from Story" : "Select for Story"}
            </button>
          </div>
        ) : null}
      </article>
    );
  }

  const handleImportStateChange = useCallback(
    async ({
      summary,
      visit,
    }: {
      summary: ZipImportSummary | null;
      visit: Visit | null;
    }): Promise<BatchImportOutcome | void> => {
      setImportSummary(summary);
      if (!visit) {
        return;
      }

      const incomingBatchId = visit.importBatches?.[0]?.id ?? null;
      const mergedVisit = mergeImportedVisit(latestImportVisitRef.current, visit, {
        observationEngine: overviewObservationEngine,
      });

      if (!mergedVisit) {
        return;
      }

      commitImportVisit(mergedVisit);
      setLatestImportedBatchIdForVision(incomingBatchId);
      setSortingAutoRunBatchId(null);
      setBatchVisionProgress(null);

      const outcome = createBatchImportOutcome(mergedVisit, incomingBatchId);
      if (outcome) {
        setLastBatchImportFeedback(outcome);
      }

      if (incomingBatchId) {
        await runImportedBatchPreflight({
          visit: mergedVisit,
          batchId: incomingBatchId,
          provider: visionProvider,
          commitVisit: commitImportVisit,
          commitTraining: (updater) => {
            const next = updater(latestPlaceTrainingRef.current);
            latestPlaceTrainingRef.current = next;
            setPlaceTraining(next);
          },
          setProgress: setBatchVisionProgress,
          setAutoRunBatchId: setSortingAutoRunBatchId,
        });
      }

      if (outcome) {
        return outcome;
      }
    },
    [overviewObservationEngine, visionProvider]
  );

  function handleReuseArchiveFraming() {
    const visit = latestImportVisitRef.current;
    if (!visit || archiveFramingProgress?.running) return;

    const { reused } = planArchiveFramingReview(visit, new Date().toISOString());
    if (reused.size === 0) return;

    commitImportVisit({
      ...visit,
      imageRecords: (visit.imageRecords ?? []).map((record) => reused.get(record.id) ?? record),
    });
    setReusedArchiveFramingCount(reused.size);
  }

  async function handleAnalyzeArchiveFraming() {
    const visit = latestImportVisitRef.current;
    if (!visit || archiveFramingProgress?.running || batchVisionProgress?.running || detailReviewProgress?.running) return;

    const { needsAnalysis } = planArchiveFramingReview(visit, new Date().toISOString());
    const recordIds = needsAnalysis.slice(0, ARCHIVE_FRAMING_BATCH_SIZE);
    if (recordIds.length === 0) return;

    await runImportedBatchPreflight({
      visit,
      recordIds,
      archiveReview: true,
      provider: visionProvider,
      commitVisit: commitImportVisit,
      commitTraining: commitPlaceTraining,
      setProgress: setArchiveFramingProgress,
      setAutoRunBatchId: setSortingAutoRunBatchId,
    });
  }

  const hasLegacyUnhashedRecords = useMemo(() => {
    return (importVisit?.imageRecords ?? []).some((record) => !record.contentHash);
  }, [importVisit]);

  const galleryVisibleRecordIds = importVisit
    ? timelineItems.flatMap((timelineItem) => {
        if (timelineItem.type === "header") return [];
        const recordId = importVisit.entries[timelineItem.item.index]?.imageRecordId;
        return recordId ? [recordId] : [];
      })
    : [];

  return (
    <main className={`studio ${isEntryReviewMode ? "review-mode" : ""}`}>
      <aside className="sidebar">
        {isEntryReviewMode ? (
          <>
            <section className="sidebar-card sidebar-review-focus-card" data-testid="sidebar-review-focus-section">
              <div>
                <p className="eyebrow">Archive context</p>
                <h3>Current review session</h3>
              </div>

              <div className="archive-overview-grid compact">
                <div>
                  <span>Photographs</span>
                  <strong>{archiveStats.totalPhotographs}</strong>
                </div>
                <div>
                  <span>Batches</span>
                  <strong>{archiveStats.importBatchCount}</strong>
                </div>
                <div>
                  <span>Review progress</span>
                  <strong>{reviewedEntryCount}/{totalImportedEntries}</strong>
                </div>
                <div>
                  <span>Story selected</span>
                  <strong>{archiveStats.storySelected}</strong>
                </div>
              </div>
            </section>

            {latestImportBatch ? (
              <section className="sidebar-card sidebar-review-focus-card" data-testid="sidebar-review-batch-section">
                <div>
                  <p className="eyebrow">Batch provenance</p>
                  <h3>{latestImportBatch.fileName}</h3>
                  <p className="result-count">Imported {formatDateLabel(latestImportBatch.importedAt)}</p>
                  <p className="result-count">
                    {formatBatchImportSummary(
                      latestImportBatch.rawImageCount ?? latestImportBatch.imageCount,
                      latestImportBatch.importedImageCount ?? latestImportBatch.imageCount,
                      latestImportBatch.duplicateSkippedCount ?? 0
                    )}
                  </p>
                </div>
              </section>
            ) : null}

            <section className="sidebar-card sidebar-save-load-card" data-testid="sidebar-drafts-section">
              <div>
                <p className="eyebrow">Draft workspace</p>
                <h3>Save progress</h3>
              </div>

              <div className="collection-stats draft-actions">
                <button type="button" className="secondary-action" onClick={handleSaveDraft} disabled={!importVisit}>
                  Save Draft
                </button>
                <button type="button" className="secondary-action" onClick={() => void handleExportArchiveBackup()} disabled={!hasExportableArchive || isExportingBackup}>
                  {isExportingBackup ? "Preparing backup…" : "Export archive + all anchors"}
                </button>
                {backupExportMessage ? <p className="result-count" role="status">{backupExportMessage}</p> : null}
              </div>
            </section>
          </>
        ) : (
          <>
            <section className="sidebar-filters" aria-label="Archive filters" data-testid="sidebar-filters">
              <p className="eyebrow">Archive filters</p>
              <div className="gallery-toolbar">
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search filenames, location, collection, tags or notes..."
                />

                <select value={collectionFilter} onChange={(event) => setCollectionFilter(event.target.value)}>
                  {collections.map((collection) => (
                    <option key={collection} value={collection}>
                      {collection}
                    </option>
                  ))}
                </select>

                <select
                  value={gallerySortMode}
                  onChange={(event) => setGallerySortMode(event.target.value as GallerySortMode)}
                  aria-label="Gallery sort order"
                  data-testid="gallery-sort-order"
                  disabled={!importVisit}
                >
                  <option value="date">Chronological order</option>
                  <option value="place">Group by place</option>
                </select>

                <select
                  value={suggestionFilter}
                  onChange={(event) => setSuggestionFilter(event.target.value as SuggestionFilter)}
                  aria-label="AI suggestion category filter"
                  disabled={!importVisit}
                >
                  {SUGGESTION_FILTER_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>

                {importVisit ? (
                  <div className="gallery-filter-count">
                    <p className="result-count" role="status" data-testid="gallery-filter-count">
                      {filteredImages.length} photographs match your gallery filters
                    </p>
                    <button type="button" className="secondary-action" onClick={() => document.getElementById("filtered-archive-gallery")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                      View matching photographs
                    </button>
                  </div>
                ) : null}

                <div className="filter-row filter-row-compact" aria-label="Image view filters">
                  <button type="button" className={viewFilter === "all" ? "active" : ""} onClick={() => setViewFilter("all")}>
                    All
                  </button>

                  <button
                    type="button"
                    className={viewFilter === "favorites" ? "active" : ""}
                    onClick={() => setViewFilter("favorites")}
                  >
                    Favorites
                  </button>

                  <button type="button" className={viewFilter === "hero" ? "active" : ""} onClick={() => setViewFilter("hero")}>
                    Hero
                  </button>
                </div>

                <div className="filter-row filter-row-compact" aria-label="Curation filters" data-testid="curation-filters">
                  <button
                    type="button"
                    className={archivePlaceFilter === UNASSIGNED_PLACE_FILTER ? "active" : ""}
                    aria-pressed={archivePlaceFilter === UNASSIGNED_PLACE_FILTER}
                    disabled={!importVisit}
                    onClick={() => setArchivePlaceFilter((current) => (current === UNASSIGNED_PLACE_FILTER ? null : UNASSIGNED_PLACE_FILTER))}
                  >
                    Unassigned place
                  </button>
                  <button
                    type="button"
                    className={archivePlaceFilter === EXTERNAL_PLACE_FILTER ? "active" : ""}
                    aria-pressed={archivePlaceFilter === EXTERNAL_PLACE_FILTER}
                    disabled={!importVisit}
                    data-testid="filter-external"
                    onClick={() => setArchivePlaceFilter((current) => (current === EXTERNAL_PLACE_FILTER ? null : EXTERNAL_PLACE_FILTER))}
                  >
                    {EXTERNAL_PLACE_LABEL} ({placeImageCounts.external})
                  </button>
                  <button
                    type="button"
                    className={archivePlaceFilter === OVERVIEW_PLACE_FILTER ? "active" : ""}
                    aria-pressed={archivePlaceFilter === OVERVIEW_PLACE_FILTER}
                    disabled={!importVisit}
                    data-testid="filter-overview"
                    onClick={() => setArchivePlaceFilter((current) => (current === OVERVIEW_PLACE_FILTER ? null : OVERVIEW_PLACE_FILTER))}
                  >
                    {OVERVIEW_PLACE_LABEL} ({placeImageCounts.overview})
                  </button>
                  <button
                    type="button"
                    className={curationFilters.unreviewedOnly ? "active" : ""}
                    aria-pressed={curationFilters.unreviewedOnly}
                    disabled={!importVisit}
                    onClick={() => setCurationFilters((current) => ({ ...current, unreviewedOnly: !current.unreviewedOnly }))}
                  >
                    Unreviewed
                  </button>
                  <button
                    type="button"
                    className={curationFilters.storySelectedOnly ? "active" : ""}
                    aria-pressed={curationFilters.storySelectedOnly}
                    disabled={!importVisit}
                    onClick={() => setCurationFilters((current) => ({ ...current, storySelectedOnly: !current.storySelectedOnly }))}
                  >
                    Story selected
                  </button>
                  <button
                    type="button"
                    className={curationFilters.showHidden ? "active" : ""}
                    aria-pressed={curationFilters.showHidden}
                    disabled={!importVisit}
                    onClick={() => setCurationFilters((current) => ({ ...current, showHidden: !current.showHidden }))}
                  >
                    Show hidden ({hiddenEntryCount})
                  </button>
                </div>
              </div>

              {importVisit ? (
                <PlaceDetailBulkPanel
                  visit={importVisit}
                  active={placeDetailSelecting}
                  selectedIds={placeDetailSelectedIds}
                  visibleIds={galleryVisibleRecordIds}
                  onActiveChange={handlePlaceDetailSelectingChange}
                  onSelectionChange={setPlaceDetailSelectedIds}
                  onApply={handleBulkApplyPlaceDetail}
                  onUndo={handleBulkUndoPlaceDetail}
                />
              ) : null}
            </section>

            {importVisit ? (
              <section className="sidebar-selection" aria-label="Bulk place assignment" data-testid="sidebar-selection">
                <BulkPlaceAssignPanel
                  visit={importVisit}
                  active={bulkAssigning}
                  selectedIds={bulkSelectedIds}
                  visibleIds={galleryVisibleRecordIds}
                  onActiveChange={handleBulkAssigningChange}
                  onSelectionChange={setBulkSelectedIds}
                  onApply={handleBulkApplyPlaceAssignment}
                  onUndo={handleBulkUndoPlaceAssignment}
                />
              </section>
            ) : null}

            <details className="sidebar-tools" open data-testid="sidebar-tools">
            <summary>Archive tools</summary>
            <div className="sidebar-tools-body">
            <section className={`sidebar-import-shell ${importVisit ? "secondary" : "primary"}`} ref={sidebarImportSectionRef} data-testid="sidebar-import-section">
              <ZipImportPanel
                className="zip-panel"
                onImportStateChange={handleImportStateChange}
              />

              {importSummary ? (
                <div className="sidebar-card import-summary-mini">
                  <span>ZIP ready</span>
                  <strong className="import-summary-mini-filename" title={importSummary.fileName}>
                    {importSummary.fileName}
                  </strong>
                  <p className="result-count">
                    {importSummary.imageCount} supported images found, {importSummary.status}
                  </p>
                </div>
              ) : null}

              {hasLegacyUnhashedRecords ? (
                <p className="result-count">
                  Legacy photographs do not have exact fingerprints and cannot be matched automatically. Duplicate protection applies between imports made after this update.
                </p>
              ) : null}
            </section>

            {importVisit ? (
              <section className="sidebar-card" data-testid="archive-framing-review">
                <h3>Review archive photo types</h3>
                <p className="result-count">
                  Saved analysis to apply: {archiveFramingPlan.reused.size} · Awaiting visual analysis: {archiveFramingPlan.needsAnalysis.length}
                  {archiveFramingPlan.missingImages > 0 ? ` · ${archiveFramingPlan.missingImages} without available image data` : ""}.
                </p>
                <button
                  type="button"
                  className="secondary-action"
                  disabled={archiveFramingPlan.reused.size === 0 || archiveFramingProgress?.running}
                  onClick={handleReuseArchiveFraming}
                >
                  Apply saved analysis ({archiveFramingPlan.reused.size})
                </button>
                {" "}
                <button
                  type="button"
                  className="secondary-action"
                  disabled={archiveFramingPlan.needsAnalysis.length === 0 || archiveFramingProgress?.running || batchVisionProgress?.running || detailReviewProgress?.running}
                  onClick={() => void handleAnalyzeArchiveFraming()}
                >
                  Analyze next {Math.min(ARCHIVE_FRAMING_BATCH_SIZE, archiveFramingPlan.needsAnalysis.length)} archive photos
                </button>
                <p className="result-count">Saved analysis uses no credits. New analysis uses one request per photo for framing and applies photo types.</p>
                {reusedArchiveFramingCount !== null ? (
                  <p className="result-count" role="status">Applied saved analysis to {reusedArchiveFramingCount} {reusedArchiveFramingCount === 1 ? "photo" : "photos"}.</p>
                ) : null}
                {archiveFramingProgress ? (
                  <p className="result-count" role="status">
                    {archiveFramingProgress.running ? "Analyzing" : archiveFramingProgress.stopped ? "Stopped" : "Finished"}{" "}
                    {archiveFramingProgress.completed}/{archiveFramingProgress.total} · {archiveFramingProgress.failed} failed
                    {archiveFramingProgress.stopped ? ` · ${archiveFramingProgress.stopped}` : ""}.
                  </p>
                ) : null}
              </section>
            ) : null}

            {batchOverview.length > 0 ? (
              <section className="sidebar-card archive-batches-card" data-testid="sidebar-batches-section">
                <div className="archive-batches-header">
                  <button
                    type="button"
                    className="archive-batches-toggle"
                    onClick={handleToggleBatchProvenance}
                    aria-expanded={isBatchProvenanceSectionExpanded}
                    aria-controls="sidebar-batch-list"
                    data-testid="sidebar-batches-toggle"
                  >
                    <span className="archive-batches-toggle-label">
                      <p className="eyebrow">Import batches</p>
                      <h3>Batch provenance ({batchOverview.length})</h3>
                    </span>
                    <span className="archive-batches-toggle-state" aria-hidden="true">
                      {isBatchProvenanceSectionExpanded ? "Hide" : "Show"}
                    </span>
                  </button>
                  {activeBatchFilterId ? (
                    <button type="button" className="secondary-action" onClick={() => setActiveBatchFilterId(null)}>
                      Clear filter
                    </button>
                  ) : null}
                </div>

                {isBatchProvenanceSectionExpanded ? (
                  <div className="batch-list" id="sidebar-batch-list" data-testid="sidebar-batch-list">
                    {batchOverview.map(({ batch, captureRange, reviewedCount, totalCount, reviewPercent }) => (
                      <button
                        key={batch.id}
                        type="button"
                        className={`batch-item ${activeBatchFilterId === batch.id ? "active" : ""}`}
                        onClick={() => setActiveBatchFilterId((current) => (current === batch.id ? null : batch.id))}
                        aria-pressed={activeBatchFilterId === batch.id}
                      >
                        <div className="batch-item-header">
                          <span className="batch-item-filename" title={batch.fileName}>
                            {batch.fileName}
                          </span>
                          <span className="batch-item-count">{batch.importedImageCount ?? batch.imageCount} added</span>
                        </div>
                        <p>Imported {formatDateLabel(batch.importedAt)}</p>
                        <p>
                          {formatBatchImportSummary(
                            batch.rawImageCount ?? batch.imageCount,
                            batch.importedImageCount ?? batch.imageCount,
                            batch.duplicateSkippedCount ?? 0
                          )}
                        </p>
                        <p>Capture range: {captureRange}</p>
                        {totalCount > 0 ? (
                          <p>
                            Review progress: {reviewedCount}/{totalCount} ({reviewPercent}%)
                          </p>
                        ) : (
                          <p>No new photographs to review</p>
                        )}
                      </button>
                    ))}
                  </div>
                ) : null}
              </section>
            ) : null}

            <section className="sidebar-card sidebar-save-load-card" data-testid="sidebar-drafts-section">
              <div>
                <p className="eyebrow">Draft workspace</p>
                <h3>Save or load a draft</h3>
                <p className="result-count">
                  Save the current curation session as a draft. Loading a draft replaces the current working archive; a safety snapshot is saved first.
                </p>
              </div>

              <div className="collection-stats draft-actions">
                <button type="button" className="secondary-action" onClick={handleSaveDraft} disabled={!importVisit}>
                  Save Draft
                </button>

                <button type="button" className="secondary-action" onClick={() => void handleExportArchiveBackup()} disabled={!hasExportableArchive || isExportingBackup}>
                  {isExportingBackup ? "Preparing backup…" : "Export archive + all anchors"}
                </button>
                {backupExportMessage ? <p className="result-count" role="status">{backupExportMessage}</p> : null}

                {savedDrafts.length > 0 ? (
                  savedDrafts.map((draftVisit) => (
                    <button
                      key={draftVisit.id}
                      type="button"
                      className={draftWorkspace.activeDraftId === draftVisit.id ? "active" : ""}
                      onClick={() => requestLoadDraft(draftVisit)}
                    >
                      <span>{draftVisit.label}</span>
                      <strong>{draftVisit.visit.entries.length} entries</strong>
                    </button>
                  ))
                ) : (
                  <p className="result-count">No saved drafts yet.</p>
                )}
              </div>
            </section>

            <section className="sidebar-card sidebar-recovery-card" data-testid="sidebar-recovery-section">
              <div>
                <p className="eyebrow">Recovery</p>
                <h3>Restore from backup</h3>
              </div>

              <label className="secondary-action recovery-file-label">
                Restore from backup…
                <input
                  type="file"
                  accept=".json,application/json"
                  data-testid="restore-backup-input"
                  onChange={(event) => void handleBackupFileSelected(event)}
                  disabled={isRecovering}
                  hidden
                />
              </label>

              {pendingRecovery ? (
                <div className="recovery-confirm" role="alertdialog" aria-labelledby="recovery-confirm-title" data-testid="recovery-confirm">
                  <strong id="recovery-confirm-title">
                    {pendingRecovery.kind === "draft"
                      ? `Load draft "${pendingRecovery.draft.label}"?`
                      : `Restore ${pendingRecovery.sourceLabel}?`}
                  </strong>
                  <p>
                    This replaces the current working archive{pendingRecovery.kind === "archive" ? " and all saved drafts" : ""}.
                    The current archive{pendingRecovery.kind === "archive" ? " and drafts are" : " is"} saved first as a safety snapshot you can restore later.
                  </p>
                  <p>Current: {formatRecoveryCounts(getArchiveStateCounts(getCurrentArchiveState()))}</p>
                  <p>
                    Incoming:{" "}
                    {pendingRecovery.kind === "draft"
                      ? `${pendingRecovery.draft.visit.imageRecords?.length ?? pendingRecovery.draft.visit.entries.length} photographs, ${pendingRecovery.draft.visit.entries.length} entries`
                      : formatRecoveryCounts(getArchiveStateCounts(pendingRecovery.state))}
                  </p>
                  {pendingRecovery.kind === "archive" ? (
                    <p>{pendingRecovery.anchorImages?.length ? `This backup includes ${pendingRecovery.anchorImages.length} stored visual anchor images. Existing anchor files will not be overwritten.` : "This is a metadata-only backup; missing anchor images may need to be recovered or imported separately."} Archive previews appear for photos whose thumbnails are stored in this browser; keep the original photo ZIPs separately.</p>
                  ) : null}
                  <div className="recovery-confirm-actions">
                    <button type="button" className="secondary-action" onClick={() => void handleConfirmRecovery()} disabled={isRecovering}>
                      {isRecovering ? "Working…" : "Save snapshot and replace"}
                    </button>
                    <button type="button" className="secondary-action" onClick={() => setPendingRecovery(null)} disabled={isRecovering}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}

              {recoveryMessage ? (
                <p className="result-count" role="status" data-testid="recovery-message" data-tone={recoveryMessage.tone}>
                  {recoveryMessage.text}
                </p>
              ) : null}

              {safetySnapshots.length > 0 ? (
                <ul className="recovery-snapshot-list" data-testid="safety-snapshot-list">
                  {safetySnapshots.map((snapshot) => (
                    <li key={snapshot.id}>
                      <strong>{new Date(snapshot.createdAt).toLocaleString()}</strong>
                      <small>{snapshot.reason}</small>
                      <small>{formatRecoveryCounts(snapshot.counts)}</small>
                      <div className="recovery-confirm-actions">
                        <button type="button" className="secondary-action" onClick={() => void handleRestoreSafetySnapshot(snapshot)} disabled={isRecovering}>
                          Restore
                        </button>
                        <button type="button" className="secondary-action" onClick={() => handleDownloadSafetySnapshot(snapshot)}>
                          Download
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="result-count">No safety snapshots yet. One is saved automatically before any draft load or restore.</p>
              )}
            </section>
            </div>
            </details>
          </>
        )}
      </aside>

      <section className="content">
        {isReviewingEntries && importVisit ? (
          <EntryReview
            visit={importVisit}
            initialEntryIndex={reviewStartIndex}
            onClose={handleCloseEntryReview}
            onEntryUpdated={handleImportEntryUpdated}
            onVisitFinalized={handleVisitFinalized}
            onImageRecordPlaceChanged={handleEntryReviewImageRecordPlaceChanged}
            onExternalClassificationChanged={handleEntryReviewExternalClassificationChanged}
            onOverviewClassificationChanged={handleEntryReviewOverviewChanged}
            onPlaceDetailChanged={handleEntryReviewPlaceDetailChanged}
            onOverviewVisiblePlacesChanged={handleEntryReviewOverviewPlacesChanged}
          />
        ) : (
          <div className="gallery-shell">
            <section className="archive-home-summary" data-testid="archive-home-summary">
              <div>
                <p className="eyebrow">{importVisit ? "Archive home" : "Demo mode"}</p>
                <h2>{importVisit ? "Current archive" : "Current archive not loaded"}</h2>
                <p className="result-count">
                  {importVisit
                    ? `${archiveStats.totalPhotographs} photographs across ${archiveStats.importBatchCount} import batches.`
                    : "Demo collection preview is visible and not part of your archive."}
                </p>
              </div>

              <div className="archive-home-stats">
                <div>
                  <span>Total photographs</span>
                  <strong>{archiveStats.totalPhotographs}</strong>
                </div>
                {importVisit ? (
                  <div>
                    <span>Photographs with previews</span>
                    <strong>{(importVisit.imageRecords ?? []).filter((record) => Boolean(record.thumbnailUrl)).length}/{archiveStats.totalPhotographs}</strong>
                  </div>
                ) : null}
                <div>
                  <span>Import batches</span>
                  <strong>{archiveStats.importBatchCount}</strong>
                </div>
                <div>
                  <span>Date range</span>
                  <strong>{archiveDateRange}</strong>
                </div>
                <button
                  type="button"
                  className="archive-home-stat-button"
                  data-testid="open-selected-timeline"
                  aria-expanded={isSelectedTimelineOpen}
                  onClick={() => setIsSelectedTimelineOpen(true)}
                >
                  <span>Story selected</span>
                  <strong>{archiveStats.storySelected}</strong>
                  <small>View timeline</small>
                </button>
                <button
                  type="button"
                  className="archive-home-stat-button"
                  data-testid="open-story-discovery"
                  onClick={() => setIsStoryDiscoveryOpen(true)}
                >
                  <span>Editorial preview</span>
                  <strong>Story Discovery</strong>
                  <small>AI proposes, you decide</small>
                </button>
                <div>
                  <span>Review progress</span>
                  <strong>{totalImportedEntries > 0 ? `${reviewedEntryCount}/${totalImportedEntries}` : "No archive entries"}</strong>
                </div>
              </div>
            </section>

            {isStoryDiscoveryOpen ? (
              <StoryDiscovery
                photos={storyDiscoveryPhotos}
                matchResults={placeTraining.matchResults}
                onClose={() => setIsStoryDiscoveryOpen(false)}
                onViewStory={() => {
                  setIsStoryDiscoveryOpen(false);
                  setIsSelectedTimelineOpen(true);
                }}
              />
            ) : null}

            {isSelectedTimelineOpen ? (
              <section
                className="selected-timeline"
                data-testid="selected-timeline"
                ref={selectedTimelineRef}
                aria-labelledby="selected-timeline-title"
              >
                <div className="selected-timeline-header">
                  <div>
                    <p className="eyebrow">Story selection</p>
                    <h3 id="selected-timeline-title">{selectedTimelineTitle}</h3>
                    <p className="result-count">Oldest to newest · {selectedTimelineItems.length} selected</p>
                  </div>
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => setIsSelectedTimelineOpen(false)}
                  >
                    Close timeline
                  </button>
                </div>

                {selectedTimelineItems.length > 0 ? (
                  <div className="selected-timeline-grid">
                    {selectedTimelineItems.map(({ image, index, entry, imageRecord }) => {
                      const filename = getImageFilename(image, imageRecord);
                      const thumbnailSrc = resolveGalleryThumbnailSrc(image, imageRecord);
                      const placeLabel = imageRecord?.placeId
                        ? getPlaceById(imageRecord.placeId)?.displayName ?? "Unknown"
                        : isExternalRecord(imageRecord)
                          ? EXTERNAL_PLACE_LABEL
                          : isOverviewRecord(imageRecord)
                            ? OVERVIEW_PLACE_LABEL
                            : "Unknown";

                      return (
                        <article
                          key={entry?.id ?? image.id}
                          className="selected-timeline-card"
                          data-testid={`selected-timeline-card-${entry?.id ?? image.id}`}
                        >
                          <PreviewThumbnailButton
                            className="selected-timeline-preview"
                            target={{
                              src: thumbnailSrc,
                              filename,
                              placeLabel,
                              alt: image.alt,
                              onOpenInReview: () => openReviewWithIndex(index),
                            }}
                            onOpen={openImagePreview}
                          >
                            {thumbnailSrc ? <img src={thumbnailSrc} alt="" /> : <span>No preview</span>}
                          </PreviewThumbnailButton>
                          <div className="selected-timeline-card-copy">
                            <time>{formatDateLabel(imageRecord?.captureDate)}</time>
                            <strong title={filename}>{filename}</strong>
                            <span>{placeLabel}</span>
                          </div>
                          <button
                            type="button"
                            className="selected-timeline-remove"
                            onClick={() => handleStorySelectionFromOverview(index)}
                          >
                            Remove from Story
                          </button>
                        </article>
                      );
                    })}
                  </div>
                ) : (
                  <div className="selected-timeline-empty">
                    <strong>No photographs selected yet.</strong>
                    <p>Select photographs from the archive to build a place timeline.</p>
                  </div>
                )}
              </section>
            ) : null}

            <section className="studio-workflow" aria-label="Studio workflow" data-testid="studio-workflow">
              <p className="eyebrow studio-workflow-label">The studio workflow</p>
              <ol className="studio-workflow-steps">
                <li>
                  <span className="studio-workflow-number" aria-hidden="true">01</span>
                  <div><strong>Import ZIPs</strong><small>Add photographs to the archive.</small></div>
                </li>
                <li>
                  <span className="studio-workflow-number" aria-hidden="true">02</span>
                  <div><strong>AI analysis</strong><small>Analyze and match new photos.</small></div>
                </li>
                <li>
                  <span className="studio-workflow-number" aria-hidden="true">03</span>
                  <div><strong>Confirm places</strong><small>Review the Sorting Queue.</small></div>
                </li>
                <li>
                  <span className="studio-workflow-number" aria-hidden="true">04</span>
                  <div><strong>Curate Story</strong><small>Review and refine suggestions.</small></div>
                </li>
              </ol>
            </section>

            <LivingMapPanel
              selectedPlaceId={archivePlaceFilter}
              onPlaceSelect={setArchivePlaceFilter}
              placeCounts={importVisit ? placeImageCounts : undefined}
            />

            {importVisit ? (
              <PlaceSortingQueue
                visit={importVisit}
                training={placeTraining}
                getTraining={() => latestPlaceTrainingRef.current}
                onTrainingChange={commitPlaceTraining}
                onAssign={handleSortingAssign}
                onBulkAssign={handleSortingBulkAssign}
                onSetAside={(proposal) => commitPlaceTraining((current) => setPhotoAside(current, proposal))}
                onReturnToQueue={(imageRecordId) => commitPlaceTraining((current) => returnPhotoToQueue(current, imageRecordId))}
                visionProvider={visionProvider}
                autoRunImportedBatchId={sortingAutoRunBatchId}
              />
            ) : null}

            {importVisit && archivePlaceFilter && getPlaceById(archivePlaceFilter) ? (
              <PlaceTrainingPanel
                key={getPlaceById(archivePlaceFilter)?.id}
                place={getPlaceById(archivePlaceFilter) as NonNullable<ReturnType<typeof getPlaceById>>}
                visit={importVisit}
                training={placeTraining}
                getTraining={() => latestPlaceTrainingRef.current}
                onTrainingChange={commitPlaceTraining}
                onApproveMatch={handleApprovePlaceMatch}
                onReassignMatch={handleReassignPlaceMatch}
                onMarkUnsure={handleMarkPlaceMatchUnsure}
                onUndoReview={handleUndoPlaceReview}
                visionProvider={visionProvider}
              />
            ) : null}

            <section className="archive-attention-card" data-testid="archive-next-action">
              <div>
                <p className="eyebrow">Next useful action</p>
                <h3>{primaryArchiveAction.label}</h3>
                <p className="result-count">{primaryArchiveAction.hint}</p>
              </div>

              {visionDiscoverySummary ? (
                <section className="vision-engine-summary" data-testid="vision-engine-summary" aria-live="polite" ref={visionSummaryRef}>
                  <div className="vision-engine-summary-header">
                    <p className="eyebrow">Place Discovery</p>
                    <p className="result-count">
                      {visionDiscoverySummary.analyzedImageCount} images processed for place discovery
                      {visionDiscoverySummary.analysisScope === "import-batch" ? " (latest import)" : " (full archive)"}
                    </p>
                  </div>

                  <p className="result-count">
                    {visionDiscoverySummary.candidatePlaceGroupCount} candidate place groups
                  </p>

                  {visionDiscoverySummary.candidatePlaceGroups.length > 0 ? (
                    <details
                      className="vision-engine-groups-panel"
                      data-testid="vision-groups-panel"
                      open={isDiscoveryGroupsOpen}
                      onToggle={(event) => setIsDiscoveryGroupsOpen(event.currentTarget.open)}
                    >
                    <summary>Candidate place groups ({visionDiscoverySummary.candidatePlaceGroups.length})</summary>
                    <div className="vision-engine-groups">
                      {visionDiscoverySummary.candidatePlaceGroups.map((group) => {
                        const {
                          representativeRecord,
                          representativeLabel,
                          memberRecords,
                          actionablePoolSize,
                          remainingAfterBatchCount,
                        } = getVisionReviewBatch(group);
                        const batchSize = memberRecords.length + (representativeRecord ? 1 : 0);
                        const representativeThumbnailSrc = createThumbnailUrlForRecord(representativeRecord);
                        const selectedPlaceId = selectedPlaceByVisionGroupId[group.id] ?? "";

                        return (
                          <article key={group.id} className="vision-engine-group-item" data-testid={`vision-group-card-${group.id}`}>
                            <div className="vision-engine-group-image-column">
                              <div className="vision-engine-group-representative-wrapper">
                                {representativeRecord ? (
                                <PreviewThumbnailButton
                                  className="vision-engine-group-image-button vision-engine-group-representative"
                                  testId={`vision-group-representative-${group.id}`}
                                  target={{
                                    src: representativeThumbnailSrc,
                                    filename: representativeLabel,
                                    placeLabel: getPlaceById(representativeRecord.placeId ?? "")?.displayName ?? "Unassigned",
                                    onOpenInReview: () => openReviewForImageRecord(representativeRecord.id, group.id),
                                  }}
                                  onOpen={openImagePreview}
                                >
                                  {representativeThumbnailSrc ? (
                                    <img src={representativeThumbnailSrc} alt="" data-object-fit="contain" />
                                  ) : (
                                    <span>No preview</span>
                                  )}
                                </PreviewThumbnailButton>
                                ) : (
                                  <span className="vision-engine-group-image-button vision-engine-group-representative">No preview</span>
                                )}

                                {representativeRecord ? (
                                  <button
                                    type="button"
                                    className="vision-engine-group-remove-image vision-engine-group-remove-representative"
                                    onClick={() => handleExcludeImageFromVisionGroup(group.id, representativeRecord.id)}
                                    aria-label={`Remove ${representativeLabel} from this place group`}
                                    title="Remove from group"
                                  >
                                    ×
                                  </button>
                                ) : null}
                              </div>
                              <div className="vision-engine-group-preview-strip" data-testid={`vision-group-preview-strip-${group.id}`}>
                                {memberRecords.map((record) => {
                                  const previewSrc = createThumbnailUrlForRecord(record);

                                  return (
                                    <div
                                      key={record.id}
                                      className="vision-engine-group-preview-wrapper"
                                    >
                                      <PreviewThumbnailButton
                                        className="vision-engine-group-image-button vision-engine-group-preview-button"
                                        testId={`vision-group-preview-${group.id}-${record.id}`}
                                        target={{
                                          src: previewSrc,
                                          filename: record.filename,
                                          placeLabel: getPlaceById(record.placeId ?? "")?.displayName ?? "Unassigned",
                                          onOpenInReview: () => openReviewForImageRecord(record.id, group.id),
                                        }}
                                        onOpen={openImagePreview}
                                      >
                                        {previewSrc ? (
                                          <img
                                            src={previewSrc}
                                            alt=""
                                            data-object-fit="contain"
                                          />
                                        ) : (
                                          <span>No preview</span>
                                        )}
                                      </PreviewThumbnailButton>

                                      <button
                                        type="button"
                                        className="vision-engine-group-remove-image"
                                        onClick={() => handleExcludeImageFromVisionGroup(group.id, record.id)}
                                        aria-label={`Remove ${record.filename} from this place group`}
                                        title="Remove from group"
                                      >
                                        ×
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>

                            <div className="vision-engine-group-details-column">
                              <div className="vision-engine-group-primary-metadata">
                                <strong>{group.imageRecordIds.length} photographs</strong>
                                <div>
                                  <span>Confidence</span>
                                  <strong>{formatPercent(group.confidence)}</strong>
                                </div>
                              </div>

                              <p
                                className="result-count vision-engine-group-batch-progress"
                                data-testid={`vision-group-batch-progress-${group.id}`}
                              >
                                Reviewing {batchSize} of {actionablePoolSize} · {remainingAfterBatchCount} remaining
                              </p>

                              <label className="vision-engine-group-assign-label" htmlFor={`vision-place-select-${group.id}`}>
                                Canonical place
                              </label>
                              <div className="vision-engine-group-assign-row">
                                <div className="vision-engine-group-assign-select-column">
                                  <select
                                    id={`vision-place-select-${group.id}`}
                                    data-testid={`vision-place-select-${group.id}`}
                                    value={selectedPlaceId}
                                    onChange={(event) => handleVisionGroupPlaceSelection(group.id, event.target.value)}
                                  >
                                    <option value="">Select place...</option>
                                    {canonicalPlaces.map((place) => (
                                      <option key={place.id} value={place.id}>
                                        {place.displayName}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                {selectedPlaceId && (
                                  <button
                                    type="button"
                                    className="place-map-toggle"
                                    onClick={() => setOpenPlaceMapGroupId(openPlaceMapGroupId === group.id ? null : group.id)}
                                    data-testid={`vision-place-map-toggle-${group.id}`}
                                    title="Show place map reference"
                                  >
                                    {openPlaceMapGroupId === group.id ? "Hide map" : "Show map"}
                                  </button>
                                )}
                              </div>
                              {batchSize > 0 ? (
                                <button
                                  type="button"
                                  className="secondary-action vision-engine-group-approve"
                                  data-testid={`vision-place-approve-${group.id}`}
                                  onClick={() => handleApproveVisionGroupPlace(group)}
                                  disabled={!selectedPlaceId}
                                >
                                  Approve place for {batchSize} photographs
                                </button>
                              ) : (
                                <p
                                  className="vision-engine-group-approval-resolved"
                                  data-testid={`vision-place-approval-resolved-${group.id}`}
                                >
                                  Already assigned
                                </p>
                              )}

                              {openPlaceMapGroupId === group.id && selectedPlaceId && (
                                <div className="place-map-overlay" onClick={() => setOpenPlaceMapGroupId(null)}>
                                  <div
                                    className="place-map-popover"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <PlaceMapReference
                                      selectedPlaceId={selectedPlaceId}
                                      onClose={() => setOpenPlaceMapGroupId(null)}
                                    />
                                  </div>
                                </div>
                              )}

                              <p className="result-count vision-engine-group-representative-label">Representative: {representativeLabel}</p>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                    </details>
                  ) : null}

                  {placeAssignmentFeedback ? (
                    <p className="result-count" aria-live="polite">{placeAssignmentFeedback}</p>
                  ) : null}
                </section>
              ) : null}

              {importVisit ? (
                <section className="story-analysis-summary" data-testid="story-analysis-summary" aria-live="polite">
                  <div>
                    <p className="eyebrow">Image Analysis</p>
                    <h4>Editorial Recommendations</h4>
                    <p className="result-count">{storyAnalysisSummary.assessedPhotographCount} analyzed images</p>
                    <p className="result-count">{storyAnalysisSummary.recommendationCount} Story recommendations</p>

                    {storyFirstQueue.length > 0 ? (
                      <div className="story-recommendation-previews" data-testid="story-recommendation-previews">
                        {storyFirstQueue.slice(0, 3).map(({ entry, imageRecord, filename, index }) => {
                          const storyRecommendation = entry.analysisSuggestions?.recommendations?.find(
                            (recommendation) => recommendation.kind === "story"
                          );
                          const heroRecommendation = entry.analysisSuggestions?.recommendations?.find(
                            (recommendation) => recommendation.kind === "hero"
                          );
                          const thumbnailSrc = createThumbnailUrlForRecord(imageRecord);
                          const explanation = storyRecommendation?.reasons?.[0];

                          return (
                            <div
                              key={entry.id}
                              className={`story-recommendation-preview${heroRecommendation ? " is-hero-recommendation" : ""}`}
                            >
                              <PreviewThumbnailButton
                                className="story-recommendation-image"
                                target={{
                                  src: thumbnailSrc,
                                  filename,
                                  placeLabel: getPlaceById(imageRecord?.placeId ?? "")?.displayName ?? "Unassigned",
                                  onOpenInReview: () => openReviewWithIndex(index),
                                }}
                                onOpen={openImagePreview}
                              >
                                {thumbnailSrc ? <img src={thumbnailSrc} alt="" /> : <span>No preview</span>}
                                {heroRecommendation ? <span className="hero-recommendation-badge">Hero</span> : null}
                              </PreviewThumbnailButton>
                              <button
                                type="button"
                                className="story-recommendation-copy"
                                onClick={() => openReviewWithIndex(index)}
                                aria-label={`Open ${filename}`}
                              >
                                <strong>{filename}</strong>
                                {explanation ? <small>{explanation}</small> : null}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                  <div>
                    <button
                      type="button"
                      className="secondary-action story-analysis-run"
                      data-testid="analyze-latest-batch"
                      onClick={() => void handleAnalyzeLatestBatch()}
                      disabled={batchVisionProgress?.running}
                    >
                      {batchVisionProgress?.running
                        ? `Analyzing ${batchVisionProgress.completed} / ${batchVisionProgress.total}`
                        : "Analyze new images"}
                    </button>

                    {batchVisionProgress && !batchVisionProgress.running ? (
                      <p className="result-count" data-testid="batch-vision-result">
                        {batchVisionProgress.total === 0
                          ? "All new images analyzed"
                          : `${batchVisionProgress.completed - batchVisionProgress.failed} images analyzed${
                              batchVisionProgress.failed > 0
                                ? ` · ${batchVisionProgress.failed} failed`
                                : ""
                            }`}
                      </p>
                    ) : null}

                    <button
                      type="button"
                      className="secondary-action story-analysis-run"
                      data-testid="run-story-analysis"
                      onClick={handleRunStoryAnalysis}
                    >
                      Update Story recommendations
                    </button>
                  </div>
                </section>
              ) : null}

              <button type="button" className="primary-action" onClick={handlePrimaryArchiveAction} data-testid="primary-next-action">
                {primaryArchiveAction.label}
              </button>

              {lastBatchImportFeedback ? (
                <div className="import-feedback-inline" aria-live="polite">
                  <p className="result-count">✓ {lastBatchImportFeedback.fileName} imported</p>
                  <p className="result-count">
                    {formatBatchImportSummary(
                      lastBatchImportFeedback.rawImageCount,
                      lastBatchImportFeedback.importedImageCount,
                      lastBatchImportFeedback.duplicateSkippedCount
                    )}
                  </p>
                  <p className="result-count">
                    Archive now contains {lastBatchImportFeedback.totalPhotographs} photographs in {lastBatchImportFeedback.totalBatches} batches.
                  </p>
                </div>
              ) : null}

              {importVisit ? (
                <>
                  <div className="review-queue-controls inline">
                    <button
                      type="button"
                      className="secondary-action"
                      onClick={() => startReviewQueue("story-first")}
                      disabled={storyFirstQueue.length === 0}
                    >
                      Story-first queue ({storyFirstQueue.length})
                    </button>
                    <button
                      type="button"
                      className="secondary-action"
                      onClick={() => startReviewQueue("needs-confirmation")}
                      disabled={needsConfirmationQueue.length === 0}
                    >
                      Needs confirmation ({needsConfirmationQueue.length})
                    </button>
                  </div>

                  {aiInboxGroups.length > 0 ? (
                    <div className="ai-inbox-groups inline" data-testid="ai-inbox-main">
                      {aiInboxGroups.map((group) => (
                        <div key={group.key} className="ai-group">
                          <div className="ai-group-header">
                            <strong>{group.title}</strong>
                            <span>{group.items.length}</span>
                          </div>

                          <div className="ai-group-items">
                            {group.items.slice(0, 3).map((item) => {
                              const entry = importVisit.entries[item.index];
                              const topCategory = entry?.analysisSuggestions?.categories?.[0];

                              return (
                                <button
                                  key={item.entryId}
                                  type="button"
                                  className="ai-suggestion-item"
                                  onClick={() => openReviewWithIndex(item.index)}
                                >
                                  <span>{item.filename}</span>
                                  <small>
                                    {topCategory ? mapSuggestionCategoryLabel(topCategory) : "suggestion"}
                                    {typeof item.confidence === "number" ? ` • ${Math.round(item.confidence * 100)}%` : ""}
                                  </small>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="result-count" data-testid="demo-collection-label">Demo collection preview (not part of your archive).</p>
              )}

              {activeBatchFilterId ? <p className="result-count">Batch filter is active.</p> : null}
            </section>

            {importVisit && timelineItems.length === 0 ? (
              <div className="selected-timeline-empty" data-testid="gallery-empty">
                <strong>No photographs match these filters.</strong>
                {hasActiveGalleryFilters ? (
                  <button type="button" className="secondary-action" onClick={handleClearGalleryFilters}>
                    Clear filters
                  </button>
                ) : null}
              </div>
            ) : null}

            {importVisit ? (
              <div className="archive-gallery-order" id="filtered-archive-gallery">
                <div>
                  <span className="eyebrow">Filtered archive gallery</span>
                  <p className="result-count" data-testid="gallery-photo-count">{filteredImages.length} photographs</p>
                </div>
                <div className="filter-row filter-row-compact" aria-label="Gallery view order">
                  <button type="button" className={gallerySortMode === "date" ? "active" : ""} aria-pressed={gallerySortMode === "date"} onClick={() => setGallerySortMode("date")}>Chronological order</button>
                  <button type="button" className={gallerySortMode === "place" ? "active" : ""} aria-pressed={gallerySortMode === "place"} onClick={() => setGallerySortMode("place")}>Group by place</button>
                </div>
              </div>
            ) : null}
            {importVisit && suggestionFilter === "detail-image" ? (
              <div className="archive-gallery-order" data-testid="detail-review-controls">
                <div>
                  <span className="eyebrow">Visual detail review</span>
                  <p className="result-count">{filteredImages.length} visible candidates · {pendingDetailCandidates.length} awaiting visual analysis</p>
                  <p className="result-count">Checks only the actual motif, using a smaller AI model. Place assignments and Story choices stay unchanged. Marked detail images are in the AI category filter.</p>
                  {detailReviewProgress ? (
                    <p className="result-count" role="status">
                      {detailReviewProgress.running ? "Analyzing" : detailReviewProgress.stopped ? "Stopped" : "Finished"} {detailReviewProgress.completed}/{detailReviewProgress.total} · {detailReviewProgress.failed} failed
                      {detailReviewProgress.model ? ` · ${detailReviewProgress.confirmed} details · ${detailReviewProgress.removed} not details · ${detailReviewProgress.uncertain} uncertain · ${detailReviewProgress.model} · ${detailReviewProgress.inputTokens} input / ${detailReviewProgress.outputTokens} output tokens` : ""}
                      {detailReviewProgress.stopped ? ` · ${detailReviewProgress.stopped}` : ""}
                    </p>
                  ) : null}
                </div>
                <button type="button" className="secondary-action" disabled={pendingDetailCandidates.length === 0 || detailReviewProgress?.running || batchVisionProgress?.running} onClick={() => void handleVerifyDetailCandidates()}>
                  {detailReviewProgress?.running ? "Checking details…" : `Verify next ${Math.min(DETAIL_REVIEW_BATCH_SIZE, pendingDetailCandidates.length)} detail candidates`}
                </button>
              </div>
            ) : null}
            <section className="gallery-grid">
              {timelineItems.map((timelineItem, timelineIndex) => {
                if (timelineItem.type === "header") {
                  return (
                    <div key={`header-${timelineItem.groupKey}-${timelineIndex}`} className="timeline-date-header" role="heading" aria-level={3}>
                      <span>{timelineItem.label}</span>
                    </div>
                  );
                }

                return renderGalleryCard(timelineItem.item);
              })}
            </section>
          </div>
        )}
      </section>

      {!isEntryReviewMode && showBackToTop ? (
        <button
          type="button"
          className="archive-back-to-top"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          aria-label="Back to top"
        >
          <span aria-hidden="true">↑</span> Back to top
        </button>
      ) : null}

      {imagePreviewLightbox}

      {selectedImage && (
        <div className="detail-overlay" onClick={() => setSelectedImage(null)}>
          <article className="detail-panel" onClick={(event) => event.stopPropagation()}>
            <button className="close-button" onClick={() => setSelectedImage(null)}>
              Close
            </button>

            <div className="detail-image">
              <img src={selectedImage.src} alt={selectedImage.alt} />
            </div>

            <div className="detail-body">
              <p className="collection">{selectedImage.collection}</p>
              <h2>{selectedImage.title}</h2>

              <div className="meta-list">
                {renderMeta("Role", selectedImage.storyRole)}
                {renderMeta("Season", selectedImage.season)}
                {renderMeta("Location", selectedImage.location)}
                {renderMeta("Mood", selectedImage.mood)}
                {renderMeta("Light", selectedImage.light)}
                {renderMeta("Material", selectedImage.material)}
                {renderMeta("Composition", selectedImage.composition)}
                {renderMeta("Import", selectedImage.importSource)}
              </div>

              <div className="tag-row">
                {selectedImage.tags.map((tag) => (
                  <span key={tag}>{tag}</span>
                ))}
              </div>

              {selectedImage.notes && <p className="detail-notes">{selectedImage.notes}</p>}
            </div>
          </article>
        </div>
      )}
    </main>
  );
}

export default App;
