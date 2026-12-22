/** Source files of the app for the static checks in this folder. */
export interface SourceFile {
  /** Relative to `src/`, with forward slashes. */
  file: string;
  source: string;
}

const modules = import.meta.glob("../../**/*.{ts,svelte}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** Every `.ts` and `.svelte` file under `src/`, without tests and the checks themselves. */
export function sourceFiles(): SourceFile[] {
  return Object.entries(modules)
    .filter(([path]) => !/\.(test|d)\.ts$/.test(path) && !path.startsWith("./"))
    .map(([path, source]) => ({ file: path.startsWith("../../") ? path.slice(6) : `lib/${path.slice(3)}`, source }));
}
