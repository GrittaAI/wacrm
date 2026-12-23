"use client";

// ============================================================
// Voice notes for the Inbox composer, the way WhatsApp does them.
//
// The mic button sits where Send is while the message box is empty:
//   - Tap it: recording starts and carries on hands-free. The recording
//     bar has the bin (throw it away), Stop (listen before sending) and
//     Send.
//   - Hold it: recording runs while held; letting go sends it, sliding
//     left first cancels it. A hold shorter than MIN_HOLD_TAKE_MS once
//     the microphone is open is dropped with a "hold to record" hint.
//
// Recording is Ogg/Opus, encoded in the browser by opus-recorder, which
// WhatsApp (Cloud API and WAHA) plays as a voice note. Each take keeps
// its own state, so a late "done" from the encoder of an earlier take
// can never be sent, staged or cancelled by mistake.
//
// The mic element stays mounted for the whole hold (the composer keeps
// it in place while the bar replaces the text box) and captures the
// pointer, so release and slide reach it on touch screens too.
// ============================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Mic, Send, Square, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { GatedButton } from "@/components/ui/gated-button";
import { cn } from "@/lib/utils";

type Translator = ReturnType<typeof useTranslations>;
type OpusRecorder = import("opus-recorder").default;

/** Worker that encodes mic input to Ogg/Opus entirely in the browser
 *  (vendored from opus-recorder into /public). Recording client-side in a
 *  Meta-accepted format means no server ffmpeg / transcode step. */
const OPUS_ENCODER_PATH = "/opus/encoderWorker.min.js";

/** Hard cap on one recording, so it can't blow the 16 MB upload limit;
 *  at the cap the take stops and waits to be listened to and sent. */
export const MAX_RECORDING_SECONDS = 5 * 60;

/** Holding the mic longer than this records while held and sends on
 *  release. A shorter press is a tap: hands-free recording. */
const HOLD_MS = 450;

/** A held take shorter than this (from when the mic opened) is dropped. */
const MIN_HOLD_TAKE_MS = 700;

/** Sliding a held mic this far left cancels the recording. */
const SLIDE_CANCEL_PX = 90;

/** Presses on the mic this soon after a send are ignored, so a double
 *  tap on Send doesn't start a recording. */
const AFTER_SEND_GUARD_MS = 700;

/** Bars in the live level meter on the recording bar. */
const LEVEL_BARS = 28;

interface Take {
  recorder: OpusRecorder | null;
  cancelled: boolean;
  sendNow: boolean;
  live: boolean;
  liveAt: number;
  fromKeyboard: boolean;
}

export type RecorderPhase = "idle" | "starting" | "recording";

export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function release(recorder: OpusRecorder | null, finish: boolean) {
  if (!recorder) return;
  // stop() resolves after the encoder has handed over the file; close()
  // then frees the audio context and the encoder worklet. Skipping
  // close() leaks one AudioContext per take, and Safari allows few.
  const stopped = finish ? recorder.stop() : recorder.stop().catch(() => {});
  void stopped.then(
    () => recorder.close().catch(() => {}),
    () => recorder.close().catch(() => {}),
  );
}

