import { and, asc, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { exclusions, groups, participants } from '@/lib/db/schema';
import { checkFeasibility } from '@/lib/matching/feasibility';
import {
  canonicalizeExclusionRules,
  expandExclusionRules,
  reconstructExclusionRules,
  validateExclusionRules,
  type ExclusionIssue,
  type ExclusionRule,
} from '@/lib/validation/exclusions';
import type {
  ExclusionStore,
  GetExclusionsOutcome,
  ReplaceExclusionsOutcome,
} from './types';

const INSERT_CHUNK_SIZE = 1000;

function canEditExclusions(status: string): boolean {
  return status === 'draft' || status === 'open';
}

function addFieldError(fieldErrors: Record<string, string[]>, path: string, message: string): void {
  const existing = fieldErrors[path];
  if (existing) existing.push(message);
  else fieldErrors[path] = [message];
}

function ruleIssueFieldErrors(issues: readonly ExclusionIssue[]): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of issues) {
    const path = issue.ruleIndex !== undefined ? `rules.${issue.ruleIndex}` : 'rules';
    addFieldError(fieldErrors, path, issue.message);
  }
  return fieldErrors;
}

function normalizeRules(rules: readonly ExclusionRule[]): ExclusionRule[] {
  return rules.map((rule) => ({
    giverId: rule.giverId.trim().toLowerCase(),
    excludedId: rule.excludedId.trim().toLowerCase(),
    direction: rule.direction,
  }));
}

export function createDrizzleExclusionStore(db = getDb()): ExclusionStore {
  return {
    async getExclusions(groupId, organiserUserId): Promise<GetExclusionsOutcome> {
      const groupRows = await db
        .select({ excludeMode: groups.excludeMode })
        .from(groups)
        .where(and(eq(groups.id, groupId), eq(groups.organiserUserId, organiserUserId)))
        .limit(1);
      const group = groupRows[0];
      if (!group) return { status: 'group_not_found' as const };

      // GET mirrors the organiser-managed manual rules (the set replaced by
      // PUT) and never reads assignments or participant emails.
      const rows = await db
        .select({
          giverId: exclusions.giverId,
          excludedReceiverId: exclusions.excludedReceiverId,
        })
        .from(exclusions)
        .where(and(eq(exclusions.groupId, groupId), eq(exclusions.source, 'manual')))
        .orderBy(asc(exclusions.giverId), asc(exclusions.excludedReceiverId));
      return {
        status: 'found' as const,
        excludeMode: group.excludeMode,
        rules: reconstructExclusionRules(rows),
      };
    },

    async replaceExclusions(groupId, organiserUserId, data): Promise<ReplaceExclusionsOutcome> {
      const normalizedRules = normalizeRules(data.rules);
      if (data.excludeMode === 'none' && normalizedRules.length > 0) {
        return {
          status: 'invalid_rules',
          fieldErrors: { rules: ['Exclusions must be empty when excludeMode is none.'] },
        };
      }

      const ruleIssues = validateExclusionRules(normalizedRules);
      if (ruleIssues.length > 0) {
        return { status: 'invalid_rules', fieldErrors: ruleIssueFieldErrors(ruleIssues) };
      }

      return db.transaction(async (tx) => {
        // Serialize exclusion replacement, participant opt-out, and group
        // lifecycle/metadata edits on the same owned group row.
        const groupRows = await tx
          .select({ status: groups.status, type: groups.type })
          .from(groups)
          .where(and(eq(groups.id, groupId), eq(groups.organiserUserId, organiserUserId)))
          .limit(1)
          .for('update');
        const group = groupRows[0];
        if (!group) return { status: 'group_not_found' as const };
        if (!canEditExclusions(group.status)) {
          return { status: 'group_not_editable' as const };
        }
        if (group.type === 'wishlist_only') {
          return { status: 'group_invalid_settings' as const };
        }

        const activeRows = await tx
          .select({ id: participants.id })
          .from(participants)
          .where(and(eq(participants.groupId, groupId), eq(participants.participatesInDraw, true)))
          .orderBy(asc(participants.createdAt), asc(participants.id));
        const activeIds = activeRows.map((row) => row.id.toLowerCase());
        const activeSet = new Set(activeIds);

        const membershipErrors: Record<string, string[]> = {};
        normalizedRules.forEach((rule, index) => {
          const message =
            'Exclusion references a participant who is not an active drawer in this group.';
          if (!activeSet.has(rule.giverId)) {
            addFieldError(membershipErrors, `rules.${index}.giverId`, message);
          }
          if (!activeSet.has(rule.excludedId)) {
            addFieldError(membershipErrors, `rules.${index}.excludedId`, message);
          }
        });
        if (Object.keys(membershipErrors).length > 0) {
          return { status: 'invalid_rules' as const, fieldErrors: membershipErrors };
        }

        const feasibility = checkFeasibility({
          participantIds: activeIds,
          exclusions: normalizedRules,
        });
        if (!feasibility.feasible) {
          return { status: 'infeasible' as const, result: feasibility };
        }

        // Only manual rows are owned by this workflow; legacy/forward-compatible
        // previous_draw rows are left untouched.
        await tx
          .delete(exclusions)
          .where(and(eq(exclusions.groupId, groupId), eq(exclusions.source, 'manual')));

        const directedRows = expandExclusionRules(normalizedRules);
        for (let index = 0; index < directedRows.length; index += INSERT_CHUNK_SIZE) {
          const chunk = directedRows.slice(index, index + INSERT_CHUNK_SIZE);
          await tx.insert(exclusions).values(
            chunk.map((row) => ({
              groupId,
              giverId: row.giverId,
              excludedReceiverId: row.excludedReceiverId,
              source: 'manual' as const,
            })),
          );
        }

        await tx
          .update(groups)
          .set({ excludeMode: data.excludeMode, updatedAt: new Date() })
          .where(and(eq(groups.id, groupId), eq(groups.organiserUserId, organiserUserId)));

        return {
          status: 'updated' as const,
          rules: canonicalizeExclusionRules(normalizedRules),
        };
      });
    },
  };
}
