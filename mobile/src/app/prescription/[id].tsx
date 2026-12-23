import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert } from 'react-native';
import { DateTimeField } from '@/components/date-time';
import { MedicineEditor, ReminderSwitch } from '@/components/medicine-editor';
import { ScanPages } from '@/components/scan-pages';
import { Screen } from '@/components/screen';
import { Button, Card, Field, Notice, Txt } from '@/components/ui';
import { api } from '@/lib/api';
import { today } from '@/lib/dates';
import { askForNotifications, syncReminders } from '@/lib/reminders';
import type { Appointment, Medicine, Prescription } from '@/lib/types';

const POLL_MS = 2500;

export default function PrescriptionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [prescription, setPrescription] = useState<Prescription | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setPrescription(await api<Prescription>('GET', `/prescriptions/${id}`));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  const processing = prescription?.status === 'processing';
  useEffect(() => {
    if (!processing) return;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [processing, load]);

  const retry = async () => {
    setBusy(true);
    try {
      await api('POST', `/prescriptions/${id}/retry`);
    } catch (e) {
      Alert.alert('Could not try again', (e as Error).message);
    }
    await load();
    setBusy(false);
  };

  const remove = () =>
    Alert.alert('Delete this prescription?', 'This deletes the scan, its details and its reminders.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await api('DELETE', `/prescriptions/${id}`);
          } catch (e) {
            Alert.alert('Could not delete it', (e as Error).message);
            return;
          }
          await syncReminders().catch(() => {});
          router.back();
        },
      },
    ]);

  if (!prescription) {
    return <Screen>{error ? <Notice action={{ label: 'Try again', onPress: load }}>{error}</Notice> : <ActivityIndicator />}</Screen>;
  }
  if (prescription.status === 'processing') {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Reading' }} />
        <ActivityIndicator size="large" />
        <Txt kind="heading">Reading your prescription</Txt>
        <Txt color="muted">This can take a minute or two. You can leave this screen and find it later under Prescriptions.</Txt>
        <ScanPages prescription={prescription} />
      </Screen>
    );
  }
  if (prescription.status === 'failed') {
    return (
      <Screen>
        <Notice>{prescription.error ?? 'This prescription could not be read.'}</Notice>
        <ScanPages prescription={prescription} />
        <Button label="Try again" onPress={retry} busy={busy} />
        <Button label="Delete" kind="danger" onPress={remove} disabled={busy} />
      </Screen>
    );
  }
  return <Editor key={prescription.status} initial={prescription} onDelete={remove} />;
}

/** Rows need a stable key before the server gives new ones an id. */
type Keyed<T> = T & { key: string };
let nextKey = 0;
const keyed = <T extends object>(row: T): Keyed<T> => ({ ...row, key: `row-${nextKey++}` });

const newMedicine = (): Medicine => ({
  name: '', strength: '', form: '', dose: '', writtenAs: '', instructions: '', schedule: 'daily', times: [], everyNDays: 2, weekdays: [],
  startDate: today(), endDate: null, remindersOn: true, checkNote: '',
});
const newAppointment = (kind: Appointment['kind']): Appointment => ({
  kind, title: kind === 'doctor_visit' ? 'Doctor visit' : '', instructions: '', dueDate: null, dueTime: null, remindersOn: true, done: false, checkNote: '',
});

const toLines = (items: string[]) => items.join('\n');
const fromLines = (text: string) => text.split('\n').map((s) => s.trim()).filter(Boolean);

/** Keeps the text as typed, so "61." can become "61.5". */
const toNumber = (text: string) => {
  const n = Number(text.replace(',', '.'));
  return text.trim() === '' ? null : n;
};

