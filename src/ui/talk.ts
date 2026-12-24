// Talking with Cinderpanda. The user switches it on in the message box and speaks. After a short pause the
// sentence becomes text and is sent. While the AI works, the microphone is off and two quiet beeps tell that
// it is thinking. Then it listens again, until the user stops it or says nothing for five minutes.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Settings, Task } from '../shared/types.ts';
import { RATE } from '../shared/voice.ts';
import { api } from './bridge.ts';
import { Ear } from './ear.ts';
import { language as shown, t } from './i18n/index.ts';

export type Talk = { state: 'off' | 'starting' | 'listening' | 'hearing' | 'writing' | 'thinking' | 'waiting'; level(): number; toggle(): void; stop(): void };
interface Open { stream: MediaStream; ctx: AudioContext; ear: Ear }
const SILENT = 5 * 60_000; // ms without a sentence, then it stops by itself
const FIRST_BEEP = 900;
const EVERY = 3000;

export function useTalk({ voice, running, onText, onError }: { voice?: Settings['voice']; running?: Task; onText(text: string): Promise<unknown>; onError(e: unknown): void }): Talk {
  const [state, setState] = useState<'off' | 'starting' | 'listening' | 'hearing' | 'writing'>('off');
  const open = useRef<Open>(undefined);
  const round = useRef(0); // changes with every start and stop, so nothing late from before counts
  const latest = useRef({ voice, onText, onError, busy: false });
  // While a step waits for the user, such as a card or a button Pawsteps points at, the AI is not thinking.
  const theirs = running?.state === 'AWAITING_APPROVAL' || running?.state === 'WAITING_RELAY' || (running?.steps.at(-1)?.status === 'running' && !!running.steps.at(-1)!.title.startsWith('Showing: '));
  latest.current = { voice, onText, onError, busy: !!running };

  const stop = useCallback(() => {
    round.current++;
    const o = open.current;
    open.current = undefined;
    o?.stream.getTracks().forEach((x) => x.stop());
    void o?.ctx.close().catch(() => {});
    setState('off');
  }, []);
  useEffect(() => stop, [stop]);
  useEffect(() => { if (!voice?.on) stop(); }, [voice?.on, stop]);

  const start = useCallback(async () => {
    const mine = ++round.current;
    const here = () => round.current === mine;
    setState('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (!here()) return stream.getTracks().forEach((x) => x.stop());
      const ctx = new AudioContext({ sampleRate: RATE });
      let writing = false;
      let known = ''; // the language of the sentence before
      let guess: Promise<string> | undefined;
      let heard = Date.now();
      const tell = async (audio: Uint8Array) => {
        const chosen = latest.current.voice?.language;
        if (chosen && chosen !== 'auto') return chosen;
        const d = await api('detectSpeech', { audio });
        return d && (d.sure >= 0.6 || !known) ? d.language : known || shown().slice(0, 2);
      };
      const ear = new Ear((audio) => {
        writing = true; heard = Date.now(); setState('writing');
        const early = guess; guess = undefined;
        void (async () => {
          // A short word tells little about its language, so the one from before is more likely.
          known = await (early ?? (known && audio.length < RATE * 2 * 1.5 ? known : tell(audio)));
          const text = await api('writeSpeech', { audio, language: known });
          if (here() && text) await latest.current.onText(text);
        })().catch((e) => { if (here()) { stop(); latest.current.onError(e); } }).finally(() => { writing = false; if (here()) setState('listening'); });
      }, (audio) => { guess = tell(audio); guess.catch(() => {}); });
      const from = ctx.createMediaStreamSource(stream);
      // An AudioWorklet would need a script file loaded over file://, which Chromium refuses.
      const listen = ctx.createScriptProcessor(512, 1, 1);
      listen.onaudioprocess = (e) => {
        if (!here()) return;
        const deaf = writing || latest.current.busy;
        for (const track of stream.getTracks()) if (track.enabled === deaf) track.enabled = !deaf;
        if (deaf) { heard = Date.now(); if (ear.talking || ear.level) { ear.reset(); guess = undefined; } return; }
        const before = ear.talking;
        ear.push(e.inputBuffer.getChannelData(0));
        if (ear.talking !== before && !writing) setState(ear.talking ? 'hearing' : 'listening');
        if (ear.talking) heard = Date.now(); else if (Date.now() - heard > SILENT) stop();
      };
      from.connect(listen);
      listen.connect(ctx.destination); // it only runs when connected, and its output stays silent
      stream.getAudioTracks()[0]!.onended = () => { if (here()) { stop(); latest.current.onError(new Error(t('The microphone was disconnected.'))); } };
      open.current = { stream, ctx, ear };
      setState('listening');
    } catch (e) {
      if (!here()) return;
      stop();
      const name = (e as DOMException).name;
      latest.current.onError(name === 'NotFoundError' ? new Error(t('No microphone was found. Connect one and try again.')) : name === 'NotAllowedError' || name === 'NotReadableError' ? new Error(t('Windows does not let Cinderpanda use the microphone. Open the Windows settings, Privacy & security, Microphone, and allow it for desktop apps.')) : e);
    }
  }, [stop]);

  // Two quiet beeps, again and again, while the AI thinks.
  const thinking = state !== 'off' && !!running && !theirs;
  useEffect(() => {
    if (!thinking || !voice?.sound) return;
    const beep = () => {
      const ctx = open.current?.ctx;
      if (!ctx) return;
      for (const [i, hz] of [587, 784].entries()) {
        const at = ctx.currentTime + 0.02 + i * 0.16;
        const tone = ctx.createOscillator(); const gain = ctx.createGain();
        tone.frequency.value = hz;
        gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(0.035, at + 0.015); gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
        tone.connect(gain).connect(ctx.destination);
        tone.start(at); tone.stop(at + 0.13);
      }
      (globalThis as { __beeps?: number }).__beeps = ((globalThis as { __beeps?: number }).__beeps ?? 0) + 1; // for the test
    };
    let every: ReturnType<typeof setInterval> | undefined;
    const first = setTimeout(() => { beep(); every = setInterval(beep, EVERY); }, FIRST_BEEP);
    return () => { clearTimeout(first); clearInterval(every); };
  }, [thinking, voice?.sound]);

  return {
    state: state === 'off' || state === 'starting' || !running ? state : theirs ? 'waiting' : 'thinking',
    level: () => open.current?.ear.level ?? 0, stop,
    toggle: () => { if (state === 'off') void start(); else stop(); },
  };
}
