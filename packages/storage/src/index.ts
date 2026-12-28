/**
 * @autoposter/storage - server-only. Jangan impor dari komponen "use client".
 * Paket ini memegang akses bucket R2 privat dan kredensialnya.
 */
export { buildObjectKey, type BuildObjectKeyInput } from "./keys";
export {
  deleteObject,
  getObjectStream,
  headObject,
  presignGet,
  presignPut,
  type HeadObjectResult,
  type PresignGetInput,
  type PresignPutInput,
} from "./client";
