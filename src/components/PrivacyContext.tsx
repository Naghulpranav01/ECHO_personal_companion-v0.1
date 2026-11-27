import { createContext, useContext, type ReactNode } from 'react';

const RuntimeSuspendedContext = createContext(false);

export function RuntimePrivacyProvider({ suspended, children }: { suspended: boolean; children: ReactNode }) {
  return <RuntimeSuspendedContext.Provider value={suspended}>{children}</RuntimeSuspendedContext.Provider>;
}

export function useRuntimeSuspended() {
  return useContext(RuntimeSuspendedContext);
}
