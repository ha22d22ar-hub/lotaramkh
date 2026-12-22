import { useSyncExternalStore } from 'react'

const sub = (f: () => void) => { addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }
export function useRoute() {
  const hash = useSyncExternalStore(sub, () => location.hash)
  const [path, query] = hash.replace(/^#\/?/, '').split('?')
  return { parts: path.split('/').filter(Boolean), query: new URLSearchParams(query) }
}
export const go = (to: string, replace = false) => (replace ? location.replace('#/' + to) : void (location.hash = '/' + to))
export const back = () => (history.length > 1 ? history.back() : go(''))
