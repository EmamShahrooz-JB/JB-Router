import { NextResponse } from "next/server";
import { readBlob } from "@/lib/platform/blobStore.js";
import { isAllowedTranslatorFile, translatorBlobName } from "../files.js";

export async function GET(request) {
  try {
    const file = new URL(request.url).searchParams.get("file");
    if (!file) {
      return NextResponse.json({ success: false, error: "File parameter required" }, { status: 400 });
    }
    // Security: only a fixed set of document names is addressable.
    if (!isAllowedTranslatorFile(file)) {
      return NextResponse.json({ success: false, error: "Invalid file name" }, { status: 400 });
    }
    const content = readBlob(translatorBlobName(file));
    if (content === null) {
      return NextResponse.json({ success: false, error: "File not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true, content });
  } catch (error) {
    console.error("Error loading translator file:", error?.message);
    return NextResponse.json({ success: false, error: "Failed to load file" }, { status: 500 });
  }
}
