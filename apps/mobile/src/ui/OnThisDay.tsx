import { Pressable, Text } from 'react-native';
import type { onThisDay } from '@memory-journal/core';
import { Panel } from './hud';
import { s } from './theme';

type Hit = ReturnType<typeof onThisDay>;

export function OnThisDay({ hit, onOpen }: { hit: Hit; onOpen: (entryId: string) => void }) {
  if (!hit) return null;
  return (
    <Pressable onPress={() => onOpen(hit.entry.id)}>
      <Panel label={`On this day · ${hit.label}`}>
        <Text style={s.mute}>{hit.entry.date}</Text>
        <Text style={s.body} numberOfLines={3}>
          {hit.entry.summary || hit.entry.raw_transcript.slice(0, 140)}
        </Text>
      </Panel>
    </Pressable>
  );
}
