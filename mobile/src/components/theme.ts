import { useColorScheme } from 'react-native';

const light = {
  background: '#F4F7F7', card: '#FFFFFF', text: '#12201F', muted: '#566665', border: '#D5DEDD', primary: '#0B7A75', onPrimary: '#FFFFFF',
  soft: '#DDEFED', danger: '#B3261E', warningBg: '#FFF3D6', warningText: '#6B4700',
};
const dark: typeof light = {
  background: '#0E1615', card: '#192322', text: '#EAF2F1', muted: '#A3B3B1', border: '#33403F', primary: '#5CC8C1', onPrimary: '#06302D',
  soft: '#203F3C', danger: '#FFB4AB', warningBg: '#3D2F0B', warningText: '#FFDF9B',
};

export const useTheme = () => (useColorScheme() === 'dark' ? dark : light);
