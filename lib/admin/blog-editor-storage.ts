const PRIVATE_PREFIX = "admin-blog-session:"

/** Restricted article content stays in the signed-in tab's session storage. */
export function readBlogDraft(key: string, canReadRestricted: boolean) {
  return (canReadRestricted && sessionStorage.getItem(PRIVATE_PREFIX + key)) || localStorage.getItem(key)
}

export function storeBlogDraft(key: string, value: string, restricted: boolean) {
  if (restricted) {
    localStorage.removeItem(key)
    sessionStorage.setItem(PRIVATE_PREFIX + key, value)
  } else {
    sessionStorage.removeItem(PRIVATE_PREFIX + key)
    localStorage.setItem(key, value)
  }
}

export function removeBlogDraft(key: string) {
  localStorage.removeItem(key)
  sessionStorage.removeItem(PRIVATE_PREFIX + key)
}

export function getBlogTemplateStore(key: string, restricted: boolean) {
  return restricted ? { storage: sessionStorage, key: PRIVATE_PREFIX + key } : { storage: localStorage, key }
}

export function clearPrivateBlogStorage() {
  for (const key of Object.keys(sessionStorage)) {
    if (key.startsWith(PRIVATE_PREFIX)) sessionStorage.removeItem(key)
  }
}
