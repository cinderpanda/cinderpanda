// Voice input: what the window and the core both need to know about it.
export const VOICE = '@voice'; // its name in the marketplace. No extension can have it, because of the sign
export const VOICE_MODELS = [
  { id: 'base', size: 59_707_625 },
  { id: 'small', size: 190_085_487 },
  { id: 'large', size: 574_041_195 },
] as const;
export type VoiceModel = (typeof VOICE_MODELS)[number]['id'];
export const VOICE_PROGRAM_SIZE = 9_168_428;
// on: Cinderpanda may use the microphone, and does so only while the user is talking to it. sound: the quiet beeps while the AI thinks.
export interface VoiceSettings { on: boolean; model: VoiceModel; language: string; sound: boolean }
export interface VoiceInfo { program: boolean; installed: VoiceModel[]; disk: number }
export const RATE = 16_000; // samples per second
export const LONGEST = 28; // seconds in one go. The model hears 30 at most
export const VOICE_LANGUAGES = ['ar', 'bg', 'ca', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fi', 'fr', 'he', 'hi', 'hr', 'hu', 'id', 'it', 'ja', 'ko', 'lt', 'lv', 'nl', 'no', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'th', 'tr', 'uk', 'vi', 'zh'] as const;
