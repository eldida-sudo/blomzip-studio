import type { ImageItem } from "../data/demoImages";

export interface Place {
  id: string;
  name: string;
  slug: string;
  description?: string;

  location?: Location;

  visits: Visit[];
  stories?: Story[];
}

export interface Visit {
  id: string;

  placeId: string;

  date: string;

  weather?: Weather;

  entries: Entry[];

  imageCount?: number;
  importedImageFiles?: string[];
  imageRecords?: ImageRecord[];
  importBatches?: ImportBatch[];
  status?: string;
}

export interface ImportBatch {
  id: string;
  fileName: string;
  importedAt: string;
  imageCount: number;
  rawImageCount?: number;
  importedImageCount?: number;
  duplicateSkippedCount?: number;
  sourceMetadata?: Record<string, unknown>;
}

export interface ImageOccurrence {
  importBatchId: string;
  filename: string;
  sourcePath: string;
  importedAt: string;
}

export interface DraftVisit {
  id: string;
  label: string;
  createdAt: string;
  savedAt: string;
  visit: Visit;
  studioImages: ImageItem[];
}

export interface DraftWorkspace {
  drafts: DraftVisit[];
  activeDraftId: string | null;
}

export interface ExternalClassification {
  classifiedAt: string;
}

export interface OverviewClassification {
  classifiedAt: string;
  source?: "ai" | "curator";
  // Optional secondary references only; never a primary assignment or a visual anchor.
  visiblePlaceIds?: string[];
}

export type PlaceFrameType = "focused-place" | "courtyard-overview" | "close-up" | "multiple-places" | "unclear";

export interface PlaceFrameAssessment {
  frameType: PlaceFrameType;
  confidence: number;
  reason: string;
  /** Canonical place that is visually primary when frameType is focused-place. */
  primaryPlaceId?: string | null;
  /** Other canonical places visible in the frame; never primary assignments. */
  secondaryVisiblePlaceIds?: string[];
  /** Version of the matching policy applied after this framing assessment. */
  matchPromptVersion?: number;
  /** Revision of the independent visual detail classification policy. */
  detailReviewVersion?: number;
}

export interface PlaceDetailClassification {
  classifiedAt: string;
}

/** Independent visual review: never used as geographic evidence or Story selection. */
export interface DetailAssessment {
  version: number;
  classification: "detail" | "not-detail" | "uncertain";
  confidence: number;
  reason: string;
  model: string;
}

export interface ImageRecord {
  id: string;
  importBatchId?: string;
  placeId?: string;
  filename: string;
  fileSize: number;
  format: string;
  sourcePath: string;
  captureDate?: string;
  width?: number;
  height?: number;
  aspectRatio?: number;
  orientation?: "portrait" | "landscape" | "square";
  mimeType?: string;
  timelineIndex?: number;
  thumbnailUrl?: string;
  placeFrameAssessment?: PlaceFrameAssessment;
  detailAssessment?: DetailAssessment;

  // Exact content fingerprint and occurrence provenance
  contentHash?: string;
  additionalOccurrences?: ImageOccurrence[];

  // Curator-set only: photographed outside the courtyard (e.g. inspiration). Never inferred from model output.
  // Independent of placeId; removing it restores the photograph to the normal archive pool.
  externalClassification?: ExternalClassification;

  // AI may mark only high-confidence broad courtyard overviews; curators can also set or clear it.
  // Independent of placeId and externalClassification; never a primary assignment or visual anchor.
  overviewClassification?: OverviewClassification;
  /** Set when a curator removes the overview label, so later visual reviews respect that decision. */
  overviewAutoMarkDismissed?: boolean;

  // Curator-set only: a close-up that belongs to the Canonical Place in `placeId` but has no reliable landmarks.
  // The place is always the record's single `placeId`; this only marks the photograph as non-geographical evidence
  // (never matched, sorted or used as a visual anchor). Removing it keeps the place assignment.
  placeDetailClassification?: PlaceDetailClassification;

  // Sidecar-provided metadata
  location?: Location;
  notes?: string;
  tags?: string[];
  custom?: Record<string, string | number | boolean>;
}

// Reference image used to teach Studio what one canonical place looks like.
// It is NOT an archive photograph; its bytes live in IndexedDB, never in ArchiveState.
export interface PlaceVisualAnchor {
  id: string;
  placeId: string;
  filename: string;
  mimeType: string;
  createdAt: string;
  width?: number;
  height?: number;
  source: "upload" | "archive-photo";
  sourceImageRecordId?: string;
}

export type PlaceMatchClassification = "SAME_PLACE" | "NEARBY_CONTEXT" | "DIFFERENT_PLACE";

export type PlaceMatchStatus = "pending" | "approved" | "rejected";

export type PlaceMatchReviewDecision = "reassigned" | "unsure";

// "reassigned" is confirmed negative feedback for result.placeId. "unsure" is not evidence either way.
export interface PlaceMatchReview {
  decision: PlaceMatchReviewDecision;
  assignedPlaceId?: string;
  decidedAt: string;
}

export interface PlaceMatchEvaluationSnapshot {
  classification: PlaceMatchClassification;
  matchedFeatures?: string[];
  score: number;
  reason: string;
  provider: string;
  analysisVersion: number;
  engineVersion?: string;
  matchedAt: string;
}

