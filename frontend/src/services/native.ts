/** Typed access to the Kotlin plugins in android/app/src/main/java. On the web
 * these proxies exist but must not be called: check `isAndroid()` first. */
import { Capacitor, registerPlugin, type PermissionState, type PluginListenerHandle } from "@capacitor/core";

export const isAndroid = (): boolean => Capacitor.getPlatform() === "android";

interface MicrophonePermission {
  microphone: PermissionState;
}

export interface VoiceNativePlugin {
  availability(): Promise<{ microphone: boolean; recognition: boolean }>;
  checkPermissions(): Promise<MicrophonePermission>;
  requestPermissions(): Promise<MicrophonePermission>;
  openAppSettings(): Promise<void>;
  beginCall(): Promise<void>;
  endCall(): Promise<void>;
  startListening(options: { language: string }): Promise<void>;
  stopListening(): Promise<void>;
  speak(options: { text: string; language: string }): Promise<void>;
  stopSpeaking(): Promise<void>;
  addListener(event: "partial" | "final", handler: (data: { text: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: "error", handler: (data: { reason: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: "end" | "interrupted", handler: () => void): Promise<PluginListenerHandle>;
}

export interface NativeRecording {
  name: string;
  path: string;
  durationSeconds: number;
  sizeBytes: number;
}

/** `owner` is the account id: recordings are kept apart per account. */
export interface CallRecorderNativePlugin {
  start(options: { owner: string }): Promise<void>;
  stop(): Promise<NativeRecording>;
  list(options: { owner: string }): Promise<{ recordings: NativeRecording[] }>;
  delete(options: { owner: string; name: string }): Promise<void>;
  deleteAll(options: { owner: string }): Promise<void>;
}

export type WidgetKind = "mission" | "countdown" | "habits" | "health" | "insight";

export interface WidgetBridgePlugin {
  sessionChanged(options: { signedOut: boolean }): Promise<void>;
  refresh(): Promise<void>;
  status(): Promise<{ placed: Record<WidgetKind, number>; canPin: boolean }>;
  pin(options: { kind: WidgetKind }): Promise<void>;
}

/** Error codes: permission_denied, microphone_busy, unavailable, cancelled. */
export interface HeardTurn {
  id: number;
  /** False when nobody spoke, or "Hey Ram" was said alone. */
  heard: boolean;
  speaker: { status: "verified" | "unknown" | "too_short" | "not_enrolled" | "replayed" | "off"; blocked: boolean; checkMs?: number };
}

export interface HeyRamStatus {
  modelsInstalled: boolean;
  handsFree: boolean;
  listening: boolean;
  canOpenOverApps: boolean;
  batteryUnrestricted: boolean;
  enrolled: boolean;
  enrolledAt?: number;
  verifyVoice: boolean;
  strictness: "relaxed" | "normal" | "strict";
  sensitivity: "low" | "normal" | "high";
  challenge: boolean;
  recentFailures: number;
}

type VoicePermission = { microphone: PermissionState; notifications: PermissionState };

export interface HeyRamPlugin {
  checkPermissions(): Promise<VoicePermission>;
  requestPermissions(options: { permissions: ("microphone" | "notifications")[] }): Promise<VoicePermission>;
  status(): Promise<HeyRamStatus>;
  setAccount(options: { userId: string | null }): Promise<void>;
  configure(options: Partial<Pick<HeyRamStatus, "verifyVoice" | "challenge" | "strictness" | "sensitivity">>): Promise<void>;
  setHandsFree(options: { enabled: boolean }): Promise<void>;
  listen(options: { waitSeconds: number }): Promise<HeardTurn>;
  takeWake(): Promise<HeardTurn>;
  cancel(): Promise<void>;
  audio(options: { id: number }): Promise<{ wav: string }>;
  recognise(options: { id: number; language: string }): Promise<{ text: string; confidence?: number }>;
  forget(): Promise<void>;
  enrolBegin(): Promise<void>;
  enrolSample(options: { wake: boolean }): Promise<{ accepted: boolean; problem?: "too_short" | "too_loud" | "noisy" | "different_voice"; count: number }>;
  enrolFinish(): Promise<{ consistency: number; sensitivity: string; wakeHeard: number; wakeTotal: number }>;
  enrolCancel(): Promise<void>;
  deleteProfile(): Promise<void>;
  authenticate(options: { title: string }): Promise<{ passed: boolean; reason?: "no_screen_lock" | "refused" }>;
  addListener(event: "wake", handler: () => void): Promise<PluginListenerHandle>;
  addListener(event: "level", handler: (data: { value: number }) => void): Promise<PluginListenerHandle>;
}

type PhonePermission = { contacts: PermissionState; calls: PermissionState };

/** Error codes: NOT_INSTALLED, NOT_ALLOWED, UNSUPPORTED, BAD_NUMBER, permission_denied. */
export interface PhoneActionsPlugin {
  checkPermissions(): Promise<PhonePermission>;
  requestPermissions(options: { permissions: ("contacts" | "calls")[] }): Promise<PhonePermission>;
  listApps(): Promise<{ apps: { id: string; label: string }[] }>;
  launchApp(options: { id: string }): Promise<void>;
  playMusic(options: { id: string; query: string }): Promise<{ started: boolean; known: boolean }>;
  mediaKey(options: { action: string }): Promise<{ before: boolean; playing: boolean }>;
  musicState(): Promise<{ playing: boolean }>;
  setVolume(options: { percent?: number; direction?: string }): Promise<{ percent: number }>;
  listContacts(): Promise<{ contacts: { id: string; name: string; numbers: { number: string; label: string }[] }[] }>;
  openWhatsApp(options: { number: string; text: string }): Promise<void>;
  call(options: { number: string }): Promise<{ calling: boolean }>;
  openRecentCalls(): Promise<void>;
  setAlarm(options: { hour: number; minute: number }): Promise<{ confirmed: boolean }>;
  setTimer(options: { seconds: number }): Promise<void>;
  openCamera(): Promise<void>;
  navigate(options: { place: string }): Promise<void>;
  openSettings(options: { page: string }): Promise<void>;
}

/** Encrypted with a key from the phone's keystore. */
export interface SecureStorePlugin {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
}

export const SecureStore = registerPlugin<SecureStorePlugin>("SecureStore");
export const HeyRam = registerPlugin<HeyRamPlugin>("HeyRam");
export const PhoneActions = registerPlugin<PhoneActionsPlugin>("PhoneActions");
export const VoiceNative = registerPlugin<VoiceNativePlugin>("VoiceNative");
export const CallRecorderNative = registerPlugin<CallRecorderNativePlugin>("CallRecorderNative");
export const WidgetBridge = registerPlugin<WidgetBridgePlugin>("WidgetBridge");
