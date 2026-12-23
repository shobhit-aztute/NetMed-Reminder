import { createContext, use, useEffect, useState, type PropsWithChildren } from 'react';
import { api, endSession, loadSession, setSignedOutHandler, verifyCode } from './api';
import { clearReminders } from './reminders';

interface SessionValue {
  state: 'loading' | 'signedOut' | 'signedIn';
  signIn(phone: string, code: string): Promise<void>;
  signOut(): Promise<void>;
  deleteAccount(): Promise<void>;
}

const Context = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: PropsWithChildren) {
  const [state, setState] = useState<SessionValue['state']>('loading');

  useEffect(() => {
    // If the server ends the session, reminders already set on the phone stay: a missed dose is worse.
    setSignedOutHandler(() => setState('signedOut'));
    loadSession().then(
      (found) => setState(found ? 'signedIn' : 'signedOut'),
      () => setState('signedOut'),
    );
  }, []);

  const leave = async () => {
    await endSession();
    await clearReminders();
    setState('signedOut');
  };

  return (
    <Context
      value={{
        state,
        signIn: async (phone, code) => {
          await verifyCode(phone, code);
          setState('signedIn');
        },
        signOut: leave,
        deleteAccount: async () => {
          await api('DELETE', '/me');
          await leave();
        },
      }}>
      {children}
    </Context>
  );
}

export function useSession(): SessionValue {
  const value = use(Context);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}