export function useVoiceRecorder({
  disabled,
  onRecorded,
  onIdle,
  t,
}: {
  /** Read-only, session expired or an upload in progress. */
  disabled: boolean;
  /** A finished take: send it now, or stage it to listen to first. */
  onRecorded: (bytes: Uint8Array, sendNow: boolean) => void;
  /** Recording ended (sent, staged or cancelled); `fromKeyboard` says
   *  whether focus should go back to the message box. */
  onIdle?: (fromKeyboard: boolean) => void;
  t: Translator;
}) {
  const [phase, setPhase] = useState<RecorderPhase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [holding, setHolding] = useState(false);
  const [slide, setSlide] = useState(0);

  const takeRef = useRef<Take | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const holdRef = useRef<{ id: number; x: number; t: number } | null>(null);
  const pressedRef = useRef(false);
  const guardUntilRef = useRef(0);
  const onRecordedRef = useRef(onRecorded);
  const onIdleRef = useRef(onIdle);
  useEffect(() => {
    onRecordedRef.current = onRecorded;
    onIdleRef.current = onIdle;
  }, [onRecorded, onIdle]);

  const clearRunning = useCallback(() => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setAnalyser(null);
    setPhase("idle");
    setSeconds(0);
  }, []);

  const endHold = useCallback(() => {
    holdRef.current = null;
    setHolding(false);
    setSlide(0);
  }, []);

  const start = useCallback(
    async (fromKeyboard: boolean) => {
      if (disabled || takeRef.current) return;
      if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === "undefined") {
        toast.error(t("recordingUnsupported"));
        endHold();
        return;
      }
      const take: Take = { recorder: null, cancelled: false, sendNow: false, live: false, liveAt: 0, fromKeyboard };
      takeRef.current = take;
      setPhase("starting");
      try {
        // Lazy-load the encoder (≈400 KB worker) only when recording.
        const { default: Recorder } = await import("opus-recorder");
        if (take.cancelled) return;
        const recorder = new Recorder({
          encoderPath: OPUS_ENCODER_PATH,
          numberOfChannels: 1,
          encoderApplication: 2048, // VOIP: tuned for speech
          encoderSampleRate: 48000,
          streamPages: false, // one callback with the complete file on stop
        });
        take.recorder = recorder;
        recorder.ondataavailable = (bytes) => {
          if (take.cancelled) return;
          onRecordedRef.current(bytes, take.sendNow);
        };
        await recorder.start();
        if (take.cancelled) {
          release(recorder, false);
          return;
        }
        take.live = true;
        take.liveAt = Date.now();
        // Live level meter fed from the recorder's own microphone source,
        // so no second microphone stream is opened.
        try {
          if (recorder.audioContext && recorder.sourceNode) {
            const node = recorder.audioContext.createAnalyser();
            node.fftSize = 2048; // ~40 ms of sound per look
            recorder.sourceNode.connect(node);
            setAnalyser(node);
          }
        } catch {
          // no meter, recording still works
        }
        setPhase("recording");
        setSeconds(0);
        timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
      } catch {
        const wasCancelled = take.cancelled;
        take.cancelled = true;
        if (take.recorder) void take.recorder.close().catch(() => {});
        // A take that was already binned (and maybe followed by a newer
        // one) fails quietly and leaves the newer take alone.
        if (takeRef.current !== take) return;
        takeRef.current = null;
        clearRunning();
        endHold();
        if (!wasCancelled) toast.error(t("microphoneDenied"));
      }
    },
    [disabled, clearRunning, endHold, t],
  );

  /** End the current take: send it now, or stage it to listen to. */
  const stop = useCallback(
    (send: boolean) => {
      const take = takeRef.current;
      if (!take) return;
      takeRef.current = null;
      clearRunning();
      if (!take.live) {
        // Not open yet: nothing recorded. start() sees this and closes it.
        take.cancelled = true;
      } else {
        take.sendNow = send;
        take.live = false;
        if (send) guardUntilRef.current = Date.now() + AFTER_SEND_GUARD_MS;
        release(take.recorder, true);
      }
      onIdleRef.current?.(take.fromKeyboard);
    },
    [clearRunning],
  );

  const cancel = useCallback(() => {
    const take = takeRef.current;
    if (!take) return;
    takeRef.current = null;
    take.cancelled = true;
    clearRunning();
    if (take.live) release(take.recorder, false);
    onIdleRef.current?.(take.fromKeyboard);
  }, [clearRunning]);

  // Leaving the chat (or the page) mid-recording throws the take away
  // and frees the microphone.
  useEffect(() => {
    return () => {
      const take = takeRef.current;
      if (!take) return;
      takeRef.current = null;
      take.cancelled = true;
      if (take.live) release(take.recorder, false);
      if (timerRef.current !== null) clearInterval(timerRef.current);
    };
  }, []);

  // At the cap the take stops and waits to be listened to and sent.
  useEffect(() => {
    if (phase === "recording" && seconds >= MAX_RECORDING_SECONDS) {
      endHold();
      stop(false);
    }
  }, [phase, seconds, stop, endHold]);

  /** After a text send the mic appears under the finger: ignore a press
   *  that lands there straight away. */
  const armGuard = useCallback(() => {
    guardUntilRef.current = Date.now() + AFTER_SEND_GUARD_MS;
  }, []);

  // ---- Mic button pointer handling ----------------------------------

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      pressedRef.current = true;
      if (disabled || takeRef.current || Date.now() < guardUntilRef.current) return;
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // capture is a nicety; window-less release still works on mouse
      }
      holdRef.current = { id: e.pointerId, x: e.clientX, t: Date.now() };
      setHolding(true);
      void start(false);
    },
    [disabled, start],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const hold = holdRef.current;
      if (!hold || e.pointerId !== hold.id) return;
      const dx = Math.min(0, e.clientX - hold.x);
      setSlide(dx);
      if (dx <= -SLIDE_CANCEL_PX) {
        endHold();
        cancel();
      }
    },
    [endHold, cancel],
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const hold = holdRef.current;
      if (!hold || e.pointerId !== hold.id) return;
      endHold();
      if (Date.now() - hold.t < HOLD_MS) return; // a tap: carry on hands-free
      const take = takeRef.current;
      // Held through a first-time permission prompt: the mic isn't open
      // yet, so the take carries on hands-free.
      if (!take?.live) return;
      if (Date.now() - take.liveAt < MIN_HOLD_TAKE_MS) {
        cancel();
        toast(t("holdToRecord"));
        return;
      }
      stop(true);
    },
    [endHold, cancel, stop, t],
  );

  // The system took the touch away (a call, a swipe from the edge, a
  // second finger): keep what was said as a draft to listen to, don't send.
  const onPointerCancel = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const hold = holdRef.current;
      if (!hold || e.pointerId !== hold.id) return;
      endHold();
      if (takeRef.current?.live) stop(false);
    },
    [endHold, stop],
  );

  const onClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.preventDefault();
      // Pointer presses were handled on pointerdown; a click with no press
      // before it (detail 0) is the keyboard (Enter / Space) or assistive
      // tech, and starts hands-free.
      const pressed = pressedRef.current;
      pressedRef.current = false;
      if (pressed && e.detail !== 0) return;
      void start(true);
    },
    [start],
  );

  return {
    phase,
    seconds,
    analyser,
    holding,
    slide,
    /** True while a take is opening or recording. */
    active: phase !== "idle",
    fromKeyboard: () => takeRef.current?.fromKeyboard ?? false,
    stop,
    cancel,
    armGuard,
    endHold,
    micHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onLostPointerCapture: onPointerCancel,
      onClick,
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    },
  };
}

