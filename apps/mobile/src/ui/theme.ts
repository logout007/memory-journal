import { StyleSheet } from 'react-native';

export const c = {
  bg: '#16191c',
  card: '#1f2327',
  steel: '#23282d',
  line: '#353b41',
  ink: '#eef1f3',
  mute: '#a3acb4',
  red: '#ff5a4a',
  redTint: '#3a1d1b',
};

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg, paddingHorizontal: 18, paddingTop: 52 },
  h1: { color: c.ink, fontSize: 28, fontWeight: '700', letterSpacing: -0.5 },
  h2: { color: c.ink, fontSize: 19, fontWeight: '600' },
  body: { color: c.ink, fontSize: 16, lineHeight: 23 },
  mute: { color: c.mute, fontSize: 14, lineHeight: 20 },
  card: { backgroundColor: c.card, borderColor: c.line, borderWidth: 1, borderRadius: 12, padding: 14 },
  btn: { backgroundColor: c.ink, borderRadius: 10, paddingVertical: 14, paddingHorizontal: 18, alignItems: 'center' },
  btnText: { color: c.bg, fontSize: 16, fontWeight: '600' },
  ghost: { borderColor: c.line, borderWidth: 1, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center' },
  ghostText: { color: c.ink, fontSize: 15, fontWeight: '500' },
  input: {
    backgroundColor: c.steel,
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 10,
    color: c.ink,
    fontSize: 16,
    padding: 12,
  },
});
