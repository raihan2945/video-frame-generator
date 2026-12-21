/**
 * The sub-path the app is served under (see `basePath` in next.config.ts).
 * Next prefixes routes and /_next assets itself, but plain URLs to files in
 * /public (images, audio, fetch) must be prefixed by hand with `withBasePath`.
 */
export const BASE_PATH = "/video-generator";

export function withBasePath(path: string) {
  return `${BASE_PATH}${path}`;
}
