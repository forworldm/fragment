/** Auth and WebSSH live beside the node API, so they follow a sub-path `apiBase` deployment. */
export const DEFAULT_API_ROOT = '/api/v1/'

export function apiRootOf(apiBase: string): string {
  return /\/nodes\/*$/.test(apiBase) ? apiBase.replace(/nodes\/*$/, '') : DEFAULT_API_ROOT
}
