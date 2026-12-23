import { File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import * as Sharing from 'expo-sharing';
import { useEffect, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { API_URL, authHeaders } from '@/lib/api';
import type { Prescription } from '@/lib/types';
import { Button, Row } from './ui';

/** The original scan, to compare with what was read from it. */
export function ScanPages({ prescription }: { prescription: Pick<Prescription, 'id' | 'pages'> }) {
  const [headers, setHeaders] = useState<Record<string, string> | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const hasImages = prescription.pages.some((p) => p.contentType !== 'application/pdf');

  useEffect(() => {
    if (hasImages) authHeaders().then(setHeaders, () => {});
  }, [hasImages]);

  const openPdf = async (url: string) => {
    const copy = new File(Paths.cache, 'prescription.pdf');
    try {
      await File.downloadFileAsync(url, copy, { headers: await authHeaders(), idempotent: true });
      await Sharing.shareAsync(copy.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
    } catch (e) {
      Alert.alert('Could not open the PDF', (e as Error).message);
    }
  };

  return (
    <Row>
      {prescription.pages.map((page) => {
        const uri = `${API_URL}/prescriptions/${prescription.id}/pages/${page.pageNo}`;
        if (page.contentType === 'application/pdf') {
          return <Button key={uri} small kind="secondary" label="Open the PDF" onPress={() => openPdf(uri)} />;
        }
        return (
          <Pressable key={uri} accessibilityRole="imagebutton" accessibilityLabel={`Enlarge page ${page.pageNo} of the scan`} onPress={() => setOpen(uri)}>
            {headers && <Image source={{ uri, headers }} cachePolicy="memory" style={styles.thumbnail} contentFit="cover" />}
          </Pressable>
        );
      })}
      {open && headers && (
        <Modal animationType="fade" onRequestClose={() => setOpen(null)}>
          <ScrollView style={styles.viewer} maximumZoomScale={4} contentContainerStyle={{ paddingTop: insets.top }}>
            <ScrollView horizontal>
              <Image source={{ uri: open, headers }} cachePolicy="memory" style={{ width: width * 1.5, height: height * 1.2 }} contentFit="contain" />
            </ScrollView>
          </ScrollView>
          <View style={[styles.close, { paddingBottom: insets.bottom + 12 }]}>
            <Button label="Close" onPress={() => setOpen(null)} />
          </View>
        </Modal>
      )}
    </Row>
  );
}

const styles = StyleSheet.create({
  thumbnail: { width: 84, height: 112, borderRadius: 10 },
  viewer: { flex: 1, backgroundColor: '#000' },
  close: { backgroundColor: '#000', padding: 12 },
});
