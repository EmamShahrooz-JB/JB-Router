import { NextResponse } from "next/server";
import { isLoginRequired, isLoginDisableAllowed } from "@/lib/auth/accessGuard";

export async function GET() {
  try {
    return NextResponse.json(
      { requireLogin: await isLoginRequired(), canDisableLogin: isLoginDisableAllowed() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json({ requireLogin: true, canDisableLogin: false });
  }
}
