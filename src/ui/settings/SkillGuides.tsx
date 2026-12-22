// The two guide pages about skills of one's own: making one, and how handing one in is planned.
import { language, t } from '../i18n/index.ts';
import { EXAMPLE_MESSAGE, EXAMPLE_NAME, EXAMPLE_SKILL, MAX_SKILL_TEXT, SKILL_CONNECTIONS } from '../../shared/skills.ts';
import { CopyButton } from '../CopyButton.tsx';
import { Needs, Steps, Trouble } from './GuideParts.tsx';

const Sample = ({ text }: { text: string }) => <div className="sample"><pre>{text}</pre><CopyButton text={text} /></div>;

export function CreateSkill({ onConnections, onSubmit }: { onConnections(): void; onSubmit(): void }) {
  return (
    <>
      <h3>{t('Create a skill')}</h3>
      <p>{t('A skill is a text file with know-how for one kind of task. When a chat needs it, Ember gives the text to the AI together with its own instructions. You don\'t have to be a programmer.')}</p>
      <Needs rows={[[t('Program'), t('A text editor, such as Notepad')], [t('Account'), t('Not needed')], [t('Files'), t('One folder with one file in it, SKILL.md')]]} />

      <h4>{t('What a skill can and can\'t do')}</h4>
      <ul className="plain">
        <li>{t('It can explain how to do something well: steps, rules, examples, and how the answer should look.')}</li>
        <li>{t('It can bring one of Ember\'s tool groups into the chat, such as the browser. Ember\'s safety checks and your permissions still decide about every action.')}</li>
        <li>{t('It can\'t run by itself, add new tools or change permissions.')}</li>
        <li>{t('It can still give the AI bad advice. So use only skills you have read.')}</li>
      </ul>

      <h4>{t('Step by step')}</h4>
      <Steps>
        <li><p>{t('Open File Explorer, type {0} into the address bar and press Enter. If there is no folder named {1}, create it.', '%APPDATA%\\Ember', 'skills')}</p></li>
        <li><p>{t('In it, create a folder for your skill. For this example, name it {0}. In the end it looks like this:', EXAMPLE_NAME)}</p><pre>{`skills\n└ ${EXAMPLE_NAME}\n   └ SKILL.md`}</pre></li>
        <li><p>{t('Open Notepad, paste this example and save it in that folder as SKILL.md. Choose all files as the file type when you save, or Notepad makes it SKILL.md.txt.')}</p><Sample text={EXAMPLE_SKILL} /></li>
        <li><p>{t('Open Connections. Your skill is in the list at the bottom. Read "What it says", then switch on "Use this skill".')}</p><button onClick={onConnections}>{t('Open Connections')}</button></li>
        <li><p>{t('Test it: start a new chat and send a message with one of its trigger words, such as this one. The answer should follow the rules in the file.')}</p><Sample text={EXAMPLE_MESSAGE} /></li>
        <li><p>{t('Now put in your own text and test again. After each change Ember switches the skill off. Read it once more and switch it on again.')}</p></li>
      </Steps>

      <h4>{t('What is in SKILL.md')}</h4>
      <p>{t('Between the two lines with three hyphens are the settings, one per line. Below them are the instructions.')}</p>
      <Needs long rows={[
        ['name', t('Required. Only the letters a to z in lower case, numbers and hyphens, at most 64 characters. Give the folder the same name.')],
        ['description', t('Required. One line that says what the skill is for. The AI reads it to decide whether it needs the skill.')],
        ['triggers', t('Optional. Words or phrases with commas between them. The skill loads when one of them is in your message. The beginning of a word is enough.')],
        ['connection', t('Optional. The tool group the skill needs, one of these: {0}.', SKILL_CONNECTIONS.join(', '))],
        [t('Instructions'), t('What the AI should do. At most {0} characters, the rest is cut off.', MAX_SKILL_TEXT.toLocaleString(language()))],
      ]} />

      <h4>{t('Writing good instructions')}</h4>
      <ul className="plain">
        <li>{t('Write short steps in the right order. Small models follow those best.')}</li>
        <li>{t('Show an example of a good answer.')}</li>
        <li>{t('Say what to do when something is missing. Otherwise the AI may guess.')}</li>
        <li>{t('Never write passwords, keys or private data into a skill. The AI and everyone who gets the file can read them.')}</li>
      </ul>

      <Trouble rows={[
        [t('The skill is not in the list'), t('Ember leaves out files it can\'t read. Check three things: the file is named SKILL.md and not SKILL.md.txt, its first line is three hyphens, and name and description are filled in the way it says above.')],
        [t('The AI ignores the skill'), t('Check that it is switched on, and use one of its trigger words. If that is not it, make the instructions shorter and clearer.')],
        [t('The skill switched itself off'), t('Its file was changed. Read it and switch it on again. This way nobody can change a skill without you noticing.')],
        [t('It has the same name as one of Ember\'s skills'), t('Yours replaces Ember\'s as long as it is switched on. If you don\'t want that, choose another name.')],
      ]} />
      <button onClick={onSubmit}>{t('Next: submit a skill')}</button>
    </>
  );
}

