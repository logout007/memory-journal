/**
 * @memory-journal/crypto — the shared encryption and file format (see SPEC.md).
 * Pure TypeScript on @noble; runs on the phone (Hermes), in the browser and in Node.
 */
export { CryptoError, isCryptoError, type CryptoErrorCode } from './errors.ts';
export { toB64, fromB64, toHex, fromHex, utf8, fromUtf8 } from './encoding.ts';
export {
  nobleArgon2id,
  defaultRandom,
  type Argon2idFn,
  type Argon2idParams,
  type CryptoOptions,
  type RandomFn,
} from './primitives.ts';
export {
  generateDataKey,
  dataKeyToHex,
  dataKeyFromHex,
  deriveFileKey,
  keyIdOf,
  checkPassphrase,
  derivePassphraseKey,
  generateRecoveryCode,
  parseRecoveryCode,
  createKeyBundle,
  parseKeyBundle,
  unlockWithPassphrase,
  unlockWithRecoveryCode,
  changePassphrase,
  setRecoveryCode,
  DEFAULT_KDF,
  MIN_KDF,
  MAX_KDF,
  MIN_PASSPHRASE_CHARS,
  type KdfParams,
  type KdfCost,
  type KeyBundle,
  type PassphraseSlot,
  type RecoverySlot,
  type RecoveryCode,
  type CreateBundleOptions,
} from './keys.ts';
export { sealBytes, openBytes, KIND, FORMAT_VERSION, PAD_BLOCK, type Kind } from './envelope.ts';
export {
  KEY_BUNDLE_FILE,
  MANIFEST_FILE,
  DRIVE_FOLDER,
  entryFileName,
  entryIdFromFileName,
  sealEntry,
  openEntry,
  newManifest,
  putEntry,
  deleteEntry,
  fileHash,
  verifyEntryFile,
  sealManifest,
  openManifest,
  diffManifest,
  type EntryRecord,
  type Manifest,
  type ManifestItem,
  type OpenManifestOptions,
} from './journal.ts';