export interface PlaceMatchResult {
  id: string;
  placeId: string;
  imageRecordId: string;
  // Absent on results saved before classification existed; those are treated as unverified.
  classification?: PlaceMatchClassification;
  matchedFeatures?: string[];
  score: number;
  reason: string;
  provider: string;
  analysisVersion: number;
  engineVersion?: string;
  matchedAt: string;
  status: PlaceMatchStatus;
  review?: PlaceMatchReview;
  previousEvaluations?: PlaceMatchEvaluationSnapshot[];
}

// Derived from one exact anchor set; a different key means the signature is stale.
export interface PlaceSignatureCacheEntry {
  anchorSetKey: string;
  signature: { core: string[]; supporting: string[]; contextual: string[] };
  provider: string;
  derivedAt: string;
}

export type PlaceSortingProposalStatus = "proposed" | "uncertain" | "unassigned" | "incomplete";

// Audit trail of curator decisions in the sorting queue, kept for later error analysis only.
// It is never used as training data or to create anchors.
export interface PlaceSortingCorrection {
  id: string;
  imageRecordId: string;
  decision: "approved" | "corrected" | "unsure";
  proposalStatus: PlaceSortingProposalStatus;
  proposedPlaceId?: string;
  assignedPlaceId?: string;
  candidates: { placeId: string; classification: PlaceMatchClassification; score: number }[];
  decidedAt: string;
}

export interface PlaceTrainingState {
  anchorsByPlaceId: Record<string, PlaceVisualAnchor[]>;
  matchResults: PlaceMatchResult[];
  signatureCache?: Record<string, PlaceSignatureCacheEntry>;
  sortingCorrections?: PlaceSortingCorrection[];
}

export interface Entry {
  id: string;
  imageRecordId: string;
  visitId: string;
  status: "new";
  notes: string;
  tags: string[];
  observations: Observation[];
  analysisSuggestions?: EntryAnalysisSuggestions;
  visualAnalysis?: VisualAnalysisResult;
  favorite?: boolean;
  hero?: boolean;
  storySelected?: boolean;
  hidden?: boolean;
  privacyStatus?: PrivacyStatus;
  reviewed?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type PrivacyStatus = "clear" | "review-required" | "privacy-safe";

// Narrow set of genuine, pixel-grounded signals a vision provider can report.
// "negative-space" and "focal-structure" are reserved for future Hero analysis
// and are intentionally not consumed by Story v0.2.
export type VisualEvidenceSignalId =
  | "human-activity"
  | "spatial-overview"
  | "place-legibility"
  | "visible-change-cue"
  | "vegetation-state"
  | "negative-space"
  | "focal-structure"
  | "person-detected"
  | "face-detected"
  | "readable-registration-plate";

export interface VisualEvidenceSignal {
  signal: VisualEvidenceSignalId;
  confidence: number;
  detail: string;
  provider: string;
  analysisVersion: number;
}

// Result of genuine, curator-triggered visual analysis of a single image.
// Kept distinct from mock Observations and from editorial EntryRecommendation evidence.
export type HeroAssessmentRole =
  | "place_hero"
  | "story_hero"
  | "both"
  | "neither";

export interface HeroEmotionalConnection {
  score: number;
  quality: string;
  evidence: string;
}

export interface HeroAssessment {
  score: number;
  role: HeroAssessmentRole;
  focalClarity: number;
  composition: number;
  light: number;
  atmosphere: number;
  placeLegibility: number;
  editorialUsability: number;
  emotionalConnection: HeroEmotionalConnection;
  reason: string;
}

export interface VisualAnalysisResult {
  signals: VisualEvidenceSignal[];
  heroAssessment?: HeroAssessment;
  placeFrameAssessment?: PlaceFrameAssessment;
  provider: string;
  generatedAt: string;
  analysisVersion: number;
}

export type EntrySuggestionCategory =
  | "story-candidate"
  | "hero-candidate"
  | "favorite-candidate"
  | "strong-change"
  | "overview-image"
  | "detail-image"
  | "by-place"
  | "needs-review"
  | "low-confidence"
  | "possible-duplicates";

export type EntryRecommendationKind = "story" | "hero" | "favorite";

export interface EntryRecommendationEvidence {
  signal: string;
  contribution?: number;
  detail?: string;
}

export interface EntryRecommendation {
  kind: EntryRecommendationKind;
  score: number;
  reasons: string[];
  evidence: EntryRecommendationEvidence[];
  engine: string;
  generatedAt: string;
  analysisVersion: number;
}

export interface EntryAnalysisSuggestions {
  engine: "mock-observation-engine" | "future-vision-engine";
  generatedAt: string;
  confidence: number;
  categories: EntrySuggestionCategory[];
  possibleDuplicateEntryIds?: string[];
  recommendations?: EntryRecommendation[];
}

export interface Observation {
  id: string;
  entryId: string;
  type: string;
  confidence?: number;
  source: "ai" | "user" | "mock-ai";
  value: string;
  createdAt: string;
  reviewed: boolean;
  accepted?: boolean;
}

export interface FieldNote {
  id: string;

  text: string;

  author?: string;

  createdAt: string;
}

export interface Photo {
  id: string;

  url: string;

  caption?: string;
}

export interface Story {
  id: string;

  title: string;

  body: string;
}

export interface Weather {
  temperature?: number;

  conditions?: string;
}

export interface Location {
  latitude?: number;

  longitude?: number;
}

export type ObservationType =
  | "plant"
  | "wildlife"
  | "maintenance"
  | "change"
  | "season"
  | "general";