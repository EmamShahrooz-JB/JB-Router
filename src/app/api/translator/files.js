// Translator-playground scratch documents. Stored in the database (blob store)
// because Cloudflare Workers has no persistent file system.
const ALLOWED_FILES = new Set([
  "1_req_client.json",
  "2_req_source.json",
  "3_req_openai.json",
  "4_req_target.json",
  "5_res_provider.txt",
  "6_res_openai.txt",
  "7_res_client.txt",
  "7_res_client.json",
]);

export const MAX_TRANSLATOR_FILE_CHARS = 2_000_000;

export function isAllowedTranslatorFile(file) {
  return typeof file === "string" && ALLOWED_FILES.has(file);
}

export function translatorBlobName(file) {
  return `translator.${file}`;
}
