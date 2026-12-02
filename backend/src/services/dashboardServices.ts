import { randomUUID } from 'node:crypto';
import { sql, type Selectable, type Transaction } from 'kysely';

import { db } from '../db/database.js';
import type { DB } from '../db/types.js';
import { remapOperationReferences } from '../lib/operationReferences.js';
import { codedError } from '../lib/utils.js';
import { loadApp } from './appService.js';
import { ensureTriggerSubscription } from './subscriptionService.js';

export type Workflow = Selectable<DB['s4p.workflows']>;

export async function lockDraftWorkflow(trx: Transaction<DB>, userId: string, workflowId: string) {
  const workflow = await trx.selectFrom('s4p.workflows').select(['id', 'name', 'published', 'publish_overwrite_workflow_id'])
    .where('id', '=', workflowId).where('user_id', '=', userId).forUpdate().executeTakeFirst();
  if (workflow?.published) throw codedError('UI_ERROR', 'Published workflows are read-only.');
  return workflow;
}

export async function getWorkflowsForUser(userId: string) {
  return db
    .selectFrom('s4p.workflows as workflow')
    .selectAll('workflow')
    .select((eb) => eb.exists(
      eb.selectFrom('s4p.operations as operation')
        .innerJoin('s4p.apps as app', 'app.id', 'operation.app_id')
        .select('operation.id')
        .whereRef('operation.workflow_id', '=', 'workflow.id')
        .where((operation) => operation.not(operation.exists(
          operation.selectFrom('s4p.user_integrations as connection')
            .select('connection.id')
            .whereRef('connection.integration_id', '=', 'app.integration_id')
            .where('connection.user_id', '=', userId)
            .where('connection.needs_reauth', '=', false),
        ))),
    ).as('needs_integration_reconnect'))
    .where('workflow.user_id', '=', userId)
    .orderBy('workflow.id', 'asc')
    .execute();
}

