// Uploading a PDF the person chose, as one step of a larger task.
//
// The file is named by the PERSON, in the instruction ("upload assignment.pdf
// in the form"), and is read only from the private uploads folder. The model
// never names a path and never sees the file. Only PDF files are uploaded, and
// the bytes must pass the same PDF check as a downloaded PDF. Anything else is
// refused before a browser is touched.
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { validatePdfBytes } from "./verified-download.js";

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

// File name endings a person may write. Anything on this list that is not a PDF
// is refused; a web address such as "drive.google.com" is not a file name.
const FILE_EXTENSIONS =
  "pdf|docx?|dotx?|txt|rtf|odt|ods|odp|csv|xlsx?|pptx?|zip|rar|7z|tar|gz|png|jpe?g|gif|webp|bmp|svg|tiff?|" +
  "json|xml|md|html?|mp3|wav|mp4|mov|avi|mkv|exe|msi|dmg|pkg|app|apk|jar|sh|bat|cmd|ps1|js|py";

function positiveText(instruction) {
  return String(instruction ?? "").replace(/\b(?:do\s+not|don't|never|without)\b[^.!?;\n]*/gi, "");
}

/**
 * What the instruction asks to upload.
 *   null                                  no upload is asked for
 *   { fileName }                          one PDF, named
 *   { unsupported: "type" | "path" | "several" | "unnamed", fileName?, detail }
 */
export function uploadRequest(instruction) {
  const text = positiveText(instruction);
  if (!/\bupload(?:s|ing|ed)?\b/i.test(text)) return null;

  const names = [];
  const quoted = new RegExp(
    "[\"'\\u201c\\u2018]([^\"'\\u201d\\u2019\\r\\n]{1,120}?\\.(?:" + FILE_EXTENSIONS + "))[\"'\\u201d\\u2019]", "gi");
  for (const match of text.matchAll(quoted)) names.push(match[1].trim());
  const withoutQuoted = text.replace(quoted, " ");
  const bare = new RegExp("(?:^|[\\s(])([^\\s\"'\\u201c\\u201d\\u2018\\u2019<>|*?,;]{1,120}\\.(?:" + FILE_EXTENSIONS + "))(?=$|[\\s).,;:!?])", "gi");
  for (const match of withoutQuoted.matchAll(bare)) names.push(match[1].trim());

  const files = [...new Set(names)];
  if (files.length === 0) {
    return /\bpdf\b/i.test(text)
      ? { unsupported: "unnamed",
          detail: "Name the PDF file to upload, for example assignment.pdf, and put it in the uploads folder." }
      : null;
  }
  const odd = files.find(name => /[\\/]/.test(name) || /\.\./.test(name));
  if (odd) {
    return { unsupported: "path", fileName: odd,
      detail: "Give the file name only (for example assignment.pdf), not a path. Files are taken from the uploads folder." };
  }
  const other = files.find(name => !/\.pdf$/i.test(name));
  if (other) {
    return { unsupported: "type", fileName: other,
      detail: `Only PDF files can be uploaded, and ${other} is not a PDF.` };
  }
  if (files.length > 1) {
    return { unsupported: "several",
      detail: "Upload one PDF at a time; this request names more than one." };
  }
  return { fileName: files[0] };
}

function failure(code, detail) {
  const error = new Error(`${code}: ${detail}`);
  error.code = code;
  return error;
}

/**
 * Finds the named PDF in the uploads folder and checks it. Returns what the
 * browser step needs; throws UPLOAD_FILE_UNAVAILABLE with a plain reason.
 */
export async function resolveUploadFile(fileName, directory) {
  const name = String(fileName ?? "");
  if (typeof directory !== "string" || !directory.trim()) {
    throw failure("UPLOAD_FILE_UNAVAILABLE", "no uploads folder is set up for this run.");
  }
  if (!name || name.length > 120 || name.startsWith(".") || /[\\/\u0000-\u001f]/.test(name) ||
      !/\.pdf$/i.test(name)) {
    throw failure("UPLOAD_FILE_UNAVAILABLE", "the file name is not a plain PDF file name.");
  }
  let root;
  try { root = await realpath(directory); }
  catch { throw failure("UPLOAD_FILE_UNAVAILABLE", "the uploads folder does not exist."); }
  const path = join(root, name);
  let info;
  try { info = await lstat(path); }
  catch { throw failure("UPLOAD_FILE_UNAVAILABLE", `${name} is not in the uploads folder.`); }
  if (info.isSymbolicLink() || !info.isFile()) {
    throw failure("UPLOAD_FILE_UNAVAILABLE", `${name} is not a regular file.`);
  }
  if (info.size > MAX_UPLOAD_BYTES) {
    throw failure("UPLOAD_FILE_UNAVAILABLE", `${name} is larger than the 15 MB limit.`);
  }
  const bytes = await readFile(path);
  try { validatePdfBytes(bytes); }
  catch { throw failure("UPLOAD_FILE_UNAVAILABLE", `${name} is not a valid PDF file.`); }
  return {
    fileName: name,
    path,
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex")
  };
}

// Why a request cannot go ahead, in a sentence for the person; null when it can.
export function uploadProblem(request) {
  return request?.unsupported ? request.detail : null;
}