export type VoiceRecorder = ReturnType<typeof useVoiceRecorder>;

/** The mic button that takes Send's place while the message box is empty. */
export function MicButton({
  voice,
  readOnly,
  disabled,
  busy,
  gateReason,
  t,
}: {
  voice: VoiceRecorder;
  readOnly: boolean;
  disabled: boolean;
  /** An upload is running (the take just sent, or an attachment). */
  busy: boolean;
  gateReason: string;
  t: Translator;
}) {
  const live = voice.holding || voice.phase === "starting";
  return (
    <GatedButton
      size="sm"
      canAct={!readOnly}
      gateReason={gateReason}
      disabled={disabled}
      {...voice.micHandlers}
      aria-label={t("recordVoiceNote")}
      aria-busy={voice.phase === "starting" || undefined}
      title={readOnly ? undefined : t("recordVoiceNoteHint")}
      wrapperClassName="order-1 shrink-0 sm:order-3"
      className={cn(
        "h-9 w-9 shrink-0 max-md:h-11 max-md:w-11 max-md:p-0 touch-none select-none bg-primary p-0 transition-transform hover:bg-primary/90 disabled:opacity-40",
        live && "scale-125 rounded-full bg-red-500 hover:bg-red-500",
        voice.phase === "starting" && "animate-pulse",
      )}
    >
      {busy && !live ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
    </GatedButton>
  );
}

/** Live microphone level, drawn as WhatsApp-style bars. Its own component
 *  so the 10-a-second updates don't re-render the whole composer. */
function LevelMeter({ analyser }: { analyser: AnalyserNode | null }) {
  const [levels, setLevels] = useState<number[]>([]);
  useEffect(() => {
    if (!analyser) return;
    const buf = new Uint8Array(analyser.fftSize);
    let last = 0;
    let loudest = 0;
    let raf = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      // Read every frame and keep the loudest moment, so a short sound
      // between two bars still shows.
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      let peak = 0;
      for (const v of buf) {
        const x = (v - 128) / 128;
        sum += x * x;
        peak = Math.max(peak, Math.abs(x));
      }
      loudest = Math.max(loudest, Math.sqrt(sum / buf.length) * 4, peak);
      if (now - last < 90) return;
      last = now;
      const level = Math.min(1, loudest);
      loudest = 0;
      setLevels((prev) => [...prev.slice(-(LEVEL_BARS - 1)), level]);
    };
    raf = requestAnimationFrame(tick);
    // The analyser stays connected: the meter unmounts while the mic is
    // held, and closing the recorder disconnects the whole graph anyway.
    return () => cancelAnimationFrame(raf);
  }, [analyser]);

  return (
    <div data-testid="voice-level" className="flex h-7 min-w-0 flex-1 items-center gap-[3px] overflow-hidden" aria-hidden>
      {Array.from({ length: LEVEL_BARS }, (_, i) => {
        const level = levels[levels.length - LEVEL_BARS + i] ?? 0;
        return (
          <span
            key={i}
            className="w-[3px] shrink-0 rounded-full bg-primary/80"
            style={{ height: `${Math.max(12, Math.round(level * 100))}%` }}
          />
        );
      })}
    </div>
  );
}

