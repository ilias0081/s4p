import { z } from 'zod';
import type { Request, Response } from 'express';
import { logger } from './logger.js';

export function notAuthenticatedError() {
  return Object.assign(new Error('Not authenticated.'), { code: 'NOT_AUTHENTICATED' });
}

export function codedError(code: string, message: string) {
  return Object.assign(new Error(message), { code });
}

export function getUserId(request: Request): string {
  const userId = request.session.userId;

  if (!userId) {
    throw notAuthenticatedError();
  }

  return userId;
}

export function validateBody<TSchema extends z.ZodType>(body: unknown, schema: TSchema): z.infer<TSchema> {
  const result = schema.safeParse(body);

  if (!result.success) {
    throw Object.assign(new Error('Request validation failed.'), {
      code: 'SCHEMA_INVALID',
      issues: result.error.issues,
    });
  }

  return result.data;
}

export function handleError(error: unknown, response: Response): Response | undefined {
  logger.error(error instanceof Error ? error : { message: String(error) });

  if (error instanceof z.ZodError) {
    return response.status(400).json({ error: 'Invalid request.', issues: error.issues });
  }

  if (!error || typeof error !== 'object') {
    return undefined;
  }

  const typedError = error as { code?: string; message?: string; issues?: z.ZodIssue[] };

  if (typedError.code === 'UI_ERROR') {
    return response.status(400).json({ code: 'UI_ERROR', error: typedError.message });
  }

  if (typedError.code === 'NOT_AUTHENTICATED') {
    return response.status(401).json({ error: 'Not authenticated.', code: 'NOT_AUTHENTICATED' });
  }

  if (typedError.code === 'INTEGRATION_NOT_FOUND') {
    return response.status(404).json({ error: 'Integration not found.' });
  }

  if (typedError.code === 'INTEGRATION_NOT_SUPPORTED') {
    return response.status(501).json({ error: 'This integration is not supported yet.' });
  }

  if (typedError.code === 'OAUTH_NOT_PENDING') {
    return response.status(400).json({ error: 'No connection is in progress. Start again from the integrations page.' });
  }

  if (typedError.code === 'SUBSCRIPTION_RESTORE_FAILED') {
    return response.status(502).json({
      code: typedError.code,
      error: 'Integration connected, but some workflow triggers could not be restored. Please try reconnecting later.',
    });
  }

  if (['OAUTH_TOKEN_EXCHANGE_FAILED', 'OAUTH_ACCOUNT_LOOKUP_FAILED', 'OAUTH_TOKEN_REFRESH_FAILED', 'OAUTH_TOKEN_RESPONSE_INVALID',
    'EXTERNAL_SERVICE_FAILED', 'EXTERNAL_SERVICE_TIMEOUT'].includes(typedError.code ?? '')) {
    return response.status(typedError.code === 'EXTERNAL_SERVICE_TIMEOUT' ? 504 : 502)
      .json({ code: typedError.code, error: 'External service failed. Please try again later.' });
  }

  if (typedError.code === 'SCHEMA_INVALID') {
    return response.status(400).json({ error: 'Invalid request.', issues: typedError.issues });
  }

  if (typedError.code === '23505') {
    return response.status(409).json({ error: 'A resource with these details already exists.' });
  }

  if (typedError.code === '23503') {
    return response.status(409).json({ error: 'The request conflicts with a related resource.' });
  }

  if (typedError.code === '22P02') {
    return response.status(400).json({ error: 'Invalid identifier.' });
  }

  return undefined;
}
