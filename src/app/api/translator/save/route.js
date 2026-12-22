import { NextResponse } from "next/server";
import { writeBlob } from "@/lib/platform/blobStore.js";
import { isAllowedTranslatorFile, translatorBlobName, MAX_TRANSLATOR_FILE_CHARS } from "../files.js";

export async function POST(request) {
  try {
    const { file, content } = await request.json();
    if (!file || content === undefined) {
      return NextResponse.json({ success: false, error: "File and content required" }, { status: 400 });
    }
    if (!isAllowedTranslatorFile(file)) {
      return NextResponse.json({ success: false, error: "Invalid file name" }, { status: 400 });
    }
    const text = typeof content === "string" ? content : JSON.stringify(content, null, 2);
    if (text.length > MAX_TRANSLATOR_FILE_CHARS) {
      return NextResponse.json({ success: false, error: "Content too large" }, { status: 413 });
    }
    writeBlob(translatorBlobName(file), text);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error saving translator file:", error?.message);
    return NextResponse.json({ success: false, error: "Failed to save file" }, { status: 500 });
  }
}
