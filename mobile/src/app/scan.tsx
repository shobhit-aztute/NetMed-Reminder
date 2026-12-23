import { CameraView } from 'expo-camera';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Screen } from '@/components/screen';
import { useTheme } from '@/components/theme';
import { Button, Notice, Row, Txt } from '@/components/ui';
import { api } from '@/lib/api';
import { today } from '@/lib/dates';

const MAX_PAGES = 6;
const LONGEST_SIDE = 2200;

interface Page {
  uri: string;
  pdf: boolean;
}

/** Makes a JPEG that is small enough to send and still sharp enough to read handwriting. */
async function prepare(uri: string): Promise<string> {
  let image = await ImageManipulator.manipulate(uri).renderAsync();
  if (Math.max(image.width, image.height) > LONGEST_SIDE) {
    const size = image.width > image.height ? { width: LONGEST_SIDE } : { height: LONGEST_SIDE };
    image = await ImageManipulator.manipulate(image).resize(size).renderAsync();
  }
  return (await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 })).uri;
}

export default function Scan() {
  const theme = useTheme();
  const [pages, setPages] = useState<Page[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const room = MAX_PAGES - pages.length;

  const add = (added: Page[]) => {
    setPages((p) => [...p, ...added].slice(0, MAX_PAGES));
    if (added.length > room) setError(`Only ${MAX_PAGES} pages fit in one prescription, so the rest were left out.`);
  };

  const run = async (action: () => Promise<void>) => {
    setError('');
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openCamera = () =>
    run(async () => {
      if (CameraView.isDocumentScannerAvailable) {
        const scan = await CameraView.scanDocumentAsync({ quality: 0.9 });
        if (scan) add(scan.pages.map((uri) => ({ uri, pdf: false })));
        return;
      }
      if (!(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        throw new Error('Allow camera access in your phone settings, or choose a photo instead.');
      }
      const photo = await ImagePicker.launchCameraAsync({ mediaTypes: 'images', quality: 1 });
      if (!photo.canceled) add(photo.assets.map(({ uri }) => ({ uri, pdf: false })));
    });

  const choosePhotos = () =>
    run(async () => {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', allowsMultipleSelection: true, selectionLimit: room, quality: 1 });
      if (!result.canceled) add(result.assets.map(({ uri }) => ({ uri, pdf: false })));
    });

  const choosePdf = () =>
    run(async () => {
      const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
      if (!result.canceled) add(result.assets.map(({ uri }) => ({ uri, pdf: true })));
    });

  const upload = () =>
    run(async () => {
      const form = new FormData();
      form.append('scannedOn', today());
      for (const page of pages) {
        const file = new File(page.pdf ? page.uri : await prepare(page.uri));
        form.append('pages', file, page.pdf ? 'page.pdf' : 'page.jpg');
      }
      const { id } = await api<{ id: string }>('POST', '/prescriptions', form);
      router.replace({ pathname: '/prescription/[id]', params: { id } });
    });

  return (
    <Screen>
      <Txt color="muted">Lay the prescription flat in good light, with every corner in the frame. Add every page of the same prescription.</Txt>
      {error !== '' && <Notice>{error}</Notice>}
      {pages.length > 0 && (
        <Row>
          {pages.map((page, i) => (
            <View key={page.uri} style={styles.page}>
              {page.pdf ? (
                <View style={[styles.preview, styles.pdf, { backgroundColor: theme.soft }]}>
                  <Txt kind="strong">PDF</Txt>
                </View>
              ) : (
                <Image source={page.uri} style={styles.preview} contentFit="cover" accessibilityLabel={`Page ${i + 1}`} />
              )}
              <Button small kind="plain" label="Remove" hint={`Remove page ${i + 1}`} disabled={busy} onPress={() => setPages((p) => p.filter((x) => x !== page))} />
            </View>
          ))}
        </Row>
      )}
      {room > 0 && (
        <>
          <Button label={pages.length === 0 ? 'Scan with camera' : 'Scan another page'} kind={pages.length === 0 ? 'primary' : 'secondary'} onPress={openCamera} disabled={busy} />
          <Button label="Choose photos" kind="secondary" onPress={choosePhotos} disabled={busy} />
          <Button label="Choose a PDF" kind="secondary" onPress={choosePdf} disabled={busy} />
        </>
      )}
      {pages.length > 0 && <Button label="Read this prescription" onPress={upload} busy={busy} />}
      <Txt kind="small" color="muted">
        Your scan is stored privately in your account and read by Claude, an AI model from Anthropic. You check every detail before any reminder is set.
      </Txt>
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { width: 104, gap: 4 },
  preview: { width: 104, height: 138, borderRadius: 10 },
  pdf: { alignItems: 'center', justifyContent: 'center' },
});
