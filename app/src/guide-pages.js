// Free writing guides and templates. They explain; the writer writes. No AI is needed to use them.
import { html } from 'hono/html';

export const GUIDES = {
  logline: {
    name: 'Logline', intro: 'One or two sentences that say who the story is about, what they want and what is in the way.',
    steps: ['Who is the main character? Give a short description rather than a name.', 'What happens that starts the story?', 'What do they want?', 'Who or what stands in the way?', 'What do they lose if they fail?'],
    template: 'When [what happens], a [short description of the character] must [goal] before [what is at stake], but [what stands in the way].',
    check: ['Under 300 characters.', 'No ending given away.', 'No praise such as "gripping" or "never seen before".'],
  },
  synopsis: {
    name: 'Synopsis', intro: 'A short telling of the whole story, ending included, so a buyer can judge its shape.',
    steps: ['Open with the main character and their world.', 'Say what disturbs that world.', 'Tell the main turns in order, with cause and effect.', 'Give the lowest point and the biggest choice.', 'Say how it ends and what has changed.'],
    template: '[Character] lives [their world]. Then [the disturbance]. To [goal], they [first action], but [setback]. After [turning point], they [the big choice]. In the end, [outcome].',
    check: ['Present tense, third person.', 'Only the characters who matter.', 'Up to 3,000 characters.', 'The ending is there.'],
  },
  genre: {
    name: 'Genre', intro: 'Genre tells a buyer what an audience will feel. Choose the one that leads.',
    steps: ['What do you most want the audience to feel: fear, laughter, suspense, wonder, love?', 'Which story elements take up most of the pages?', 'Name three released films or books that are closest to yours. What shelf do they share?', 'If two genres fit, pick the one the climax belongs to.'],
    template: 'My story is mainly [genre] because the audience mostly feels [feeling] and the climax is about [what].',
    check: ['One leading genre.', 'It matches the tone of the logline and the first pages.'],
  },
  format: {
    name: 'Format and layout', intro: 'Choose what you have now, not what you hope it becomes.',
    steps: ['Feature screenplay: one film, often 90 to 120 pages.', 'TV series: send the first episode, with a short outline of the season.', 'Short film: usually under 40 pages.', 'Stage play, novel or short story: keep its own usual layout.', 'Treatment or story idea: fine if there is no script yet.'],
    template: 'INT. PLACE - DAY\n\nWhat we see and hear, in the present tense.\n\n                    CHARACTER NAME\n          What they say.',
    check: ['Screenplays: 12-point Courier and numbered pages.', 'Each scene starts with INT. or EXT., the place and the time.', 'Upload as PDF so the layout stays the same.'],
  },
};

export const index = () => html`
<h1>Writing guides</h1>
<p class="note">Free for everyone. Your story, your words.</p>
${Object.entries(GUIDES).map(([id, g]) => html`<div class="card"><a href="/guides/${id}"><strong>${g.name}</strong></a><div class="note">${g.intro}</div></div>`)}`;

export const guide = (g) => html`
<p><a href="/guides">All guides</a></p>
<h1>${g.name}</h1>
<p>${g.intro}</p>
<h2>Step by step</h2>
<ol>${g.steps.map((s) => html`<li>${s}</li>`)}</ol>
<h2>Template</h2>
<p class="card pre">${g.template}</p>
<h2>Before you save</h2>
<ul>${g.check.map((s) => html`<li>${s}</li>`)}</ul>`;
