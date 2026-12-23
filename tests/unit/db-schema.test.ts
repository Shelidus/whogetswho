import { describe, expect, it } from 'vitest';
import { PgDialect, getTableConfig } from 'drizzle-orm/pg-core';
import { assignments, exclusions, groups, participants } from '@/lib/db/schema';

function foreignKeyColumnPairs(
  table: Parameters<typeof getTableConfig>[0],
  name: string,
): { local: string[]; referenced: string[] } {
  const foreignKey = getTableConfig(table).foreignKeys.find(
    (candidate) => candidate.getName() === name,
  );
  if (!foreignKey) throw new Error(`Missing database constraint ${name}.`);
  const reference = foreignKey.reference();
  return {
    local: reference.columns.map((column) => column.name),
    referenced: reference.foreignColumns.map((column) => column.name),
  };
}

describe('same-group participant database constraints', () => {
  it('has a composite participant key that assignment and exclusion FKs can reference', () => {
    const participantConfig = getTableConfig(participants);
    expect(
      participantConfig.indexes.some(
        (candidate) => candidate.config.name === 'participants_group_id_id_unique',
      ),
    ).toBe(true);
  });

  it.each([
    [assignments, 'assignments_giver_same_group_fk', 'giver_id'],
    [assignments, 'assignments_receiver_same_group_fk', 'receiver_id'],
    [exclusions, 'exclusions_giver_same_group_fk', 'giver_id'],
    [exclusions, 'exclusions_receiver_same_group_fk', 'excluded_receiver_id'],
  ] as const)(
    '%s constraint %s requires the referenced participant to be in the row group',
    (table, constraintName, participantColumn) => {
      expect(foreignKeyColumnPairs(table, constraintName)).toEqual({
        local: ['group_id', participantColumn],
        referenced: ['group_id', 'id'],
      });
    },
  );
});

describe('group draw round database constraints', () => {
  it('defines groups.draw_round as a non-null integer defaulting to 1 with a positive check', () => {
    const groupConfig = getTableConfig(groups);
    const drawRound = groupConfig.columns.find((column) => column.name === 'draw_round');

    expect(drawRound).toBeDefined();
    expect(drawRound?.getSQLType()).toBe('integer');
    expect(drawRound?.notNull).toBe(true);
    expect(drawRound?.hasDefault).toBe(true);
    expect(drawRound?.default).toBe(1);

    const drawRoundCheck = groupConfig.checks.find(
      (candidate) => candidate.name === 'groups_draw_round_positive',
    );
    expect(drawRoundCheck).toBeDefined();
    const compiled = new PgDialect().sqlToQuery(drawRoundCheck!.value);
    expect(compiled.sql).toContain('draw_round');
    expect(compiled.sql).toContain('>= 1');
  });
});