function Editor({ initial, onDelete }: { initial: Prescription; onDelete(): void }) {
  const reviewing = initial.status === 'needs_review';
  const [details, setDetails] = useState(() => ({
    patientName: initial.patientName,
    patientAge: initial.patientAge,
    patientSex: initial.patientSex,
    weight: initial.weightKg?.toString() ?? '',
    height: initial.heightCm?.toString() ?? '',
    prescribedOn: initial.prescribedOn,
    doctorName: initial.doctorName,
    doctorDetails: initial.doctorDetails,
    clinic: initial.clinic,
    symptoms: toLines(initial.symptoms),
    diagnoses: toLines(initial.diagnoses),
    treatment: toLines(initial.treatment),
    vitals: toLines(initial.vitals.map((v) => `${v.name}: ${v.value}`)),
    otherNotes: initial.otherNotes,
  }));
  const [medicines, setMedicines] = useState(() => initial.medicines.map(keyed));
  const [appointments, setAppointments] = useState(() => initial.appointments.map(keyed));
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const set = (change: Partial<typeof details>) => setDetails((d) => ({ ...d, ...change }));
  const text = (key: Exclude<keyof typeof details, 'prescribedOn'>, label: string, multiline = false) => (
    <Field label={label} value={details[key]} onChangeText={(value) => set({ [key]: value })} multiline={multiline} />
  );
  const update = <T,>(list: Keyed<T>[], key: string, change: Partial<T>) => list.map((row) => (row.key === key ? { ...row, ...change } : row));
  const unchecked = [...medicines, ...appointments].filter((row) => row.checkNote !== '' && !checked.includes(row.key)).length;

  const save = async () => {
    const weightKg = toNumber(details.weight);
    const heightCm = toNumber(details.height);
    if (Number.isNaN(weightKg) || Number.isNaN(heightCm)) {
      Alert.alert('Check the details', 'Enter weight and height as numbers.');
      return;
    }
    setBusy(true);
    try {
      const { weight: _w, height: _h, ...rest } = details;
      await api<Prescription>('PUT', `/prescriptions/${initial.id}`, {
        ...rest,
        weightKg,
        heightCm,
        symptoms: fromLines(details.symptoms),
        diagnoses: fromLines(details.diagnoses),
        treatment: fromLines(details.treatment),
        vitals: fromLines(details.vitals).map((line) => {
          const [name = '', ...value] = line.split(':');
          return { name: name.trim(), value: value.join(':').trim() };
        }),
        medicines,
        appointments,
      });
    } catch (e) {
      Alert.alert('Not saved', (e as Error).message);
      setBusy(false);
      return;
    }
    const allowed = await askForNotifications().catch(() => false);
    const synced = await syncReminders().then(() => true, () => false);
    setBusy(false);
    if (!allowed) Alert.alert('Saved, but notifications are off', 'Turn on notifications in Settings to get your reminders.');
    else if (!synced) Alert.alert('Saved', 'Your reminders will be set the next time the app is online.');
    router.dismissTo('/');
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: reviewing ? 'Check the details' : 'Prescription' }} />
      {reviewing && (
        <Notice>
          Compare everything below with your paper prescription. Handwriting can be misread. If you are not sure, ask your doctor or pharmacist. Reminders start only
          after you confirm.
        </Notice>
      )}
      {initial.warnings.map((w) => (
        <Notice key={w}>{w}</Notice>
      ))}
      <ScanPages prescription={initial} />

      <Txt kind="heading">Medicines</Txt>
      {medicines.map((m) => (
        <MedicineEditor
          key={m.key}
          value={m}
          checked={checked.includes(m.key)}
          onChecked={() => setChecked((c) => [...c, m.key])}
          onChange={(change) => setMedicines((list) => update(list, m.key, change))}
          onRemove={() => setMedicines((list) => list.filter((x) => x.key !== m.key))}
        />
      ))}
      <Button kind="secondary" label="Add a medicine" onPress={() => setMedicines((list) => [...list, keyed(newMedicine())])} />

      <Txt kind="heading">Lab tests and visits</Txt>
      {appointments.map((a) => {
        const change = (c: Partial<Appointment>) => setAppointments((list) => update(list, a.key, c));
        return (
          <Card key={a.key}>
            {a.checkNote !== '' && !checked.includes(a.key) && (
              <Notice action={{ label: 'I have checked this', onPress: () => setChecked((c) => [...c, a.key]) }}>{a.checkNote}</Notice>
            )}
            <Field label={a.kind === 'lab' ? 'Lab test' : 'Doctor visit'} value={a.title} onChangeText={(title) => change({ title })} />
            <Field label="Instructions" value={a.instructions} onChangeText={(instructions) => change({ instructions })} />
            <DateTimeField label="Date" mode="date" value={a.dueDate} empty="Choose a date" onChange={(dueDate) => change({ dueDate })} />
            <DateTimeField label="Time" mode="time" value={a.dueTime} empty="No time set" onChange={(dueTime) => change({ dueTime })} />
            <ReminderSwitch value={a.remindersOn} onChange={(remindersOn) => change({ remindersOn })} />
            <Button small kind="plain" label="Remove" hint={`Remove ${a.title}`} onPress={() => setAppointments((list) => list.filter((x) => x.key !== a.key))} />
          </Card>
        );
      })}
      <Button kind="secondary" label="Add a lab test" onPress={() => setAppointments((list) => [...list, keyed(newAppointment('lab'))])} />
      <Button kind="secondary" label="Add a doctor visit" onPress={() => setAppointments((list) => [...list, keyed(newAppointment('doctor_visit'))])} />

      <Txt kind="heading">Patient and visit</Txt>
      <Card>
        {text('patientName', 'Patient name')}
        {text('patientAge', 'Age')}
        {text('patientSex', 'Sex')}
        <Field label="Weight on this date (kg)" value={details.weight} onChangeText={(weight) => set({ weight })} keyboardType="decimal-pad" />
        <Field label="Height (cm)" value={details.height} onChangeText={(height) => set({ height })} keyboardType="decimal-pad" />
        <DateTimeField label="Prescription date" mode="date" value={details.prescribedOn} empty="Not found" onChange={(prescribedOn) => set({ prescribedOn })} />
        {text('symptoms', 'Symptoms, one per line', true)}
        {text('diagnoses', 'Diagnosis, one per line', true)}
        {text('treatment', 'Treatment and advice, one per line', true)}
        {text('vitals', 'Measurements, such as BP: 120/80, one per line', true)}
      </Card>
      <Txt kind="heading">Doctor</Txt>
      <Card>
        {text('doctorName', 'Doctor')}
        {text('doctorDetails', 'Qualifications and contact', true)}
        {text('clinic', 'Clinic or hospital', true)}
        {text('otherNotes', 'Other notes', true)}
      </Card>

      {unchecked > 0 && (
        <Txt color="muted">
          {unchecked === 1 ? 'One item above needs' : `${unchecked} items above need`} checking. Press “I have checked this” on each before you continue.
        </Txt>
      )}
      <Button label={reviewing ? 'Confirm and start reminders' : 'Save changes'} onPress={save} busy={busy} disabled={unchecked > 0} />
      <Button label="Delete prescription" kind="danger" onPress={onDelete} disabled={busy} />
    </Screen>
  );
}
