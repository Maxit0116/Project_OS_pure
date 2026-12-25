/** CodeGraph stores its SQLite index under a single root directory name. */
export function isCodeGraphDirectoryName(name: string): boolean {
  return name === ".codegraph" || name.startsWith(".codegraph-");
}

export function pathHasCodeGraphComponent(path: string): boolean {
  return path
    .replaceAll("\\", "/")
    .split("/")
    .some((component) => isCodeGraphDirectoryName(component));
}
