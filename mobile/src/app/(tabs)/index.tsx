import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState, RefreshControl } from 'react-native';
import { Screen } from '@/components/screen';
import { Button, Card, Notice, Row, Txt } from '@/components/ui';
import { api } from '@/lib/api';
import { addDays, dayLabel, formatTime, today } from '@/lib/dates';
import { askForExactTime, askForNotifications, getCachedSchedule, getPermission, syncReminders, type ReminderPermission } from '@/lib/reminders';
import type { Schedule, ScheduleItem } from '@/lib/types';

const KIND = { medicine: '', lab: 'Lab test', doctor_visit: 'Doctor visit' };
const DONE = { pending: '', taken: '✓ Taken', skipped: 'Skipped', done: '✓ Done' };

function Item({ item, onSet }: { item: ScheduleItem; onSet(status: ScheduleItem['status']): void }) {
  const isMedicine = item.type === 'medicine';
  const isDue = item.at.slice(0, 10) <= today();
  return (
    <Card>
      <Txt kind="small" color="muted">
        {[item.hasTime ? formatTime(item.at.slice(11)) : 'Any time', KIND[item.type]].filter(Boolean).join(' · ')}
      </Txt>
      <Txt kind="strong">{item.title}</Txt>
      {item.detail !== '' && <Txt color="muted">{item.detail}</Txt>}
      {item.status === 'pending' && isDue && (
        <Row>
          <Button small label={isMedicine ? 'Taken' : 'Done'} hint={`Mark ${item.title} as ${isMedicine ? 'taken' : 'done'}`} onPress={() => onSet(isMedicine ? 'taken' : 'done')} />
          {isMedicine && <Button small kind="plain" label="Skip" hint={`Skip ${item.title}`} onPress={() => onSet('skipped')} />}
        </Row>
      )}
      {item.status !== 'pending' && (
        <Row>
          <Txt kind="strong" color={item.status === 'skipped' ? 'muted' : 'primary'}>
            {DONE[item.status]}
          </Txt>
          <Button small kind="plain" label="Undo" hint={`Undo ${item.title}`} onPress={() => onSet('pending')} />
        </Row>
      )}
    </Card>
  );
}

export default function Reminders() {
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [permission, setPermission] = useState<ReminderPermission | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    getPermission().then(setPermission, () => {});
    try {
      setSchedule(await syncReminders());
      setError('');
    } catch (e) {
      const cached = await getCachedSchedule();
      if (cached) setSchedule(cached);
      setError((e as Error).message);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );
  // Coming back to the app is when the next batch of reminders gets set.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') load();
    });
    return () => subscription.remove();
  }, [load]);

  const setStatus = async (item: ScheduleItem, status: ScheduleItem['status']) => {
    const show = (next: ScheduleItem['status']) =>
      setSchedule((s) => s && { ...s, items: s.items.map((i) => (i.key === item.key ? { ...i, status: next } : i)) });
    show(status);
    try {
      if (item.type === 'medicine') {
        await api('PUT', '/doses', { medicineId: item.refId, at: item.at, status: status === 'pending' ? null : status });
      } else {
        await api('PUT', `/appointments/${item.refId}/done`, { done: status === 'done' });
      }
    } catch (e) {
      show(item.status);
      setError(`Your change was not saved. ${(e as Error).message}`);
      return;
    }
    await load();
  };

  const now = today();
  const items = schedule?.items ?? [];
  const soon = items.filter((i) => i.at.slice(0, 10) >= now && i.at.slice(0, 10) <= addDays(now, 1));
  const days = [...new Set(soon.map((i) => i.at.slice(0, 10)))];
  const later = items.filter((i) => i.type !== 'medicine' && i.status === 'pending' && i.at.slice(0, 10) > addDays(now, 1));

  return (
    <Screen
      title="Reminders"
      tabs
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
        />
      }>
      {error !== '' && <Notice action={{ label: 'Try again', onPress: load }}>{error}</Notice>}
      {permission && !permission.notifications && (
        <Notice
          action={{
            label: 'Turn on notifications',
            onPress: async () => {
              if (!(await askForNotifications())) router.navigate('/settings');
              await load();
            },
          }}>
          Notifications are off, so you will not be reminded when it is time.
        </Notice>
      )}
      {permission?.notifications && !permission.exactTime && (
        <Notice action={{ label: 'Allow exact reminders', onPress: () => void askForExactTime() }}>
          Android may show your reminders late. Allow alarms and reminders to get them on time.
        </Notice>
      )}

      {schedule && items.length === 0 && (
        <Card>
          <Txt kind="heading">No reminders yet</Txt>
          <Txt color="muted">Scan a prescription to set reminders for your medicines, lab tests and doctor visits.</Txt>
        </Card>
      )}
      {days.map((day) => (
        <DayGroup key={day} title={dayLabel(day)} items={soon.filter((i) => i.at.startsWith(day))} onSet={setStatus} />
      ))}
      {items.length > 0 && !days.includes(now) && <Txt color="muted">Nothing is due today.</Txt>}
      {later.length > 0 && <Txt kind="heading">Coming up</Txt>}
      {later.map((i) => (
        <Card key={i.key}>
          <Txt kind="small" color="muted">
            {[KIND[i.type], dayLabel(i.at.slice(0, 10)), i.hasTime && formatTime(i.at.slice(11))].filter(Boolean).join(' · ')}
          </Txt>
          <Txt kind="strong">{i.title}</Txt>
          {i.detail !== '' && <Txt color="muted">{i.detail}</Txt>}
        </Card>
      ))}
      <Button label="Scan a prescription" onPress={() => router.navigate('/scan')} />
    </Screen>
  );
}

function DayGroup({ title, items, onSet }: { title: string; items: ScheduleItem[]; onSet(item: ScheduleItem, status: ScheduleItem['status']): void }) {
  return (
    <>
      <Txt kind="heading">{title}</Txt>
      {items.map((item) => (
        <Item key={item.key} item={item} onSet={(status) => onSet(item, status)} />
      ))}
    </>
  );
}
