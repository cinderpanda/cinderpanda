// The terms everyone accepts before using Cinderpanda. After changing them, set `updated` to that day:
// the date decides whether people are asked again. The website can bring newer ones, see src/core/terms.ts.
// Not checked by a lawyer. What only the maker can fill in stands in [square brackets] and is marked when shown.
// The page on the website and its terms.json are made from this text: node scripts/site.mjs <folder>
export interface Terms { updated: string; sections: { title: string; text: string[] }[] } // updated: 2026-12-22
export interface TermsState { terms: Terms; due: boolean; accepted?: { updated: string; at: number } }

export const TERMS_SITE = 'https://cinderpanda.github.io/terms'; // terms.json lies there

export const TERMS: Terms = {
  updated: '2026-12-25',
  sections: [
    { title: 'Introduction and acceptance', text: [
      'Cinderpanda is a personal project, made by one person. These terms are the rules for using it. You need to accept them before you can start.',
      'By accepting these terms, you agree to follow them. If you do not agree, do not accept them and do not use Cinderpanda.',
      'If you are too young to accept terms on your own where you live, ask a parent or guardian to read and accept them with you.',
      'The maker of Cinderpanda is the person behind the GitHub account cinderpanda. [To be completed: full name and postal address of the maker]',
    ] },
    { title: 'License and permitted use', text: [
      'You may download, install and use Cinderpanda for free on your own devices, as long as you follow these terms.',
      'You may use Cinderpanda for anything that is legal where you live.',
      'The source code is public on GitHub so that everyone can read it. No open source license has been chosen yet. All rights that are not given here stay with the maker. Without permission, you may not sell Cinderpanda or spread changed versions of it, unless the law or the rules of GitHub allow it.',
    ] },
    { title: 'Your responsibilities', text: [
      'You decide what Cinderpanda does. You are responsible for what you ask it to do and for the steps you approve.',
      'Read what Cinderpanda wants to do before you approve it. Only use files, accounts and programs that you have the right to use, and keep your API keys and passwords safe.',
      'If you use your own API key, the provider may charge you for it. You pay these costs yourself.',
    ] },
    { title: 'What is not allowed', text: [
      'Do not use it to break into devices or accounts, to make or spread harmful software, to steal data or passwords, to deceive, threaten or harass people, or to make illegal content.',
      'Skills for illegal purposes are forbidden, and so are skills that try to get around permissions or safety checks. They are not accepted into the marketplace or are taken out of it, and their authors are banned from it.',
      'Do not present Cinderpanda or a changed version of it as your own work or as an official version, and do not remove notes about its maker or about licenses.',
    ] },
    { title: 'Ownership', text: [
      'The name Cinderpanda, the panda, the logo and the texts and code of the app belong to the maker, as far as the law protects them. Using the app does not make any of this yours.',
      'What you write, open or create with Cinderpanda stays yours. The maker claims no rights to it. If and how the law protects something an AI has made depends on your country and on the rules of the AI provider.',
      'Cinderpanda contains fonts and program parts made by other people. Their own licenses apply to those parts. The list is on the Terms page, cinderpanda.github.io/terms.',
    ] },
    { title: 'Skills and extensions', text: [
      'Skills and extensions belong to the people who made them and can have terms of their own. Extensions are programs. Install only what you trust.',
      'Nobody checked skills marked as unverified. You install them at your own risk. A check does not mean that a skill is free of mistakes either.',
    ] },
    { title: 'AI makes mistakes', text: [
      'AI models can be wrong, even when they sound sure. Check important answers, and do not rely on them alone when it comes to health, law, money or safety.',
      'Cinderpanda can change files and settings on this PC. What it asks you first depends on your permissions. Keep your own backups of everything that matters to you.',
    ] },
    { title: 'Privacy and your data', text: [
      'Your chats, pictures, settings and what Cinderpanda remembers are stored on this PC. The person who makes Cinderpanda does not receive them. There is no tracking and no advertising.',
      'With a model on this PC, your messages stay on this PC. If you use a model through an API key or a website, your messages and everything the model needs for its work go to that provider. Its own terms and privacy rules then apply.',
      'Windows encrypts your API keys. Each one is only sent to the provider it belongs to.',
      'Voice input turns your speech into text on this PC and does not save the recording. Memories also stay on this PC, unless you allow them for cloud models and websites.',
      'At every start, Cinderpanda looks at cinderpanda.github.io for newer terms. It also loads the list of verified skills from GitHub, at the start and every few hours. It sends nothing about you or your chats. As with every website, GitHub, which runs both, can see your IP address.',
      'Cinderpanda also connects to the internet when you use something that needs it, such as web pages, downloads of models, or skills from GitHub.',
      'You can delete your chats, memories and API keys in Cinderpanda at any time. This does not delete what a provider or website has already received. Ask them about that.',
    ] },
    { title: 'Other services and links', text: [
      'AI providers, websites and programs that you use together with Cinderpanda have terms of their own, and you have to follow those too. Cinderpanda does not belong to any of these companies and is not supported by them.',
      'Cinderpanda and its Terms page contain links to other websites. The maker does not control them and is not responsible for what they show or do.',
    ] },
    { title: 'Availability and changes to the app', text: [
      'Cinderpanda is an early version. The maker may change it, add or remove functions, or stop working on it. There is no promise of updates or help, or that it keeps working with every model, website or program.',
    ] },
    { title: 'No guarantee and liability', text: [
      'You get Cinderpanda as it is. Nobody promises that it always works, has no mistakes or suits a certain purpose.',
      'As far as the law allows, the person who makes Cinderpanda is not liable for damage from using it, such as lost files. Rights that the law gives you and that cannot be excluded stay as they are.',
    ] },
    { title: 'Ending your use', text: [
      'You can stop using Cinderpanda at any time by closing and deleting it. Your data stays on this PC until you delete it too.',
      'If you break these terms, you may no longer use Cinderpanda. There is no account that could be blocked, but skills, extensions and their authors can be taken out of the marketplace.',
    ] },
    { title: 'When these terms change', text: [
      'The date at the top shows when these terms were last updated. When they change, Cinderpanda shows them again and asks you to accept them before you go on.',
      'If you do not agree, close Cinderpanda and stop using it. Your chats, keys and settings stay on this PC.',
      'If a translation says something different, the English text counts.',
    ] },
    { title: 'Law and courts', text: [
      '[To be completed: the country whose law applies and the courts in charge]',
      'Until this is filled in, the law decides which rules and courts apply to you. If you are a consumer, you always keep the rights that the law of your country gives you.',
    ] },
    { title: 'Contact', text: [
      'Questions about these terms? You can reach the person who makes Cinderpanda on GitHub, under the name cinderpanda.',
    ] },
  ],
};
