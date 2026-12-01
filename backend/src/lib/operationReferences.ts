import { z } from 'zod';
import type { Json } from '../db/types.js';

// References stay as text until the workflow runtime resolves them.
export const operationReferencePattern = /\$\{\[([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\](?:(?:\.[A-Za-z_$][\w$]*)|(?:\[\d+\])|(?:\["(?:[^"\\]|\\.)*"\]))+\}/i;

export function configurationSchema(schema: z.ZodType): z.ZodType {
  if (schema.type === 'string') {
    return z.union([schema, z.string().regex(operationReferencePattern)]);
  }
  if (schema instanceof z.ZodObject) {
    return schema.extend(Object.fromEntries(Object.entries(schema.shape)
      .map(([key, field]) => [key, configurationSchema(field as z.ZodType)])));
  }
  if (schema instanceof z.ZodArray) {
    return schema.clone({ ...schema.def, element: configurationSchema(schema.element as z.ZodType) });
  }
  if (schema instanceof z.ZodDefault) {
    return configurationSchema(schema.unwrap() as z.ZodType).default(schema.def.defaultValue);
  }
  if (schema instanceof z.ZodOptional) return configurationSchema(schema.unwrap() as z.ZodType).optional();
  if (schema instanceof z.ZodNullable) return configurationSchema(schema.unwrap() as z.ZodType).nullable();
  return schema;
}

export function referencedOperationIds(value: unknown): string[] {
  if (typeof value === 'string') {
    return [...value.matchAll(new RegExp(operationReferencePattern.source, 'gi'))].map((match) => match[1]);
  }
  if (Array.isArray(value)) return value.flatMap(referencedOperationIds);
  if (value && typeof value === 'object') return Object.values(value).flatMap(referencedOperationIds);
  return [];
}

export function remapOperationReferences(value: Json, operationIds: ReadonlyMap<string, string>): Json {
  if (Array.isArray(value)) return value.map((item) => remapOperationReferences(item, operationIds));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      key, item === undefined ? item : remapOperationReferences(item, operationIds),
    ]));
  }
  if (typeof value !== 'string') return value;
  return value.replace(new RegExp(operationReferencePattern.source, 'gi'), (reference: string, id: string) => {
    const replacement = operationIds.get(id.toLowerCase());
    return replacement ? reference.replace(id, replacement) : reference;
  });
}

export function resolveOperationReferences(value: unknown, outputs: ReadonlyMap<string, unknown>): unknown {
  if (Array.isArray(value)) return value.map((item) => resolveOperationReferences(item, outputs));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveOperationReferences(item, outputs)]));
  }
  if (typeof value !== 'string') return value;

  return value.replace(new RegExp(operationReferencePattern.source, 'gi'), (reference: string, id: string) => {
    let selected = outputs.get(id.toLowerCase());
    const path = reference.slice(id.length + 4, -1);
    for (const segment of path.matchAll(/\.([A-Za-z_$][\w$]*)|\[(\d+|"(?:[^"\\]|\\.)*")\]/g)) {
      const key = segment[1] ?? (segment[2].startsWith('"') ? JSON.parse(segment[2]) as string : segment[2]);
      if (!selected || typeof selected !== 'object' || !Object.hasOwn(selected, key)) {
        throw new Error('Referenced operation output field is unavailable.');
      }
      selected = (selected as Record<string, unknown>)[key];
    }
    return typeof selected === 'string' ? selected : JSON.stringify(selected) ?? '';
  });
}
