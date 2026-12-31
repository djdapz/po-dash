import type {
  AppIssue,
  BottleTare,
  ChildProfile,
  CreateFeedInput,
  CreateIssueInput,
  CreateWeightInput,
  FeedRecord,
  IssuePriority,
  IssueStatus,
  ReplaceBottleTaresInput,
  SleepLog,
  CreateSleepInput,
  UpdateSleepInput,
  UpdateFeedInput,
  UpdateIssueInput,
  UpdateSettingsInput,
  UpdateWeightInput,
  WeightLog,
} from '@po/shared';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export interface CreateFeedResult {
  feed: FeedRecord;
  created: boolean;
}

export interface FeedsRepository {
  listFeeds(childId: string): Promise<FeedRecord[]>;
  getFeedById(childId: string, feedId: string): Promise<FeedRecord | null>;
  createFeed(child: ChildProfile, input: CreateFeedInput): Promise<CreateFeedResult>;
  updateFeed(
    child: ChildProfile,
    feedId: string,
    input: UpdateFeedInput
  ): Promise<FeedRecord | null>;
  softDeleteFeed(childId: string, feedId: string): Promise<FeedRecord | null>;
  restoreFeed(childId: string, feedId: string): Promise<FeedRecord | null>;
}

export interface ProfileRepository {
  getChildBySlug(slug: string): Promise<ChildProfile | null>;
  listWeights(childId: string): Promise<WeightLog[]>;
  createWeight(childId: string, input: CreateWeightInput): Promise<WeightLog>;
  updateWeight(
    childId: string,
    weightId: string,
    input: UpdateWeightInput
  ): Promise<WeightLog | null>;
  softDeleteWeight(childId: string, weightId: string): Promise<WeightLog | null>;
  updateSettings(childId: string, input: UpdateSettingsInput): Promise<ChildProfile | null>;
  listBottleTares(childId: string): Promise<BottleTare[]>;
  replaceBottleTares(
    childId: string,
    input: ReplaceBottleTaresInput
  ): Promise<BottleTare[]>;
  listDismissedWarnings(childId: string): Promise<string[]>;
  dismissWarning(childId: string, key: string): Promise<void>;
  restoreWarning(childId: string, key: string): Promise<void>;
  clearDismissedWarnings(childId: string): Promise<void>;
}

export interface IssuesRepository {
  listIssues(status?: IssueStatus, priority?: IssuePriority): Promise<AppIssue[]>;
  createIssue(input: CreateIssueInput): Promise<AppIssue>;
  updateIssue(issueId: string, input: UpdateIssueInput): Promise<AppIssue | null>;
  reorderIssues(issueIds: string[]): Promise<AppIssue[]>;
  softDeleteIssue(issueId: string): Promise<AppIssue | null>;
}

export interface SleepRepository {
  listSleepLogs(childId: string, limitDays?: number): Promise<SleepLog[]>;
  getSleepLogById(childId: string, sleepId: string): Promise<SleepLog | null>;
  createSleepLog(child: ChildProfile, input: CreateSleepInput): Promise<SleepLog>;
  updateSleepLog(
    child: ChildProfile,
    sleepId: string,
    input: UpdateSleepInput
  ): Promise<SleepLog | null>;
  softDeleteSleepLog(childId: string, sleepId: string): Promise<SleepLog | null>;
  restoreSleepLog(childId: string, sleepId: string): Promise<SleepLog | null>;
}

export interface PoRepository
  extends FeedsRepository,
    ProfileRepository,
    IssuesRepository,
    SleepRepository {
  ping(): Promise<void>;
}

export function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return new Date(String(val)).toISOString();
}

export function toIsoOrNull(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  return toIso(val);
}
