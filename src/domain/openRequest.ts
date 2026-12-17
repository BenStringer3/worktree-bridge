/**
 * A request to show a worktree, or a file inside one, in the bridge window.
 *
 * It arrives as the query of `vscode://<publisher>.worktree-bridge/open?...`:
 *   path       absolute path on the host the window is connected to (required)
 *   line, col  1-based position when `path` is a file (optional)
 *   authority  remote authority the link was made for, e.g. `ssh-remote+myhost` (optional)
 */
export interface OpenRequest {
  readonly path: string;
  readonly line?: number;
  readonly column?: number;
  readonly authority?: string;
}

export class InvalidOpenRequest extends Error {
  override readonly name = 'InvalidOpenRequest';
}

const ABSOLUTE_PATH = /^(\/|[A-Za-z]:[\\/])/;

/**
 * Parses an already percent-decoded query string, as `vscode.Uri#query` returns it.
 * `URLSearchParams` is not used because it turns the `+` in `ssh-remote+host` into a space.
 */
export function parseOpenRequest(query: string): OpenRequest {
  const params = new Map<string, string>();
  for (const part of query.split('&')) {
    if (part === '') continue;
    const eq = part.indexOf('=');
    const key = eq < 0 ? part : part.slice(0, eq);
    params.set(key, eq < 0 ? '' : part.slice(eq + 1));
  }

  const path = params.get('path');
  if (path === undefined || !ABSOLUTE_PATH.test(path)) {
    throw new InvalidOpenRequest(`"path" must be an absolute path, got ${JSON.stringify(path ?? null)}`);
  }

  const line = positiveInt(params, 'line');
  const column = positiveInt(params, 'col');
  if (column !== undefined && line === undefined) {
    throw new InvalidOpenRequest('"col" needs "line"');
  }
  const authority = params.get('authority') || undefined;

  return {
    path,
    ...(line !== undefined ? { line } : {}),
    ...(column !== undefined ? { column } : {}),
    ...(authority !== undefined ? { authority } : {}),
  };
}

function positiveInt(params: Map<string, string>, key: string): number | undefined {
  const raw = params.get(key);
  if (raw === undefined || raw === '') return undefined;
  if (!/^\d+$/.test(raw) || Number(raw) < 1) {
    throw new InvalidOpenRequest(`"${key}" must be a positive integer, got ${JSON.stringify(raw)}`);
  }
  return Number(raw);
}

/** The remote type of an authority: `ssh-remote+host` → `ssh-remote`. */
export function remoteTypeOf(authority: string): string {
  const plus = authority.indexOf('+');
  return plus < 0 ? authority : authority.slice(0, plus);
}
