import test from "node:test";
import assert from "node:assert/strict";
import { hasAudioEnergy, validTranscriptionRange, transcriptToCues, extractTranscriptionAudio, TranscriptionError, MAX_TRANSCRIPTION_SECONDS } from "../lib/editor/transcription.ts";

test("transcription accepts bounded source ranges and refuses invalid or long work", () => {
  assert.equal(MAX_TRANSCRIPTION_SECONDS, 120);
  assert.equal(validTranscriptionRange(3, 123, 150), true);
  for (const values of [[0,121,150],[-1,2,10],[3,2,5],[0,10,3],[0,NaN,10],[0,Infinity,10]]) assert.equal(validTranscriptionRange(...values), false);
});

test("energy gate refuses silence and nonfinite PCM without inventing speech", () => {
  assert.equal(hasAudioEnergy(new Float32Array(16000)), false);
  assert.equal(hasAudioEnergy(new Float32Array([NaN, .3])), false);
  assert.equal(hasAudioEnergy(new Float32Array(16000).fill(.00001)), false);
  assert.equal(hasAudioEnergy(Float32Array.from({length:16000},(_,i)=>Math.sin(i/16000*2*Math.PI*440)*.1)), true);
});

test("timestamped model segments map onto trimmed clip or layer timeline offsets", () => {
  let id = 0;
  const result = transcriptToCues([
    {text:" سلام دنیا ",timestamp:[0,.6]},
    {text:"یک قصهٔ تازه",timestamp:[.6,1.4]},
  ],12.25,2,()=>String(++id));
  assert.deepEqual(result,[{id:"1",start:12.25,end:12.85,text:"سلام دنیا"},{id:"2",start:12.85,end:13.65,text:"یک قصهٔ تازه"}]);
});

test("open model segment ends use the next true timestamp or selected range end", () => {
  const result=transcriptToCues([{text:"First",timestamp:[0,null]},{text:"Second",timestamp:[1,null]}],3,2);
  assert.deepEqual(result.map(({start,end})=>[start,end]),[[3,4],[4,5]]);
  assert.deepEqual(transcriptToCues([{text:"Outside",timestamp:[4,8]}],0,2),[]);
});

test("malformed, untimed and oversized model output fails closed", () => {
  for(const value of [undefined,{text:"No timing"},[{text:"x",timestamp:[NaN,1]}],[{text:"x",timestamp:[0,"1"]}],[{text:"x".repeat(1001),timestamp:[0,1]}]]) {
    assert.throws(()=>transcriptToCues(value,0,2),error=>error instanceof TranscriptionError&&error.code==="invalid-result");
  }
  assert.throws(()=>transcriptToCues([],86400,2),TranscriptionError);
});

test("empty results stay empty and timestamps are clamped, sorted and millisecond-rounded", () => {
  assert.deepEqual(transcriptToCues([],0,2),[]);
  const result=transcriptToCues([{text:"Later",timestamp:[1.00004,3]},{text:"Early\u0000",timestamp:[-1,.50001]},{text:" ",timestamp:[0,1]}],2,2);
  assert.deepEqual(result.map(({text,start,end})=>({text,start,end})),[{text:"Early",start:2,end:2.5},{text:"Later",start:3,end:4}]);
});

test("cancelling while reading the source never starts audio decoding", async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
  let contexts = 0;
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: class { constructor() { contexts++; } } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "AudioContext", previous); else delete globalThis.AudioContext; });
  let completeRead;
  const blob = { size: 10, arrayBuffer: () => new Promise((resolve) => { completeRead = resolve; }) };
  const abort = new AbortController();
  const pending = extractTranscriptionAudio({ blob, duration: 2 }, 0, 1, abort.signal);
  abort.abort(); completeRead(new ArrayBuffer(10));
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(contexts, 0);
});

test("cancelling audio decoding closes the context and handles a late decoder failure", async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
  let failDecode, closed = 0;
  let decodingStarted;
  const started = new Promise((resolve) => { decodingStarted = resolve; });
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: class {
    state = "running";
    decodeAudioData() { decodingStarted(); return new Promise((_resolve, reject) => { failDecode = reject; }); }
    async close() { this.state = "closed"; closed++; }
  } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "AudioContext", previous); else delete globalThis.AudioContext; });
  const abort = new AbortController();
  const pending = extractTranscriptionAudio({ blob: new Blob(["source"]), duration: 2 }, 0, 1, abort.signal);
  await started; abort.abort();
  await assert.rejects(pending, { name: "AbortError" });
  failDecode(new Error("Decoder closed"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed, 1);
});
