/**
 * BERT (uncased) WordPiece tokenizer for all-MiniLM-L6-v2, matching the
 * Hugging Face tokenizer.json for that model: clean text, space out CJK,
 * lowercase, strip accents, split on punctuation, then greedy WordPiece.
 * Phone and website share this so their vectors are identical.
 */

export const MODEL = {
  id: 'Xenova/all-MiniLM-L6-v2',
  /** Pinned commit so the model never changes under existing vectors. */
  revision: '751bff37182d3f1213fa05d7196b954e230abad9',
  file: 'onnx/model_quantized.onnx',
  dims: 384,
  maxTokens: 256,
} as const;

export const modelUrl = (file: string) => `https://huggingface.co/${MODEL.id}/resolve/${MODEL.revision}/${file}`;
export const MODEL_URL = modelUrl(MODEL.file);
export const VOCAB_URL = modelUrl('vocab.txt');

export interface Encoded {
  inputIds: number[];
  attentionMask: number[];
  tokens: string[];
}

const isControl = (ch: string) => ch !== '\t' && ch !== '\n' && ch !== '\r' && /\p{Cc}|\p{Cf}/u.test(ch);
const isWhitespace = (ch: string) => /\s/u.test(ch);
const isPunct = (cp: number, ch: string) =>
  (cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126) || /\p{P}/u.test(ch);
const isCjk = (cp: number) =>
  (cp >= 0x4e00 && cp <= 0x9fff) ||
  (cp >= 0x3400 && cp <= 0x4dbf) ||
  (cp >= 0x20000 && cp <= 0x2a6df) ||
  (cp >= 0x2a700 && cp <= 0x2b73f) ||
  (cp >= 0x2b740 && cp <= 0x2b81f) ||
  (cp >= 0x2b820 && cp <= 0x2ceaf) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0x2f800 && cp <= 0x2fa1f);

export class WordPieceTokenizer {
  private readonly vocab: Map<string, number>;
  readonly cls: number;
  readonly sep: number;
  readonly unk: number;

  constructor(vocabText: string) {
    this.vocab = new Map();
    vocabText.split(/\r?\n/).forEach((tok, i) => {
      if (tok !== '' && !this.vocab.has(tok)) this.vocab.set(tok, i);
    });
    const id = (t: string) => this.vocab.get(t) ?? (() => { throw new Error(`Vocab is missing ${t}`); })();
    this.cls = id('[CLS]');
    this.sep = id('[SEP]');
    this.unk = id('[UNK]');
  }

  /** Normalise and pre-tokenize into words (BertNormalizer + BertPreTokenizer). */
  basic(text: string): string[] {
    let s = '';
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      if (cp === 0 || cp === 0xfffd || isControl(ch)) continue;
      if (isWhitespace(ch)) s += ' ';
      else if (isCjk(cp)) s += ` ${ch} `;
      else s += ch;
    }
    s = s.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '');
    const words: string[] = [];
    for (const w of s.split(' ')) {
      let cur = '';
      for (const ch of w) {
        if (isPunct(ch.codePointAt(0)!, ch)) {
          if (cur) words.push(cur);
          words.push(ch);
          cur = '';
        } else cur += ch;
      }
      if (cur) words.push(cur);
    }
    return words;
  }

  /** Greedy longest-match-first WordPiece for one word. */
  wordpiece(word: string): string[] {
    const chars = [...word];
    if (chars.length > 100) return ['[UNK]'];
    const out: string[] = [];
    let start = 0;
    while (start < chars.length) {
      let end = chars.length;
      let found: string | null = null;
      while (start < end) {
        const piece = (start > 0 ? '##' : '') + chars.slice(start, end).join('');
        if (this.vocab.has(piece)) {
          found = piece;
          break;
        }
        end--;
      }
      if (!found) return ['[UNK]'];
      out.push(found);
      start = end;
    }
    return out;
  }

  tokenize(text: string): string[] {
    return this.basic(text).flatMap((w) => this.wordpiece(w));
  }

  /** [CLS] tokens [SEP], truncated to maxTokens. */
  encode(text: string, maxTokens: number = MODEL.maxTokens): Encoded {
    const tokens = ['[CLS]', ...this.tokenize(text).slice(0, maxTokens - 2), '[SEP]'];
    const inputIds = tokens.map((t) => this.vocab.get(t) ?? this.unk);
    return { inputIds, attentionMask: inputIds.map(() => 1), tokens };
  }
}
