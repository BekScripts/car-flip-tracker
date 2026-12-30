import { createContext, useContext } from 'react'
import type { User } from './api/auth.ts'

export interface Session {
  user: User
  /** Call this after logging out, to go back to the login page. */
  onLogout: () => void
}

export const SessionContext = createContext<Session | null>(null)

export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession only works when logged in')
  return session
}