export async function createWorkflow(userId: string, name: string): Promise<Workflow> {
  return db
    .insertInto('s4p.workflows')
    .values({ user_id: userId, name, published: false })
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function publishWorkflowForUser(
  userId: string, workflowId: string, mode?: 'separate' | 'replace',
): Promise<Workflow | undefined> {
  return db.transaction().execute(async (trx) => {
    const workflow = await lockDraftWorkflow(trx, userId, workflowId);
    if (!workflow) return undefined;
    if (workflow.publish_overwrite_workflow_id && !mode) {
      throw codedError('UI_ERROR', 'Choose whether to publish separately or replace the published workflow.');
    }

    const replaceId = mode === 'replace' ? workflow.publish_overwrite_workflow_id : null;
    if (mode === 'replace') {
      const target = replaceId && await trx.selectFrom('s4p.workflows').select('id')
        .where('id', '=', replaceId).where('user_id', '=', userId).where('published', '=', true)
        .forUpdate().executeTakeFirst();
      if (!target) throw codedError('UI_ERROR', 'The published workflow to replace is no longer available.');
    }

    await ensureWorkflowTriggerSubscription(trx, userId, workflowId, 'Add a trigger before publishing this workflow.');

    if (replaceId) {
      await trx.deleteFrom('s4p.operations').where('workflow_id', '=', replaceId).execute();
      await trx.updateTable('s4p.operations').set({ workflow_id: replaceId })
        .where('workflow_id', '=', workflowId).execute();
      await trx.deleteFrom('s4p.workflows').where('id', '=', workflowId).execute();
      return trx.updateTable('s4p.workflows').set({ name: workflow.name })
        .where('id', '=', replaceId).returningAll().executeTakeFirstOrThrow();
    }

    return trx.updateTable('s4p.workflows')
      .set({ published: true, active: true, publish_overwrite_workflow_id: null })
      .where('id', '=', workflowId)
      .returningAll()
      .executeTakeFirstOrThrow();
  });
}

async function ensureWorkflowTriggerSubscription(trx: Transaction<DB>, userId: string, workflowId: string, missingTriggerMessage: string) {
  const trigger = await trx.selectFrom('s4p.operations').select(['app_id', 'app_method'])
    .where('workflow_id', '=', workflowId).where('type', '=', 'trigger')
    .where('previous_operation_id', 'is', null).executeTakeFirst();
  if (!trigger?.app_id || !trigger.app_method) throw codedError('UI_ERROR', missingTriggerMessage);

  const app = await loadApp(trigger.app_id);
  await ensureTriggerSubscription(trx, app, userId, trigger.app_id, trigger.app_method);
}

export async function setWorkflowActiveForUser(userId: string, workflowId: string, active: boolean): Promise<Workflow | undefined> {
  return db.transaction().execute(async (trx) => {
    const workflow = await trx.selectFrom('s4p.workflows').selectAll()
      .where('id', '=', workflowId).where('user_id', '=', userId).forUpdate().executeTakeFirst();
    if (!workflow) return undefined;
    if (!workflow.published) throw codedError('UI_ERROR', 'Publish this workflow before changing its active status.');
    if (workflow.active === active) return workflow;

    if (active) {
      await ensureWorkflowTriggerSubscription(trx, userId, workflowId, 'This workflow needs a trigger before it can be activated.');
    }

    return trx.updateTable('s4p.workflows').set({ active }).where('id', '=', workflowId)
      .returningAll().executeTakeFirstOrThrow();
  });
}

export async function createWorkflowDraft(
  userId: string, workflowId: string, mode: 'copy' | 'unpublish' = 'copy',
): Promise<Workflow | undefined> {
  return db.transaction().execute(async (trx) => {
    const source = await trx.selectFrom('s4p.workflows').select(['name', 'published'])
      .where('id', '=', workflowId).where('user_id', '=', userId).forUpdate().executeTakeFirst();
    if (!source) return undefined;
    if (!source.published) throw codedError('UI_ERROR', 'Select a published workflow to create an edit draft.');

    if (mode === 'unpublish') {
      return trx.updateTable('s4p.workflows').set({ active: false, published: false })
        .where('id', '=', workflowId).returningAll().executeTakeFirstOrThrow();
    }

    const draft = await trx.insertInto('s4p.workflows').values({
      user_id: userId, name: `${source.name} (1)`, published: false, active: false,
      publish_overwrite_workflow_id: workflowId,
    }).returningAll().executeTakeFirstOrThrow();

    const operations = await trx.selectFrom('s4p.operations').selectAll().where('workflow_id', '=', workflowId).execute();
    if (operations.length) {
      const ids = new Map(operations.map(({ id }) => [id, randomUUID()]));
      
      const copiedLink = (id: string | null) => {
        if (id === null) return null;
        const copyId = ids.get(id);
        if (!copyId) throw codedError('WORKFLOW_CONNECTION_INVALID', 'Workflow contains an invalid connection.');
        return copyId;
      };

      // Keep the copied rows in one statement so all self-referencing links resolve together.
      await trx.insertInto('s4p.operations').values(operations.map((operation) => ({
        ...operation,
        id: ids.get(operation.id)!,
        workflow_id: draft.id,
        previous_operation_id: copiedLink(operation.previous_operation_id),
        next_operation_id_true: copiedLink(operation.next_operation_id_true),
        next_operation_id_false: copiedLink(operation.next_operation_id_false),
        configuration: sql`${JSON.stringify(remapOperationReferences(operation.configuration, ids))}::jsonb`,
      }))).execute();
    }
    return draft;
  });
}

export async function updateWorkflowForUser(
  workflowId: string,
  userId: string,
  name: string
): Promise<Workflow | undefined> {
  return db.updateTable('s4p.workflows')
    .set({ name })
    .where('id', '=', workflowId)
    .where('user_id', '=', userId)
    .returningAll()
    .executeTakeFirst();
}

export async function deleteWorkflowForUser(workflowId: string, userId: string): Promise<boolean> {
  const result = await db.deleteFrom('s4p.workflows')
    .where('id', '=', workflowId)
    .where('user_id', '=', userId)
    .executeTakeFirst();

  return result.numDeletedRows > 0n;
}
