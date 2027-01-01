// Text from a file, a file name or a library, made safe to print on one line.

// Control characters (line breaks included), line separators and the characters
// that reorder text.
// eslint-disable-next-line no-control-regex -- finding control characters is the point
const UNSAFE = /[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g;
const SHORT: Record<string, string> = { "\t": "\\t", "\n": "\\n", "\r": "\\r" };

function escape(character: string) {
  if (Object.hasOwn(SHORT, character)) return SHORT[character];
  const code = character.charCodeAt(0);
  const hex = code.toString(16);
  return code < 0x100
    ? `\\x${hex.padStart(2, "0")}`
    : `\\u${hex.padStart(4, "0")}`;
}

/**
 * `text` with those characters written out. `##[` is broken up too, since some
 * CI logs read it as a command anywhere in a line.
 */
export default function printable(text: unknown) {
  return String(text).replace(UNSAFE, escape).replaceAll("##[", "##\\[");
}
