import { useState } from 'react';
import { View } from 'react-native';
import { Screen } from '@/components/screen';
import { Button, Field, Txt } from '@/components/ui';
import { requestCode } from '@/lib/api';
import { defaultDialCode } from '@/lib/dial-codes';
import { useSession } from '@/lib/session';

export default function Login() {
  const { signIn } = useSession();
  const [phone, setPhone] = useState(defaultDialCode);
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const number = phone.replace(/[^\d+]/g, '');
  const send = () =>
    run(async () => {
      await requestCode(number);
      setCode('');
      setSentTo(number);
    });

  return (
    <Screen title="NetMed Reminder">
      {sentTo === null ? (
        <>
          <Txt color="muted">Enter your mobile number. We will send you a code by SMS to log in.</Txt>
          <Field
            label="Mobile number with country code"
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            autoComplete="tel"
            textContentType="telephoneNumber"
            autoFocus
          />
          {error !== '' && <Txt color="danger">{error}</Txt>}
          <Button label="Send code" onPress={send} busy={busy} disabled={number.length < 9} />
        </>
      ) : (
        <>
          <Txt color="muted">Enter the code we sent to {sentTo}.</Txt>
          <Field
            label="Code"
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            autoComplete="sms-otp"
            textContentType="oneTimeCode"
            maxLength={8}
            autoFocus
          />
          {error !== '' && <Txt color="danger">{error}</Txt>}
          <Button label="Log in" onPress={() => run(() => signIn(sentTo, code.trim()))} busy={busy} disabled={code.trim().length < 4} />
          <View>
            <Button label="Send a new code" kind="plain" onPress={send} disabled={busy} />
            <Button
              label="Change number"
              kind="plain"
              disabled={busy}
              onPress={() => {
                setSentTo(null);
                setError('');
              }}
            />
          </View>
        </>
      )}
    </Screen>
  );
}
