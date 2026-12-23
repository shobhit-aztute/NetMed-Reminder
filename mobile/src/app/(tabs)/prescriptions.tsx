import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl } from 'react-native';
import { Screen } from '@/components/screen';
import { Button, Card, Notice, Txt } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/dates';
import type { PrescriptionSummary, Status } from '@/lib/types';

const STATUS: Record<Status, string> = {
  processing: 'Reading…',
  needs_review: 'Check the details to start reminders',
  confirmed: '',
  failed: 'Could not be read',
};

export default function Prescriptions() {
  const [list, setList] = useState<PrescriptionSummary[] | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setList(await api<PrescriptionSummary[]>('GET', '/prescriptions'));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  return (
    <Screen
      title="Prescriptions"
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
      <Button label="Scan a prescription" onPress={() => router.navigate('/scan')} />
      {error !== '' && <Notice action={{ label: 'Try again', onPress: load }}>{error}</Notice>}
      {list?.length === 0 && <Txt color="muted">Prescriptions you scan are kept here.</Txt>}
      {list?.map((p) => (
        <Pressable key={p.id} accessibilityRole="button" onPress={() => router.navigate({ pathname: '/prescription/[id]', params: { id: p.id } })}>
          <Card>
            <Txt kind="strong">{p.doctorName || p.clinic || 'Prescription'}</Txt>
            <Txt kind="small" color="muted">
              {[formatDate(p.prescribedOn ?? p.scannedOn), p.patientName].filter(Boolean).join(' · ')}
            </Txt>
            {p.diagnoses.length > 0 && <Txt>{p.diagnoses.join(', ')}</Txt>}
            {STATUS[p.status] !== '' && (
              <Txt kind="strong" color={p.status === 'failed' ? 'danger' : 'primary'}>
                {STATUS[p.status]}
              </Txt>
            )}
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
