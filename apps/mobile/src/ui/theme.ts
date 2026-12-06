import { StyleSheet } from 'react-native';

export const c = {
  bg: '#050807',
  glow: '#00ff9c',
  glowDim: '#00ff9c66',
  glowFill: '#00ff9c12',
  text: '#d6ffe9',
  bright: '#ffffff',
  mute: '#7fae96',
  amber: '#ffb547',
  red: '#ff5a4a',
};

export const font = { regular: 'JetBrainsMono-Regular', bold: 'JetBrainsMono-Bold' };

/** Bold family with fontWeight normal, so Android does not synthesise bold on top of it. */
const bold = { fontFamily: font.bold, fontWeight: 'normal' as const };
const regular = { fontFamily: font.regular, fontWeight: 'normal' as const };

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.bg, paddingHorizontal: 18, paddingTop: 52 },
  h1: { ...bold, color: c.glow, fontSize: 22, letterSpacing: 3, textTransform: 'uppercase' },
  h2: { ...bold, color: c.glow, fontSize: 15, letterSpacing: 2, textTransform: 'uppercase' },
  body: { ...regular, color: c.text, fontSize: 15, lineHeight: 22 },
  mute: { ...regular, color: c.mute, fontSize: 13, lineHeight: 19 },
  card: { backgroundColor: c.glowFill, borderColor: c.glowDim, borderWidth: 1, borderRadius: 2, padding: 14 },
  btn: { backgroundColor: c.glow, borderRadius: 2, paddingVertical: 14, paddingHorizontal: 18, alignItems: 'center' },
  btnText: { ...bold, color: c.bg, fontSize: 14, letterSpacing: 2, textTransform: 'uppercase' },
  ghost: { borderColor: c.glowDim, borderWidth: 1, borderRadius: 2, paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center' },
  ghostText: { ...regular, color: c.glow, fontSize: 14, letterSpacing: 1, textTransform: 'uppercase' },
  input: {
    ...regular,
    backgroundColor: c.glowFill,
    borderColor: c.glowDim,
    borderWidth: 1,
    borderRadius: 2,
    color: c.text,
    fontSize: 15,
    padding: 12,
  },
});
