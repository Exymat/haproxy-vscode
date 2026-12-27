/** Builds docs.haproxy.org links for configuration keywords. */
import { docsVersionSegment } from "../extension/versionId";

/** Fragment id for a keyword, aligned with haproxy-dconv anchor rules. */
export function docsAnchor(keyword: string, chapter?: string): string {
  const anchor = chapter ? `${chapter}-${keyword}` : keyword;
  return encodeURIComponent(anchor).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function configurationDocsUrl(version: string, keyword: string, chapter?: string): string {
  return `https://docs.haproxy.org/${docsVersionSegment(version)}/configuration.html#${docsAnchor(keyword, chapter)}`;
}
