// Turns what can go wrong into the one-line messages the CLI prints.

const FILE_ERRORS: Record<string, (file: string) => string> = {
  ENOENT: (file) => `File not found - ${file}`,
  EISDIR: (file) => `${file} is a folder, not a file.`,
  EACCES: (file) => `Permission denied - ${file}`,
  EPERM: (file) => `Permission denied - ${file}`,
  ERR_ENCODING_INVALID_ENCODED_DATA: (file) =>
    `${file} is not valid UTF-8; it was left unchanged.`,
  AUTOJSDOC_CHANGED: (file) =>
    `${file} changed while it was being processed; it was left unchanged.`,
  AUTOJSDOC_SPECIAL: (file) => `${file} is not a regular file.`,
  AUTOJSDOC_PARTIAL: (file) =>
    `Writing ${file} failed partway; it may be incomplete. Restore it from version control or a backup.`,
};

/**
 * `file:line:column message` for a Babel error. Babel counts columns from 0 and
 * repeats the position at the end of its message.
 */
export function atPosition(
  { loc, message }: { loc: { line: number; column: number }; message: string },
  file: string
) {
  const text = message.replace(/\s*\(\d+:\d+\)$/, "");
  return `${file}:${loc.line}:${loc.column + 1} ${text}`;
}

/** The line to print when processing `file` threw `error`. */
export function describeError(thrown: unknown, file: string) {
  const error = thrown as Error & {
    code?: string;
    loc?: { line: number; column: number };
  };
  if (Object.hasOwn(FILE_ERRORS, error.code!)) {
    return `Error: ${FILE_ERRORS[error.code!](file)}`;
  }
  if (error.loc) return `Error: ${atPosition({ loc: error.loc, message: error.message }, file)}`;
  return `Error: ${file}: ${String(error.message).split("\n")[0]}`;
}
