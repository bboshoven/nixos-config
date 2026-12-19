import { open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { isAbsolute } from 'node:path';

export type SecretReference = { env: string } | { file: string };

const namePattern = /^[A-Z_][A-Z0-9_]*$/;
const reserved =
  /^(PATH|HOME|LANG|TMPDIR|ENV|BASH_ENV|SHELLOPTS|BASHOPTS|CDPATH|GLOBIGNORE|IFS|ZDOTDIR|SSL_CERT_FILE|SSL_CERT_DIR|CODEX_.*|OPENAI_.*|NODE_.*|LD_.*|DYLD_.*)$/;
const maxBytes = 65536;

export function parseWorkflowEnvironment(raw: {
  id?: unknown;
  variables?: unknown;
  secrets?: unknown;
}): {
  variables?: Record<string, string>;
  secrets?: Record<string, SecretReference>;
} {
  const result: {
    variables?: Record<string, string>;
    secrets?: Record<string, SecretReference>;
  } = {};
  const names = new Set<string>();
  const context =
    typeof raw.id === 'string' ? `Workflow ${JSON.stringify(raw.id)}: ` : '';
  for (const kind of ['variables', 'secrets'] as const) {
    const entries = raw[kind];
    if (entries === undefined) continue;
    if (!entries || typeof entries !== 'object' || Array.isArray(entries))
      throw new Error(`Workflow ${kind} must be an object`);
    for (const [name, value] of Object.entries(entries)) {
      const label = `${kind === 'variables' ? 'Variable' : 'Secret'} name ${JSON.stringify(name)}`;
      if (!namePattern.test(name))
        throw new Error(
          `${context}${label} must start with an uppercase letter or underscore and contain only uppercase letters, digits, and underscores`,
        );
      if (reserved.test(name))
        throw new Error(
          `${context}${label} is reserved for the runner; use a different destination name, such as SERVICE_TOKEN`,
        );
      if (names.has(name))
        throw new Error(
          `${context}${label} is defined in both variables and secrets; keep it in only one`,
        );
      names.add(name);
      if (kind === 'variables') {
        if (
          typeof value !== 'string' ||
          value.includes('\0') ||
          Buffer.byteLength(value) > maxBytes
        )
          throw new Error(
            'Workflow variables must be strings without NUL, at most 64 KiB',
          );
      } else {
        if (
          !value ||
          typeof value !== 'object' ||
          Array.isArray(value) ||
          Object.keys(value).length !== 1
        )
          throw new Error(
            'A secret reference must contain exactly one env or file',
          );
        const ref = value as Record<string, unknown>;
        if (
          !(typeof ref.env === 'string' && namePattern.test(ref.env)) &&
          !(
            typeof ref.file === 'string' &&
            isAbsolute(ref.file) &&
            !ref.file.includes('\0')
          )
        )
          throw new Error(
            'A secret reference requires an environment name or absolute file path',
          );
      }
    }
    Object.assign(result, { [kind]: { ...entries } });
  }
  return result;
}

// Resolution happens per step, never while parsing or saving configuration.
export async function resolveWorkflowEnvironment(workflow: {
  variables?: Record<string, string>;
  secrets?: Record<string, SecretReference>;
}): Promise<{ env: Record<string, string>; redact: (text: string) => string }> {
  const config = parseWorkflowEnvironment(workflow);
  const env = { ...config.variables };
  const values: string[] = [];
  for (const [name, reference] of Object.entries(config.secrets ?? {})) {
    let value: string | undefined;
    try {
      if ('env' in reference) value = process.env[reference.env];
      else {
        // A mistaken FIFO/device path must not stall the worker before stat().
        const file = await open(
          reference.file,
          constants.O_RDONLY | constants.O_NONBLOCK,
        );
        try {
          if (!(await file.stat()).isFile()) throw new Error();
          const bytes = Buffer.alloc(maxBytes + 1);
          let length = 0;
          while (length < bytes.length) {
            const read = await file.read(
              bytes,
              length,
              bytes.length - length,
              null,
            );
            if (!read.bytesRead) break;
            length += read.bytesRead;
          }
          if (length > maxBytes) throw new Error();
          value = bytes
            .subarray(0, length)
            .toString('utf8')
            .replace(/\r?\n$/, '');
        } finally {
          await file.close();
        }
      }
      if (!value || value.includes('\0') || Buffer.byteLength(value) > maxBytes)
        throw new Error();
    } catch {
      // Do not include OS errors, paths, or provider responses in run history.
      throw new Error(`Unable to resolve workflow secret ${name}`);
    }
    env[name] = value;
    values.push(value);
  }
  const alternatives = [...new Set(values)].sort((a, b) => b.length - a.length);
  const pattern = alternatives.length
    ? new RegExp(
        alternatives
          .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('|'),
        'g',
      )
    : undefined;
  return {
    env,
    redact: (text) =>
      pattern ? text.replace(pattern, () => '[REDACTED]') : text,
  };
}
