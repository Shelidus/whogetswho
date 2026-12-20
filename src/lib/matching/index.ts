export {
  buildBipartiteGraph,
  DEFAULT_MAX_GROUP_SIZE,
  DEFAULT_MIN_GROUP_SIZE,
  DEFAULT_MIN_SIZE_FOR_EXCLUSIONS,
} from './graph';
export { checkFeasibility, checkGraphFeasibility, runHopcroftKarp } from './feasibility';
export { DEFAULT_MAX_REJECTION_ATTEMPTS, generateAssignments, verifyAssignments } from './draw';
export {
  MatchingError,
  type Assignment,
  type BipartiteGraph,
  type DrawOptions,
  type DrawResult,
  type ExclusionRule,
  type FeasibilityBottleneck,
  type FeasibilityResult,
  type MatchingErrorCode,
  type MatchingInput,
  type MatchingOptions,
  type ParticipantId,
  type SamplingMethod,
} from './types';
