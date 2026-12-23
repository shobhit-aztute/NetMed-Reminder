import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Linking } from 'react-native';
import { Screen } from '@/components/screen';
import { Button, Card, Txt } from '@/components/ui';
import { api } from '@/lib/api';
import { askForExactTime, askForNotifications, getPermission, syncReminders, type ReminderPermission } from '@/lib/reminders';
import { useSession } from '@/lib/session';

export default function Settings() {
  const { signOut, deleteAccount } = useSession();
  const [phone, setPhone] = useState('');
  const [permission, setPermission] = useState<ReminderPermission | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    getPermission().then(setPermission, () => {});
    api<{ phone: string }>('GET', '/me').then((me) => setPhone(me.phone), () => {});
  }, []);
  useFocusEffect(load);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') load();
    });
    return () => subscription.remove();
  }, [load]);

  const turnOn = async () => {
    // After a refusal the phone no longer asks, so the only way is its settings.
    if (await askForNotifications()) await syncReminders().catch(() => {});
    else await Linking.openSettings();
    load();
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      Alert.alert('That did not work', (e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Screen title="Settings" tabs>
      <Card>
        <Txt kind="heading">Reminders</Txt>
        <Txt>{permission?.notifications ? 'Notifications are on.' : 'Notifications are off.'}</Txt>
        {permission && !permission.notifications && <Button label="Turn on notifications" onPress={turnOn} />}
        {permission && !permission.exactTime && (
          <>
            <Txt color="muted">Android may show reminders late until you allow alarms and reminders.</Txt>
            <Button kind="secondary" label="Allow exact reminders" onPress={() => void askForExactTime()} />
          </>
        )}
      </Card>
      <Card>
        <Txt kind="heading">Account</Txt>
        {phone !== '' && <Txt color="muted">Logged in as {phone}</Txt>}
        <Button
          kind="secondary"
          label="Log out"
          disabled={busy}
          onPress={() =>
            Alert.alert('Log out?', 'Reminders on this phone stop until you log in again.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Log out', onPress: () => run(signOut) },
            ])
          }
        />
        <Button
          kind="danger"
          label="Delete account"
          disabled={busy}
          onPress={() =>
            Alert.alert('Delete your account?', 'This permanently deletes your prescriptions, scans and reminders.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Delete', style: 'destructive', onPress: () => run(deleteAccount) },
            ])
          }
        />
      </Card>
      <Txt kind="small" color="muted">
        This app helps you remember what your doctor prescribed. It does not give medical advice. If anything is unclear, ask your doctor or pharmacist.
      </Txt>
    </Screen>
  );
}
