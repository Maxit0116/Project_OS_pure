let active = false

/** True while SampleWorkspaceHydrator has sample-ui-workbench modules loaded. */
export function isSampleWorkspaceHydrationActive(): boolean {
  return active
}

export function setSampleWorkspaceHydrationActive(next: boolean): void {
  active = next
}
