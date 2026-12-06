import { initLlama, type LlamaContext } from 'llama.rn';
import { Directory, File, Paths } from 'expo-file-system';
import { extractJson, llmFilePrompt, mergeLlm, noteFilePrompt, ruleNote, scoreFromReply, ruleFile, scorePrompt, scoreText, type Answer } from '../core/filer';
import type { Entry } from '@memory-journal/core';

/** Qwen2.5 0.5B Instruct, 4-bit (~400 MB). Downloaded once on Wi-Fi, never bundled in the APK. */
export const MODEL = {
  name: 'qwen2.5-0.5b-instruct-q4_k_m.gguf',
  url: 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf',
};

const modelDir = () => new Directory(Paths.document, 'models');
const modelFile = () => new File(modelDir(), MODEL.name);

export function modelInstalled(): boolean {
  return modelFile().exists;
}

export async function downloadModel(): Promise<void> {
  const dir = modelDir();
  if (!dir.exists) dir.create();
  await File.downloadFileAsync(MODEL.url, modelFile());
}

let ctx: LlamaContext | null = null;
let checkInActive = false;
/** The CheckIn screen sets this while mounted so background scoring never shares or releases its model. */
export const setCheckInActive = (v: boolean) => {
  checkInActive = v;
};
export const isCheckInActive = () => checkInActive;

/** Load only for a check-in; release afterwards to keep RAM low. */
async function load(): Promise<LlamaContext | null> {
  if (ctx) return ctx;
  if (!modelInstalled()) return null;
  ctx = await initLlama({ model: modelFile().uri, n_ctx: 2048, n_threads: 4, n_gpu_layers: 0, use_mlock: false });
  return ctx;
}

export async function releaseModel(): Promise<void> {
  const c = ctx;
  ctx = null;
  await c?.release();
}

/**
 * File answers into the template. Always runs the rule filer first, then lets the
 * model improve it. Any model failure keeps the rule result, so no day is lost.
 */
export async function fileEntry(base: Entry, answers: Answer[]): Promise<Entry> {
  const ruled = ruleFile(base, answers);
  try {
    const c = await load();
    if (!c) return ruled;
    const { system, user } = llmFilePrompt(answers);
    const res = await c.completion({
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      n_predict: 400,
      temperature: 0.1,
    });
    return mergeLlm(ruled, extractJson(res.text));
  } catch {
    return ruled;
  }
}

/** File a free-form note into the template: rules first, then the model; any failure keeps the rule result. */
export async function fileNote(base: Entry, text: string): Promise<Entry> {
  const ruled = ruleNote(base, text);
  try {
    const c = await load();
    if (!c) return ruled;
    const { system, user } = noteFilePrompt(text);
    const res = await c.completion({
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      n_predict: 400,
      temperature: 0.1,
    });
    return mergeLlm(ruled, extractJson(res.text));
  } catch {
    return ruled;
  }
}

/** Score how good a day felt (1-10) from its filed entry. Null on any failure or unparseable reply. */
export async function scoreMood(e: Entry): Promise<number | null> {
  try {
    if (!scoreText(e)) return null; // nothing to judge: never load the model for it
    const c = await load();
    if (!c) return null;
    const { system, user } = scorePrompt(e);
    const res = await c.completion({
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      n_predict: 8,
      temperature: 0,
    });
    return scoreFromReply(res.text);
  } catch {
    return null;
  }
}

/** Optional short follow-up when an answer is rich enough. Falls back to null. */
export async function followUp(question: string, answer: string): Promise<string | null> {
  try {
    const c = await load();
    if (!c || answer.split(/\s+/).length < 6) return null;
    const res = await c.completion({
      messages: [
        {
          role: 'system',
          content:
            'You are a dry, lightly sarcastic journaling buddy. Ask ONE short follow-up question (max 15 words) about the answer. No advice.',
        },
        { role: 'user', content: `Question: ${question}\nAnswer: ${answer}` },
      ],
      n_predict: 40,
      temperature: 0.7,
    });
    const q = res.text.trim().split('\n')[0].replace(/^["']|["']$/g, '');
    return q.endsWith('?') && q.length < 140 ? q : null;
  } catch {
    return null;
  }
}
