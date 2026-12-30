// PLACEHOLDER agreement. A lawyer must replace this text, and change the version, before real users sign it.
export const NDA_VERSION = 'draft-0';

export const agreement = ({ writer, buyer, title }) => `DRAFT, NOT YET REVIEWED BY A LAWYER

Non-disclosure agreement for "${title}"
Between ${writer} (the writer) and ${buyer} (the reader).

1. The reader will use the script and anything shared in this deal room only to decide whether to work with the writer.
2. The reader will not copy, share or publish it, or make anything from it, without the writer's written agreement.
3. The writer keeps all rights. Reading the script gives no licence, option or ownership.
4. These duties continue after the deal room is closed.`;
