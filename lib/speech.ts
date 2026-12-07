"use client";

/**
 * Speech to text in the browser (Web Speech API: Chrome, Edge, Safari).
 * Short commands use one phrase at a time (components/capture.tsx). Dictation (useDictation)
 * keeps listening through pauses until you tap stop, for things as long as a whole recipe.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type SpeechResultList = ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
export type SpeechRec = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: SpeechResultList }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

export function speechCtor(): (new () => SpeechRec) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const speechError = (code: string) =>
  code === "not-allowed" || code === "service-not-allowed"
    ? "Allow the microphone to use voice."
    : code === "audio-capture"
      ? "No microphone found."
      : code === "no-speech"
        ? "Didn't hear anything. Try again."
        : "Voice stopped working. Tap the mic to carry on, or type.";

/** Errors that just mean "you paused" or "the browser timed out": carry on listening. */
const RESUMABLE = new Set(["no-speech", "aborted", "network"]);

/**
 * Long-form dictation. Finished phrases go to `onText` as they come in; `interim` is the phrase
 * still being heard. Browsers stop listening after a pause or a minute, so it quietly starts
 * again until you call stop() (giving up if it keeps failing straight away).
 */
export function useDictation(onText: (text: string) => void) {
  const Ctor = useMemo(speechCtor, []);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<SpeechRec | null>(null);
  const wanted = useRef(false); // the person hasn't tapped stop
  const quickEnds = useRef(0); // restarts that ended at once (e.g. mic blocked)
  const sink = useRef(onText);
  sink.current = onText;

  const begin = useCallback(() => {
    if (!Ctor) return;
    const r = new Ctor();
    const startedAt = Date.now();
    r.lang = navigator.language || "en-AU";
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      let live = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const text = res[0]?.transcript ?? "";
        if (res.isFinal) {
          if (text.trim()) sink.current(text.trim());
        } else live += text;
      }
      setInterim(live.trim());
      quickEnds.current = 0;
    };
    r.onerror = (e) => {
      if (RESUMABLE.has(e.error)) return; // onend starts again
      wanted.current = false;
      setError(speechError(e.error));
    };
    r.onend = () => {
      setInterim("");
      if (!wanted.current) {
        setListening(false);
        return;
      }
      quickEnds.current = Date.now() - startedAt < 1500 ? quickEnds.current + 1 : 0;
      if (quickEnds.current >= 3) {
        wanted.current = false;
        setListening(false);
        setError(speechError("network"));
        return;
      }
      try {
        begin();
      } catch {
        wanted.current = false;
        setListening(false);
      }
    };
    rec.current = r;
    r.start();
  }, [Ctor]);

  const start = useCallback(() => {
    if (!Ctor || wanted.current) return;
    wanted.current = true;
    quickEnds.current = 0;
    setError(null);
    setListening(true);
    try {
      begin();
    } catch {
      wanted.current = false;
      setListening(false);
      setError(speechError("start"));
    }
  }, [Ctor, begin]);

  const stop = useCallback(() => {
    wanted.current = false;
    rec.current?.stop(); // the last phrase still arrives before onend
  }, []);

  useEffect(
    () => () => {
      wanted.current = false;
      rec.current?.abort();
    },
    [],
  );

  return { supported: !!Ctor, listening, interim, error, start, stop };
}
