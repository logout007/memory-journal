import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions, type TextInputProps } from 'react-native';
import { Canvas, Path, Skia } from '@shopify/react-native-skia';
import { c, font, s } from './theme';

const BRACKET = 10;

export function Label({ children, style }: { children: ReactNode; style?: object }) {
  return (
    <Text style={[{ fontFamily: font.regular, fontWeight: 'normal', color: c.mute, fontSize: 10, letterSpacing: 2, textTransform: 'uppercase' }, style]}>
      {children}
    </Text>
  );
}

export function Heading({ children, style }: { children: ReactNode; style?: object }) {
  return (
    <Text style={[{ fontFamily: font.bold, fontWeight: 'normal', color: c.glow, fontSize: 18, letterSpacing: 3, textTransform: 'uppercase' }, style]}>
      {children}
    </Text>
  );
}

/** Bordered panel with glow-dim edge and two corner brackets (top-left, bottom-right). */
export function Panel({ label, children, style }: { label?: string; children?: ReactNode; style?: object }) {
  return (
    <View style={[{ backgroundColor: c.glowFill, borderColor: c.glowDim, borderWidth: 1, borderRadius: 2, padding: 12 }, style]}>
      <View pointerEvents="none" style={{ position: 'absolute', top: -1, left: -1, width: BRACKET, height: BRACKET, borderTopWidth: 2, borderLeftWidth: 2, borderColor: c.glow }} />
      <View pointerEvents="none" style={{ position: 'absolute', bottom: -1, right: -1, width: BRACKET, height: BRACKET, borderBottomWidth: 2, borderRightWidth: 2, borderColor: c.glow }} />
      {label ? <Label style={{ marginBottom: 8 }}>{label}</Label> : null}
      {children}
    </View>
  );
}

export function HudButton({ title, onPress, disabled, kind = 'solid' }: { title: string; onPress: () => void; disabled?: boolean; kind?: 'solid' | 'line' }) {
  const solid = kind === 'solid';
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [solid ? s.btn : s.ghost, { opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }]}
    >
      <Text style={solid ? s.btnText : s.ghostText}>{title}</Text>
    </Pressable>
  );
}

export function HudInput({ style, onFocus, onBlur, ...rest }: TextInputProps) {
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      placeholderTextColor={c.mute}
      selectionColor={c.glow}
      cursorColor={c.glow}
      {...rest}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        onBlur?.(e);
      }}
      style={[s.input, focused && { borderColor: c.glow }, style]}
    />
  );
}

/** Static CRT lines: one every 3 px at 3% glow, drawn as a single path. Never intercepts touches. */
export function Scanlines() {
  const { width, height } = useWindowDimensions();
  const path = useMemo(() => {
    const p = Skia.PathBuilder.Make();
    for (let y = 0; y < height; y += 3) {
      p.moveTo(0, y + 0.5);
      p.lineTo(width, y + 0.5);
    }
    return p.build();
  }, [width, height]);
  return (
    <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Path path={path} color={c.glow} opacity={0.03} style="stroke" strokeWidth={1} />
    </Canvas>
  );
}

export function Screen({ children, style }: { children?: ReactNode; style?: object }) {
  return (
    <View style={[s.screen, style]}>
      {children}
      <Scanlines />
    </View>
  );
}
