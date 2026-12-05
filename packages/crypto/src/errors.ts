/** Error codes from SPEC.md §6. Callers switch on `code`, never on the message. */
export type CryptoErrorCode =
  | 'bad-format'
  | 'unsupported-version'
  | 'kdf-limits'
  | 'weak-passphrase'
  | 'wrong-passphrase'
  | 'bad-recovery-code'
  | 'wrong-recovery-code'
  | 'decrypt-failed'
  | 'id-mismatch'
  | 'hash-mismatch'
  | 'key-mismatch'
  | 'rollback'
  | 'weak-pin'
  | 'wrong-pin';

export class CryptoError extends Error {
  readonly code: CryptoErrorCode;
  constructor(code: CryptoErrorCode, message: string) {
    super(message);
    this.name = 'CryptoError';
    this.code = code;
  }
}

export function fail(code: CryptoErrorCode, message: string): never {
  throw new CryptoError(code, message);
}

export function isCryptoError(e: unknown, code?: CryptoErrorCode): e is CryptoError {
  return e instanceof CryptoError && (code === undefined || e.code === code);
}
