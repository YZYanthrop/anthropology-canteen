import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const maxLength = 12_000; // Existing portable abstract and translation limits.
const maxPartBytes = 450;
const maxParts = 96;

function chunks(value: string) {
  const chars = Array.from(value.replace(/\s+/gu, " "));
  const encoder = new TextEncoder();
  const sizes = chars.map(char => encoder.encode(char).length);
  const result: { text: string; separator: string }[] = [];
  for (let start = 0; start < chars.length;) {
    const separator = chars[start] === " " ? " " : "";
    if (separator) start++;
    let end = start, bytes = 0, lastWord = start;
    while (end < chars.length && bytes + sizes[end] <= maxPartBytes) {
      if (chars[end] === " " && bytes >= maxPartBytes / 2) lastWord = end;
      bytes += sizes[end++];
    }
    // Prefer a word boundary. A single unbroken word can span several
    // parts, but splitting must not change a code point or insert spaces.
    if (end < chars.length && chars[end] !== " " && lastWord > start) end = lastWord;
    const text = chars.slice(start, end).join("").trimEnd();
    if (text) result.push({ text, separator });
    start = end;
  }
  return result;
}

async function translatePart(text: string, deadline: AbortSignal) {
  const url = new URL("https://api.mymemory.translated.net/get");
  url.searchParams.set("q", text);
  url.searchParams.set("langpair", "en|zh-CN");
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.any([deadline, AbortSignal.timeout(15_000)]),
  });
  if (!response.ok) throw new Error(`Translation ${response.status}`);
  const data = (await response.json()) as {
    responseData?: { translatedText?: string };
    responseStatus?: number;
  };
  const translated = data.responseData?.translatedText?.trim();
  if (!translated || data.responseStatus !== 200) throw new Error("Translation unavailable");
  return translated;
}

function tooLong() {
  return NextResponse.json(
    { message: "摘要或译文过长，未保存不完整的译文。已有译文会保留。" },
    { status: 413 },
  );
}

export async function POST(request: NextRequest) {
  let text = "";
  try {
    const body = (await request.json()) as { text?: unknown };
    if (typeof body.text === "string") text = body.text.trim();
  } catch {
    // Invalid bodies are handled below.
  }
  if (!text) {
    return NextResponse.json({ message: "这条记录没有可翻译的摘要。" }, { status: 400 });
  }
  if (text.length > maxLength) return tooLong();
  const parts = chunks(text);
  if (parts.length > maxParts) return tooLong();

  let translation = "";
  let completed = 0;
  const deadline = AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]);
  try {
    for (const part of parts) {
      deadline.throwIfAborted();
      translation += part.separator + await translatePart(part.text, deadline);
      if (translation.length > maxLength) return tooLong();
      completed++;
    }
    return NextResponse.json({ translation, provider: "MyMemory" });
  } catch {
    return NextResponse.json(
      { message: `翻译未完成（已处理 ${completed}/${parts.length} 段）。已有译文会保留，请稍后重试。` },
      { status: 502 },
    );
  }
}
