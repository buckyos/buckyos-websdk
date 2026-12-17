import type { CommandModule } from '../core/command.ts'
import { principalView } from '../core/auth.ts'
import { ToolError } from '../core/errors.ts'

const EMPTY_INPUT = { type: 'object' as const, properties: {}, additionalProperties: false }
const OBJECT_OUTPUT = { type: 'object' as const, additionalProperties: true }

export function createAuthModule(): CommandModule {
  return {
    name: 'auth',
    summary: 'Inspect the current authenticated session',
    commands: [
      {
        verb: 'whoami',
        summary: 'Show the effective principal and application identity',
        inputSchema: EMPTY_INPUT,
        outputSchema: OBJECT_OUTPUT,
        resultSchemaVersion: 1,
        access: { mode: 'fixed', level: 'read' },
        asyncMode: 'sync',
        requiresSession: true,
        examples: ['buckyos --profile production auth whoami'],
        handler: (ctx) =>
          Promise.resolve({
            ...principalView(ctx.principal),
            zone: ctx.connection.zone,
          }),
      },
      {
        verb: 'session-status',
        summary: 'Show the in-memory session state without exposing credentials',
        description:
          'A private key session lasts 180 seconds and cannot be refreshed: the command line signs a new assertion with the same key before it expires (`renewal` new-assertion). A password session asks for the password again (ask-password). A token given from outside is used as it is until it expires (`renewal` null).',
        inputSchema: EMPTY_INPUT,
        outputSchema: OBJECT_OUTPUT,
        resultSchemaVersion: 1,
        access: { mode: 'fixed', level: 'read' },
        asyncMode: 'sync',
        requiresSession: true,
        examples: ['buckyos --profile production auth session-status'],
        handler: (ctx) => {
          if (!ctx.session) {
            throw new ToolError('INTERNAL_ERROR', 'authenticated session is unavailable', 9)
          }
          return Promise.resolve(ctx.session.status())
        },
      },
    ],
  }
}
