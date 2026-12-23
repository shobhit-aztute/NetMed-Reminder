import { getLocales } from 'expo-localization';

const CODES: Record<string, string> = {
  AE: '+971', AU: '+61', BD: '+880', BH: '+973', CA: '+1', DE: '+49', ES: '+34', FR: '+33', GB: '+44', ID: '+62', IE: '+353',
  IN: '+91', IT: '+39', KE: '+254', KW: '+965', LK: '+94', MY: '+60', NG: '+234', NL: '+31', NP: '+977', NZ: '+64', OM: '+968',
  PH: '+63', PK: '+92', QA: '+974', SA: '+966', SG: '+65', US: '+1', ZA: '+27',
};

/** A starting value from the phone's region. The user can type any other code. */
export const defaultDialCode = () => CODES[getLocales()[0]?.regionCode ?? ''] ?? '+';
