import {
  parse as babelParse,
  type ParseResult,
  type ParserOptions,
  type ParserPlugin,
} from "@babel/parser";

// No single decorators plugin accepts both `export @dec class` and parameter
// decorators.
const DECORATORS: ParserPlugin[] = ["decorators", "decorators-legacy"];

// An ES module's exports can't be replaced, so tests stand in for Babel here.
export const babel = { parse: babelParse };

/**
 * Parse `source`, which must not start with a BOM, into a Babel `File`. The file
 * name selects the language. Errors Babel can recover from are listed in
 * `ast.errors`; anything else is thrown as a `SyntaxError`.
 */
function parse(source: string, filename: string): ParseResult {
  const name = filename.toLowerCase();
  let best: ParseResult | undefined;
  let failure: (SyntaxError & { pos: number }) | undefined;

  // Several readings are possible (`await` as a name or an operator, for one):
  // the first without errors wins, otherwise the one with the fewest.
  for (const options of attempts(name)) {
    try {
      const ast = babel.parse(source, options);
      if (!best || ast.errors.length < best.errors.length) best = ast;
      if (best.errors.length === 0) break;
    } catch (error) {
      // The reading that got furthest has the most useful message.
      const thrown = error as SyntaxError & { pos: number };
      if (!failure || thrown.pos > failure.pos) failure = thrown;
    }
  }

  // With no reading at all, every attempt threw.
  if (!best) throw failure!;
  return best;
}

/** Whether the file name, in any case, selects TypeScript. */
export const isTypeScript = (filename: string) => /\.([mc]?ts|tsx)$/i.test(filename);

function attempts(name: string): ParserOptions[] {
  const typescript = isTypeScript(name);
  const jsx = !/\.[mc]?ts$/.test(name);
  const sourceType: ParserOptions["sourceType"] = /\.m[jt]s$/.test(name) ? "module" : "unambiguous";
  const language: ParserPlugin[] = [
    "decoratorAutoAccessors",
    ...(typescript ? (["typescript"] as const) : []),
    ...(jsx ? (["jsx"] as const) : []),
  ];

  return [true, false].flatMap((allowAwaitOutsideFunction) =>
    DECORATORS.map((decorators): ParserOptions => ({
      sourceType,
      plugins: [decorators, ...language],
      errorRecovery: true,
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction,
      allowSuperOutsideMethod: true,
      allowUndeclaredExports: true,
      allowNewTargetOutsideFunction: true,
      attachComment: false,
    }))
  );
}

/**
 * Last guard before edited code reaches a user's file: throw unless `code`
 * parses at least as well as the source `ast` came from.
 */
export function assertStillParses(
  ast: ParseResult,
  code: string,
  filename: string
) {
  let errors;
  try {
    errors = parse(code, filename).errors.length;
  } catch {
    errors = Infinity;
  }
  if (errors > ast.errors.length) {
    throw new Error(
      `Adding comments would break ${filename}; it was left unchanged.`
    );
  }
}

export default parse;
