/**
 * Sarcastic reminder lines. Never include journal content: these show on the lock screen.
 */
export const NUDGES = [
  'Still alive? Prove it. Tell me what you ate.',
  'Your future self called. They have no idea what you did today.',
  'Two minutes. That\'s all. I\'ve seen you scroll for longer.',
  'Journal time. Or keep pretending you\'ll remember this.',
  'I\'m not nagging. I\'m just persistently reminding.',
  'Something happened today. Probably. Tell me.',
  'Quick check-in. I promise not to be dramatic. Much.',
  'You talk to everyone else all day. Your turn to talk to me.',
];

/** Waking hours only: 9:00 to 22:00, every 3 hours. */
export const NUDGE_HOURS = [9, 12, 15, 18, 21];

export function nudgeFor(hour: number, day: number): string {
  return NUDGES[(hour * 7 + day * 3) % NUDGES.length];
}
