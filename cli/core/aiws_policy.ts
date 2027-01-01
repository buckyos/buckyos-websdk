import type { JsonSchema } from './command.ts'

export const AIWS_ZONE_COMMANDS = ['bucket.ls', 'system.info', 'task.get']

export function objectSchema(
  properties: Record<string, JsonSchema>,
  required: string[] = [],
): JsonSchema {
  return { type: 'object', properties, required, additionalProperties: false }
}

const place = objectSchema({
  runtime: {
    type: 'string',
    minLength: 1,
    description: 'Machine ID. The machine of this run when omitted',
  },
  path: {
    type: 'string',
    minLength: 1,
    description: "A relative path starts at the Agent's work root on that machine",
  },
}, ['path'])

/** Carried out by the Agent between its own machines, never by this host. */
export const FILE_COPY = {
  name: 'file.copy',
  summary: 'Copy one file between two machines of the Agent, replacing the target',
  input_schema: objectSchema({
    from: place,
    to: place,
    sha256: {
      type: 'string',
      minLength: 64,
      maxLength: 64,
      description: 'Lowercase SHA-256 of the source, checked before copying',
    },
  }, ['from', 'to']),
}
