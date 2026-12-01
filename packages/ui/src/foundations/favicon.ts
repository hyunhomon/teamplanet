export function faviconLink(href: string) {
  return { rel: 'icon', href, type: 'image/svg+xml' } as const;
}