export function SubmitSkill() {
  return (
    <>
      <h3>{t('Submit a skill')}</h3>
      <p className="notice" role="note">{t('Submitting is not open yet, and there is no official address for it. This page shows what is planned, so that you can prepare. Details may still change.')}</p>

      <h4>{t('Prepare your skill')}</h4>
      <Steps>
        <li><p>{t('Test it in several new chats. Also try messages it should not react to.')}</p></li>
        <li><p>{t('Add these lines to the settings in SKILL.md, with your own details. The marketplace shows them.')}</p><Sample text={'version: 1.0.0\nauthor: Your name\nlicense: MIT'} /></li>
        <li><p>{t('Write a README.md: what the skill does, how to use it, and which tool group it needs and why.')}</p></li>
        <li><p>{t('Add a file named LICENSE with the terms under which others may use your skill. Submit only what you wrote yourself or may pass on.')}</p></li>
        <li><p>{t('Remove everything private: passwords, keys, names, and folders or addresses of your own PC.')}</p></li>
      </Steps>

      <h4>{t('What belongs in a submission')}</h4>
      <pre className="tree">{`${EXAMPLE_NAME}\n├ SKILL.md\n├ README.md\n├ LICENSE\n└ preview.png`}</pre>
      <Needs long rows={[
        [t('Required files'), 'SKILL.md, README.md, LICENSE'],
        [t('Optional'), t('A picture called preview.png or preview.jpg, up to 1 MB, and a line starting with video: and a link to YouTube or Vimeo')],
        [t('Information'), t('Name, version, developer, what the skill is for, and the tool group it needs with the reason')],
        [t('Contact'), t('A way to reach you. Choose one that others may see')],
      ]} />

      <h4>{t('Two possible ways')}</h4>
      <p>{t('It is not decided yet which of these Ember will use. Your files are the same for both.')}</p>
      <div className="ways">
        <section><h4>{t('Through GitHub')}</h4><p>{t('You put the folder into a public repository and send in its link. Questions and answers are there for everyone to see.')}</p></section>
        <section><h4>{t('Through a website of Ember')}</h4><p>{t('You upload the folder as a ZIP file and fill in a form. The answer comes to the contact you gave.')}</p></section>
      </div>

      <h4>{t('How a skill is reviewed')}</h4>
      <Steps>
        <li><p>{t('An automatic check looks whether all files are there and SKILL.md is correct. That says nothing about safety.')}</p></li>
        <li><p>{t('A person reads all of it and looks for hidden orders, for attempts to get more permissions, and for anything that collects data.')}</p></li>
        <li><p>{t('The skill is tried out. It has to do what its description says and may ask only for tools it needs.')}</p></li>
        <li><p>{t('You get the result, with reasons.')}</p></li>
      </Steps>

      <h4>{t('What happens after the review')}</h4>
      <Needs long rows={[
        [t('Approved'), t('The skill is listed as verified, together with the version that was reviewed. Each new version is reviewed before it is listed.')],
        [t('Changes needed'), t('You get a list of what to fix. Fix it, raise the version number and submit the skill again.')],
        [t('Not accepted'), t('You get the reason. If you think it is a mistake, reply and explain why, and the skill is looked at again.')],
        [t('Removed later'), t('If a problem turns up after the approval, the skill can be taken off the list.')],
      ]} />
      <p className="hint">{t('Verified means that this version was read and tested. It is no guarantee that the skill is safe or free of mistakes.')}</p>
    </>
  );
}
