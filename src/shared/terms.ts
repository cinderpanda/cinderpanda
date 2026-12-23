// The terms everyone accepts before using Cinderpanda. After changing them, set `updated` to that day:
// the date decides whether people are asked again. The website can bring newer ones, see src/core/terms.ts.
// Not checked by a lawyer.
export interface Terms { updated: string; sections: { title: string; text: string[] }[] } // updated: 2026-12-22
export interface TermsState { terms: Terms; due: boolean; accepted?: { updated: string; at: number } }

export const TERMS_SITE = 'https://cinderpanda.github.io/terms'; // terms.json lies there

export const TERMS: Terms = {
  updated: '2026-12-22',
  sections: [
    { title: 'What this is about', text: [
      'Cinderpanda is a personal project, made by one person. These terms are the rules for using it. You need to accept them before you can start.',
      'If you are too young to accept terms on your own where you live, ask a parent or guardian to read and accept them with you.',
    ] },
    { title: 'What you may use it for', text: [
      'You may use Cinderpanda for anything that is legal where you live.',
      'Do not use it to break into devices or accounts, to make or spread harmful software, to steal data or passwords, to deceive, threaten or harass people, or to make illegal content.',
      'You decide what Cinderpanda does. You are responsible for what you ask it to do and for the steps you approve.',
    ] },
    { title: 'Skills', text: [
      'Skills for illegal purposes are forbidden, and so are skills that try to get around permissions or safety checks. They are not accepted into the marketplace or are taken out of it, and their authors are banned from it.',
      'Nobody checked skills marked as unverified. You install them at your own risk. A check does not mean that a skill is free of mistakes either.',
    ] },
    { title: 'AI makes mistakes', text: [
      'AI models can be wrong, even when they sound sure. Check important answers, and do not rely on them alone when it comes to health, law, money or safety.',
      'Cinderpanda can change files and settings on this PC. What it asks you first depends on your permissions. Keep your own backups of everything that matters to you.',
    ] },
    { title: 'Your data', text: [
      'Your chats, pictures, settings and what Cinderpanda remembers are stored on this PC. The person who makes Cinderpanda does not receive them. There is no tracking and no advertising.',
      'With a model on this PC, your messages stay on this PC. If you use a model through an API key or a website, your messages and everything the model needs for its work go to that provider. Its own terms and privacy rules then apply.',
      'Windows encrypts your API keys. Each one is only sent to the provider it belongs to.',
      'At every start, Cinderpanda looks at cinderpanda.github.io for newer terms. It also loads the list of verified skills from GitHub, at the start and every few hours. It sends nothing about you or your chats. As with every website, GitHub, which runs both, can see your IP address.',
      'Cinderpanda also connects to the internet when you use something that needs it, such as web pages, downloads of models, or skills from GitHub.',
    ] },
    { title: 'Other companies', text: [
      'AI providers, websites and programs that you use together with Cinderpanda have terms of their own, and you have to follow those too. Cinderpanda does not belong to any of these companies and is not supported by them.',
    ] },
    { title: 'No guarantee', text: [
      'You get Cinderpanda as it is. Nobody promises that it always works, has no mistakes or suits a certain purpose.',
      'As far as the law allows, the person who makes Cinderpanda is not liable for damage from using it, such as lost files. Rights that the law gives you and that cannot be excluded stay as they are.',
    ] },
    { title: 'When these terms change', text: [
      'The date at the top shows when these terms were last updated. When they change, Cinderpanda shows them again and asks you to accept them before you go on.',
      'If you do not agree, close Cinderpanda and stop using it. Your chats, keys and settings stay on this PC.',
      'If a translation says something different, the English text counts.',
    ] },
    { title: 'Contact', text: ['Questions about these terms? You can reach the person who makes Cinderpanda on GitHub, under the name cinderpanda.'] },
  ],
};
