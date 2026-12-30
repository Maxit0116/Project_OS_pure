/** Relative path → UTF-8 source for the Atlas monorepo fixture. */
export type FileMap = Record<string, string>;

export function mergeFileMaps(...maps: FileMap[]): FileMap {
  return Object.assign({}, ...maps);
}
