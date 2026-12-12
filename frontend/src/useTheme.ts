import { computed } from 'vue'
import { useSession } from './stores/session'

export function useTheme() {
  const session = useSession()
  return {
    themeClass: computed(() => session.elder ? 'tk-root mode-elder' : 'tk-root'),
    elder: computed(() => !!session.elder),
  }
}