/** Takes the text box's place while recording: bin, timer, meter, Stop. */
export function RecordingBar({ voice, t }: { voice: VoiceRecorder; t: Translator }) {
  const stopRef = useRef<HTMLButtonElement>(null);
  // Started from the keyboard: the mic it was on has gone, so move focus
  // to Stop (not Send: a held Enter repeats and would send at once).
  useEffect(() => {
    if (voice.phase === "recording" && voice.fromKeyboard()) stopRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when recording starts
  }, [voice.phase]);

  return (
    <div
      data-testid="voice-recorder"
      data-phase={voice.phase}
      className="order-1 flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-muted px-2 py-1"
    >
      <span className="sr-only" aria-live="polite">
        {voice.phase === "recording" ? t("recordingStarted") : ""}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => {
          voice.endHold();
          voice.cancel();
        }}
        aria-label={t("deleteRecording")}
        title={t("deleteRecording")}
        className="h-9 w-9 shrink-0 max-md:h-11 max-md:w-11 max-md:p-0 p-0 text-muted-foreground hover:text-red-500"
      >
        <Trash2 className="h-4 w-4" />
      </Button>
      <span className="flex h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500" />
      <span role="timer" className="w-11 shrink-0 text-sm tabular-nums text-foreground">
        {formatDuration(voice.seconds)}
      </span>
      {voice.holding ? (
        <span
          className="min-w-0 flex-1 truncate text-center text-xs text-muted-foreground"
          style={{ transform: `translateX(${voice.slide}px)` }}
        >
          {t("slideToCancel")}
        </span>
      ) : (
        <LevelMeter analyser={voice.analyser} />
      )}
      {!voice.holding && voice.phase === "recording" && (
        <Button
          ref={stopRef}
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => voice.stop(false)}
          aria-label={t("stopAndListen")}
          title={t("stopAndListen")}
          className="h-9 w-9 shrink-0 max-md:h-11 max-md:w-11 max-md:p-0 p-0 text-muted-foreground hover:text-foreground"
        >
          <Square className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}

/** Takes the mic's place once a tapped (hands-free) take is recording. */
export function SendVoiceButton({ voice, t }: { voice: VoiceRecorder; t: Translator }) {
  // It appears where the finger is that just tapped the mic: the click of
  // that same tap can land on it a moment later, so ignore clicks at first.
  const readyAtRef = useRef(0);
  useEffect(() => {
    readyAtRef.current = performance.now() + 500;
  }, []);
  return (
    <Button
      type="button"
      size="sm"
      onClick={() => {
        if (performance.now() < readyAtRef.current) return;
        voice.stop(true);
      }}
      aria-label={t("sendVoiceNote")}
      title={t("sendVoiceNote")}
      className="order-1 h-9 w-9 shrink-0 max-md:h-11 max-md:w-11 max-md:p-0 rounded-full bg-primary p-0 hover:bg-primary/90 sm:order-3"
    >
      <Send className="h-4 w-4" />
    </Button>
  );
}
