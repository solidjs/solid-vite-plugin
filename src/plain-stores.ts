import { readFile } from 'node:fs/promises';

interface PlainStoresCompiler {
  // Missing in a compiler older than the pass.
  transformPlainStoresAsync?(
    code: string,
    options: { filename: string; sourceMap: boolean },
  ): Promise<{ code: string; map: string | null }>;
}

interface ResolveContext {
  resolve(
    source: string,
    importer: string,
  ): Promise<{ id: string; external?: boolean | string } | null>;
}

const STORE_SOURCE = /['"](solid-js|@solidjs\/signals)['"]/g;

export function mayCreateStore(code: string): boolean {
  return code.includes('createStore') && code.search(STORE_SOURCE) !== -1;
}

// The rewrite only saves bytes, so a module it cannot serve is left as it is, with no warning.
export function createPlainStores() {
  // By resolved entry: a project can hold more than one Solid.
  const entries = new Map<string, Promise<boolean>>();
  function hasPlainStore(id: string): Promise<boolean> {
    const file = id.replace(/[?#].*$/, '');
    let found = entries.get(file);
    if (!found) {
      found = readFile(file, 'utf8').then(
        (code) => code.includes('createPlainStore'),
        () => false,
      );
      entries.set(file, found);
    }
    return found;
  }
  return {
    async transform(
      ctx: ResolveContext,
      compiler: object,
      code: string,
      importer: string,
      filename: string,
    ): Promise<{ code: string; map: string | null } | null> {
      const { transformPlainStoresAsync } = compiler as PlainStoresCompiler;
      if (!transformPlainStoresAsync) return null;
      for (const source of new Set(Array.from(code.matchAll(STORE_SOURCE), (match) => match[1]))) {
        const entry = await ctx.resolve(source, importer);
        // An external runtime's version is unknown, and the output imports an internal name.
        if (!entry || entry.external || !(await hasPlainStore(entry.id))) return null;
      }
      // A parse error is the next transform's to report.
      const result = await transformPlainStoresAsync(code, { filename, sourceMap: true }).catch(
        () => null,
      );
      return result && result.code !== code ? result : null;
    },
    // A watched build may follow an install.
    reset() {
      entries.clear();
    },
  };
}
